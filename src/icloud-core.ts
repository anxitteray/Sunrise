import { CalendarEvent, validDate } from './model';
export interface ICloudCalendar {href:string;name:string;color?:string}
export interface ICloudAccount {appleId?:string;calendars?:string[];homeUrl?:string;focusCalendarHref?:string;twoWay?:boolean}
export function isICloudTwoWayEnabled(account?:ICloudAccount):boolean {return account?.twoWay===true;}

/** Permanent iCloud calendar/event identity: decoded pathname only (ignores ephemeral pXX-caldav shard host, :443 port, %40 vs @ encoding, and trailing slash). */
export function iCloudCalendarKey(href?:string):string {
 const raw=(href||'').trim();if(!raw)return '';
 let path:string;
 try{path=new URL(raw).pathname;}
 catch{path=raw;}
 try{path=decodeURIComponent(path);}catch{/* keep raw path if malformed escape */}
 return path.replace(/\/+$/,'').toLowerCase();
}

/** Rebase a stored iCloud calendar/event URL onto the current Apple server origin while keeping its permanent pathname. */
export function resolveICloudUrl(storedHref:string,currentBaseHref?:string):string {
 const raw=(storedHref||'').trim();if(!raw)return '';
 if(!currentBaseHref)return raw;
 try{
  const base=new URL(currentBaseHref);
  const path=raw.startsWith('/')?raw:new URL(raw).pathname;
  return new URL(path,base.origin).toString();
 }catch{return raw;}
}

/** True when a calendar is bound to iCloud (`icloudHref` set) but currently toggled off in `selected`. */
export function isICloudCalendarHidden(icloudHref:string|undefined,selected:string[]):boolean {
 const key=iCloudCalendarKey(icloudHref);
 if(!key)return false;
 const selectedKeys=new Set(selected.map(iCloudCalendarKey).filter(Boolean));
 return !selectedKeys.has(key);
}

/**
 * Resolve the Apple iCloud calendar used for Focus timer events:
 * - If `focusCalendarHref` is explicitly set (non-empty), match strictly by permanent path ID.
 * - If `focusCalendarHref` is `undefined` (not yet chosen), preselect an Apple calendar named `Focus` if one exists.
 * - If `focusCalendarHref` is `''` (explicitly None) or no match exists, return `undefined` (never fall back to another calendar).
 */
export function resolveFocusICloudCalendar(calendars:ICloudCalendar[],focusCalendarHref?:string):ICloudCalendar|undefined {
 if(focusCalendarHref===''){return undefined;}
 if(focusCalendarHref){
  const targetKey=iCloudCalendarKey(focusCalendarHref);
  return calendars.find(c=>iCloudCalendarKey(c.href)===targetKey);
 }
 return calendars.find(c=>c.name.trim().toLocaleLowerCase()==='focus');
}

const SUNRISE_PALETTE_RGB:Array<[string,number,number,number]>=[
 ['blue',75,131,242],['purple',116,99,230],['green',56,161,105],['salmon',224,108,117],
 ['notion-red',238,0,14],['notion-orange',254,113,50],['notion-yellow',245,184,0],
 ['notion-green',46,160,67],['notion-blue',47,128,237],['notion-purple',142,68,173],['notion-gray',142,142,147]
];
export function mapAppleColorToSunrise(hex?:string):string {
 const m=(hex||'').trim().match(/^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
 if(!m)return 'notion-blue';
 const n=parseInt(m[1],16),r=(n>>16)&255,g=(n>>8)&255,b=n&255;
 let best='notion-blue',bestDist=Infinity;
 for(const [name,pr,pg,pb] of SUNRISE_PALETTE_RGB){
  const d=(r-pr)**2+(g-pg)**2+(b-pb)**2;
  if(d<bestDist){bestDist=d;best=name;}
 }
 return best;
}

const xmlEntity=(text:string)=>text.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi,(raw,entity)=>{
 const lower=entity.toLowerCase();
 if(lower==='amp')return '&';if(lower==='lt')return '<';if(lower==='gt')return '>';if(lower==='quot')return '"';if(lower==='apos')return "'";
 const code=lower[1]==='x'?parseInt(lower.slice(2),16):parseInt(lower.slice(1),10);return Number.isFinite(code)?String.fromCodePoint(code):raw;
});
export function xmlTagValues(text:string,tag:string):string[] {
 const re=new RegExp(`<(?:[a-z0-9_.-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-z0-9_.-]+:)?${tag}\\s*>`,'gi');
 return [...text.matchAll(re)].map(m=>{
  const value=m[1].trim(),cdata=value.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
  return cdata?cdata[1].trim():xmlEntity(value).trim();
 });
}
function parseXmlDoc(text:string):Document|undefined {
 try{
  if(typeof DOMParser==='undefined')return undefined;
  const clean=text.replace(/^\uFEFF/,'').trim();if(!clean)return undefined;
  const doc=new DOMParser().parseFromString(clean,'application/xml');
  return doc.getElementsByTagName('parsererror').length?undefined:doc;
 }catch{return undefined;}
}
function descendants(node:Element,tag:string):Element[] {
 const wanted=tag.toLowerCase();
 return Array.from(node.getElementsByTagName('*')).filter(item=>item.localName.toLowerCase()===wanted) as Element[];
}
export function parseHrefInside(text:string,parentTag:string):string {
 const doc=parseXmlDoc(text);
 if(doc){
  const wanted=parentTag.toLowerCase();
  for(const parent of Array.from(doc.getElementsByTagName('*')).filter(item=>item.localName.toLowerCase()===wanted)){
   for(const hrefEl of descendants(parent,'href')){
    const value=hrefEl.textContent?.trim()||'';if(value)return value;
   }
  }
 }
 for(const block of xmlTagValues(text,parentTag)){
  for(const value of xmlTagValues(block,'href'))if(value)return value;
 }
 return '';
}
export function parseCalendarList(listText:string,homeUrl:string):ICloudCalendar[] {
 const calendars:ICloudCalendar[]=[],seen=new Set<string>(),doc=parseXmlDoc(listText);
 const add=(href:string,name:string,color?:string)=>{
  if(!href)return;
  const url=new URL(href,homeUrl).toString();
  if(seen.has(url))return;seen.add(url);
  const cleanColor=(color||'').trim();
  calendars.push({href:url,name:name||href.split('/').filter(Boolean).pop()||'Calendar',...(cleanColor?{color:cleanColor}:{})});
 };
 const rows=doc?Array.from(doc.getElementsByTagName('*')).filter(item=>item.localName.toLowerCase()==='response'):[];
 if(rows.length){
  for(const row of rows){
   const href=descendants(row,'href')[0]?.textContent?.trim()||'';
   const types=descendants(row,'resourcetype');
   if(!href||!types.some(type=>descendants(type,'calendar').length>0))continue;
   const name=descendants(row,'displayname').map(el=>el.textContent?.trim()||'').find(Boolean)||'';
   const color=descendants(row,'calendar-color').map(el=>el.textContent?.trim()||'').find(Boolean)||'';
   add(href,name,color);
  }
  return calendars;
 }
 for(const item of xmlTagValues(listText,'response')){
  const href=xmlTagValues(item,'href')[0]||'';
  const types=xmlTagValues(item,'resourcetype');
  if(!href||!types.some(type=>/<(?:[a-z0-9_.-]+:)?calendar(?:\s|\/|>)/i.test(type)))continue;
  const name=xmlTagValues(item,'displayname').find(Boolean)||'';
  const color=xmlTagValues(item,'calendar-color').find(Boolean)||'';
  add(href,name,color);
 }
 return calendars;
}
export function parseCalendarResponses(reportText:string):Array<{href:string;etag:string;data:string}> {
 const out:Array<{href:string;etag:string;data:string}>=[],doc=parseXmlDoc(reportText);
 const rows=doc?Array.from(doc.getElementsByTagName('*')).filter(item=>item.localName.toLowerCase()==='response'):[];
 if(rows.length){
  for(const row of rows){
   const href=descendants(row,'href')[0]?.textContent?.trim()||'';
   const data=descendants(row,'calendar-data')[0]?.textContent?.trim()||'';
   if(!href||!data)continue;
   const etag=descendants(row,'getetag')[0]?.textContent?.trim()||'';
   out.push({href,etag,data});
  }
  return out;
 }
 for(const item of xmlTagValues(reportText,'response')){
  const href=xmlTagValues(item,'href')[0]||'';
  const data=xmlTagValues(item,'calendar-data')[0]||'';
  if(!href||!data)continue;
  const etag=xmlTagValues(item,'getetag')[0]||'';
  out.push({href,etag,data});
 }
 return out;
}
export function parentCalendarHome(calendarHref:string):string {
 const normalized=calendarHref.endsWith('/')?calendarHref:calendarHref+'/';
 return new URL('..',normalized).toString();
}
export function targetICloudCalendar(event:CalendarEvent,calendarName:string,calendars:ICloudCalendar[],selected:string[],icloudHref?:string):ICloudCalendar|undefined {
 const selectedKeys=new Set(selected.map(iCloudCalendarKey).filter(Boolean));
 const enabled=calendars.filter(c=>selectedKeys.has(iCloudCalendarKey(c.href)));
 if(icloudHref){
  const key=iCloudCalendarKey(icloudHref);
  return enabled.find(c=>iCloudCalendarKey(c.href)===key);
 }
 const wanted=calendarName.trim().toLocaleLowerCase();
 return enabled.find(c=>c.name.trim().toLocaleLowerCase()===wanted);
}
export function shouldStayLocal(event:CalendarEvent):boolean {return !validDate(event.date)||event.archived===true;}

export function iCloudEventHash(event:CalendarEvent):string {
 const remindInstant=event.remind&&event.remindAt&&Number.isFinite(Date.parse(event.remindAt))?Date.parse(event.remindAt):'';
 return JSON.stringify([event.title,event.date,event.endDate||'',event.start,event.end,event.allDay,event.location,event.url||'',event.notes,event.recurrence||'',!!event.remind,remindInstant]);
}
export function maskAppleId(id:string):string {
 const clean=id.trim(),at=clean.lastIndexOf('@');if(at<=0)return clean?'•••':'';
 return clean[0]+'***'+clean.slice(at);
}
export function normalizedEventUid(event:Pick<CalendarEvent,'id'|'icsUid'>):string {
 return (event.icsUid||event.id+'@sunrise.local').trim().toLowerCase();
}
export function eventContentSignature(event:Pick<CalendarEvent,'calendar'|'title'|'date'|'endDate'|'start'|'end'|'allDay'>):string {
 return JSON.stringify([event.calendar,event.title.trim(),event.date,event.endDate||'',event.allDay?'':event.start,event.allDay?'':event.end,event.allDay]);
}
export function dedupeEventsByUid(events:readonly CalendarEvent[],preferredIds?:ReadonlySet<string>):{unique:CalendarEvent[];duplicates:CalendarEvent[]} {
 const byKey=new Map<string,CalendarEvent>();
 const duplicates:CalendarEvent[]=[];
 const score=(e:CalendarEvent)=>(preferredIds?.has(e.id)?4:0)+(e.taskDone!==undefined?2:0)+(e.notes?1:0);
 for(const event of events){
  const key=event.icsUid?`uid:${event.icsUid.trim().toLowerCase()}`:`id:${event.id}`;
  const existing=byKey.get(key);
  if(!existing){byKey.set(key,event);continue;}
  if(score(event)>score(existing)){
   duplicates.push(existing);
   byKey.set(key,event);
  }else{
   duplicates.push(event);
  }
 }
 return {unique:Array.from(byKey.values()),duplicates};
}
export interface PendingPushEntry {op:'upsert'|'delete';updated:string}
const PENDING_KEY='icloudPendingPushes';
export function pendingPushMap(extensions:Record<string,unknown>|undefined):Record<string,PendingPushEntry> {
 const value=extensions?.[PENDING_KEY];
 if(!value||typeof value!=='object')return {};
 const out:Record<string,PendingPushEntry>={};
 for(const [id,entry] of Object.entries(value as Record<string,unknown>)){
  if(entry&&typeof entry==='object'&&((entry as PendingPushEntry).op==='upsert'||(entry as PendingPushEntry).op==='delete')){
   out[id]={op:(entry as PendingPushEntry).op,updated:String((entry as PendingPushEntry).updated||'')};
  }
 }
 return out;
}
export function withPendingPushMap(extensions:Record<string,unknown>|undefined,pending:Record<string,PendingPushEntry>):Record<string,unknown> {
 return {...extensions,[PENDING_KEY]:pending};
}
/**
 * Guard against false local deletion during pullICloud():
 * Only consider a local event potentially deleted on Apple when its href AND UID were both absent
 * from the synced calendar's REPORT, it has no pending local push, and it is past the grace window.
 * Caller must still confirm with a direct 404/410 probe before removing the local file.
 */
export function shouldProbeMissingLocalEvent(args:{
 entryHref:string;
 entryUpdated?:string;
 local:Pick<CalendarEvent,'id'|'icsUid'>;
 seenHrefs:ReadonlySet<string>;
 seenUids:ReadonlySet<string>;
 syncedKeys:ReadonlySet<string>;
 pending:Readonly<Record<string,PendingPushEntry>>;
 now?:number;
 graceMs?:number;
}):boolean {
 const entryKey=iCloudCalendarKey(args.entryHref);
 if(!entryKey||args.seenHrefs.has(entryKey))return false;
 if(!Array.from(args.syncedKeys).some(key=>entryKey.startsWith(key+'/')))return false;
 if(args.seenUids.has(normalizedEventUid(args.local)))return false;
 if(args.pending[args.local.id])return false;
 const pushed=Date.parse(args.entryUpdated||'')||0;
 const now=args.now??Date.now(),grace=args.graceMs??60000;
 if(pushed&&now-pushed<grace)return false;
 return true;
}
export interface SyncLogEntry {
 time:string;
 added:string[];
 updated:string[];
 deleted:string[];
 pushed:string[];
}
const SYNC_LOG_KEY='icloudSyncLog';
export function syncLogEntries(extensions:Record<string,unknown>|undefined):SyncLogEntry[] {
 const raw=extensions?.[SYNC_LOG_KEY];
 if(!Array.isArray(raw))return [];
 return raw.filter((item):item is SyncLogEntry=>!!item&&typeof item==='object'&&typeof (item as SyncLogEntry).time==='string').map(item=>({
  time:item.time,
  added:Array.isArray(item.added)?item.added.map(String):[],
  updated:Array.isArray(item.updated)?item.updated.map(String):[],
  deleted:Array.isArray(item.deleted)?item.deleted.map(String):[],
  pushed:Array.isArray(item.pushed)?item.pushed.map(String):[]
 }));
}
export function appendSyncLog(extensions:Record<string,unknown>|undefined,entry:SyncLogEntry,maxEntries=30):Record<string,unknown> {
 const list=syncLogEntries(extensions);
 list.unshift(entry);
 return {...extensions,[SYNC_LOG_KEY]:list.slice(0,maxEntries)};
}
export function formatSyncLogEntry(entry:SyncLogEntry):string {
 const stamp=entry.time.replace('T',' ').replace(/\.\d+Z$/,'Z');
 const parts:string[]=[];
 if(entry.added.length)parts.push(`+${entry.added.length} added (${entry.added.join(', ')})`);
 if(entry.updated.length)parts.push(`~${entry.updated.length} updated (${entry.updated.join(', ')})`);
 if(entry.pushed.length)parts.push(`↑${entry.pushed.length} pushed (${entry.pushed.join(', ')})`);
 if(entry.deleted.length)parts.push(`-${entry.deleted.length} trashed (${entry.deleted.join(', ')})`);
 return `${stamp} — ${parts.length?parts.join('; '):'No changes'}`;
}
