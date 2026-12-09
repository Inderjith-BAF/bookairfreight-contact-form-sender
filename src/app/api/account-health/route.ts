import { NextResponse } from "next/server";
import { requireOutboundUser } from "@/lib/outbound-auth";
export const runtime="nodejs"; export const dynamic="force-dynamic";
export async function GET(request:Request){const auth=await requireOutboundUser(request);if("error" in auth)return auth.error;const {admin,profile}=auth;
const {data:accounts,error:aErr}=await (profile.role==="member"
 ? admin.from("outbound_email_accounts").select("id,email,provider,active,connection_status,connection_error,last_verified_at,health_status,daily_send_limit,hourly_send_limit,total_sent,refresh_token_encrypted").eq("employee_id",profile.id).order("email")
 : admin.from("outbound_email_accounts").select("id,email,provider,active,connection_status,connection_error,last_verified_at,health_status,daily_send_limit,hourly_send_limit,total_sent,refresh_token_encrypted").order("email"));
if(aErr)return NextResponse.json({error:aErr.message},{status:500});
const now=Date.now(),day=now-86400000,week=now-7*86400000,weekIso=new Date(week).toISOString(),snapshotIso=new Date(now).toISOString();
let rows:any[];
try{
 rows=await Promise.all((accounts||[]).map(async(a:any)=>{
  const ev:any[]=[];const pageSize=1000;
  // Scope by mailbox and the actual seven-day health window. The former global
  // 5,000-event cap silently omitted recent activity for busy multi-account teams.
  for(let offset=0;;offset+=pageSize){
   const {data:page,error}=await admin.from("mail_merge_events")
    .select("id,campaign_recipient_id,sender_account_id,event_type,created_at,details")
    .eq("sender_account_id",a.id).gte("created_at",weekIso).lte("created_at",snapshotIso)
    .order("created_at",{ascending:false}).range(offset,offset+pageSize-1);
   if(error)throw new Error(error.message);
   ev.push(...(page||[]));
   if(!page||page.length<pageSize)break;
  }
  const recent=ev.filter((e:any)=>new Date(e.created_at).getTime()>=day);
  // One recipient can produce several lifecycle events (attempt, provider
  // acceptance, final sent). Count unique recipient IDs for delivery totals so
  // the health report does not inflate volume by counting the same send twice.
  const uniqueCount=(arr:any[],types:string[])=>new Set(
   arr.filter(e=>types.includes(e.event_type))
    .map(e=>String(e.campaign_recipient_id||e.id))
  ).size;
  const count=(arr:any[],types:string[])=>arr.filter(e=>types.includes(e.event_type)).length;
  const attempted=uniqueCount(ev,["sent","send_attempt","provider_accepted","send_failed","failed","error"]);
  const accepted=uniqueCount(ev,["provider_accepted","sent"]);
  const failures=uniqueCount(ev,["send_failed","failed","error"]);
  const hard=uniqueCount(ev,["bounce_hard","bounce"]),soft=uniqueCount(ev,["bounce_soft"]);
  const opens=count(ev,["open"]),replies=uniqueCount(ev,["reply"]),unsub=uniqueCount(ev,["unsubscribe"]);
  const authOk = a.connection_status === "Connected" && Boolean(a.refresh_token_encrypted);
  let health = a.health_status || "Healthy";
  if (a.active === false || a.health_status === "Paused" || !authOk) health = "Paused";
  else if (failures >= 5 || hard >= 3) health = "Watch";
  // Never serialize OAuth credentials from the service-role query to the browser.
  return {
   id:a.id,email:a.email,provider:a.provider,active:a.active,connection_status:a.connection_status,
   connection_error:a.connection_error,last_verified_at:a.last_verified_at,
   daily_send_limit:a.daily_send_limit,hourly_send_limit:a.hourly_send_limit,total_sent:a.total_sent,
   metrics:{attempted,accepted,failures,hard_bounces:hard,soft_bounces:soft,opens,replies,unsubscribes:unsub,auth_ok:authOk,recent_events:recent.length,weekly_events:ev.length},
   health_status:health
  };
 }));
}catch(error){
 return NextResponse.json({error:error instanceof Error?error.message:"Unable to calculate account health."},{status:500});
}
return NextResponse.json({accounts:rows,generated_at:new Date().toISOString()});}
