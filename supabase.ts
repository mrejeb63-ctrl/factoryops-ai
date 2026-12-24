import { createClient } from '@supabase/supabase-js';

const envUrl=import.meta.env.VITE_SUPABASE_URL as string|undefined;
const envKey=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
const storageKey='factoryops-supabase-connection';

export function getSupabaseConfig(){
 try{
  if(typeof window!=='undefined'){
   const saved=window.localStorage.getItem(storageKey);
   if(saved){const parsed=JSON.parse(saved);return {url:String(parsed.url||''),key:String(parsed.key||'')};}
  }
 }catch{}
 return {url:envUrl||'',key:envKey||''};
}
const initial=getSupabaseConfig();
export let configured=!!initial.url&&!!initial.key&&initial.url.startsWith('https://')&&!initial.key.includes('YOUR_');
export let supabase=configured?createClient(initial.url,initial.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}):null;

export function configureSupabase(urlValue:string,keyValue:string){
 const url=urlValue.trim().replace(/\/$/,'');
 const key=keyValue.trim();
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url))throw new Error('Enter a valid Supabase project URL, for example https://your-project.supabase.co.');
 if(!key||key.includes('YOUR_'))throw new Error('Enter your Supabase anon/public key. Do not use the service_role key.');
 if(typeof window!=='undefined')window.localStorage.setItem(storageKey,JSON.stringify({url,key}));
 supabase=createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 configured=true;
 return supabase;
}
