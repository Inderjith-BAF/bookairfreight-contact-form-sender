import { NextResponse } from "next/server";
import { requireOutboundUser } from "@/lib/outbound-auth";
export const runtime="nodejs"; export const dynamic="force-dynamic";
const SENT_STATUSES=new Set(["Sent","Replied","Auto Response","Bounced"]);
function campaignQueryFailure(scope:string,error:any){
 console.error("[campaign-intelligence] Database query failed:",scope,{
  message:error?.message||"Unknown database error",
  code:error?.code||null,
  details:error?.details||null,
  hint:error?.hint||null
 });
 return NextResponse.json({error:"Campaign Intelligence data query failed.",query:scope},{status:500});
}

export async function GET(request:Request){
 const auth=await requireOutboundUser(request);if("error" in auth)return auth.error;
 const {admin,profile}=auth;const {searchParams}=new URL(request.url);
 const country=searchParams.get("country")||"",group=searchParams.get("group")||"",account=searchParams.get("account")||"";
 const requestedPage=Math.max(1,Number(searchParams.get("page")||1)||1);
 const pageSize=10;
 let accountCampaignIds:string[]|null=null;
 if(account){
  const ids=new Set<string>();
  for(let offset=0;;offset+=1000){
   const {data:page,error}=await admin.from("mail_merge_campaign_recipients").select("campaign_id")
    .eq("sender_account_id",account).order("campaign_id",{ascending:true}).range(offset,offset+999);
   if(error)return campaignQueryFailure("account_campaign_recipients",error);
   for(const row of page||[])if(row.campaign_id)ids.add(String(row.campaign_id));
   if(!page||page.length<1000)break;
  }
  accountCampaignIds=[...ids];
 }
 const campaignRows:any[]=[];
 const campaignQueryPageSize=500;
 const campaignIdBatchSize=100;
 const applyCampaignFilters=(query:any)=>{
  if(profile.role==="member")query=query.eq("created_by",profile.id);
  if(country)query=query.eq("country",country);
  if(group)query=query.eq("campaign_group",group);
  return query;
 };
 if(accountCampaignIds===null){
  for(let offset=0;;offset+=campaignQueryPageSize){
   const query=applyCampaignFilters(admin.from("mail_merge_campaigns").select("*"))
    .order("created_at",{ascending:false}).order("id",{ascending:true})
    .range(offset,offset+campaignQueryPageSize-1);
   const {data:page,error}=await query;
   if(error)return campaignQueryFailure("campaigns_page",error);
   campaignRows.push(...(page||[]));
   if(!page||page.length<campaignQueryPageSize)break;
  }
 }else{
  // Avoid a single enormous PostgREST IN clause when a mailbox has many campaigns.
  for(let offset=0;offset<accountCampaignIds.length;offset+=campaignIdBatchSize){
   const ids=accountCampaignIds.slice(offset,offset+campaignIdBatchSize);
   const query=applyCampaignFilters(admin.from("mail_merge_campaigns").select("*"))
    .in("id",ids);
   const {data:page,error}=await query;
   if(error)return campaignQueryFailure("campaign_recipients",error);
   campaignRows.push(...(page||[]));
  }
  campaignRows.sort((a:any,b:any)=>String(b.created_at||"").localeCompare(String(a.created_at||""))||String(a.id).localeCompare(String(b.id)));
 }
 const [{data:accounts,error:aErr},{data:batches,error:bErr}]=await Promise.all([
  profile.role==="member"?admin.from("outbound_email_accounts").select("id,email,health_status,connection_status,daily_send_limit,hourly_send_limit,connection_error").eq("employee_id",profile.id):admin.from("outbound_email_accounts").select("id,email,health_status,connection_status,daily_send_limit,hourly_send_limit,connection_error"),
  profile.role==="member"?admin.from("lead_import_batches").select("*").eq("imported_by",profile.id).order("started_at",{ascending:false}).limit(200):admin.from("lead_import_batches").select("*").order("started_at",{ascending:false}).limit(200)
 ]);
 if(aErr||bErr)return campaignQueryFailure(aErr?"outbound_email_accounts":"lead_import_batches",aErr||bErr);
 const campaigns=campaignRows;
 const campaignIds=campaigns.map((c:any)=>String(c.id));
 const allRecipients:any[]=[];
 for(let campaignOffset=0;campaignOffset<campaignIds.length;campaignOffset+=campaignIdBatchSize){
  const ids=campaignIds.slice(campaignOffset,campaignOffset+campaignIdBatchSize);
  for(let offset=0;;offset+=1000){
   const {data:page,error}=await admin.from("mail_merge_campaign_recipients").select("id,campaign_id,lead_id,sender_account_id,status,sent_at,open_count,response_classification").in("campaign_id",ids).order("campaign_id",{ascending:true}).order("id",{ascending:true}).range(offset,offset+999);
   if(error)return campaignQueryFailure("master_leads",error);
   allRecipients.push(...(page||[]));
   if(!page||page.length<1000)break;
  }
 }
 // Lead status is only needed for unsubscribe counts on the visible page.
 // Do not fetch every historical lead just to render the campaign list.
 const leads:any[]=[];
 const metricLeadIds=[...new Set(allRecipients.map((recipient:any)=>String(recipient.lead_id||"")).filter(Boolean))];
 // Load lead status before calculating campaign totals so aggregate and page metrics agree.
 for(let offset=0;offset<metricLeadIds.length;offset+=100){
  const ids=metricLeadIds.slice(offset,offset+100);
  const {data:leadPage,error:leadPageError}=await admin.from("master_leads")
   .select("id,current_status,last_contacted_at,suppression_reason,response_classification").in("id",ids);
  if(leadPageError)return campaignQueryFailure("campaign_metric_leads",leadPageError);
  leads.push(...(leadPage||[]));
 }
 const sentEvents:any[]=[];
 const bounceEvents:any[]=[];

 const accountMap=new Map((accounts||[]).map((a:any)=>[String(a.id),a]));
 const leadMap=new Map((leads||[]).map((l:any)=>[String(l.id),l]));
 const recipientsByCampaign=new Map<string,any[]>();
 const sentTodayByAccount=new Map<string,number>();
 const sentHourByAccount=new Map<string,number>();
 const bounceIdsByCampaign=new Map<string,Set<string>>();
 const unsubscribedLeadIds=new Set((leads||[]).filter((l:any)=>l.current_status==="Unsubscribed").map((l:any)=>String(l.id)));
 const nowMs=Date.now(),dayStart=new Date();dayStart.setHours(0,0,0,0);
 for(const r of allRecipients){
  const campaignId=String(r.campaign_id||"");
  const list=recipientsByCampaign.get(campaignId)||[];
  list.push(r);recipientsByCampaign.set(campaignId,list);
  if(r.sent_at){
   const sentAt=new Date(r.sent_at).getTime();
   if(Number.isFinite(sentAt)&&sentAt>=dayStart.getTime())sentTodayByAccount.set(String(r.sender_account_id||""),(sentTodayByAccount.get(String(r.sender_account_id||""))||0)+1);
   if(Number.isFinite(sentAt)&&sentAt>=nowMs-60*60*1000)sentHourByAccount.set(String(r.sender_account_id||""),(sentHourByAccount.get(String(r.sender_account_id||""))||0)+1);
  }
 }
 for(const event of bounceEvents){
  const campaignId=String(event.campaign_id||"");
  const ids=bounceIdsByCampaign.get(campaignId)||new Set<string>();
  if(event.campaign_recipient_id)ids.add(String(event.campaign_recipient_id));
  bounceIdsByCampaign.set(campaignId,ids);
 }
 const cs=campaigns||[];
 const stageEligible=(campaign:any,r:any)=>{
  const l=leadMap.get(String(r.lead_id||""));
  if(!l||l.suppression_reason||["Bounced","Unsubscribed","Suppressed","Positive","Neutral","Negative","Needs Review"].includes(String(l.current_status||"")))return false;
  const contacted=Boolean(l.last_contacted_at);
  const group=String(campaign.campaign_group||"");
  if(group==="Fresh Outreach")return !contacted;
  if(group==="Follow-up 1")return l.current_status==="Fresh Outreach"&&contacted;
  if(group==="Follow-up 2")return l.current_status==="Follow-up 1"&&contacted;
  if(group==="Follow-up 3")return l.current_status==="Follow-up 2"&&contacted;
  return true;
 };
 const sentByCampaign=new Map();
 for(const event of sentEvents){const campaignId=String(event.campaign_id||""),recipientId=String(event.campaign_recipient_id||"");if(!campaignId||!recipientId)continue;const ids=sentByCampaign.get(campaignId)||new Set();ids.add(recipientId);sentByCampaign.set(campaignId,ids);}
 const pauseReason=(campaign:any,rs:any[])=>{
  if(campaign.status!=="Paused")return null;
  const ready=rs.filter((r:any)=>r.status==="Ready"),queued=rs.filter((r:any)=>r.status==="Queued"),sending=rs.filter((r:any)=>r.status==="Sending"),failed=rs.filter((r:any)=>r.status==="Failed"),suppressed=rs.filter((r:any)=>r.status==="Suppressed"),bounced=rs.filter((r:any)=>r.status==="Bounced");
  const stageReady=ready.filter((r:any)=>stageEligible(campaign,r));
  const stageQueued=queued.filter((r:any)=>stageEligible(campaign,r));
  const stageIneligible=[...ready,...queued].filter((r:any)=>!stageEligible(campaign,r)).length;
  if(stageReady.length||stageQueued.length){
   const dispatchable=[...stageReady,...stageQueued];
   const readyAccounts=[...new Set(dispatchable.map((r:any)=>String(r.sender_account_id||"")).filter(Boolean))];
   const disconnected=readyAccounts.some(id=>{const a=accountMap.get(id);return !a||a.health_status==="Paused"||a.connection_status!=="Connected";});
   if(disconnected)return "Paused — one or more sending accounts need reconnection or health review.";
   const dayStart=new Date();dayStart.setHours(0,0,0,0);
   const capacityAvailable=readyAccounts.some(id=>{const a=accountMap.get(id);if(!a)return false;const sentToday=sentTodayByAccount.get(id)||0;const sentHour=sentHourByAccount.get(id)||0;return sentToday<Number(a.daily_send_limit||100)&&sentHour<Number(a.hourly_send_limit||20);});
   if(!capacityAvailable)return "Paused — sending account daily/hourly capacity is currently exhausted.";
   return "Paused — "+(stageIneligible?stageIneligible+" queued/ready recipient(s) are no longer eligible; ":"")+"remaining eligible recipients are ready to dispatch.";
  }
  if(stageIneligible)return "Paused — "+stageIneligible+" remaining recipient(s) no longer match the Master Lead Sheet campaign-stage eligibility.";
  if(sending.length)return "Paused — "+sending.length+" currently sending. Resume dispatch to continue.";
  if(failed.length)return "Paused — "+failed.length+" send failure(s) need review before retry.";
  if(bounced.length)return "Paused — "+bounced.length+" bounced recipient(s) are suppressed from further outreach.";
  if(suppressed.length)return "Paused — "+suppressed.length+" recipient(s) are suppressed and cannot be sent.";
  return "Paused — no dispatchable recipients remain.";
 };
 const rows=cs.map((c:any)=>{
  const rs=recipientsByCampaign.get(String(c.id))||[];
  const sentRecipients=rs.filter((r:any)=>Boolean(r.sent_at)||SENT_STATUSES.has(String(r.status)));
  const sent=sentRecipients.length;
  const bounceIds=new Set([
    ...rs.filter((r:any)=>r.status==="Bounced").map((r:any)=>String(r.id)),
    ...Array.from(bounceIdsByCampaign.get(String(c.id))||[])
  ]);
  const ready=rs.filter((r:any)=>r.status==="Ready").length,queued=rs.filter((r:any)=>r.status==="Queued").length,sending=rs.filter((r:any)=>r.status==="Sending").length,failed=rs.filter((r:any)=>r.status==="Failed").length,skipped=rs.filter((r:any)=>r.status==="Skipped").length,suppressed=rs.filter((r:any)=>r.status==="Suppressed").length,bounced=bounceIds.size,replies=rs.filter((r:any)=>r.status==="Replied").length,autoResponses=rs.filter((r:any)=>r.status==="Auto Response").length;
  const opens=rs.reduce((n:number,r:any)=>n+Number(r.open_count||0),0),positive=rs.filter((r:any)=>r.status==="Replied"&&r.response_classification==="Positive").length,neutral=rs.filter((r:any)=>r.status==="Replied"&&r.response_classification==="Neutral").length,negative=rs.filter((r:any)=>r.status==="Replied"&&r.response_classification==="Negative").length;
  const unsubscribes=rs.filter((r:any)=>unsubscribedLeadIds.has(String(r.lead_id||""))).length;
  const eligible=Math.max(0,rs.length-suppressed-skipped);
  const pending=ready+queued+sending;
  const retryable=ready+queued;
  const accounted=Math.min(rs.length,sent+failed+skipped+suppressed+pending);
  return {...c,metrics:{imported:0,recipients:rs.length,eligible,pending,ready,queued,sending,retryable,failed,skipped,suppressed,sent,opens,replies,autoResponses,positive,neutral,negative,bounces:bounced,unsubscribes,completion_rate:eligible?Math.min(100,sent/eligible*100):0,completion_time:c.completed_at&&c.started_at?Math.max(0,new Date(c.completed_at).getTime()-new Date(c.started_at).getTime()):null,status_counts:{Ready:ready,Queued:queued,Sending:sending,Sent:sent,Replied:replies,"Auto Response":autoResponses,Failed:failed,Bounced:bounced,Suppressed:suppressed,Skipped:skipped},data_integrity:{accounted,unaccounted:Math.max(0,rs.length-accounted)},pause_reason:pauseReason(c,rs)}};
 });
 const totals=rows.reduce((a:any,r:any)=>{for(const k of Object.keys(r.metrics))if(typeof r.metrics[k]==="number")a[k]=(a[k]||0)+r.metrics[k];return a},{});
 const totalCampaigns=rows.length;
 const pageCount=Math.max(1,Math.ceil(totalCampaigns/pageSize));
 const safePage=Math.min(requestedPage,pageCount);
 const pageRows=rows.slice((safePage-1)*pageSize,safePage*pageSize);
 const visibleUnsubscribedIds=new Set(leads.filter((lead:any)=>lead.current_status==="Unsubscribed").map((lead:any)=>String(lead.id)));
 for(const campaign of pageRows){
  const rs=recipientsByCampaign.get(String(campaign.id))||[];
  campaign.metrics.unsubscribes=rs.filter((recipient:any)=>visibleUnsubscribedIds.has(String(recipient.lead_id||""))).length;
 }
 const {data:replyEvents,error:replyEventsError}=await admin.from("mail_merge_events")
  .select("id,campaign_id,lead_id,sender_account_id,created_at,details")
  .eq("event_type","reply").order("created_at",{ascending:false}).limit(200);
 if(replyEventsError)return campaignQueryFailure("recent_reply_events",replyEventsError);
 const replyCampaignIds=[...new Set((replyEvents||[]).map((event:any)=>String(event.campaign_id||"")).filter(Boolean))];
 const replyLeadIds=[...new Set((replyEvents||[]).map((event:any)=>String(event.lead_id||"")).filter(Boolean))];
 const [{data:replyCampaigns,error:replyCampaignsError},{data:replyLeads,error:replyLeadsError}]=await Promise.all([
  replyCampaignIds.length?admin.from("mail_merge_campaigns").select("id,name,created_by,country,campaign_group").in("id",replyCampaignIds):Promise.resolve({data:[],error:null}),
  replyLeadIds.length?admin.from("master_leads").select("id,email,company").in("id",replyLeadIds):Promise.resolve({data:[],error:null})
 ]);
 if(replyCampaignsError||replyLeadsError)return campaignQueryFailure(replyCampaignsError?"recent_reply_campaigns":"recent_reply_leads",replyCampaignsError||replyLeadsError);
 const replyCampaignMap=new Map((replyCampaigns||[]).map((campaign:any)=>[String(campaign.id),campaign]));
 const replyLeadMap=new Map((replyLeads||[]).map((lead:any)=>[String(lead.id),lead]));
 const recentReplies=(replyEvents||[]).filter((event:any)=>{
  const campaign=replyCampaignMap.get(String(event.campaign_id||""));
  return campaign&&(profile.role!=="member"||campaign.created_by===profile.id);
 }).map((event:any)=>{
  const campaign=replyCampaignMap.get(String(event.campaign_id||""));
  const lead=replyLeadMap.get(String(event.lead_id||""));
  return {id:event.id,campaignId:event.campaign_id,campaignName:campaign?.name||"Unknown campaign",country:campaign?.country||"",campaignGroup:campaign?.campaign_group||"",leadEmail:lead?.email||String(event.details?.from||""),company:lead?.company||"",subject:String(event.details?.subject||""),receivedAt:event.created_at};
 });
 return NextResponse.json({campaigns:pageRows,totals,batches:batches||[],accounts:accounts||[],recentReplies,pagination:{page:safePage,pageSize,totalCampaigns,pageCount},filters:{countries:[...new Set((campaigns||[]).map((c:any)=>c.country).filter(Boolean))],groups:[...new Set((campaigns||[]).map((c:any)=>c.campaign_group).filter(Boolean))]}});
}

export async function POST(request:Request){
 const auth=await requireOutboundUser(request);if("error" in auth)return auth.error;
 const {admin,profile}=auth;const body=await request.json().catch(()=>null);
 const ids=Array.isArray(body?.campaignIds)?[...new Set(body.campaignIds.map(String).filter(Boolean))]:[];
 const requestedDate=typeof body?.activityDate==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(body.activityDate)?body.activityDate:null;
 if(body?.activityDate&&!requestedDate)return NextResponse.json({error:"Report date must be a valid YYYY-MM-DD date."},{status:400});
 if(!ids.length||ids.length>100)return NextResponse.json({error:"Select between 1 and 100 campaigns."},{status:400});
 const {data:campaigns,error:campaignError}=await admin.from("mail_merge_campaigns").select("*").in("id",ids);
 if(campaignError){console.error("[campaign-intelligence] Add action failed: selected_campaigns",campaignError);return NextResponse.json({error:"Unable to load selected campaigns.",query:"selected_campaigns",code:campaignError.code||null,details:campaignError.message||null,hint:campaignError.hint||null},{status:500});}
 if(!campaigns?.length)return NextResponse.json({error:"No selected campaigns were found."},{status:404});
 if(profile.role==="member"&&campaigns.some((c:any)=>c.created_by!==profile.id))return NextResponse.json({error:"You can only add campaigns you created."},{status:403});
 const recipients:any[]=[];
 for(let offset=0;true;offset+=1000){
  const {data:page,error}=await admin.from("mail_merge_campaign_recipients").select("id,campaign_id,lead_id,status,sent_at,open_count,subject,body,sender_account_id,response_classification").in("campaign_id",ids).in("status",["Sent","Replied","Auto Response","Bounced"]).order("campaign_id",{ascending:true}).order("id",{ascending:true}).range(offset,offset+999);
  if(error){console.error("[campaign-intelligence] Add action failed: campaign_recipients",error);return NextResponse.json({error:"Unable to load campaign recipients.",query:"campaign_recipients",code:error.code||null,details:error.message||null},{status:500});}
  recipients.push(...(page||[]));
  if(!page||page.length<1000)break;
 }
 const accountIds=[...new Set(recipients.map((r:any)=>String(r.sender_account_id||"")).filter(Boolean))];
 const accountRows:any[]=[];
 for(let offset=0;offset<accountIds.length;offset+=1000){
  const batch=accountIds.slice(offset,offset+1000);
  const {data:page,error}=await admin.from("outbound_email_accounts").select("id,email,employee_id").in("id",batch);
  if(error){console.error("[campaign-intelligence] Add action failed: sender_accounts",error);return NextResponse.json({error:"Unable to load sender accounts.",query:"sender_accounts",code:error.code||null,details:error.message||null},{status:500});}
  accountRows.push(...(page||[]));
 }
 const accountById=new Map(accountRows.map((a:any)=>[String(a.id),a]));
 for(const recipient of recipients)recipient.outbound_email_accounts=accountById.get(String(recipient.sender_account_id||""))||null; const leadIds=[...new Set(recipients.map((r:any)=>String(r.lead_id||"")).filter(Boolean))];
 const leads:any[]=[];
 // Keep PostgREST URL filters small; large UUID IN lists can exceed proxy/request limits.
 const leadIdBatchSize=20;
 const leadBatches=Array.from({length:Math.ceil(leadIds.length/leadIdBatchSize)},(_,index)=>leadIds.slice(index*leadIdBatchSize,index*leadIdBatchSize+leadIdBatchSize));
 const leadResults=await Promise.all(leadBatches.map((batch)=>admin.from("master_leads").select("id,response_classification,current_status").in("id",batch)));
 for(const result of leadResults){
  if(result.error){const error=result.error;console.error("[campaign-intelligence] Add action failed: master_leads",error);return NextResponse.json({error:"Unable to load lead response classifications.",query:"master_leads",code:error.code||null,details:error.message||null,hint:error.hint||null},{status:500});}
  leads.push(...(result.data||[]));
 }
 const leadById=new Map((leads||[]).map((l:any)=>[String(l.id),l]));
 const {data:profiles,error:profilesError}=await admin.from("outbound_profiles").select("id,full_name");
 if(profilesError){console.error("[campaign-intelligence] Add action failed: outbound_profiles",profilesError);return NextResponse.json({error:"Unable to load employee names.",query:"outbound_profiles",code:profilesError.code||null,details:profilesError.message||null,hint:profilesError.hint||null},{status:500});}
 const names=new Map((profiles||[]).map((p:any)=>[p.id,p.full_name]));
 let added=0,updated=0,noSent=0;
 const recipientsByCampaign=new Map<string,any[]>();
 for(const recipient of recipients){
  const campaignId=String(recipient.campaign_id||"");
  const group=recipientsByCampaign.get(campaignId)||[];
  group.push(recipient);
  recipientsByCampaign.set(campaignId,group);
 }
 for(const campaign of campaigns){
  const campaignRows=recipientsByCampaign.get(String(campaign.id))||[];
  if(!campaignRows.length){noSent++;continue;}
  const byAccount=new Map<string,any[]>();
  const accountOf=(row:any)=>Array.isArray(row.outbound_email_accounts)?row.outbound_email_accounts[0]:row.outbound_email_accounts;
  for(const row of campaignRows){const account=accountOf(row);const key=String(row.sender_account_id||"");if(!account?.email||!key)continue;const list=byAccount.get(key)||[];list.push(row);byAccount.set(key,list);}
  for(const accountRows of byAccount.values()){
   const account=accountOf(accountRows[0]);
   // Preserve separate reporting rows for each distinct sequence/subject/content.
   const sequenceGroups=new Map<string,any[]>();
   for(const recipient of accountRows){
    if(!["Sent","Replied","Auto Response","Bounced"].includes(String(recipient.status)))continue;
    const subject=String(recipient.subject||campaign.subject||"").trim();
    const content=String(recipient.body||campaign.body||"").trim();
    // Subject line is the reporting split; content sequence is entered manually in My Outbound.
    const key=subject;
    const list=sequenceGroups.get(key)||[];
    list.push(recipient);
    sequenceGroups.set(key,list);
   }
   for(const sentRows of sequenceGroups.values()){
    if(!sentRows.length)continue;
    const opens=sentRows.reduce((sum:number,r:any)=>sum+Number(r.open_count||0),0);
    const autoResponses=sentRows.filter((r:any)=>r.status==="Auto Response").length;
    const bounced=sentRows.filter((r:any)=>r.status==="Bounced").length;
    const classified=(classification:string)=>sentRows.filter((r:any)=>r.status==="Replied"&&String(r.response_classification||"")===classification).length;
    const unsubscribes=sentRows.filter((r:any)=>String(leadById.get(String(r.lead_id))?.current_status||"")==="Unsubscribed").length;
    const sentDates=sentRows.map((r:any)=>String(r.sent_at||"").slice(0,10)).filter((d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    const day=requestedDate||sentDates[0]||String(campaign.created_at||new Date().toISOString()).slice(0,10);
    const subject=String(sentRows[0]?.subject||campaign.subject||"").trim();
    const content=String(sentRows[0]?.body||campaign.body||"").trim();
    const stage=String(campaign.campaign_group||"").trim();
    const row={activity_date:day,employee_id:account.employee_id||campaign.created_by,email_account_id:accountRows[0].sender_account_id,employee_name:String(names.get(account.employee_id)||profile.full_name||""),email_account_text:account.email,prospect_email:account.email,company:campaign.name,region:campaign.country,lead_source:"Mail Merge",campaign:campaign.campaign_group||campaign.name,stage,subject,content,outreach_volume:sentRows.length,open_count:opens,open_rate:sentRows.length?opens/sentRows.length*100:0,positive_replies:classified("Positive"),neutral_replies:classified("Neutral"),negative_replies:classified("Negative"),unsubscribes,bounced,auto_responses:autoResponses,clicks:0,bounce_rate:sentRows.length?bounced/sentRows.length*100:0,qualified_leads:0,follow_ups:0,freshness:"fresh",response_note:"",channel:"cold_email"};
    const {data:existing,error:existingError}=await admin.from("outbound_activities").select("id").eq("channel","cold_email").eq("email_account_id",accountRows[0].sender_account_id).eq("activity_date",day).eq("company",campaign.name).eq("region",campaign.country||"").eq("stage",stage).eq("subject",subject).limit(1);
    if(existingError){console.error("[campaign-intelligence] Existing outbound lookup failed",existingError);return NextResponse.json({error:"Unable to check existing My Outbound rows.",query:"existing_outbound_activity",code:existingError.code||null,details:existingError.message||null},{status:500});}
    if(existing?.length){
     const {error:updateError}=await admin.from("outbound_activities").update(row).eq("id",existing[0].id);
     if(updateError){console.error("[campaign-intelligence] Update outbound row failed",updateError);return NextResponse.json({error:"Unable to update My Outbound row.",query:"update_outbound_activity",code:updateError.code||null,details:updateError.message||null},{status:500});}
     updated++;
    }else{
     const {error:insertError}=await admin.from("outbound_activities").insert(row);
     if(insertError){console.error("[campaign-intelligence] Insert outbound row failed",insertError);return NextResponse.json({error:"Unable to create My Outbound row.",query:"insert_outbound_activity",code:insertError.code||null,details:insertError.message||null},{status:500});}
     added++;
    }
   }
  }
 }
 await admin.from("mail_merge_audit_log").insert({actor_id:profile.id,action:"campaigns_added_to_my_outbound",entity_type:"campaign",after_value:{campaign_ids:ids,added,updated,no_sent:noSent}});
 return NextResponse.json({added,updated,noSent,message:"Added "+added+" account report row(s) and refreshed "+updated+" existing row(s) with the latest replies, automatic responses, response classifications, and bounces. "+noSent+" selected campaign(s) had no sent or responded emails."});
}
