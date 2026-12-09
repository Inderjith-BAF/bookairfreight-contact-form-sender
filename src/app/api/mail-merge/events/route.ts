import {NextResponse} from "next/server";
import {getSupabaseAdmin} from "@/lib/supabase";
export const runtime="nodejs";
const responseTypes=["Positive","Neutral","Negative"] as const;
export async function POST(request:Request){
 const secret=process.env.MAIL_MERGE_WEBHOOK_SECRET; if(!secret||request.headers.get("x-mail-merge-secret")!==secret)return NextResponse.json({error:"Unauthorized webhook."},{status:401});
 const admin=getSupabaseAdmin(); if(!admin)return NextResponse.json({error:"Supabase is not configured."},{status:500});
 const b=await request.json().catch(()=>null); const type=String(b?.event_type||"").toLowerCase(); const providerId=String(b?.provider_message_id||b?.message_id||"");
 if(!type)return NextResponse.json({error:"event_type is required."},{status:400});
 let row:any=null;
 if(providerId){
  const {data:rows,error:lookupError}=await admin.from("mail_merge_campaign_recipients").select("*").eq("provider_message_id",providerId).limit(1);
  if(lookupError)return NextResponse.json({error:"Could not match provider event: "+lookupError.message},{status:500});
  row=rows?.[0]||null;
 } else {
  const leadId=String(b?.lead_id||"");
  let leadIds:string[]=[];
  if(leadId) leadIds=[leadId];
  else if(b?.email){
   const {data:lead,error:leadLookupError}=await admin.from("master_leads").select("id").ilike("email",String(b.email).trim()).maybeSingle();
   if(leadLookupError)return NextResponse.json({error:"Could not match provider event to a lead: "+leadLookupError.message},{status:500});
   if(lead?.id)leadIds=[String(lead.id)];
  }
  if(leadIds.length){
   const {data:rows,error:recipientLookupError}=await admin.from("mail_merge_campaign_recipients").select("*").in("lead_id",leadIds).in("status",["Sent","Replied","Auto Response"]).order("sent_at",{ascending:false}).limit(1);
   if(recipientLookupError)return NextResponse.json({error:"Could not locate the campaign recipient: "+recipientLookupError.message},{status:500});
   row=rows?.[0]||null;
  }
 }
 if(!row)return NextResponse.json({accepted:true,matched:false});
 const leadId=row.lead_id; const now=new Date().toISOString(); let status=row.status; const patch:any={updated_at:now};
 if(type.includes("bounce")){status="Bounced";patch.status=status;patch.error_message=String(b?.reason||"Provider reported bounce");const {error}=await admin.from("master_leads").update({current_status:"Bounced",suppression_reason:"Bounce reported by provider",suppressed_at:now,updated_at:now}).eq("id",leadId);if(error)return NextResponse.json({error:"Could not update bounced lead: "+error.message},{status:500});}
 else if(type.includes("unsubscribe")){status="Suppressed";patch.status=status;patch.error_message="Unsubscribe reported by provider";const {error}=await admin.from("master_leads").update({current_status:"Unsubscribed",suppression_reason:"Unsubscribe reported by provider",suppressed_at:now,updated_at:now}).eq("id",leadId);if(error)return NextResponse.json({error:"Could not update unsubscribed lead: "+error.message},{status:500});}
 else if(type.includes("auto_reply")||type.includes("automatic_reply")){status="Auto Response";patch.status=status;const {error}=await admin.from("master_leads").update({current_status:"Out of Office",last_replied_at:now,updated_at:now}).eq("id",leadId);if(error)return NextResponse.json({error:"Could not update automatic-response lead: "+error.message},{status:500});}
 else if(type.includes("ooo")||type.includes("out_of_office")){const {error}=await admin.from("master_leads").update({current_status:"Out of Office",last_replied_at:now,updated_at:now}).eq("id",leadId);if(error)return NextResponse.json({error:"Could not update out-of-office lead: "+error.message},{status:500});}
 else if(type.includes("reply")){const cls=responseTypes.includes(String(b?.classification) as any)?String(b.classification):"Needs Review";status="Replied";patch.status=status;patch.response_classification=responseTypes.includes(cls as any)?cls:null;const {error}=await admin.from("master_leads").update({current_status:cls,response_classification:responseTypes.includes(cls as any)?cls:null,last_replied_at:now,updated_at:now,...(responseTypes.includes(cls as any)?{suppression_reason:"Response received",suppressed_at:now}:{})}).eq("id",leadId);if(error)return NextResponse.json({error:"Could not update replied lead: "+error.message},{status:500});}
 else if(type.includes("open")){patch.open_count=Number(row.open_count||0)+1;}
 else if(type.includes("click")){patch.click_count=Number(row.click_count||0)+1;}

 else return NextResponse.json({accepted:true,matched:true,ignored:true});
 const {error:recipientUpdateError}=await admin.from("mail_merge_campaign_recipients").update({...patch,status}).eq("id",row.id);
 if(recipientUpdateError)return NextResponse.json({error:"Could not update campaign recipient metrics: "+recipientUpdateError.message},{status:500});
 const {error:eventInsertError}=await admin.from("mail_merge_events").insert({campaign_recipient_id:row.id,campaign_id:row.campaign_id,lead_id:leadId,sender_account_id:row.sender_account_id,event_type:type,details:b||{}});
 if(eventInsertError)return NextResponse.json({error:"Could not record provider event: "+eventInsertError.message},{status:500});
 return NextResponse.json({accepted:true,matched:true,status});
}
