import { requestUrl } from 'obsidian';
import { CalendarEvent } from './model';
import { ICloudAccount, ICloudCalendar, parentCalendarHome, parseCalendarList, parseCalendarResponses, parseHrefInside, resolveICloudUrl, shouldStayLocal } from './icloud-core';
export { targetICloudCalendar, shouldStayLocal, iCloudEventHash, maskAppleId, mapAppleColorToSunrise, iCloudCalendarKey, resolveICloudUrl, isICloudCalendarHidden, resolveFocusICloudCalendar, normalizedEventUid, eventContentSignature, dedupeEventsByUid, pendingPushMap, withPendingPushMap, shouldProbeMissingLocalEvent, isICloudTwoWayEnabled, syncLogEntries, appendSyncLog, formatSyncLogEntry } from './icloud-core';
export type { ICloudAccount, ICloudCalendar, PendingPushEntry, SyncLogEntry } from './icloud-core';
import { exportIcs, eventUid, parseIcs, patchIcs } from './ics';

export interface PushMapEntry {href:string;updated:string}
const KEY='icloudPushMap';
export interface ICloudDiagnostic {method:string;url:string;status:number;response:string}
const diagnostics:ICloudDiagnostic[]=[];
const scrub=(text:string,account:ICloudAccount)=>{
 const id=(account.appleId||'').trim();
 return (id?text.split(id).join('<apple-id>'):text).replace(/(Authorization:\s*Basic\s+)[^\s,;]+/gi,'$1<redacted>');
};
export function iCloudDiagnostics():ICloudDiagnostic[] {return diagnostics.map(item=>({...item}));}
export function clearICloudDiagnostics():void {diagnostics.length=0;}
function record(method:string,url:string,status:number,response:string,account:ICloudAccount):void {diagnostics.push({method,url,status,response:scrub(response,account).slice(0,20000)});if(diagnostics.length>20)diagnostics.shift();}

export function recordICloudNote(method:string,url:string,status:number,detail:string,account:ICloudAccount={}):void {record(method,url,status,detail,account);}

const auth=(account:ICloudAccount,password:string)=>'Basic '+btoa(`${(account.appleId||'').trim()}:${password.trim()}`);
const REQUEST_TIMEOUT_MS=20000;
async function timedRequest(params:Parameters<typeof requestUrl>[0]):Promise<Awaited<ReturnType<typeof requestUrl>>> {
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  return await Promise.race([
   requestUrl(params),
   new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error(`iCloud request timed out after ${Math.round(REQUEST_TIMEOUT_MS/1000)}s.`)),REQUEST_TIMEOUT_MS);})
  ]);
 }finally{if(timer!==undefined)clearTimeout(timer);}
}
async function dav(account:ICloudAccount,password:string,url:string,body:string,depth='0',method='PROPFIND'){
 const appleId=(account.appleId||'').trim(),pw=password.trim();
 if(!appleId||!pw)throw new Error('Enter your Apple ID and app-specific password first.');
 if(appleId.includes('***'))throw new Error('Apple ID was saved masked. Press Clear all, re-enter your full Apple ID, then test again.');
 const response=await timedRequest({url,method,contentType:'application/xml; charset=utf-8',headers:{Authorization:auth(account,pw),Depth:depth,'Content-Type':'application/xml; charset=utf-8'},body,throw:false});
 record(method,url,response.status,response.text,account);
 if(response.status===401||response.status===403)throw new Error('iCloud rejected the Apple ID or app-specific password.');
 if(response.status<200||response.status>=300)throw new Error(`iCloud CalDAV error ${response.status}.`);
 return {status:response.status,text:response.text};
}
function absolute(base:string,href:string):string {return new URL(href,base).toString();}
export async function discoverICloudCalendars(account:ICloudAccount,password:string):Promise<ICloudCalendar[]> {
 if(!(account.appleId||'').trim()||!password.trim())throw new Error('Enter your Apple ID and app-specific password first.');
 const listHome=async(homeUrl:string):Promise<ICloudCalendar[]>=>{
   const {text:listText}=await dav(account,password,homeUrl,`<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><a:calendar-color/></d:prop></d:propfind>`,'1');
   const calendars=parseCalendarList(listText,homeUrl);
   if(!calendars.length)throw new Error('No iCloud calendars were found.');
   account.homeUrl=homeUrl;
   return calendars;
 };
 const candidates:string[]=[];
 if(account.homeUrl)candidates.push(account.homeUrl);
 const hint=(account.calendars||[])[0];
 if(hint){try{const parent=parentCalendarHome(hint);if(!candidates.includes(parent))candidates.push(parent);}catch{/* ignore malformed hint */}}
 for(const candidate of candidates){
   try{return await listHome(candidate);}catch(error){if(error instanceof Error&&error.message.includes('rejected'))throw error;}
 }
 const root='https://caldav.icloud.com/';
 const principalRes=await dav(account,password,root,`<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`);
 const principal=parseHrefInside(principalRes.text,'current-user-principal');
 if(!principal)throw new Error(`iCloud did not return a calendar principal (HTTP ${principalRes.status}).`);
 const principalUrl=absolute(root,principal);
 const homeRes=await dav(account,password,principalUrl,`<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`);
 const home=parseHrefInside(homeRes.text,'calendar-home-set');
 if(!home)throw new Error(`iCloud did not return a calendar home (HTTP ${homeRes.status}).`);
 return listHome(absolute(principalUrl,home));
}

export async function probeICloudCalendar(account:ICloudAccount,password:string,calendar:ICloudCalendar):Promise<void> {
 await dav(account,password,calendar.href,`<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/></d:prop></d:propfind>`,'0','PROPFIND');
}
export async function probeICloudEventExists(account:ICloudAccount,password:string,href:string,currentBaseHref?:string):Promise<'exists'|'deleted'|'unknown'> {
 const url=resolveICloudUrl(href,currentBaseHref);
 try{
  const response=await timedRequest({url,method:'GET',headers:{Authorization:auth(account,password),Accept:'text/calendar'},throw:false});
  record('PROBE-GET',url,response.status,response.text,account);
  if(response.status===404||response.status===410)return 'deleted';
  if(response.status>=200&&response.status<300)return 'exists';
  return 'unknown';
 }catch(error){
  record('PROBE-ERR',url,0,error instanceof Error?error.message:String(error),account);
  return 'unknown';
 }
}

export interface ICloudRemoteItem {href:string;etag:string;calendar:ICloudCalendar;events:CalendarEvent[];rawIcs:string}
export async function fetchICloudEvents(account:ICloudAccount,password:string,calendar:ICloudCalendar):Promise<ICloudRemoteItem[]> {
 const body=`<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"/></c:comp-filter></c:filter></c:calendar-query>`;
 const {text}=await dav(account,password,calendar.href,body,'1','REPORT');
 const items:ICloudRemoteItem[]=[];
 for(const row of parseCalendarResponses(text)){
   const itemHref=absolute(calendar.href,row.href);
   const parsed=parseIcs(row.data,'personal',true);
   if(!parsed.events.length){
     items.push({href:itemHref,etag:row.etag,calendar,events:[],rawIcs:row.data});
     continue;
   }
   for(const event of parsed.events)items.push({href:itemHref,etag:row.etag,calendar,events:[event],rawIcs:row.data});
 }
 return items;
}


export async function createICloudCalendar(account:ICloudAccount,password:string,existing:ICloudCalendar,name:string):Promise<string> {
 const base=existing.href.endsWith('/')?existing.href:existing.href+'/';
 const href=new URL('../'+encodeURIComponent(name.toLowerCase().replace(/[^a-z0-9]+/g,'-')||'focus')+'-'+crypto.randomUUID()+'/',base).toString();
 const body=`<?xml version="1.0"?><c:mkcalendar xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:"><d:set><d:prop><d:displayname>${name.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</d:displayname><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`;
 const response=await timedRequest({url:href,method:'MKCALENDAR',contentType:'application/xml; charset=utf-8',headers:{Authorization:auth(account,password),'Content-Type':'application/xml; charset=utf-8'},body,throw:false});
 record('MKCALENDAR',href,response.status,response.text,account);
 if(response.status===401||response.status===403)throw new Error('iCloud rejected the app-specific password.');
 if(response.status<200||response.status>=300)throw new Error(`Could not create the iCloud ${name} calendar (${response.status}).`);
 return href;
}

export async function pushICloudEvent(account:ICloudAccount,password:string,calendar:ICloudCalendar,event:CalendarEvent,previousHref?:string,fallbackRawIcs?:string):Promise<{href:string;rawIcs:string}> {
 const uid=eventUid(event),filename=uid.replace(/[^\w@.-]/g,'_')+'.ics';
 const href=previousHref?resolveICloudUrl(previousHref,calendar.href):new URL(filename,calendar.href.endsWith('/')?calendar.href:calendar.href+'/').toString();
 let baseIcs=fallbackRawIcs;
 if(previousHref){
   try{
     const existing=await timedRequest({url:href,method:'GET',headers:{Authorization:auth(account,password),Accept:'text/calendar'},throw:false});
     record('GET',href,existing.status,existing.text,account);
     if(existing.status>=200&&existing.status<300&&existing.text.includes('BEGIN:VCALENDAR'))baseIcs=existing.text;
   }catch{/* fall back to cached rawIcs or fresh export */}
 }
 const body=baseIcs?patchIcs(baseIcs,event):exportIcs([event]);
 const response=await timedRequest({url:href,method:'PUT',contentType:'text/calendar; charset=utf-8',headers:{Authorization:auth(account,password),'Content-Type':'text/calendar; charset=utf-8'},body,throw:false});
 record('PUT',href,response.status,response.text,account);
 if(response.status===401||response.status===403)throw new Error('iCloud rejected the app-specific password.');
 if(response.status<200||response.status>=300)throw new Error(`Could not push to iCloud (${response.status}).`);
 return {href,rawIcs:body};
}
export async function deleteICloudEvent(account:ICloudAccount,password:string,href:string,currentBaseHref?:string):Promise<void> {
 const url=resolveICloudUrl(href,currentBaseHref);
 const response=await timedRequest({url,method:'DELETE',headers:{Authorization:auth(account,password)},throw:false});
 record('DELETE',url,response.status,response.text,account);
 if(![200,202,204,404].includes(response.status))throw new Error(`Could not delete the iCloud copy (${response.status}).`);
}
export function pushMap(extensions:Record<string,unknown>|undefined):Record<string,PushMapEntry> {
 const value=extensions?.[KEY];return value&&typeof value==='object'?{...value as Record<string,PushMapEntry>}:{};
}
export function withPushMap(extensions:Record<string,unknown>|undefined,map:Record<string,PushMapEntry>):Record<string,unknown> {return {...extensions,[KEY]:map};}
