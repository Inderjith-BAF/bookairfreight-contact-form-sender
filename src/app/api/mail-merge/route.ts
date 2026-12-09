import { NextResponse } from "next/server";
import { requireOutboundUser } from "@/lib/outbound-auth";
export const runtime="nodejs"; export const dynamic="force-dynamic";
const GROUPS=["Fresh Outreach","Follow-up 1","Follow-up 2","Follow-up 3","Custom"] as const;
const STATUSES=["Draft","Ready","Queued","Paused","Completed","Cancelled"] as const;
const manager=(p:any)=>["admin","manager","lead_generation_admin"].includes(p.role);
export async function GET(request:Request){
 const auth=await requireOutboundUser(request); if("error" in auth)return auth.error; const {admin,profile}=auth; const sp=new URL(request.url).searchParams; const id=sp.get("id");
 if(id){const {data:campaign,error}=await admin.from("mail_merge_campaigns").select("*").eq("id",id).maybeSingle(); if(error||!campaign)return NextResponse.json({error:error?.message||"Campaign not found."},{status:404});
  if(campaign.created_by!==profile.id)return NextResponse.json({error:"This saved campaign belongs to another user."},{status:404});
  const accountQuery=admin.from("outbound_email_accounts").select("id,email,employee_id,active,daily_send_limit,hourly_send_limit,health_status,total_sent,provider,connection_status,connection_error,last_verified_at").eq("active",true); if(profile.role==="member")accountQuery.eq("employee_id",profile.id);
  const {data:accounts,error:accountError}=await accountQuery;
  if(accountError)return NextResponse.json({error:accountError.message},{status:500});
  const recipients:any[]=[];
  for(let offset=0;;offset+=1000){
   const {data:page,error:recipientError}=await admin.from("mail_merge_campaign_recipients")
    .select("*,master_leads(id,email,company_name,first_name,last_name,country,current_status,suppression_reason,lead_owner)")
    .eq("campaign_id",id).order("created_at",{ascending:true}).order("id",{ascending:true}).range(offset,offset+999);
   if(recipientError)return NextResponse.json({error:recipientError.message},{status:500});
   recipients.push(...(page||[]));
   if(!page||page.length<1000)break;
  }
  // Campaign ownership already scopes this detail endpoint. Keep every
  // recipient in the owner's campaign visible even if a lead was reassigned
  // after the campaign was created; filtering by current lead owner made
  // historical campaign totals disagree with Campaign Intelligence.
  return NextResponse.json({campaign,recipients,accounts:accounts||[]});
 }
 let q=admin.from("mail_merge_campaigns").select("*").eq("created_by",profile.id).order("created_at",{ascending:false}).limit(100);
 const accountQuery=admin.from("outbound_email_accounts").select("id,email,employee_id,active,daily_send_limit,hourly_send_limit,health_status,total_sent,provider,connection_status,connection_error,last_verified_at").eq("active",true); if(profile.role==="member")accountQuery.eq("employee_id",profile.id);
 const [{data:campaigns,error},{data:accounts,error:accountError}]=await Promise.all([q,accountQuery]);
 if(error)return NextResponse.json({error:"Could not load saved campaigns: "+error.message},{status:500});
 if(accountError)return NextResponse.json({error:"Could not load sending accounts: "+accountError.message},{status:500});
 return NextResponse.json({campaigns:campaigns||[],accounts:accounts||[],canManage:manager(profile)});
}
export async function POST(request:Request){
 const auth=await requireOutboundUser(request); if("error" in auth)return auth.error; const {admin,profile}=auth; // Members may create and send their own campaigns; ownership and mailbox checks remain enforced on every campaign/recipient/dispatch endpoint.
 const b=await request.json().catch(()=>null);
 if(b?.action==="add_account"){return NextResponse.json({error:"Email addresses cannot be registered manually. Use Connect Email Account so the mailbox is authenticated before it can send."},{status:409}); /*
  const email=String(b?.email||"").trim().toLowerCase();
  if(!email||!email.includes("@"))return NextResponse.json({error:"A valid email account address is required."},{status:400});
  const daily=Math.max(1,Number(b?.daily_send_limit||100)); const hourly=Math.max(1,Number(b?.hourly_send_limit||20));
  const {data:account,error}=await admin.from("outbound_email_accounts").insert({email,employee_id:profile.id,active:true,daily_send_limit:daily,hourly_send_limit:hourly,health_status:"Healthy",total_sent:0}).select("id,email,employee_id,active,daily_send_limit,hourly_send_limit,health_status,total_sent").single();
  if(error)return NextResponse.json({error:error.code==="23505"?"That email account already exists.":error.message},{status:500});
  return NextResponse.json({account},{status:201}); */
 }
 const name=String(b?.name||"").trim(),country=String(b?.country||"").trim(),group=String(b?.campaign_group||"Fresh Outreach"),subject=String(b?.subject||"").trim(),body=String(b?.body||"");
 if(!name||!country||!GROUPS.includes(group as any))return NextResponse.json({error:"Name, country and campaign group are required."},{status:400});
 const {data:campaign,error}=await admin.from("mail_merge_campaigns").insert({name,country,campaign_group:group,subject,body,status:"Draft",created_by:profile.id}).select("*").single();
 if(error)return NextResponse.json({error:error.message},{status:500}); await admin.from("mail_merge_audit_log").insert({actor_id:profile.id,action:"campaign_created",entity_type:"campaign",entity_id:campaign.id,after_value:campaign}); return NextResponse.json({campaign},{status:201});
}
export async function PATCH(request:Request){
 const auth=await requireOutboundUser(request); if("error" in auth)return auth.error; const {admin,profile}=auth; const b=await request.json().catch(()=>null); const id=String(b?.id||""); if(!id)return NextResponse.json({error:"Campaign ID is required."},{status:400});
 const {data:before,error:read}=await admin.from("mail_merge_campaigns").select("*").eq("id",id).maybeSingle(); if(read||!before)return NextResponse.json({error:read?.message||"Campaign not found."},{status:404});
 if(before.created_by!==profile.id)return NextResponse.json({error:"This saved campaign belongs to another user."},{status:403});
 const patch:any={}; for(const k of ["name","country","subject","body","status"])if(b?.[k]!==undefined)patch[k]=String(b[k]); if(b?.campaign_group!==undefined)patch.campaign_group=String(b.campaign_group);
 if(patch.status&&!STATUSES.includes(patch.status))return NextResponse.json({error:"Unsupported campaign status."},{status:400}); if(patch.campaign_group&&!GROUPS.includes(patch.campaign_group))return NextResponse.json({error:"Unsupported campaign group."},{status:400});
 const {data:campaign,error}=await admin.from("mail_merge_campaigns").update({...patch,updated_at:new Date().toISOString()}).eq("id",id).select("*").single(); if(error)return NextResponse.json({error:error.message},{status:500});
 await admin.from("mail_merge_audit_log").insert({actor_id:profile.id,action:"campaign_updated",entity_type:"campaign",entity_id:id,before_value:before,after_value:campaign}); return NextResponse.json({campaign});
}


export async function DELETE(request:Request){
 const auth=await requireOutboundUser(request); if("error" in auth)return auth.error;
 const {admin,profile}=auth; const id=new URL(request.url).searchParams.get("id")||"";
 if(!id)return NextResponse.json({error:"Campaign ID is required."},{status:400});
 const {data:campaign,error:read}=await admin.from("mail_merge_campaigns").select("*").eq("id",id).maybeSingle();
 if(read||!campaign)return NextResponse.json({error:read?.message||"Campaign not found."},{status:404});
 if(campaign.status!=="Draft")return NextResponse.json({error:"Only draft campaigns can be deleted."},{status:409});
 if(campaign.created_by!==profile.id)return NextResponse.json({error:"This saved campaign belongs to another user."},{status:403});
 const {error:recipientsError}=await admin.from("mail_merge_campaign_recipients").delete().eq("campaign_id",id);
 if(recipientsError)return NextResponse.json({error:recipientsError.message},{status:500});
 const {error:deleteError}=await admin.from("mail_merge_campaigns").delete().eq("id",id);
 if(deleteError)return NextResponse.json({error:deleteError.message},{status:500});
 await admin.from("mail_merge_audit_log").insert({actor_id:profile.id,action:"campaign_deleted",entity_type:"campaign",entity_id:id,before_value:campaign});
 return NextResponse.json({deleted:true,id});
}
