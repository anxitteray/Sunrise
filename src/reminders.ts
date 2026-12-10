import type { CalendarEvent } from './model';

/** Metadata for an external reminder agent, never an in-app notification timer. */
export interface ReminderFields {remind?:boolean;remindAt?:string;remindTimezone?:string;remindMode?:'start'|'custom';remindBefore?:number;remindTime?:string}
export const REMINDER_FIELDS=['remind','remind_at','remind_timezone','remind_mode','remind_before','remind_time'] as const;
export interface ReminderDefaults {time:string;timezone:string}
export function deviceTimezone():string {return Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';}
export function validTimezone(zone:string):boolean {try{new Intl.DateTimeFormat('en',{timeZone:zone});return !!zone;}catch{return false;}}
const pad=(n:number)=>String(n).padStart(2,'0');
function wallParts(instant:Date,zone:string):number[] {
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(instant);
  return ['year','month','day','hour','minute','second'].map(key=>Number(parts.find(part=>part.type===key)?.value));
}
function wallUtc(parts:number[]):number {const [y,m,d,h,min,s=0]=parts;const date=new Date(0);date.setUTCFullYear(y,m-1,d);date.setUTCHours(h,min,s,0);return date.getTime();}
export function timestampInZone(instant:Date,zone:string):string {
  const parts=wallParts(instant,zone),[y,m,d,h,min,s]=parts,offset=Math.round((wallUtc(parts)-instant.getTime())/60000),absolute=Math.abs(offset);
  return `${y}-${pad(m)}-${pad(d)}T${pad(h)}:${pad(min)}:${pad(s)}${offset<0?'-':'+'}${pad(Math.floor(absolute/60))}:${pad(absolute%60)}`;
}
/** Reject DST gaps rather than silently moving the user's requested time. */
export function localInstant(local:string,zone:string):Date {
  if(!validTimezone(zone))throw new Error('Choose a valid IANA time zone, for example Asia/Hong_Kong.');
  const match=local.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/);if(!match)throw new Error('Choose a reminder date and time.');
  const desired=match.slice(1).map(Number),target=wallUtc(desired);let candidate=target;
  for(let i=0;i<5;i++){
    const parts=wallParts(new Date(candidate),zone);
    if(parts.slice(0,5).every((part,index)=>part===desired[index]))return new Date(candidate);
    candidate+=target-wallUtc(parts);
  }
  throw new Error('That reminder time does not exist in this time zone (daylight-saving change). Choose another time.');
}
export function parseReminder(data:Record<string,unknown>):ReminderFields {
  return {remind:typeof data.remind==='boolean'?data.remind:undefined,remindAt:typeof data.remind_at==='string'?data.remind_at:undefined,remindTimezone:typeof data.remind_timezone==='string'?data.remind_timezone:undefined,
    remindMode:data.remind_mode==='custom'?'custom':data.remind===true?'start':undefined,remindBefore:typeof data.remind_before==='number'?data.remind_before:undefined,remindTime:typeof data.remind_time==='string'?data.remind_time:undefined};
}
export function prepareReminder(event:CalendarEvent,defaults:ReminderDefaults={time:'09:00',timezone:deviceTimezone()}):CalendarEvent {
  if(!event.remind)return {...event,remindAt:undefined};
  const zone=event.remindTimezone??defaults.timezone;
  if(!validTimezone(zone))throw new Error('Choose a valid reminder time zone.');
  const before=event.remindBefore??0;if(!Number.isInteger(before)||before<0||before>10080)throw new Error('Reminder lead time must be 0–10080 minutes.');
  let at:string;
  if(event.remindMode==='custom'){
    if(!event.remindAt||!/(?:Z|[+-]\d\d:\d\d)$/.test(event.remindAt)||!Number.isFinite(Date.parse(event.remindAt)))throw new Error('Choose a custom reminder date and time.');
    at=timestampInZone(new Date(event.remindAt),zone);
  }else{
    if(!event.date)throw new Error('Add a task date or choose a custom reminder date and time.');
    const time=event.allDay?(event.remindTime??defaults.time):event.start;
    const instant=localInstant(`${event.date}T${time}`,zone);
    at=timestampInZone(new Date(instant.getTime()-(event.allDay?0:before)*60000),zone);
  }
  return {...event,remind:true,remindAt:at,remindTimezone:zone,remindMode:event.remindMode||'start',remindBefore:before,remindTime:event.remindTime||defaults.time};
}
export function reminderYaml(event:CalendarEvent):Record<string,unknown> {
  if(event.remind===undefined)return {};
  const data:Record<string,unknown>={remind:event.remind};
  if(event.remind&&event.remindAt)data.remind_at=event.remindAt;
  if(event.remindTimezone)data.remind_timezone=event.remindTimezone;
  if(event.remindMode)data.remind_mode=event.remindMode;
  if(event.remindBefore!==undefined)data.remind_before=event.remindBefore;
  if(event.remindTime)data.remind_time=event.remindTime;
  return data;
}
