"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import { BlueprintNav } from "@/components/blueprint-nav";
import { AnimatedNumber } from "@/components/animated-number";
import { Bold, CheckCircle2, ChevronLeft, ChevronRight, Italic, List, ListOrdered, Palette, Plus, RefreshCw, Send, ShieldCheck, Underline, Upload } from "lucide-react";

type Account={id:string;email:string;health_status:string;daily_send_limit:number;hourly_send_limit:number;total_sent:number;employee_id?:string;provider?:string|null;connection_status?:string;connection_error?:string|null;last_verified_at?:string|null};
type Lead={id:string;email:string;company_name:string;first_name:string;last_name:string;country:string;current_status:string;suppression_reason:string|null;senderAccountId?:string};
type Campaign={id:string;name:string;country:string;campaign_group:string;subject:string;body:string;status:string};
type Block={batchId:string;accountId:string;leadIds:string[];subject:string;body:string};

const groups=["Fresh Outreach","Follow-up 1","Follow-up 2","Follow-up 3","Custom"];
const blockedStatuses=["Bounced","Unsubscribed","Suppressed","Positive","Neutral","Negative","Needs Review"];

function templatePreview(text:string,lead?:Lead){
 if(!lead)return text;
 return text.replace(/{{\s*first[_ ]?name\s*}}/gi,lead.first_name||"").replace(/{{\s*last[_ ]?name\s*}}/gi,lead.last_name||"").replace(/{{\s*company(?:[_ ]?name)?\s*}}/gi,lead.company_name||"").replace(/{{\s*email\s*}}/gi,lead.email||"").replace(/{{\s*country\s*}}/gi,lead.country||"");
}
function RichEmailEditor({value,onChange,placeholder}:{value:string;onChange:(value:string)=>void;placeholder:string}){
 const ref=useRef<HTMLDivElement|null>(null);
 const savedRange=useRef<Range|null>(null);
 const [focused,setFocused]=useState(false);
 useEffect(()=>{if(ref.current&&!focused&&ref.current.innerHTML!==value)ref.current.innerHTML=value||""},[value,focused]);
 const saveSelection=()=>{const selection=window.getSelection();if(!selection||!ref.current||selection.rangeCount===0)return;const range=selection.getRangeAt(0);if(ref.current.contains(range.commonAncestorContainer))savedRange.current=range.cloneRange()};
 const command=(name:string,arg?:string)=>{ref.current?.focus();if(savedRange.current){const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(savedRange.current)}try{if(name==="foreColor")document.execCommand("styleWithCSS",false,"false");document.execCommand(name,false,arg)}catch{}if(ref.current){saveSelection();onChange(ref.current.innerHTML)}};
 const insertToken=(token:string)=>{if(!token||!ref.current)return;ref.current.focus();const selection=window.getSelection();if(selection){selection.removeAllRanges();if(savedRange.current&&ref.current.contains(savedRange.current.commonAncestorContainer)){selection.addRange(savedRange.current)}else{const range=document.createRange();range.selectNodeContents(ref.current);range.collapse(false);selection.addRange(range)}const range=selection.getRangeAt(0);range.deleteContents();const node=document.createTextNode(token);range.insertNode(node);range.setStartAfter(node);range.collapse(true);selection.removeAllRanges();selection.addRange(range);savedRange.current=range.cloneRange()}onChange(ref.current.innerHTML)};
 const colors=["#111827","#4d5cff","#0f766e","#dc2626","#d97706","#7c3aed"];
 const tokens=[["{{first_name}}","First name"],["{{last_name}}","Last name"],["{{company_name}}","Company"],["{{email}}","Email"],["{{country}}","Country"]];
 return <div className="overflow-hidden rounded-xl border border-blue-100 bg-white">
  <div className="flex flex-wrap items-center gap-1 border-b border-blue-100 bg-slate-50 p-2">
   <button type="button" title="Bold" onMouseDown={e=>{saveSelection();e.preventDefault()}} onClick={()=>command("bold")} className="rounded-lg p-2 hover:bg-white"><Bold size={15}/></button>
   <button type="button" title="Italic" onMouseDown={e=>{saveSelection();e.preventDefault()}} onClick={()=>command("italic")} className="rounded-lg p-2 hover:bg-white"><Italic size={15}/></button>
   <button type="button" title="Underline" onMouseDown={e=>{saveSelection();e.preventDefault()}} onClick={()=>command("underline")} className="rounded-lg p-2 hover:bg-white"><Underline size={15}/></button>
   <span className="mx-1 h-5 w-px bg-blue-200"/>
   <button type="button" title="Bulleted list" onMouseDown={e=>{saveSelection();e.preventDefault()}} onClick={()=>command("insertUnorderedList")} className="rounded-lg p-2 hover:bg-white"><List size={15}/></button>
   <button type="button" title="Numbered list" onMouseDown={e=>{saveSelection();e.preventDefault()}} onClick={()=>command("insertOrderedList")} className="rounded-lg p-2 hover:bg-white"><ListOrdered size={15}/></button>
   <span className="mx-1 h-5 w-px bg-blue-200"/>
   <span className="inline-flex items-center gap-1 rounded-lg px-1" title="Text colour"><Palette size={14} className="text-slate-500"/>{colors.map(color=><button key={color} type="button" aria-label={"Text colour "+color} onMouseDown={e=>{saveSelection();e.preventDefault()}} onClick={()=>command("foreColor",color)} className="h-4 w-4 rounded-full border border-white shadow" style={{backgroundColor:color}}/>)}</span>
   <select aria-label="Insert personalization field" title="Insert personalization field" defaultValue="" onMouseDown={saveSelection} onChange={e=>{insertToken(e.target.value);e.target.value=""}} className="max-w-40 rounded-lg border border-blue-100 bg-white px-2 py-2 text-xs font-semibold text-slate-700">
    <option value="" disabled>Personalize…</option>
    {tokens.map(([token,label])=><option key={token} value={token}>{label}</option>)}
   </select>
   <button type="button" title="Clear formatting" onMouseDown={e=>{saveSelection();e.preventDefault()}} onClick={()=>command("removeFormat")} className="ml-auto rounded-lg px-2 py-1 text-[10px] font-bold text-slate-500 hover:bg-white">Clear</button>
  </div>
  <div ref={ref} contentEditable suppressContentEditableWarning onFocus={()=>setFocused(true)} onMouseUp={saveSelection} onKeyUp={saveSelection} onBlur={()=>{saveSelection();setFocused(false)}} onInput={()=>{saveSelection();if(ref.current)onChange(ref.current.innerHTML)}} data-placeholder={placeholder} className="min-h-44 w-full p-4 text-sm leading-6 outline-none" />
  <div className="border-t border-blue-50 px-3 py-2 text-[10px] text-slate-400">Formatting: bold · italic · underline · bullets · numbering · text colour. Use Personalize to insert first name, last name, company, email, or country at the cursor.</div>
 </div>;
}

export default function MailMergePage(){
 const supabase=useMemo(()=>getSupabaseBrowser(),[]);
 const [token,setToken]=useState("");
 const [authLoading,setAuthLoading]=useState(true);
 const [authEmail,setAuthEmail]=useState("");
 const [authPassword,setAuthPassword]=useState("");
 const [stage,setStage]=useState(1);
 const [accounts,setAccounts]=useState<Account[]>([]);
 const [campaigns,setCampaigns]=useState<Campaign[]>([]);
 const [leads,setLeads]=useState<Lead[]>([]);
 const [selected,setSelected]=useState<string[]>([]);
 const [selectedAccounts,setSelectedAccounts]=useState<string[]>([]);
 const [volumes,setVolumes]=useState<Record<string,number>>({});
 const [campaignId,setCampaignId]=useState("");
 const [followupSource,setFollowupSource]=useState("");
 const [followupSubjects,setFollowupSubjects]=useState<Record<string,string>>({});
 const [sourceMode,setSourceMode]=useState<"fresh"|"followup">("fresh");
 const [blocks,setBlocks]=useState<Block[]>([]);
 const [savedBlocks,setSavedBlocks]=useState(false);
 const [busy,setBusy]=useState(false);
 const [msg,setMsg]=useState("");
 const [err,setErr]=useState("");
 const [q,setQ]=useState("");
 const [freshFilters,setFreshFilters]=useState({country:"",status:"",industry:"",emailType:"",leadSource:"",ecommerce:"",dateFrom:"",dateTo:""});
 const [requestedQuantity,setRequestedQuantity]=useState<number|null>(null);
 const [freshPage,setFreshPage]=useState(1);
 const [freshTotal,setFreshTotal]=useState(0);
 const [freshLoading,setFreshLoading]=useState(false);
 const freshRequestId=useRef(0);
 const [uploading,setUploading]=useState(false);
 const [paste,setPaste]=useState("");
 const [leadSource,setLeadSource]=useState("");
 const [form,setForm]=useState({name:"",country:"USA",campaign_group:"Fresh Outreach"});
 const [addAccountOpen,setAddAccountOpen]=useState(false);
 const [connectionBusy,setConnectionBusy]=useState<"google"|"microsoft"|null>(null);
 const [resumeLoaded,setResumeLoaded]=useState(false);
 const [notifications,setNotifications]=useState<Array<{id:string;title:string;message:string;created_at:string;account_id?:string|null}>>([]);

 const api=useCallback(async(path:string,options?:RequestInit)=>{
  const r=await fetch(path,{...options,cache:options?.cache??"no-store",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",...(options?.headers||{})}});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){const error=new Error(d.error||"Request failed") as Error & {next_send_at?:string|null};error.next_send_at=d.next_send_at||null;throw error;}
  return d;
 },[token]);

 const loadNotifications=useCallback(async()=>{
  if(!token)return;
  try{const d=await api("/api/mail-merge/notifications");setNotifications(d.notifications||[])}catch{}
 },[api,token]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  if(!token)return;
  try{
   const d=await api("/api/mail-merge",{signal});
   if(signal?.aborted)return;
   setCampaigns(d.campaigns||[]);
   setAccounts(d.accounts||[]);
   setSelectedAccounts(prev=>prev);
  }catch(error){
   if(!signal?.aborted){setCampaigns([]);setAccounts([]);}
   throw error;
  }
 },[api,token]);

 const loadFreshLeads=useCallback(async(countryOverride?:string,pageOverride=1)=>{
  const requestId=++freshRequestId.current;
  setFreshLoading(true);
  setErr("");
  try{
   const params=new URLSearchParams({freshOnly:"1",page:String(pageOverride),pageSize:"100"});
   const effectiveCountry=freshFilters.country==="all"?"":(freshFilters.country||countryOverride||form.country);
   if(effectiveCountry)params.set("country",effectiveCountry);
   if(freshFilters.status)params.set("status",freshFilters.status);
   if(q.trim())params.set("q",q.trim());
   if(freshFilters.industry.trim())params.set("industry",freshFilters.industry.trim());
   if(freshFilters.emailType)params.set("emailType",freshFilters.emailType);
   if(freshFilters.leadSource.trim())params.set("leadSourceFilter",freshFilters.leadSource.trim());
   if(freshFilters.ecommerce.trim())params.set("ecommerce",freshFilters.ecommerce.trim());
   if(freshFilters.dateFrom)params.set("dateFrom",freshFilters.dateFrom);
   if(freshFilters.dateTo)params.set("dateTo",freshFilters.dateTo);
   const d=await api("/api/leads?"+params.toString());
   if(requestId!==freshRequestId.current)return [];
   const eligible=(d.leads||[]) as Lead[];
   setLeads(eligible);
   setFreshPage(Number(d.page||pageOverride));
   setFreshTotal(Number(d.total||0));
   setMsg("Loaded "+eligible.length+" eligible leads on this page · "+Number(d.total||0).toLocaleString()+" match the current filters.");
   return eligible;
  }catch(error){
   if(requestId===freshRequestId.current)setErr(error instanceof Error?error.message:"Could not load fresh leads.");
   return [];
  }finally{
   if(requestId===freshRequestId.current)setFreshLoading(false);
  }
 },[api,form.country,freshFilters,q]);

 const loadFollowup=useCallback(async(id:string)=>{
  if(!id)return;
  if(!selectedAccounts.length){setErr("Select at least one sending account in Step 1 first.");setLeads([]);return;}
  const d=await api("/api/mail-merge?id="+encodeURIComponent(id));
  const selectedAccountSet=new Set(selectedAccounts);
  // Start from eligible recipients in the chosen source campaign, then retain only
  // accounts selected in Step 1 that actually have at least one eligible recipient.
  const sourceRecipients=(d.recipients||[]).filter((r:any)=>r.master_leads&&r.sender_account_id&&selectedAccountSet.has(r.sender_account_id));
  const subjects:Record<string,string>={};
  const rows:Lead[]=[];
  const excludedByStatus:Record<string,number>={};
  for(const r of sourceRecipients){
   const lead=r.master_leads as Lead|undefined;
   if(!lead?.id)continue;
   if(lead.suppression_reason||blockedStatuses.includes(String(lead.current_status||""))){
    const status=String(lead.current_status||"Unknown");
    excludedByStatus[status]=(excludedByStatus[status]||0)+1;
    continue;
   }
   const previousSubject=typeof r.subject==="string"?r.subject:"";
   subjects[lead.id]=previousSubject.trim()||(typeof d.campaign?.subject==="string"?d.campaign.subject:"");
   rows.push({...lead,senderAccountId:r.sender_account_id});
  }
  const uniqueEligible=[...new Map(rows.map(lead=>[lead.id,lead])).values()];
  const accountsWithEligibleLeads=[...new Set(uniqueEligible.map(lead=>lead.senderAccountId).filter((id):id is string=>Boolean(id)))];
  const excluded=selectedAccounts.filter(id=>!accountsWithEligibleLeads.includes(id));
  setSelectedAccounts(accountsWithEligibleLeads);
  setFollowupSubjects(subjects);
  setLeads(uniqueEligible);
  setSelected(uniqueEligible.map(lead=>lead.id));
  setVolumes(current=>Object.fromEntries(accountsWithEligibleLeads.map(id=>[id,Math.min(Number(current[id]||10),uniqueEligible.filter(lead=>lead.senderAccountId===id).length)])));
  const statusParts=Object.entries(excludedByStatus).map(([status,count])=>count+" "+status);
  const statusMessage=" Removed "+Object.values(excludedByStatus).reduce((sum,count)=>sum+count,0)+" ineligible recipients by status: "+(statusParts.join(", ")||"none")+".";
  if(excluded.length){
   const names=excluded.map(id=>accounts.find(a=>a.id===id)?.email||id);
   setMsg("Follow-up accounts matched: "+accountsWithEligibleLeads.length+". Excluded accounts with no eligible leads in this campaign: "+names.join(", ")+". Loaded "+uniqueEligible.length+" eligible leads."+statusMessage);
  }else{
   setMsg("Loaded "+uniqueEligible.length+" eligible follow-up leads across "+accountsWithEligibleLeads.length+" selected sending accounts."+statusMessage);
  }
 },[api,selectedAccounts,accounts]);

 useEffect(()=>{let mounted=true;(async()=>{const {data}=await supabase.auth.getSession();if(!mounted)return;setToken(data.session?.access_token||"");setAuthLoading(false)})();const {data}=supabase.auth.onAuthStateChange((_event,session)=>{setToken(session?.access_token||"");setAuthLoading(false)});const p=new URLSearchParams(window.location.search);if(p.get("connection")==="success"){setMsg((p.get("email")||"Mailbox")+" connected successfully. It is now available for outreach.");window.history.replaceState({},document.title,window.location.pathname)}return()=>{mounted=false;data.subscription.unsubscribe()}},[supabase]);
 useEffect(()=>{
  if(!token)return;
  const controller=new AbortController();
  load(controller.signal).catch(e=>{if(e instanceof Error&&e.name!=="AbortError")setErr(e.message)});
  return()=>controller.abort();
 },[token,load]);
 useEffect(()=>{if(!token)return;loadNotifications();const timer=window.setInterval(loadNotifications,30000);return()=>window.clearInterval(timer)},[token,loadNotifications]);
 // resumeCampaign is intentionally excluded because it is a function declaration recreated on render; token/resumeLoaded are the actual triggers.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{if(!token||resumeLoaded)return;const id=new URLSearchParams(window.location.search).get("campaignId");if(id){setResumeLoaded(true);resumeCampaign(id).catch(e=>setErr(e.message))}else setResumeLoaded(true)},[token,resumeLoaded]);

 async function resumeCampaign(id:string){
  setBusy(true);setErr("");
  try{
   const d=await api("/api/mail-merge?id="+encodeURIComponent(id));
   const campaign=d.campaign;
   const recipients=(d.recipients||[]).filter((r:any)=>r.master_leads);
   const uniqueLeads=new Map<string,Lead>();
   for(const r of recipients)uniqueLeads.set(r.master_leads.id,r.master_leads);
   const rows=[...uniqueLeads.values()].filter((x:Lead)=>!x.suppression_reason&&!blockedStatuses.includes(x.current_status));
   const byBatch=new Map<string,any[]>();
   for(const r of recipients){const key=r.batch_id||("legacy-"+r.sender_account_id);const list=byBatch.get(key)||[];list.push(r);byBatch.set(key,list)}
   const resumedBlocks:Block[]=[];
   for(const [batchId,rs] of byBatch){const first=rs[0];resumedBlocks.push({batchId,accountId:first.sender_account_id,leadIds:rs.map((r:any)=>r.lead_id),subject:String(first.subject||campaign.subject||""),body:String(first.body||campaign.body||"")})}
   const accountIds=[...new Set(resumedBlocks.map(b=>b.accountId))];
   const volumeMap:Record<string,number>={}; for(const b of resumedBlocks)volumeMap[b.accountId]=(volumeMap[b.accountId]||0)+b.leadIds.length;
   setCampaignId(campaign.id);setCampaigns(xs=>[campaign,...xs.filter(x=>x.id!==campaign.id)]);
   setForm({name:campaign.name||"",country:campaign.country||"USA",campaign_group:campaign.campaign_group||"Fresh Outreach"});
   setLeads(rows);setSelected(rows.map(x=>x.id));setSelectedAccounts(accountIds);setVolumes(volumeMap);setBlocks(resumedBlocks);setSavedBlocks(recipients.length>0);
   setStage(resumedBlocks.length?3:2);
   if(recipients.length){setMsg("Resumed saved campaign · "+recipients.length+" recipients loaded.");}else{setMsg("Saved campaign opened. Loading eligible leads from Master Lead Sheet…");await loadFreshLeads(campaign.country||"USA");}
  }catch(e){setErr(e instanceof Error?e.message:"Could not resume campaign.")}finally{setBusy(false)}
 }
 async function signIn(){setErr("");const {data,error}=await supabase.auth.signInWithPassword({email:authEmail,password:authPassword});if(error){setErr(error.message);return}setToken(data.session?.access_token||"")}
 const activeAccountIds=sourceMode==="followup"
  ?selectedAccounts.filter(id=>leads.some(lead=>lead.senderAccountId===id))
  :selectedAccounts;
 const accountVolume=(id:string)=>Math.min(100,Math.max(1,Number(volumes[id]||10)));
 const followupAvailableByAccount=useMemo(()=>{
  const counts:Record<string,number>={};
  for(const lead of leads){if(lead.senderAccountId)counts[lead.senderAccountId]=(counts[lead.senderAccountId]||0)+1;}
  return counts;
 },[leads]);
 // Follow-ups can only use recipients that actually belonged to selected accounts in the source campaign.
 // Do not require a full allocation from an account with fewer eligible source recipients.
 const allocationRequired=activeAccountIds.reduce((n,id)=>n+(sourceMode==="followup"?Math.min(accountVolume(id),followupAvailableByAccount[id]||0):accountVolume(id)),0);
 const required=requestedQuantity===null?allocationRequired:Math.min(allocationRequired,Math.max(1,requestedQuantity));
 const remaining=required-selected.length;
 const selectedByAccount=useMemo(()=>{
  let cursor=0;
  return activeAccountIds.map(id=>{
   const count=Math.min(100,Math.max(1,Number(volumes[id]||10)));
   if(sourceMode==="followup"){
    const available=leads.filter(lead=>lead.senderAccountId===id).map(lead=>lead.id);
    const allowed=available.slice(0,Math.min(count,available.length));
    const ids=selected.filter(leadId=>allowed.includes(leadId));
    return {accountId:id,leadIds:ids};
   }
   const ids=selected.slice(cursor,cursor+count);cursor+=ids.length;
   return {accountId:id,leadIds:ids};
  });
 },[selected,activeAccountIds,volumes,sourceMode,leads]);

 function toggleAccount(id:string){
  const account=accounts.find(a=>a.id===id);
  if(account?.connection_status!=="Connected"){setErr("Connect this mailbox before selecting it for outreach.");return;}
  setSelectedAccounts(prev=>{
   if(prev.includes(id))return prev.filter(x=>x!==id);
   return [...prev,id];
  });
 }
 function setVolume(id:string,value:number){
  setVolumes(v=>({...v,[id]:Math.min(100,Math.max(1,Number.isFinite(value)?value:1))}));
 }
 async function connectProvider(provider:"google"|"microsoft"){
  setConnectionBusy(provider);setErr("");setMsg("");
  try{
   const d=await api("/api/mail-merge/oauth/start",{method:"POST",body:JSON.stringify({provider})});
   window.location.href=d.url;
  }catch(e){setErr(e instanceof Error?e.message:"Could not start mailbox connection.");setConnectionBusy(null)}
 }
 async function createDraft(){
  setBusy(true);setErr("");setMsg("");
  try{
   if(!form.name.trim())throw new Error("Campaign name is required.");
   if(!form.country.trim())throw new Error("Country is required.");
   if(!selectedAccounts.length)throw new Error("Select at least one email account.");
   const d=await api("/api/mail-merge",{method:"POST",body:JSON.stringify(form)});
   setCampaignId(d.campaign.id);
   setCampaigns(x=>[d.campaign,...x.filter(c=>c.id!==d.campaign.id)]);
   await loadFreshLeads();
   setStage(2);
  }catch(e){setErr(e instanceof Error?e.message:"Could not create campaign draft.")}finally{setBusy(false)}
 }
 async function importLeadGrid(grid:unknown[][],sourceName:string){
  setUploading(true);setErr("");setMsg("");
  try{
   if(!leadSource.trim())throw new Error("Enter the internal sheet name or lead source before importing.");
   if(grid.length<2)throw new Error("Paste a header row followed by at least one lead row.");
   const headers=(grid[0]||[]).map(v=>String(v??"").trim());
   const rows=grid.slice(1).filter(r=>(r as unknown[]).some(v=>String(v??"").trim())).map(r=>Object.fromEntries(headers.map((h,i)=>[h,String((r as unknown[])[i]??"")])));
   if(!rows.length)throw new Error("No lead rows were found.");
   const d=await api("/api/leads",{method:"POST",body:JSON.stringify({rows,fileName:sourceName,leadSource:leadSource.trim()})});
   const resolved=(d.resolved_leads||d.added_leads||[]) as Lead[];
   const eligible=resolved.filter((x:Lead)=>!x.suppression_reason&&!blockedStatuses.includes(x.current_status));
   setLeads(eligible);
   if(sourceMode==="fresh"&&eligible.length){
    const chosen=eligible.slice(0,required).map((x:Lead)=>x.id);
    setSelected(chosen);
    setMsg(`Lead import complete · ${d.added_count||0} added · ${d.skipped_existing||0} existing/skipped. ${chosen.length} of ${required} leads selected.`);
   } else {
    setMsg(`Lead import complete · ${d.added_count||0} added · ${d.skipped_existing||0} existing/skipped.`);
   }
   setPaste("");
  }catch(e){setErr(e instanceof Error?e.message:"Lead import failed.")}finally{setUploading(false)}
 }
 async function uploadLeads(file:File){
  const XLSX=await import("xlsx");
  const buffer=await file.arrayBuffer();
  const wb=XLSX.read(buffer,{type:"array"});
  const grid=XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]],{header:1,defval:""});
  await importLeadGrid(grid,file.name);
 }
 async function pasteLeads(){
  if(!paste.trim())return;
  const XLSX=await import("xlsx");
  const wb=XLSX.read(paste,{type:"string"});
  const grid=XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]],{header:1,defval:""});
  await importLeadGrid(grid,"Clipboard paste");
 }
 async function saveMessageBlocks(){
  if(!campaignId)return;
  if(blocks.some(b=>!b.subject.trim()||!b.body.trim()))throw new Error("Every message block needs a subject and content.");
  setBusy(true);setErr("");setMsg("");
  try{
   if(blocks[0])await api("/api/mail-merge",{method:"PATCH",body:JSON.stringify({id:campaignId,subject:blocks[0].subject,body:blocks[0].body})});
   for(const b of blocks){
    if(b.leadIds.length)await api("/api/mail-merge/recipients",{method:"POST",body:JSON.stringify({campaignId,leadIds:b.leadIds,senderAccountId:b.accountId,batchId:b.batchId,subjectOverride:b.subject,bodyOverride:b.body})});
   }
   setSavedBlocks(true);
   setMsg("Campaign messages and recipient batches saved.");
   setStage(4);
   await load();
  }catch(e){setErr(e instanceof Error?e.message:"Could not save campaign messages.")}finally{setBusy(false)}
 }
 async function queue(){
  setBusy(true);setErr("");try{const d=await api("/api/mail-merge/queue",{method:"POST",body:JSON.stringify({campaignId})});const r=d.reasons||{};setMsg(d.message+(d.queued===0?" · Connection blocked: "+(r.disconnected||0)+"; cap blocked: "+(r.daily_hourly_cap||0)+"; truly suppressed: "+(r.eligible_blocked||0)+"; campaign-ineligible: "+(r.campaign_ineligible||0)+"; missing lead record: "+(r.lead_record_missing||0)+".":" Browser can be closed after dispatch; the backend account dispatcher owns delivery."));await load()}catch(e){setErr(e instanceof Error?e.message:"Queue failed")}finally{setBusy(false)}
 }
 async function syncReplies(){setBusy(true);setErr("");try{const d=await api("/api/mail-merge/sync-replies",{method:"POST"});setMsg(d.message);await load()}catch(e){setErr(e instanceof Error?e.message:"Reply sync failed")}finally{setBusy(false)}}
 async function send(){await queue()}
 async function addFilteredToCampaign(){
  if(sourceMode!=="fresh"||!freshTotal||busy||freshLoading)return;
  const quantity=Math.min(required,freshTotal);
  if(quantity<1){setErr("No eligible filtered leads are available to add.");return;}
  setBusy(true);setFreshLoading(true);setErr("");setMsg("Loading "+quantity.toLocaleString()+" filtered leads from the Master Lead Sheet…");
  try{
   const params=new URLSearchParams({freshOnly:"1",page:"1",pageSize:"1000"});
   const effectiveCountry=freshFilters.country==="all"?"":(freshFilters.country||form.country);
   if(effectiveCountry)params.set("country",effectiveCountry);
   if(freshFilters.status)params.set("status",freshFilters.status);
   if(q.trim())params.set("q",q.trim());
   if(freshFilters.industry.trim())params.set("industry",freshFilters.industry.trim());
   if(freshFilters.emailType)params.set("emailType",freshFilters.emailType);
   if(freshFilters.leadSource.trim())params.set("leadSourceFilter",freshFilters.leadSource.trim());
   if(freshFilters.ecommerce.trim())params.set("ecommerce",freshFilters.ecommerce.trim());
   if(freshFilters.dateFrom)params.set("dateFrom",freshFilters.dateFrom);
   if(freshFilters.dateTo)params.set("dateTo",freshFilters.dateTo);
   const matching:Lead[]=[];
   for(let pageNumber=1;matching.length<quantity;pageNumber++){
    params.set("page",String(pageNumber));
    const data=await api("/api/leads?"+params.toString());
    const batch=(data.leads||[]) as Lead[];
    matching.push(...batch);
    if(batch.length<1000||matching.length>=Number(data.total||0))break;
   }
   const chosen=matching.slice(0,quantity);
   if(chosen.length<quantity)throw new Error("Only "+chosen.length+" eligible leads could be loaded for the current filters. Refresh the results and try again.");
   const nextSelected=chosen.map(lead=>lead.id);
   const nextBlocks:Block[]=[];
   let cursor=0;
   for(const accountId of activeAccountIds){
    const count=Math.min(100,Math.max(1,Number(volumes[accountId]||10)));
    const ids=nextSelected.slice(cursor,cursor+count);cursor+=ids.length;
    for(let i=0;i<ids.length;i+=10)nextBlocks.push({batchId:crypto.randomUUID(),accountId,leadIds:ids.slice(i,i+10),subject:"",body:""});
   }
   if(cursor<quantity)throw new Error("The selected mailbox allocations do not cover the requested campaign quantity. Adjust Step 1 allocations.");
   setLeads(chosen);setSelected(nextSelected);setBlocks(nextBlocks);setErr("");setMsg("Added "+chosen.length.toLocaleString()+" filtered leads to the campaign. Review your message blocks next.");setStage(3);
  }catch(error){setErr(error instanceof Error?error.message:"Could not add filtered leads to campaign.");setMsg("")}
  finally{setBusy(false);setFreshLoading(false)}
 }
 function nextFromStage2(){
  if(selected.length<required){setErr(`Select/upload at least ${required} eligible leads for the selected account volume. You currently have ${selected.length}.`);return}
  const alloc=selectedByAccount;
  const nextBlocks:Block[]=[];
  for(const a of alloc){
   if(sourceMode==="followup"){
    const bySubject=new Map<string,string[]>();
    for(const leadId of a.leadIds){
     const subject=followupSubjects[leadId]||campaigns.find(c=>c.id===followupSource)?.subject||"";
     const ids=bySubject.get(subject)||[];
     ids.push(leadId);
     bySubject.set(subject,ids);
    }
    for(const [subject,ids] of bySubject){
     for(let i=0;i<ids.length;i+=10){
      nextBlocks.push({batchId:crypto.randomUUID(),accountId:a.accountId,leadIds:ids.slice(i,i+10),subject,body:""});
     }
    }
   }else{
    for(let i=0;i<a.leadIds.length;i+=10){
     nextBlocks.push({batchId:crypto.randomUUID(),accountId:a.accountId,leadIds:a.leadIds.slice(i,i+10),subject:"",body:""});
    }
   }
  }
  if(!nextBlocks.length){
   setErr(sourceMode==="followup"
    ?"No message blocks could be created. The selected leads are not matched to the selected sending accounts. Go Back, refresh the previous campaign, and confirm the Step 1 accounts were used by that campaign."
    :"No message blocks could be created. Select eligible leads and try again.");
   return;
  }
  setBlocks(nextBlocks);
  setErr("");setStage(3);
 }
 const active=campaigns.find(c=>c.id===campaignId);
 const accountName=(id:string)=>accounts.find(a=>a.id===id)?.email||"Unknown account";
 const displayedLeads=sourceMode==="fresh"?leads:leads.filter(l=>!q||`${l.email} ${l.company_name} ${l.first_name} ${l.last_name}`.toLowerCase().includes(q.toLowerCase()));

 if(authLoading)return <main className="min-h-screen grid place-items-center bg-slate-50 p-6"><div className="text-sm font-semibold text-slate-500">Checking your outbound session…</div></main>;
 if(!token)return <main className="min-h-screen grid place-items-center bg-slate-50 p-6 text-slate-900"><div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 shadow-xl"><div className="text-xs font-black uppercase tracking-[.25em] text-indigo-600">BookAirfreight</div><h1 className="mt-2 text-3xl font-black">Sign in to Mail Merge</h1><p className="mt-2 text-sm text-slate-500">Use your individual outbound team credentials to connect and send from a mailbox.</p><div className="mt-6 space-y-3"><input value={authEmail} onChange={e=>setAuthEmail(e.target.value)} placeholder="Work email" type="email" className="w-full rounded-2xl border border-slate-200 px-4 py-3 outline-none focus:border-indigo-400"/><input value={authPassword} onChange={e=>setAuthPassword(e.target.value)} placeholder="Password" type="password" onKeyDown={e=>{if(e.key==="Enter")signIn()}} className="w-full rounded-2xl border border-slate-200 px-4 py-3 outline-none focus:border-indigo-400"/>{err&&<div className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{err}</div>}<button onClick={signIn} className="w-full rounded-2xl bg-indigo-600 py-3 font-bold text-white">Sign in →</button></div></div></main>;

 return <main className="os-page-enter min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 text-slate-900">
  <div className="mx-auto max-w-[1500px] p-4 md:p-8">
   <header className="mb-5 flex items-center justify-between rounded-3xl border border-blue-100 bg-white/90 p-6 shadow-sm">
    <div><div className="flex items-center gap-2 text-xs font-black uppercase tracking-[.2em] text-indigo-500"><ShieldCheck size={15}/> BookAirfreight · Campaign Operations</div><h1 className="mt-2 text-3xl font-black">Mail Merge</h1><p className="mt-1 text-sm text-slate-500">One controlled stage at a time — accounts → leads → campaign messages → dispatch.</p></div>
    <button onClick={()=>load()} className="rounded-xl border border-blue-100 p-3 text-indigo-600">{busy?<RefreshCw className="animate-spin" size={18}/>:<RefreshCw size={18}/>}</button>
   </header>
   <BlueprintNav/>
   {(msg||err)&&<div className={`mb-5 rounded-2xl border p-4 text-sm ${err?"border-rose-100 bg-rose-50 text-rose-700":"border-emerald-100 bg-emerald-50 text-emerald-700"}`}>{err||msg}</div>}
   {notifications.length>0&&<div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900"><div className="flex items-center justify-between gap-3"><div><div className="text-xs font-black uppercase tracking-[.16em]">Account attention required</div><div className="mt-1 text-sm">One or more mailboxes need reconnection. Sending automatically continues with other connected accounts.</div></div><button onClick={async()=>{const ids=notifications.map(n=>n.id);await api("/api/mail-merge/notifications",{method:"PATCH",body:JSON.stringify({ids})});setNotifications([])}} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold">Dismiss</button></div><div className="mt-3 space-y-2">{notifications.map(n=><div key={n.id} className="rounded-xl border border-amber-200 bg-white p-3"><div className="text-sm font-bold">{n.title}</div><div className="mt-1 text-xs leading-5 text-amber-800">{n.message}</div></div>)}</div></div>}

   <div className="os-stagger mb-3 grid grid-cols-4 gap-2">{["Email Accounts","Leads","Campaign Builder","Review & Dispatch"].map((x,i)=><div key={x} className={`os-card rounded-2xl border p-4 text-center text-xs font-black ${stage===i+1?"border-indigo-300 bg-indigo-50 text-indigo-700 shadow-md shadow-indigo-100":"border-blue-100 bg-white text-slate-400"}`}><span className={`mr-2 inline-grid h-6 w-6 place-items-center rounded-full bg-white shadow-sm ${stage===i+1?"os-health-dot":""}`}>{stage>i+1?<CheckCircle2 size={15}/>:i+1}</span>{x}</div>)}</div><div className="os-progress-track mb-6 h-1.5 rounded-full bg-blue-100"><div className="os-progress-fill h-full rounded-full bg-gradient-to-r from-cyan-400 via-indigo-500 to-violet-500" style={{width:`${stage*25}%`}}/></div>

   {stage===1&&<section className="mx-auto max-w-6xl space-y-5 stagger">
    <div className="rounded-3xl border border-blue-100 bg-white p-6 shadow-sm">
     <div className="flex items-center justify-between"><div><h2 className="text-xl font-black">1. Select outreach email accounts</h2><p className="mt-1 text-sm text-slate-500">Choose the accounts for this campaign. Set the outreach volume per account; backend limits remain enforced.</p></div><button onClick={()=>{setErr("");setAddAccountOpen(true)}} className="rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-200 transition-all hover:-translate-y-1 hover:shadow-indigo-300"><Plus size={16} className="mr-1 inline"/>Connect email account</button></div>
     <div className="mt-5 grid gap-4 md:grid-cols-2">{accounts.map(a=>{const checked=selectedAccounts.includes(a.id);const connected=a.connection_status==="Connected";const remaining=Math.max(0,Math.min(Number(a.daily_send_limit||0),Number(a.hourly_send_limit||0)));return <div key={a.id} className={`os-card lift rounded-2xl border p-5 transition-all duration-300 ${checked?"border-indigo-300 bg-indigo-50/40 ring-1 ring-indigo-200 shadow-lg shadow-indigo-100":"border-blue-100 bg-white"}`}><div className="flex items-start justify-between gap-3"><label className="flex items-center gap-3"><input type="checkbox" checked={checked} disabled={!connected} onChange={()=>toggleAccount(a.id)} className="h-5 w-5"/><div><div className="font-black">{a.email}</div><div className="mt-1 flex items-center gap-2 text-xs text-slate-500"><span>{a.health_status} · {a.total_sent||0} sent</span><span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${connected?"bg-emerald-50 text-emerald-700":"bg-amber-50 text-amber-700"}`}>{connected?"Connected":"Needs connection"}</span></div></div></label><div className="flex flex-col items-end gap-2">{!connected&&<button type="button" onClick={()=>{if(a.provider==="google"||a.provider==="microsoft"){connectProvider(a.provider)}else{setErr("This mailbox has no saved provider. Use Connect email account and choose the provider that owns "+a.email+".") ;setAddAccountOpen(true)}}} disabled={!!connectionBusy} className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[11px] font-black text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">{connectionBusy?(connectionBusy==="google"?"Connecting Google…":"Connecting Microsoft…"):"Reconnect account"}</button>}<span className={`rounded-full px-3 py-1 text-[10px] font-black ${connected?"bg-white text-slate-500":"bg-amber-50 text-amber-700"}`}>{connected?"Backend remaining ≥ "+remaining:"Connect to enable sending"}</span></div></div>{checked&&<div className="mt-5"><div className="flex items-center justify-between text-xs font-bold"><span>Outreach volume for this campaign</span><span className="text-indigo-600">{volumes[a.id]||10} / 100</span></div><input type="range" min="1" max="100" value={volumes[a.id]||10} onChange={e=>setVolume(a.id,Number(e.target.value))} className="mt-3 w-full"/><p className="mt-2 text-[11px] text-slate-500">This is your campaign allocation only. You can allocate multiple 10-recipient message blocks; daily/hourly/provider limits are still enforced by the backend.</p></div>}</div>})}</div>
    </div>
    <div className="os-card rounded-3xl border border-blue-100 bg-white p-6 shadow-sm"><h2 className="font-black">Campaign setup</h2><div className="mt-4 grid gap-3 md:grid-cols-3"><input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Campaign name" className="rounded-xl border border-blue-100 p-3"/><input value={form.country} onChange={e=>setForm({...form,country:e.target.value})} placeholder="Country" className="rounded-xl border border-blue-100 p-3"/><select value={form.campaign_group} onChange={e=>setForm({...form,campaign_group:e.target.value})} className="rounded-xl border border-blue-100 p-3">{groups.map(g=><option key={g}>{g}</option>)}</select></div><div className="mt-5 flex justify-end"><button onClick={createDraft} disabled={busy} className="rounded-xl bg-indigo-600 px-6 py-3 font-bold text-white disabled:opacity-40">Continue to Leads <ChevronRight size={16} className="ml-1 inline"/></button></div></div>
   </section>}

   {stage===2&&<section className="mx-auto max-w-7xl space-y-5 stagger">
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
     <div className="rounded-3xl border border-blue-100 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-black">2. Upload or select leads</h2><p className="mt-1 text-sm text-slate-500">You need <b>{required}</b> eligible leads for this campaign. Set a smaller quantity below if you do not want to use the full account allocation. You can paste directly from Excel / Google Sheets or upload a file.</p></div><label className="cursor-pointer rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-bold text-indigo-700"><Upload size={16} className="mr-1 inline"/>{uploading?"Importing…":"Upload CSV / Excel"}<input type="file" accept=".csv,.xlsx,.xls" className="hidden" disabled={uploading} onChange={e=>{const f=e.target.files?.[0];if(f)uploadLeads(f)}}/></label></div>
      <div className="mt-4 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4"><label className="mb-3 block text-xs font-bold text-slate-500">Internal sheet name / lead source<input value={leadSource} onChange={e=>setLeadSource(e.target.value)} placeholder="e.g. Fresh Leads - 2026" className="mt-1 w-full rounded-xl border border-blue-100 bg-white p-3 text-sm font-normal text-slate-800"/></label><div className="text-sm font-black text-slate-700">Paste from Excel / Google Sheets</div><p className="mt-1 text-xs text-slate-500">Copy the header row and lead rows from your spreadsheet, then paste them below. The same Master Lead Sheet validation, duplicate protection and reconciliation rules apply.</p><textarea value={paste} onChange={e=>setPaste(e.target.value)} placeholder="Paste your header row and lead rows here…" className="mt-3 min-h-32 w-full resize-y rounded-xl border border-blue-100 bg-white p-3 font-mono text-xs leading-6 outline-none focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100"/><div className="mt-3 flex items-center justify-between gap-3"><span className="text-[11px] text-slate-400">{paste.trim()?paste.trim().split(/\r?\n/).length+" pasted lines":"Waiting for spreadsheet data"}</span><button onClick={pasteLeads} disabled={uploading||!paste.trim()} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-40">{uploading?"Importing…":"Validate & Add Leads"}</button></div></div>
      <div className="mt-5 flex flex-wrap gap-2 rounded-2xl bg-slate-50 p-2"><button onClick={()=>{setSourceMode("fresh");setFollowupSubjects({});setForm(f=>({...f,campaign_group:"Fresh Outreach"}));loadFreshLeads()}} className={`flex-1 rounded-xl p-3 text-sm font-bold ${sourceMode==="fresh"?"bg-white shadow text-indigo-700":"text-slate-500"}`}>Fresh eligible leads</button><button onClick={()=>{setSourceMode("followup");setForm(f=>({...f,campaign_group:"Follow-up 1"}));if(followupSource)loadFollowup(followupSource)}} className={`flex-1 rounded-xl p-3 text-sm font-bold ${sourceMode==="followup"?"bg-white shadow text-indigo-700":"text-slate-500"}`}>Follow-up from campaign</button></div>
      {sourceMode==="followup"&&<div className="mt-4"><select value={followupSource} onChange={e=>{setFollowupSource(e.target.value);setSelected([]);if(e.target.value)loadFollowup(e.target.value)}} className="min-w-0 w-full rounded-xl border border-blue-100 p-3"><option value="">Select previous campaign</option>{campaigns.filter(c=>c.id!==campaignId).map(c=><option key={c.id} value={c.id}>{c.name} · {c.country} · {c.campaign_group}</option>)}</select><p className="mt-2 text-xs text-slate-500">Only recipients previously assigned to the sending accounts selected in Step 1 are shown. Each follow-up batch stays assigned to its original account.</p></div>}
      {sourceMode==="fresh"&&<div className="mt-4 rounded-2xl border border-blue-100 bg-slate-50 p-3">
       <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><div className="text-sm font-bold text-slate-800">Filter Master Lead Sheet</div><span className="text-xs text-slate-500">{freshTotal.toLocaleString()} eligible matches</span></div><label className="flex items-center gap-2 text-xs font-semibold text-slate-700">Quantity to add <input type="number" min="1" max={allocationRequired||1} value={required||0} onChange={e=>{const next=Math.min(allocationRequired,Math.max(1,Number(e.target.value)||1));setRequestedQuantity(next);setSelected(current=>current.slice(0,next))}} className="w-20 rounded-lg border border-indigo-200 bg-white p-2 text-sm font-bold text-indigo-700" /><span className="text-slate-400">/ {allocationRequired} max</span></label></div>
       <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <select aria-label="Filter country" value={freshFilters.country||form.country} onChange={e=>{setFreshFilters(f=>({...f,country:e.target.value}));setFreshPage(1)}} className="min-w-0 rounded-lg border border-blue-100 bg-white p-2 text-sm"><option value="all">All countries</option>{["USA","UK","UAE","Australia","Canada","India"].map(x=><option key={x} value={x}>{x}</option>)}</select>
        <select aria-label="Filter lead status" value={freshFilters.status} onChange={e=>{setFreshFilters(f=>({...f,status:e.target.value}));setFreshPage(1)}} className="min-w-0 rounded-lg border border-blue-100 bg-white p-2 text-sm"><option value="">All eligible statuses</option>{["New","Qualified","Fresh Outreach","Follow-up 1","Follow-up 2","Follow-up 3","Out of Office"].map(x=><option key={x} value={x}>{x}</option>)}</select>
        <input aria-label="Filter industry" value={freshFilters.industry} onChange={e=>{setFreshFilters(f=>({...f,industry:e.target.value}));setFreshPage(1)}} placeholder="Industry" className="min-w-0 rounded-lg border border-blue-100 bg-white p-2 text-sm"/>
        <input aria-label="Filter ecommerce platform" value={freshFilters.ecommerce} onChange={e=>{setFreshFilters(f=>({...f,ecommerce:e.target.value}));setFreshPage(1)}} placeholder="Ecommerce platform (Shopify, WooCommerce…)" className="min-w-0 rounded-lg border border-blue-100 bg-white p-2 text-sm"/>
        <select aria-label="Filter email type" value={freshFilters.emailType} onChange={e=>{setFreshFilters(f=>({...f,emailType:e.target.value}));setFreshPage(1)}} className="min-w-0 rounded-lg border border-blue-100 bg-white p-2 text-sm"><option value="">All email types</option><option value="Business">Business email</option><option value="Personal">Personal email</option></select>
        <input aria-label="Filter lead source" value={freshFilters.leadSource} onChange={e=>{setFreshFilters(f=>({...f,leadSource:e.target.value}));setFreshPage(1)}} placeholder="Lead source / sheet name" className="min-w-0 rounded-lg border border-blue-100 bg-white p-2 text-sm"/>
        <div className="grid grid-cols-2 gap-2"><input aria-label="Added from" type="date" value={freshFilters.dateFrom} onChange={e=>{setFreshFilters(f=>({...f,dateFrom:e.target.value}));setFreshPage(1)}} className="min-w-0 w-full rounded-lg border border-blue-100 bg-white p-2 text-xs"/><input aria-label="Added to" type="date" value={freshFilters.dateTo} onChange={e=>{setFreshFilters(f=>({...f,dateTo:e.target.value}));setFreshPage(1)}} className="min-w-0 w-full rounded-lg border border-blue-100 bg-white p-2 text-xs"/></div>
       </div>
       <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="text-[11px] text-slate-500">Filters run against the Master Lead Sheet on the server. Only 100 rows are loaded into Chrome at a time.</span><button type="button" onClick={()=>{setQ("");setFreshFilters({country:"",status:"",industry:"",emailType:"",leadSource:"",ecommerce:"",dateFrom:"",dateTo:""});setRequestedQuantity(null);setFreshPage(1)}} className="rounded-lg border border-blue-100 bg-white px-3 py-2 text-xs font-semibold text-slate-600">Clear filters</button></div>
      </div>}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row"><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search email, company or person" className="min-w-0 w-full flex-1 rounded-xl border border-blue-100 p-3"/><button onClick={()=>sourceMode==="fresh"?loadFreshLeads(undefined,1):loadFollowup(followupSource)} disabled={freshLoading} className="rounded-xl border border-blue-100 px-4 font-bold text-indigo-600 disabled:opacity-50">{freshLoading?"Loading…":"Apply filters / Refresh"}</button></div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3"><div><div className="text-sm font-bold text-indigo-900">Select leads</div><div className="text-xs text-slate-600">Select or clear all leads on this page. Selection is capped at your chosen campaign quantity ({required}).</div></div><button type="button" disabled={required<=0||freshLoading||!leads.length} onClick={()=>{const ids=displayedLeads.map(l=>l.id);const allSelected=ids.length>0&&ids.every(id=>selected.includes(id));if(allSelected){setSelected(s=>s.filter(id=>!ids.includes(id)))}else{const merged=[...selected,...ids.filter(id=>!selected.includes(id))];setSelected(merged.slice(0,required));if(merged.length>required)setMsg("Selected the first "+required+" matching leads to fit your chosen campaign quantity.")}}} className="rounded-lg border border-indigo-200 bg-white px-4 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">{displayedLeads.length>0&&displayedLeads.every(l=>selected.includes(l.id))?"Clear page selection":"Select all on this page"}</button></div>
      <div className="mt-4 max-h-[430px] overflow-auto rounded-2xl border border-blue-50"><div className="min-w-0 overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="sticky top-0 bg-blue-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Select</th><th className="p-3">Recipient</th><th className="p-3">Company</th><th className="p-3">Country</th><th className="p-3">Status</th></tr></thead><tbody>{displayedLeads.map(l=><tr key={l.id} className="border-t border-blue-50 hover:bg-blue-50/50"><td className="p-3"><input type="checkbox" checked={selected.includes(l.id)} disabled={!selected.includes(l.id)&&selected.length>=required} onChange={e=>setSelected(s=>e.target.checked?[...s,l.id]:s.filter(x=>x!==l.id))}/></td><td className="p-3"><b>{l.first_name} {l.last_name}</b><div className="text-xs text-indigo-600">{l.email}</div></td><td className="p-3">{l.company_name||"—"}</td><td className="p-3">{l.country}</td><td className="p-3 text-xs">{l.current_status}</td></tr>)}</tbody></table>{!leads.length&&<div className="p-8 text-center text-sm text-slate-500">{freshLoading?"Loading eligible leads…":"No eligible leads match these filters."}</div>}</div></div>
      {sourceMode==="fresh"&&<div className="mt-3 flex items-center justify-between gap-3 text-xs text-slate-500"><span>Page {freshPage} · Showing {leads.length} of {freshTotal.toLocaleString()} matches · {selected.length} selected across pages</span><div className="flex gap-2"><button type="button" disabled={freshPage<=1||freshLoading} onClick={()=>loadFreshLeads(undefined,freshPage-1)} className="rounded-lg border border-blue-100 px-3 py-2 disabled:opacity-40">Previous</button><button type="button" disabled={freshPage*100>=freshTotal||freshLoading} onClick={()=>loadFreshLeads(undefined,freshPage+1)} className="rounded-lg border border-blue-100 px-3 py-2 disabled:opacity-40">Next</button></div></div>}
      <div className="mt-4 flex flex-col gap-2 rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4 sm:flex-row sm:items-center sm:justify-between"><div><div className="text-sm font-black text-indigo-950">{sourceMode==="fresh"?Math.min(required,freshTotal).toLocaleString():selected.length.toLocaleString()} filtered leads available</div><p className="text-xs text-slate-600">{sourceMode==="fresh"?"This adds the requested number from the complete filtered result, across all pages.":"Choose the selected follow-up recipients to continue."}</p></div><button type="button" onClick={sourceMode==="fresh"?addFilteredToCampaign:nextFromStage2} disabled={busy||freshLoading||(sourceMode==="fresh"?freshTotal<1:selected.length<required)} className="w-full rounded-xl bg-indigo-600 px-6 py-3 text-sm font-black text-white shadow-md transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto">{sourceMode==="fresh"?"Add "+Math.min(required,freshTotal).toLocaleString()+" filtered to campaign":"Add "+required+" selected leads to campaign"} <ChevronRight size={16} className="ml-1 inline"/></button></div>
     </div>
     <aside className="space-y-5"><div className="os-card rounded-3xl border border-blue-100 bg-white p-6 shadow-sm"><h3 className="font-black">Lead requirement</h3><div className="mt-4 text-4xl font-black text-indigo-600 os-number"><AnimatedNumber value={selected.length}/><span className="text-lg text-slate-400"> / {required}</span></div><p className="mt-2 text-sm text-slate-500">{remaining>0?`${remaining} more eligible leads required.`:"Requirement met. Ready to add to campaign."}</p><div className="mt-4 space-y-2">{selectedAccounts.map(id=><div key={id} className="flex justify-between rounded-xl bg-slate-50 p-3 text-xs"><span>{accountName(id)}</span><b>{Math.min(100,Math.max(1,Number(volumes[id]||10)))} recipients</b></div>)}</div></div><button onClick={()=>{setStage(1);setErr("")}} className="w-full rounded-xl border border-blue-100 p-3 font-bold"><ChevronLeft size={16} className="mr-1 inline"/>Back</button></aside>
    </div>
   </section>}

   {stage===3&&<section className="mx-auto max-w-6xl space-y-5 stagger">
    <div className="os-card rounded-3xl border border-blue-100 bg-white p-6 shadow-sm"><div className="flex items-center justify-between"><div><h2 className="text-xl font-black">3. Campaign Builder</h2><p className="mt-1 text-sm text-slate-500">Each account can have multiple message blocks. Every subject + content block is limited to 10 recipients. Follow-ups inherit the previous subject line for each recipient batch and remain editable.</p></div><span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-black text-indigo-700">{blocks.length} message blocks · {selected.length} recipients</span></div>
    <div className="mt-5 space-y-5">{blocks.map((b,i)=><div key={b.batchId} className="os-card os-row-enter rounded-3xl border border-blue-100 bg-slate-50 p-5" style={{animationDelay:`${i*70}ms`}}><div className="flex items-center justify-between"><div><div className="text-xs font-black uppercase tracking-wider text-indigo-500">Message Block {i+1} · Batch of 10 max</div><div className="mt-1 font-black">{accountName(b.accountId)}</div></div><span className="rounded-full bg-white px-3 py-1 text-xs font-bold">{b.leadIds.length}/10 recipients</span></div><div className="mt-4 grid gap-4 lg:grid-cols-2"><div><label className="text-xs font-black text-slate-500">Subject {sourceMode==="followup"&&<span className="font-normal text-emerald-600">· inherited from previous campaign</span>}</label><input value={b.subject} onChange={e=>setBlocks(bs=>bs.map((x,j)=>j===i?{...x,subject:e.target.value}:x))} placeholder="Subject line" className="mt-2 w-full rounded-xl border border-blue-100 bg-white p-3"/><div className="mt-2 text-[11px] text-slate-400">{sourceMode==="followup"?"The previous campaign subject is pre-filled for this recipient batch. Edit it if needed.":"Exactly this batch of up to 10 recipients uses this subject/content. Multiple batches can use the same sending account."}</div></div><div><label className="text-xs font-black text-slate-500">Email content</label><div className="mt-2"><RichEmailEditor value={b.body} onChange={value=>setBlocks(bs=>bs.map((x,j)=>j===i?{...x,body:value}:x))} placeholder="Write the email content. Use {{first_name}}, {{company_name}}, {{last_name}}, {{email}}."/></div></div></div><div className="mt-4 rounded-2xl bg-white p-4"><div className="text-xs font-black uppercase text-slate-400">Recipients in this block</div><div className="mt-2 flex flex-wrap gap-2">{b.leadIds.map(id=>{const l=leads.find(x=>x.id===id);return <span key={id} className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">{l?.email||id}</span>})}</div></div></div>)}</div>
    <div className="mt-5 flex justify-between"><button onClick={()=>setStage(2)} className="rounded-xl border border-blue-100 px-5 py-3 font-bold"><ChevronLeft size={16} className="mr-1 inline"/>Back</button><button onClick={saveMessageBlocks} disabled={busy||blocks.some(b=>!b.subject.trim()||!b.body.trim())} className="rounded-xl bg-indigo-600 px-6 py-3 font-bold text-white disabled:opacity-40">Save & Review <ChevronRight size={16} className="ml-1 inline"/></button></div>
    </div>
   </section>}

   {stage===4&&<section className="mx-auto max-w-6xl space-y-5 stagger">
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
     <div className="os-card rounded-3xl border border-blue-100 bg-white p-6 shadow-sm"><div className="flex items-center justify-between"><div><h2 className="text-xl font-black">4. Review & Dispatch</h2><p className="mt-1 text-sm text-slate-500">{active?.name} · {active?.country} · {active?.campaign_group}</p></div><span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-700">{savedBlocks?"Ready for review":"Draft"}</span></div><div className="mt-5 space-y-4">{blocks.map((b,i)=><div key={b.batchId} className="rounded-2xl border border-blue-100 p-4"><div className="flex justify-between"><b>{accountName(b.accountId)}</b><span className="text-xs font-bold text-slate-500">{b.leadIds.length}/10</span></div><div className="mt-3 font-bold">{templatePreview(b.subject,leads.find(l=>l.id===b.leadIds[0]))}</div><div className="mt-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-700"><div className="mb-3 text-[10px] font-black uppercase tracking-wider text-indigo-500">Preview using first recipient · {leads.find(l=>l.id===b.leadIds[0])?.first_name||"No first name available"}</div><div className="leading-6" dangerouslySetInnerHTML={{__html:templatePreview(b.body,leads.find(l=>l.id===b.leadIds[0]))}} /></div></div>)}</div></div>
     <aside className="space-y-5"><div className="rounded-3xl border border-blue-100 bg-white p-6 shadow-sm"><h3 className="font-black">Safety controls</h3><div className="mt-4 space-y-2 text-sm"><div className="flex justify-between rounded-xl bg-emerald-50 p-3"><span>Recipients / message block</span><b>10 max</b></div><div className="flex justify-between rounded-xl bg-emerald-50 p-3"><span>Blocks / sending account</span><b>Multiple</b></div><div className="flex justify-between rounded-xl bg-emerald-50 p-3"><span>Backend daily/hourly cap</span><b>Enforced</b></div><div className="flex justify-between rounded-xl bg-emerald-50 p-3"><span>Suppression recheck</span><b>Before queue/send</b></div></div></div><div className="rounded-3xl border border-blue-100 bg-white p-6 shadow-sm"><button onClick={send} disabled={busy} className="os-interactive w-full rounded-xl bg-emerald-600 p-3 font-bold text-white disabled:opacity-40"><Send size={16} className="mr-1 inline"/>Dispatch automatically</button><button onClick={syncReplies} disabled={busy} className="os-interactive mt-3 w-full rounded-xl border border-indigo-200 bg-indigo-50 p-3 font-bold text-indigo-700 disabled:opacity-40">Sync replies &amp; bounces</button><button onClick={()=>setStage(3)} className="mt-3 w-full rounded-xl border border-blue-100 p-3 font-bold">Back to Builder</button></div></aside>
    </div>
   </section>}
  {addAccountOpen&&<div className="add-account-backdrop" role="dialog" aria-modal="true" aria-labelledby="add-account-title" onMouseDown={e=>{if(e.target===e.currentTarget)setAddAccountOpen(false)}}>
   <div className="add-account-panel shimmer" onMouseDown={e=>e.stopPropagation()}>
    <div className="flex items-start justify-between gap-4">
     <div>
      <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-[10px] font-black uppercase tracking-[.18em] text-indigo-600"><ShieldCheck size={13}/> Secure mailbox connection</div>
      <h2 id="add-account-title" className="text-2xl font-black">Connect an email account</h2>
      <p className="mt-2 max-w-md text-sm leading-6 text-slate-500">Authenticate the real mailbox you want BookAirfreight OS to send from. An email address alone is never treated as a connected sending account.</p>
     </div>
     <button type="button" onClick={()=>setAddAccountOpen(false)} className="rounded-full border border-blue-100 bg-white p-2 text-slate-500 transition hover:rotate-90" aria-label="Close">×</button>
    </div>
    <div className="mt-6 grid gap-3 sm:grid-cols-2">
      <button type="button" onClick={()=>connectProvider("google")} disabled={!!connectionBusy} className="os-interactive rounded-2xl border border-blue-100 bg-white p-5 text-left shadow-sm disabled:opacity-50"><div className="text-sm font-black">Google Workspace</div><div className="mt-1 text-xs leading-5 text-slate-500">Connect Gmail with OAuth for sending and reply tracking.</div><div className="mt-4 text-xs font-black text-indigo-600">{connectionBusy==="google"?"Redirecting…":"Connect Google →"}</div></button>
      <button type="button" onClick={()=>connectProvider("microsoft")} disabled={!!connectionBusy} className="os-interactive rounded-2xl border border-blue-100 bg-white p-5 text-left shadow-sm disabled:opacity-50"><div className="text-sm font-black">Microsoft 365</div><div className="mt-1 text-xs leading-5 text-slate-500">Connect Outlook / Microsoft 365 with OAuth for sending and reply tracking.</div><div className="mt-4 text-xs font-black text-indigo-600">{connectionBusy==="microsoft"?"Redirecting…":"Connect Microsoft →"}</div></button>
    </div>
    <div className="mt-5 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-xs leading-5 text-amber-800"><b>Security:</b> mailbox credentials are never stored in the browser. OAuth tokens are encrypted server-side.</div>
    <div className="mt-6 flex justify-end"><button type="button" onClick={()=>setAddAccountOpen(false)} className="rounded-xl border border-blue-100 bg-white px-5 py-3 text-sm font-bold text-slate-600">Cancel</button></div>
   </div>
  </div>}
  </div>
 </main>
}