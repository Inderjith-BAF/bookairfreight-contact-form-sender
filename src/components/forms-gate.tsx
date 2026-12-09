"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import { SenderWorkspace } from "@/components/sender-workspace";
export function FormsGate(){
  const supabase=getSupabaseBrowser(); const [ready,setReady]=useState(false); const [ok,setOk]=useState(false); const [token,setToken]=useState("");
  useEffect(()=>{
    let active=true;
    const verifySession=async(session:any)=>{
      if(!active)return;
      if(!session){
        setToken("");
        setOk(false);
        setReady(true);
        return;
      }
      setToken(session.access_token);
      try{
        const response=await fetch("/api/outbound/data?includeActivities=false",{
          headers:{Authorization:"Bearer "+session.access_token},
          cache:"no-store"
        });
        if(active)setOk(response.ok);
      }catch{
        if(active)setOk(false);
      }finally{
        if(active)setReady(true);
      }
    };
    supabase.auth.getSession().then(({data})=>verifySession(data.session)).catch(()=>{
      if(active){setOk(false);setReady(true);}
    });
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
      void verifySession(session);
    });
    return()=>{
      active=false;
      subscription.unsubscribe();
    };
  },[supabase]);
  if(!ready)return <div className="min-h-screen bg-[#070b12] grid place-items-center text-slate-500">Checking access…</div>;
  if(!ok)return <div className="min-h-screen bg-[#070b12] grid place-items-center p-6 text-white"><div className="glass rounded-3xl p-8 text-center"><h1 className="text-2xl font-black">Sign in required</h1><p className="mt-2 text-sm text-slate-500">Return to the Outbound OS and sign in with your team account.</p><Link href="/" className="mt-5 inline-block rounded-xl bg-lime-300 px-4 py-3 font-black text-slate-950">Back to login</Link></div></div>;
  return <SenderWorkspace token={token}/>;
}
