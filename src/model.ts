import ICAL from 'ical.js';
import type { ReminderFields } from './reminders';
export type CalendarId = string;
export interface CalendarDefinition {id:string;name:string;color:string;folder:string;icloudHref?:string;sort?:'custom'|'date'|'starred'|'title'}
export const CALENDAR_COLORS=['blue','purple','green','salmon','notion-red','notion-orange','notion-yellow','notion-green','notion-blue','notion-purple','notion-gray'] as const;
export const CALENDAR_COLOR_NAMES:Record<string,string>={blue:'Rise sky blue',purple:'Rise violet',green:'Rise mint',salmon:'Rise salmon','notion-red':'Notion red','notion-orange':'Notion orange','notion-yellow':'Notion yellow','notion-green':'Notion green','notion-blue':'Notion blue','notion-purple':'Notion purple','notion-gray':'Notion gray'};
export function calendarFolderName(name:string):string {
  const clean=name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').replace(/\s+/g,' ').replace(/^\.+|[. ]+$/g,'').slice(0,80).trim();
  if(!clean)throw new Error('Give the calendar a name with letters or numbers.');
  return /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(clean)?'_'+clean:clean;
}
export interface CalendarEvent extends ReminderFields {
  id: string;
  path?: string;
  title: string;
  date: string;
  /** Last all-day date (inclusive), or exact timed end date. Omitted means date. */
  endDate?: string;
  start: string;
  end: string;
  allDay: boolean;
  calendar: CalendarId;
  location: string;
  url?: string;
  notes: string;
  /** Exact loaded document, only for optimistic merging. Never written into YAML. */
  source?: string;
  /** Original external iCalendar UID, for safe repeated import/export. */
  icsUid?:string;
  /** Recurrence rule pulled from iCloud. These events are display-only in Sunrise. */
  recurrence?:string;
  /** Pulled recurring events are shown but never edited in Sunrise. */
  readOnly?:boolean;
  /** Runtime-only remote modification stamp used during sync; not written to YAML. */
  remoteUpdated?:string;
  /** Checkbox-task metadata. Tasks are ordinary events; these fields persist in the same event YAML. */
  list?:string;
  taskDone?:boolean;
  starred?:boolean;
  archived?:boolean;
  created?:string;
  order?:number;
}
export const CALENDARS: CalendarDefinition[] = [
  { id: 'personal', name: 'Personal', color: 'blue',folder:'Personal' },
  { id: 'work', name: 'Work', color: 'purple',folder:'Work' },
  { id: 'focus', name: 'Focus & wellbeing', color: 'green',folder:'Focus & wellbeing' },
  { id: 'life', name: 'Life & errands', color: 'salmon',folder:'Life & errands' },
];
const EDITABLE_FIELDS=['title','date','endDate','start','end','allDay','calendar','location','url','notes','list','taskDone','starred','archived','order','created','remind','remindAt','remindTimezone','remindMode','remindBefore','remindTime'] as const;
export function eventChanged(base:CalendarEvent,draft:CalendarEvent):boolean {return EDITABLE_FIELDS.some(key=>base[key]!==draft[key]);}
export function eventEndDate(event:CalendarEvent):string {return event.endDate??event.date;}
/** Calendar-day differences must not change across daylight-saving transitions. */
export function dayDistance(from:string,to:string):number {return Math.round((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000);}
export function moveToDate(event:CalendarEvent,date:string):CalendarEvent {
  return {...event,date,endDate:event.endDate===undefined?undefined:dateKey(addDays(localDate(event.endDate),dayDistance(event.date,date)))};
}
function shiftedInstance(event:CalendarEvent,start:string):CalendarEvent {
  const delta=dayDistance(event.date,start),end=eventEndDate(event);
  return {...event,date:start,endDate:event.endDate===undefined?undefined:dateKey(addDays(localDate(end),delta)),recurrence:undefined};
}
/** Materialize recurrence start instances overlapping [first,last]. Display copies only; never persist them. */
export function occurrenceInstances(event:CalendarEvent,first:string,last:string):CalendarEvent[] {
  const duration=dayDistance(event.date,eventEndDate(event)),earliest=dateKey(addDays(localDate(first),-duration));
  if(!event.recurrence)return event.date>=earliest&&event.date<=last?[event]:[];
  if(last<event.date)return [];
  const result:CalendarEvent[]=[];
  try{
    const [hour,minute]=event.start.split(':').map(Number),start=ICAL.Time.fromData({year:Number(event.date.slice(0,4)),month:Number(event.date.slice(5,7)),day:Number(event.date.slice(8,10)),hour:hour||0,minute:minute||0,second:0});
    const iterator=ICAL.Recur.fromString(event.recurrence).iterator(start);
    for(let count=0;count<1000;count++){
      const next=iterator.next();if(!next)break;
      const key=`${next.year}-${String(next.month).padStart(2,'0')}-${String(next.day).padStart(2,'0')}`;
      if(key>last)break;
      if(key>=earliest)result.push(shiftedInstance(event,key));
    }
  }catch{
    if(event.date>=earliest&&event.date<=last)result.push(shiftedInstance(event,event.date));
  }
  return result;
}
export function occursOn(event:CalendarEvent,date:string):boolean {
  return occurrenceInstances(event,date,date).some(instance=>{
    const end=eventEndDate(instance);
    return date>=instance.date&&date<=end&&(instance.allDay||date<end||instance.end!=='00:00');
  });
}
/** Display-only clipping. A segment may end at 24:00; never persist this copy. */
export function daySegment(event:CalendarEvent,date:string):CalendarEvent|null {
  if(event.allDay||!occursOn(event,date))return null;
  return {...event,date,start:date===event.date?event.start:'00:00',end:date===eventEndDate(event)?event.end:'24:00'};
}
export function timedMove(event:CalendarEvent,date:string,start:number):CalendarEvent|null {
  const days=dayDistance(event.date,eventEndDate(event));
  const duration=days*1440+(event.allDay?60:minutes(event.end)-minutes(event.start));
  // Keep the original single-day midnight guard; explicit multi-day ranges retain their duration.
  if(!Number.isInteger(start)||start<0||start>1439||(days===0&&start+duration>1439))return null;
  const end=start+duration,endDate=dateKey(addDays(localDate(date),Math.floor(end/1440)));
  return {...event,date,endDate:endDate===date&&event.endDate===undefined?undefined:endDate,allDay:false,start:timeString(start),end:timeString(end%1440)};
}
export function mergeEventChanges(base:CalendarEvent, draft:CalendarEvent, latest:CalendarEvent):CalendarEvent {
  if(base.id!==latest.id)throw new Error('This note’s ID changed. Reload the note before saving.');
  const merged={...latest};
  for(const field of EDITABLE_FIELDS){
    if(draft[field]===base[field])continue;
    if(latest[field]!==base[field]&&latest[field]!==draft[field])throw new Error(`The note’s ${field} changed outside this editor. Your draft is kept; reload the note or copy your changes before continuing.`);
    Object.assign(merged,{[field]:draft[field]});
  }
  return merged;
}
export function taskTitle(title: string): { task: boolean; done: boolean; label: string } {
  const match = title.match(/^\[( |x|X)?\]\s+(.*)$/s);
  return match ? { task: true, done: /x/i.test(match[1] || ''), label: match[2] } : { task: false, done: false, label: title };
}
export function toggleTitle(title: string): string {
  const t = taskTitle(title);
  return t.task ? `[${t.done ? ' ' : 'x'}] ${t.label}` : title;
}
export function isTaskDone(event: Pick<CalendarEvent,'title'|'taskDone'>): boolean {
  return event.taskDone!==undefined?event.taskDone:taskTitle(event.title).done;
}
export function toggleEventTask(event: CalendarEvent): CalendarEvent {
  const done=isTaskDone(event);
  if(event.date||event.icsUid)return {...event,taskDone:!done};
  return {...event,title:toggleTitle(event.title),taskDone:undefined};
}
export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
export function localDate(key: string): Date { return new Date(`${key}T12:00:00`); }
export function addDays(date: Date, amount: number): Date { const next = new Date(date); next.setDate(next.getDate()+amount); return next; }
export function weekStart(date: Date, monday = true): Date { return addDays(date, -(date.getDay() + (monday ? 6 : 0)) % 7); }
/** Calendar months, not fixed 30-day intervals; clamp Jan 31 to February's last day. */
export function shiftMonths(date: Date, amount: number): Date {
  const target=new Date(date.getFullYear(),date.getMonth()+amount,1,12);
  const last=new Date(target.getFullYear(),target.getMonth()+1,0,12).getDate();
  target.setDate(Math.min(date.getDate(),last));return target;
}
export function monthDays(date: Date, monday = true): Date[] {
  const first=new Date(date.getFullYear(),date.getMonth(),1,12);
  const start=weekStart(first,monday);
  const last=new Date(date.getFullYear(),date.getMonth()+1,0,12);
  const end=addDays(weekStart(last,monday),6);
  const days:Date[]=[];
  for(let day=start;dateKey(day)<=dateKey(end);day=addDays(day,1)) days.push(day);
  return days;
}
export function minutes(time: string): number { const [h,m] = time.split(':').map(Number); return h*60+m; }
export function timeString(value: number): string { return `${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`; }
export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = localDate(value); return !Number.isNaN(d.getTime()) && dateKey(d) === value;
}
export function validTime(value: unknown): value is string { return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value); }
export function eventError(event: CalendarEvent): string | null {
  if (!taskTitle(event.title.trimStart()).label.trim() || /^\[( |x|X)?\]\s*$/.test(event.title.trim())) return 'Give your event or task a title.';
  if(taskTitle(event.title).task&&!event.date)return event.endDate?'Clear the end date of an undated task.':null;
  if (!validDate(event.date)) return 'Choose a valid date.';
  const endDate=eventEndDate(event);
  if (!validDate(endDate)||endDate<event.date) return 'End date must be on or after the start date.';
  if (!event.allDay && (!validTime(event.start) || !validTime(event.end) || (endDate===event.date&&minutes(event.end)<=minutes(event.start)))) return 'End must be after start. For overnight events, choose a later end date.';
  return null;
}
/** Portable, searchable new-note names; existing notes keep their paths. */
export function eventFileName(event:Pick<CalendarEvent,'id'|'title'|'date'>):string {
  const clean=(value:string)=>value.replace(/[<>:"/\\|?*\[\]#^\u0000-\u001f]/g,' ').replace(/\s+/g,' ').replace(/^\.+|[. ]+$/g,'').trim();
  const limit=(value:string,bytes:number)=>{let result='';for(const char of value){if(new TextEncoder().encode(result+char).length>bytes)break;result+=char;}return result.trim().replace(/[. ]+$/g,'');};
  const id=limit(clean(event.id),64)||'event';
  const title=limit(clean(taskTitle(event.title).label),170)||'Event';
  return `${event.date} ${title} ${id}.md`;
}
export interface Positioned { event: CalendarEvent; lane: number; lanes: number }
export interface Overflow {events:CalendarEvent[];start:number;end:number;lane:number;lanes:number}
/** Reserve a readable overflow lane instead of shrinking a crowded group forever. */
export function readableLayout(events:CalendarEvent[],capacity:number,compare?:(a:CalendarEvent,b:CalendarEvent)=>number):{visible:Positioned[];overflow:Overflow[]} {
  const visible:Positioned[]=[],overflow:Overflow[]=[];let group:Positioned[]=[],end=-1;
  const lanes=Math.max(2,Math.floor(capacity));
  const flush=()=>{
    if(!group.length)return;
    if(group[0].lanes<=lanes)visible.push(...group);
    else {const hidden=group.filter(item=>item.lane>=lanes-1).map(item=>item.event);visible.push(...group.filter(item=>item.lane<lanes-1).map(item=>({...item,lanes})));overflow.push({events:hidden,start:Math.min(...hidden.map(item=>minutes(item.start))),end:Math.max(...hidden.map(item=>minutes(item.end))),lane:lanes-1,lanes});}
    group=[];end=-1;
  };
  for(const item of layoutEvents(events,compare)){if(minutes(item.event.start)>=end)flush();group.push(item);end=Math.max(end,minutes(item.event.end));}
  flush();return {visible,overflow};
}
/** Assign lanes within connected overlap groups, rather than hiding intersecting events. */
export function layoutEvents(events: CalendarEvent[],compare?:(a:CalendarEvent,b:CalendarEvent)=>number): Positioned[] {
  const sorted = [...events].sort((a,b) => minutes(a.start)-minutes(b.start) || minutes(b.end)-minutes(a.end));
  const result: Positioned[] = []; let group: Positioned[] = []; let ends: number[] = []; let groupEnd = -1;
  const flush = () => {
    if(compare){const lanes:Positioned[][]=[];for(const item of [...group].sort((a,b)=>compare(a.event,b.event))){let lane=lanes.findIndex(items=>items.every(other=>minutes(item.event.end)<=minutes(other.event.start)||minutes(item.event.start)>=minutes(other.event.end)));if(lane<0){lane=lanes.length;lanes.push([]);}item.lane=lane;lanes[lane].push(item);}ends=new Array(lanes.length);}
    group.forEach(item => item.lanes = ends.length); result.push(...group); group=[]; ends=[];
  };
  for (const event of sorted) {
    const start=minutes(event.start), end=minutes(event.end);
    if (start >= groupEnd) flush();
    let lane=ends.findIndex(value => value<=start); if (lane<0) lane=ends.length;
    ends[lane]=end; group.push({event,lane,lanes:1}); groupEnd=Math.max(groupEnd,end);
  }
  flush(); return result;
}
