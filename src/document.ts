import type { CalendarEvent } from './model';
import { REMINDER_FIELDS, reminderYaml } from './reminders';

/** Keep the Markdown body separate from YAML; never trim meaningful whitespace. */
export function splitEventDocument(content:string):{yaml:string;body:string;notes:string}|null {
  const match=content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if(!match)return null;
  const body=content.slice(match[0].length);
  return {yaml:match[1],body,notes:body.replace(/^\r?\n/,'')};
}
/** Reuse the original body verbatim for metadata-only saves (including CRLF). */
export function eventBody(previous:string|undefined,notes:string):string {
  const parsed=previous===undefined?null:splitEventDocument(previous);
  return parsed&&parsed.notes===notes?parsed.body:`\n${notes}`;
}
export const EVENT_FIELDS=['type','id','title','date','endDate','start','end','allDay','calendar','location','url','icsUid','recurrence','readOnly','list','taskDone','starred','archived','created','order',...REMINDER_FIELDS] as const;
/** JSON-quoted strings are safe under YAML 1.1 (PyYAML) AND YAML 1.2. */
export function eventYaml(event:CalendarEvent,extraYaml=''):string {
  const values:Record<string,unknown>={type:'rise-event',id:event.id,title:event.title,date:event.date,start:event.start,end:event.end,allDay:event.allDay,calendar:event.calendar,location:event.location,...reminderYaml(event)};
  if(event.endDate!==undefined)values.endDate=event.endDate;
  if(event.url)values.url=event.url;
  if(event.icsUid)values.icsUid=event.icsUid;
  if(event.recurrence)values.recurrence=event.recurrence;
  if(event.readOnly!==undefined)values.readOnly=event.readOnly;
  if(event.list)values.list=event.list;
  if(event.taskDone!==undefined)values.taskDone=event.taskDone;
  if(event.starred!==undefined)values.starred=event.starred;
  if(event.archived!==undefined)values.archived=event.archived;
  if(event.created)values.created=event.created;
  if(event.order!==undefined)values.order=event.order;
  return Object.entries(values).map(([key,value])=>`${key}: ${JSON.stringify(value)}`).join('\n')+(extraYaml.trim()?`\n${extraYaml.trim()}`:'');
}
