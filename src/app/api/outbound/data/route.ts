import { NextResponse } from "next/server";
import { requireOutboundUser } from "@/lib/outbound-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const num=(v:unknown)=>{const x=Number(String(v??"").replace(/[%,$,]/g,""));return Number.isFinite(x)?x:0};
export async function GET(request: Request) {
  const auth = await requireOutboundUser(request);
  if ("error" in auth) return auth.error;
  const { admin, profile } = auth; const { searchParams } = new URL(request.url);
  const from = searchParams.get("from"); const to = searchParams.get("to"); const channel = searchParams.get("channel"); const scope = searchParams.get("scope") === "team" ? "team" : "mine";
  const includeActivities = searchParams.get("includeActivities") !== "false";
  const activitiesPromise = includeActivities ? (async () => {
    const all: any[] = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      let query = admin.from("outbound_activities").select("id,activity_date,employee_id,employee_name,email_account_id,email_account_text,prospect_email,company,industry,region,lead_source,campaign,sequence_id,stage,subject,content,content_link,content_creator,outreach_volume,open_count,open_rate,positive_replies,neutral_replies,negative_replies,unsubscribes,bounced,auto_responses,clicks,bounce_rate,qualified_leads,follow_ups,freshness,response_note,channel,created_at")
        .order("activity_date", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (profile.role === "member" && scope !== "team") query = query.eq("employee_id", profile.id);
      if (from) query = query.gte("activity_date", from);
      if (to) query = query.lte("activity_date", to);
      if (channel && channel !== "all") query = query.eq("channel", channel);
      const { data: page, error } = await query;
      if (error) throw new Error(error.message);
      all.push(...(page || []));
      if (!page || page.length < pageSize) break;
    }
    return all;
  })() : Promise.resolve([]);
  let activities:any[];
  try {
    activities=await activitiesPromise;
  } catch(error) {
    console.error("[outbound/data] activity query failed:",error);
    return NextResponse.json({error:"Unable to load outbound activity data."},{status:500});
  }
  const [sequencesResult,teamResult,accountsResult]=await Promise.all([
    admin.from("outbound_sequences").select("*").eq("active",true).order("created_at"),
    profile.role==="member"&&scope!=="team"?Promise.resolve({data:[profile],error:null}):admin.from("outbound_profiles").select("*").eq("active",true).order("full_name"),
    profile.role==="member"&&scope!=="team"?admin.from("outbound_email_accounts").select("email,employee_id").eq("employee_id",profile.id):admin.from("outbound_email_accounts").select("email,employee_id").eq("active",true)
  ]);
  const lookupError=sequencesResult.error||teamResult.error||accountsResult.error;
  if(lookupError){
    console.error("[outbound/data] supporting lookup failed:",lookupError);
    return NextResponse.json({error:"Unable to load outbound workspace reference data."},{status:500});
  }
  const sequences=sequencesResult.data;
  const team=teamResult.data;
  const accounts=accountsResult.data;
  const accountsByEmployee = new Map<string, string[]>();
  for (const account of accounts ?? []) {
    const key = String((account as any).employee_id || "");
    const list = accountsByEmployee.get(key) || [];
    list.push(String((account as any).email || ""));
    accountsByEmployee.set(key, list);
  }
  const teamWithAccounts = (team ?? []).map((member: any) => ({ ...member, accounts: accountsByEmployee.get(String(member.id)) || [] }));
  return NextResponse.json({ profile, activities: activities ?? [], sequences: sequences ?? [], team: teamWithAccounts });
}
export async function POST(request: Request) {
  const auth = await requireOutboundUser(request);
  if ("error" in auth) return auth.error;
  const { admin, profile } = auth;
  const body = await request.json().catch(() => null);
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  if (!rows.length || rows.length > 2000) return NextResponse.json({ error: "Provide 1–2,000 activity rows." }, { status: 400 });

  const normalized = rows.map((row: Record<string, unknown>) => ({
    id: typeof row.id === "string" && row.id ? row.id : undefined,
    activity_date: String(row.activity_date ?? new Date().toISOString().slice(0, 10)).slice(0,10),
    employee_id: profile.role === "member" ? profile.id : (typeof row.employee_id === "string" ? row.employee_id : null),
    employee_name: profile.role === "member" ? profile.full_name : String(row.employee_name ?? ""),
    email_account_id: typeof row.email_account_id === "string" ? row.email_account_id : null,
    email_account_text: String(row.email_account_text ?? row.account ?? "").trim(),
    prospect_email: String(row.prospect_email ?? row.account ?? "").trim(),
    company: String(row.company ?? ""), industry: String(row.industry ?? ""), region: String(row.region ?? ""), lead_source: String(row.lead_source ?? ""),
    campaign: String(row.campaign ?? ""), sequence_id: typeof row.sequence_id === "string" && row.sequence_id ? row.sequence_id : null, stage: String(row.stage ?? ""),
    subject: String(row.subject ?? ""), content: String(row.content ?? ""), content_link: String(row.content_link ?? ""), content_creator: String(row.content_creator ?? ""),
    outreach_volume: num(row.outreach_volume), open_count: num(row.open_count), open_rate: num(row.open_rate), positive_replies: num(row.positive_replies),
    neutral_replies: num(row.neutral_replies), negative_replies: num(row.negative_replies), unsubscribes: num(row.unsubscribes), bounced: num(row.bounced),
    auto_responses: num(row.auto_responses), clicks: num(row.clicks), bounce_rate: num(row.bounce_rate), qualified_leads: num(row.qualified_leads), follow_ups: num(row.follow_ups),
    freshness: row.freshness === "recycled" ? "recycled" : "fresh", response_note: String(row.response_note ?? ""), channel: row.channel === "contact_form" ? "contact_form" : "cold_email",
  }));

  const invalid = normalized.findIndex((r: { prospect_email: string }) => !r.prospect_email);
  if (invalid >= 0) return NextResponse.json({ error: "Row " + (invalid + 1) + " is missing an account/prospect email." }, { status: 400 });

  const hasId = (r: (typeof normalized)[number]): r is (typeof normalized)[number] & { id: string } =>
    typeof r.id === "string" && r.id.length > 0;
  const existingIds = normalized.filter(hasId);
  if (profile.role === "member" && existingIds.length) {
    const ids: string[] = existingIds.map((r: { id: string }) => r.id);
    const { data: owned, error: ownershipError } = await admin.from("outbound_activities").select("id").eq("employee_id", profile.id).in("id", ids);
    if (ownershipError) { console.error("[outbound/data] ownership check failed:", ownershipError); return NextResponse.json({ error: ownershipError.message }, { status: 500 }); }
    const ownedIds = new Set((owned ?? []).map((r: {id:string}) => r.id));
    const foreign = ids.find(id => !ownedIds.has(id));
    if (foreign) return NextResponse.json({ error: "One or more rows cannot be updated by this account." }, { status: 403 });
  }

  const updates = normalized.filter(hasId);
  if (updates.length) {
    const ids = updates.map((row: { id: string }) => row.id);
    const { data: existingRows, error: existingError } = await admin
      .from("outbound_activities")
      .select("id,activity_date,channel,region,employee_id")
      .in("id", ids);
    if (existingError) {
      console.error("[outbound/data] date-scope validation failed:", existingError);
      return NextResponse.json({ error: "Unable to verify the date and country of the rows being updated." }, { status: 500 });
    }
    const existingById = new Map((existingRows ?? []).map((row: any) => [String(row.id), row]));
    const invalidUpdate = updates.find((row: any) => {
      const existing: any = existingById.get(row.id);
      return !existing
        || String(existing.activity_date).slice(0, 10) !== row.activity_date
        || (existing.channel || "cold_email") !== row.channel
        || String(existing.region || "") !== row.region
        || (profile.role === "member" && existing.employee_id !== profile.id);
    });
    if (invalidUpdate) {
      return NextResponse.json({
        error: "A saved row no longer belongs to this date and country workspace. Reload the selected date before saving; no rows were changed."
      }, { status: 409 });
    }
  }
  const inserts = normalized.filter((r: (typeof normalized)[number]) => !r.id).map(({ id: _id, ...values }: (typeof normalized)[number]) => values);
  if (updates.length) {
    // Bound database concurrency: firing one request per spreadsheet row can
    // overwhelm PostgREST and make imports appear frozen on large workbooks.
    const concurrency = 25;
    for (let offset = 0; offset < updates.length; offset += concurrency) {
      const batch = updates.slice(offset, offset + concurrency);
      const results = await Promise.all(batch.map(async (row: (typeof updates)[number]) => {
        const { id, ...values } = row;
        let query = admin.from("outbound_activities").update(values).eq("id", id);
        if (profile.role === "member") query = query.eq("employee_id", profile.id);
        return query;
      }));
      const failed = results.find(result => result.error);
      if (failed?.error) {
        console.error("[outbound/data] update failed:", failed.error);
        return NextResponse.json({ error: failed.error.message }, { status: 500 });
      }
    }
  }
  let inserted = 0;
  if (inserts.length) {
    const { data, error } = await admin.from("outbound_activities").insert(inserts).select("id");
    if (error) { console.error("[outbound/data] insert failed:", error); return NextResponse.json({ error: error.message }, { status: 500 }); }
    inserted = data?.length ?? 0;
  }
  return NextResponse.json({ saved: normalized.length, inserted, updated: updates.length });
}

export async function DELETE(request: Request) {
  const auth = await requireOutboundUser(request);
  if ("error" in auth) return auth.error;
  const { admin, profile } = auth;
  const body = await request.json().catch(() => null);
  const activityDate = typeof body?.activity_date === "string" ? body.activity_date : "";
  const channel = body?.channel === "contact_form" ? "contact_form" : "cold_email";
  const country = typeof body?.country === "string" ? body.country.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(activityDate)) {
    return NextResponse.json({ error: "A valid activity date is required." }, { status: 400 });
  }
  if (channel === "cold_email" && !country) {
    return NextResponse.json({ error: "A country is required for email workspace deletion." }, { status: 400 });
  }
  let query = admin.from("outbound_activities").delete()
    .eq("activity_date", activityDate).eq("channel", channel);
  if (country) query = query.eq("region", country);
  if (profile.role === "member") query = query.eq("employee_id", profile.id);
  const { data, error } = await query.select("id");
  if (error) {
    console.error("[outbound/data] delete failed:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ deleted: data?.length ?? 0 });
}
