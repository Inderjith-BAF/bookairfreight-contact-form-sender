import { NextResponse } from "next/server";
import { sendThroughProvider } from "@/lib/mail-merge-provider";
import { signTrackingToken } from "@/lib/mail-merge-tracking";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime="nodejs";
export const maxDuration=60;

function authorized(request:Request){
 const secret=process.env.CRON_SECRET;
 return Boolean(secret&&request.headers.get("authorization")===`Bearer ${secret}`);
}

function campaignStageEligible(campaignGroup:string, lead:any){
 if(!lead)return false;
 const contacted=Boolean(lead.last_contacted_at);
 if(campaignGroup==="Fresh Outreach")return !contacted;
 if(campaignGroup==="Follow-up 1")return lead.current_status==="Fresh Outreach"&&contacted;
 if(campaignGroup==="Follow-up 2")return lead.current_status==="Follow-up 1"&&contacted;
 if(campaignGroup==="Follow-up 3")return lead.current_status==="Follow-up 2"&&contacted;
 return true;
}

async function finishCampaign(admin:any,campaignId:string){
 const [queuedResult,activeResult,readyResult,failedResult,campaignResult] = await Promise.all([
  admin.from("mail_merge_campaign_recipients").select("id",{count:"exact",head:true}).eq("campaign_id",campaignId).eq("status","Queued"),
  admin.from("mail_merge_campaign_recipients").select("id",{count:"exact",head:true}).eq("campaign_id",campaignId).eq("status","Sending"),
  admin.from("mail_merge_campaign_recipients").select("id",{count:"exact",head:true}).eq("campaign_id",campaignId).eq("status","Ready"),
  admin.from("mail_merge_campaign_recipients").select("id",{count:"exact",head:true}).eq("campaign_id",campaignId).eq("status","Failed"),
  admin.from("mail_merge_campaigns").select("status").eq("id",campaignId).maybeSingle()
 ]);
 const queryError=queuedResult.error||activeResult.error||readyResult.error||failedResult.error||campaignResult.error;
 if(queryError){
  console.error("[mail-merge/worker] campaign finalization check failed:",campaignId,queryError.message);
  return;
 }
 const queued=queuedResult.count,active=activeResult.count,ready=readyResult.count,failed=failedResult.count,campaign=campaignResult.data;
 if(queued||active||!campaign||campaign.status!=="Queued")return;
 const nextStatus=(ready||failed)?"Paused":"Completed";
 const updatedAt=new Date().toISOString();
 await admin.from("mail_merge_campaigns").update({
  status:nextStatus,
  completed_at:nextStatus==="Completed"?updatedAt:null,
  updated_at:updatedAt
 }).eq("id",campaignId);
}

async function dispatchAccount(admin:any,request:Request,accountId:string){
 const {data:claimed,error:claimError}=await admin.rpc("claim_mail_merge_account_recipient",{p_account_id:accountId});
 if(claimError)return {sent:0,failed:0,disconnected:0,error:claimError.message};
 if(!claimed?.length){
  const [{data:account},{data:dispatcher},{data:oldest}] = await Promise.all([
   admin.from("outbound_email_accounts").select("id,email,employee_id").eq("id",accountId).maybeSingle(),
   admin.from("mail_merge_account_dispatchers").select("next_send_at").eq("account_id",accountId).maybeSingle(),
   admin.from("mail_merge_campaign_recipients").select("id,campaign_id,batch_id,sender_account_id,status,created_at,send_not_before").eq("sender_account_id",accountId).in("status",["Queued","Sending"]).order("created_at").limit(1)
  ]);
  return {sent:0,failed:0,disconnected:0,skipped:{
   account_id:accountId,
   email:account?.email??"unknown",
   reason:"account has no currently eligible recipient or its independent pacing timer has not elapsed",
   next_send_at:dispatcher?.next_send_at??null,
   oldest_outstanding:oldest?.[0]??null
  }};
}
 const {data:row,error:rowError}=await admin.from("mail_merge_campaign_recipients").select("*,master_leads(*),outbound_email_accounts(*)").eq("id",claimed[0].id).maybeSingle();
 if(rowError||!row)return {sent:0,failed:0,disconnected:0,error:rowError?.message||"Claimed recipient could not be loaded."};
 const lead=row.master_leads,account=row.outbound_email_accounts,campaignId=String(row.campaign_id);
 const {data:campaign}=await admin.from("mail_merge_campaigns").select("id,created_by,status,campaign_group").eq("id",campaignId).maybeSingle();
 if(!campaign)return {sent:0,failed:1,disconnected:0,error:"Campaign not found for claimed recipient."};

 // A campaign can be paused while a worker is already processing a queued
 // recipient. Re-check the campaign status after claiming the row so a pause
 // actually stops delivery and never sends another message from that campaign.
 if(campaign.status!=="Queued"){
  const cancelled=campaign.status==="Cancelled";
  await admin.from("mail_merge_campaign_recipients").update({
   status:cancelled?"Skipped":"Ready",
   send_not_before:null,
   error_message:cancelled
    ?"Campaign was cancelled; recipient was stopped before provider delivery."
    :"Campaign is not in Queued state; recipient returned to Ready without sending.",
   updated_at:new Date().toISOString()
  }).eq("id",row.id).eq("status","Sending");
  return {sent:0,failed:0,disconnected:0,paused:cancelled?0:1,cancelled:cancelled?1:0};
 }

 // Re-check stage eligibility immediately before provider delivery. A lead can
 // advance in Master Lead Sheet after the recipient was queued, so queue-time
 // eligibility alone is not enough to prevent duplicate/out-of-order follow-ups.
 const isExplicitCampaignRetry=String(row.error_message||"").startsWith("Retry resumed from Campaign Intelligence.");
 if(!campaignStageEligible(String(campaign.campaign_group||""),lead) && !isExplicitCampaignRetry){
  await admin.from("mail_merge_campaign_recipients").update({
   status:"Skipped",
   send_not_before:null,
   error_message:"Lead no longer matches the Master Lead Sheet campaign-stage eligibility.",
   updated_at:new Date().toISOString()
  }).eq("id",row.id).eq("status","Sending");
  await finishCampaign(admin,campaignId);
  return {sent:0,failed:0,disconnected:0,skipped:1};
 }

 if(!account||!account.active||["Paused","Restricted"].includes(String(account.health_status||""))||account.connection_status!=="Connected"||!account.refresh_token_encrypted){
  await admin.from("mail_merge_campaign_recipients").update({
   status:"Ready",send_not_before:null,
   error_message:!account||!account.active
    ?"Sending account is inactive. Reactivate the mailbox before dispatch."
    :account.connection_status!=="Connected"||!account.refresh_token_encrypted
     ?"Sending account is disconnected. Reconnect the mailbox before dispatch."
    :"Sending account is paused or restricted for health review. Resolve its health state before dispatch.",
   updated_at:new Date().toISOString()
  }).eq("id",row.id);
  await finishCampaign(admin,campaignId);
  return {sent:0,failed:0,disconnected:1};
 }
 if(!lead||lead.suppression_reason||["Bounced","Unsubscribed","Suppressed","Positive","Neutral","Negative","Needs Review"].includes(lead.current_status)){
  await admin.from("mail_merge_campaign_recipients").update({status:"Suppressed",error_message:"Suppressed before automatic dispatch.",updated_at:new Date().toISOString()}).eq("id",row.id);
  await finishCampaign(admin,campaignId);
  return {sent:0,failed:0,disconnected:0};
 }
 let providerAccepted=false;
 let acceptedAt="";
 let acceptedMessageId="";
 let acceptedThreadId="";
 try{
  const {data:previousRows}=await admin.from("mail_merge_campaign_recipients").select("id,subject,provider_message_id,provider_thread_id,sent_at").eq("lead_id",lead.id).eq("sender_account_id",row.sender_account_id).in("status",["Sent","Replied"]).not("provider_message_id","is",null).neq("id",row.id).order("sent_at",{ascending:false}).limit(1);
  const previous=previousRows?.[0];
  const sameSubject=Boolean(previous&&String(previous.subject||"").trim().toLowerCase()===String(row.subject||"").trim().toLowerCase());
  const origin=new URL(request.url).origin;
  const trackingBase=(process.env.MAIL_MERGE_TRACKING_BASE_URL||process.env.NEXT_PUBLIC_APP_URL||origin)+"/api/mail-merge/track";
  const trackingToken=signTrackingToken(String(row.id));
  const response=await sendThroughProvider(account,{to:lead.email,subject:String(row.subject||""),body:String(row.body||""),trackingBase,trackingToken,replyToMessageId:sameSubject&&previous?String(previous.provider_message_id):undefined,replyToThreadId:sameSubject&&previous?String(previous.provider_thread_id||""):undefined},admin);
  providerAccepted=true;
  acceptedAt=new Date().toISOString();
  acceptedMessageId=String(response.messageId||"");
  acceptedThreadId=String(response.threadId||"");
  const now=acceptedAt;
  const {error:recipientSaveError}=await admin.from("mail_merge_campaign_recipients").update({status:"Sent",sent_at:now,provider_message_id:acceptedMessageId,provider_thread_id:acceptedThreadId||null,updated_at:now,error_message:null}).eq("id",row.id);
  if(recipientSaveError)throw new Error("Provider accepted the email, but the recipient status could not be saved: "+recipientSaveError.message);
  const campaignGroup=String(campaign.campaign_group||"");
  const nextLeadStatus=["Fresh Outreach","Follow-up 1","Follow-up 2","Follow-up 3"].includes(campaignGroup)
    ? campaignGroup
    : (String(lead.current_status||"New")==="New" ? "Fresh Outreach" : String(lead.current_status||"Fresh Outreach"));
  const {error:leadSaveError}=await admin.from("master_leads").update({last_contacted_at:now,current_status:nextLeadStatus,updated_at:now}).eq("id",lead.id);
  if(leadSaveError)throw new Error("Provider accepted the email, but the Master Lead Sheet status could not be saved: "+leadSaveError.message);
  const {data:acct,error:accountReadError}=await admin.from("outbound_email_accounts").select("total_sent").eq("id",row.sender_account_id).single();
  if(accountReadError)throw new Error("Provider accepted the email, but mailbox totals could not be read: "+accountReadError.message);
  const {error:accountSaveError}=await admin.from("outbound_email_accounts").update({last_sent_at:now,total_sent:Number(acct?.total_sent||0)+1}).eq("id",row.sender_account_id);
  if(accountSaveError)throw new Error("Provider accepted the email, but mailbox totals could not be updated: "+accountSaveError.message);
  const {error:eventSaveError}=await admin.from("mail_merge_events").insert({campaign_recipient_id:row.id,campaign_id:campaignId,lead_id:lead.id,sender_account_id:row.sender_account_id,actor_id:campaign.created_by,event_type:"sent",details:{provider_message_id:acceptedMessageId,provider_thread_id:acceptedThreadId||null,threaded_reply:sameSubject,dispatcher:"account",account_id:row.sender_account_id}});
  if(eventSaveError)throw new Error("Provider accepted the email, but the delivery event could not be recorded: "+eventSaveError.message);
  await finishCampaign(admin,campaignId);
  return {sent:1,failed:0,disconnected:0};
 }catch(error){
  const message=error instanceof Error?error.message:"Provider dispatch failed";
  if(providerAccepted){
   // Never label an accepted provider send as a delivery failure or make it
   // eligible for automatic retry just because a later reporting write failed.
   const {error:reconcileError}=await admin.from("mail_merge_campaign_recipients").update({
    status:"Sent",sent_at:acceptedAt,provider_message_id:acceptedMessageId,
    provider_thread_id:acceptedThreadId||null,updated_at:new Date().toISOString(),error_message:null
   }).eq("id",row.id);
   if(reconcileError)console.error("[mail-merge/worker] provider accepted but recipient reconciliation failed:",row.id,reconcileError.message);
   const {error:leadRepairError}=await admin.from("master_leads").update({
    last_contacted_at:acceptedAt,
    current_status:["Fresh Outreach","Follow-up 1","Follow-up 2","Follow-up 3"].includes(String(campaign.campaign_group||""))
     ?String(campaign.campaign_group)
     :(String(lead.current_status||"New")==="New"?"Fresh Outreach":String(lead.current_status||"Fresh Outreach")),
    updated_at:new Date().toISOString()
   }).eq("id",lead.id);
   if(leadRepairError)console.error("[mail-merge/worker] provider accepted but lead status reconciliation failed:",lead.id,leadRepairError.message);
   const {error:eventRepairError}=await admin.from("mail_merge_events").insert({
    campaign_recipient_id:row.id,campaign_id:campaignId,lead_id:lead.id,sender_account_id:row.sender_account_id,
    actor_id:campaign.created_by,event_type:"sent",
    details:{provider_message_id:acceptedMessageId,provider_thread_id:acceptedThreadId||null,dispatcher:"account",persistence_recovered:true,warning:message}
   });
   if(eventRepairError)console.error("[mail-merge/worker] provider accepted but delivery event reconciliation failed:",row.id,eventRepairError.message);
   await finishCampaign(admin,campaignId);
   return {sent:1,failed:0,disconnected:0,persistence_warning:message};
  }
  const {data:currentAccount}=await admin.from("outbound_email_accounts").select("connection_status").eq("id",row.sender_account_id).maybeSingle();
  const isDisconnected=currentAccount?.connection_status==="Disconnected";
  await admin.from("mail_merge_campaign_recipients").update({status:isDisconnected?"Ready":"Failed",failed_at:isDisconnected?null:new Date().toISOString(),send_not_before:null,error_message:message,updated_at:new Date().toISOString()}).eq("id",row.id);
  if(isDisconnected)await admin.from("mail_merge_campaign_recipients").update({status:"Ready",send_not_before:null,error_message:"Mailbox disconnected; reconnect the account to resume this batch.",updated_at:new Date().toISOString()}).eq("sender_account_id",row.sender_account_id).eq("status","Queued");
  await admin.from("mail_merge_events").insert({campaign_recipient_id:row.id,campaign_id:campaignId,lead_id:lead.id,sender_account_id:row.sender_account_id,actor_id:campaign.created_by,event_type:"send_failed",details:{error:message,dispatcher:"account",account_disconnected:isDisconnected}});
  await finishCampaign(admin,campaignId);
  return {sent:0,failed:isDisconnected?0:1,disconnected:isDisconnected?1:0};
 }
}

export async function GET(request:Request){
 if(!authorized(request))return NextResponse.json({error:"Unauthorized."},{status:401});
 const admin=getSupabaseAdmin();
 if(!admin)return NextResponse.json({error:"Supabase is not configured."},{status:500});

 // The old domain-level dispatcher could leave recipients stuck in Sending.
 // Such rows count as the employee's oldest outstanding batch and block every
 // other account. Recover claims older than 10 minutes before account selection.
 // Do not auto-requeue them: the provider may have accepted the message before
 // the request failed, so retrying could send a duplicate.
 const staleCutoff=new Date(Date.now()-10*60*1000).toISOString();
 const {data:staleRows,error:staleError}=await admin
  .from("mail_merge_campaign_recipients")
  .update({
   status:"Failed",
   failed_at:new Date().toISOString(),
   error_message:"Stale Sending claim expired after 10 minutes. Verify provider delivery before retrying.",
   updated_at:new Date().toISOString()
  })
  .eq("status","Sending")
  .lt("updated_at",staleCutoff)
  .select("id");
 if(staleError)return NextResponse.json({error:"Could not recover stale mail merge claims: "+staleError.message},{status:500});

 // Page through the full due queue so every eligible sender account is
 // discovered. Each account has an independent database-locked pacing timer,
 // and all discovered accounts are dispatched concurrently below.
 const accountIdsSet=new Set<string>();
 const pageSize=1000;
 let lastId="";
 while(true){
  let queueQuery=admin
   .from("mail_merge_campaign_recipients")
   .select("id,sender_account_id")
   .eq("status","Queued")
   .or("send_not_before.is.null,send_not_before.lte."+new Date().toISOString())
   .not("sender_account_id","is",null)
   .order("id",{ascending:true})
   .range(0,pageSize-1);
  if(lastId)queueQuery=queueQuery.gt("id",lastId);
  const {data:queued,error}=await queueQuery;
  if(error)return NextResponse.json({error:error.message},{status:500});
  for(const row of queued||[]){
   if(row.sender_account_id)accountIdsSet.add(String(row.sender_account_id));
  }
  if(!queued||queued.length<pageSize)break;
  lastId=String(queued[queued.length-1].id);
 }
 const accountIds=[...accountIdsSet];
 if(!accountIds.length)return NextResponse.json({sent:0,failed:0,disconnected:0,accounts_checked:0,stale_claims_recovered:staleRows?.length??0,message:"No queued account is due."});
 const results=await Promise.all(accountIds.map((id)=>dispatchAccount(admin,request,id)));
 return NextResponse.json({
  sent:results.reduce((n:number,r:any)=>n+r.sent,0),
  failed:results.reduce((n:number,r:any)=>n+r.failed,0),
  disconnected:results.reduce((n:number,r:any)=>n+r.disconnected,0),
  accounts_checked:accountIds.length,
  stale_claims_recovered:staleRows?.length??0,
  errors:results.filter((r:any)=>r.error).map((r:any)=>r.error),
  skipped:results.filter((r:any)=>r.skipped).map((r:any)=>r.skipped),
  message:"Independent account dispatch completed. All connected accounts can run concurrently; each account independently selects its next 1, 2, 3, 4, or 5 minute pacing interval."
 });
}
