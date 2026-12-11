import { CalendarEvent, dateKey, eventError, isTaskDone, taskTitle, validDate, validTime } from './model';
import { parseReminder, reminderYaml } from './reminders';

/** Domain-only task support. Calendar never imports the optional Tasks UI. */
export interface TaskListDefinition {id:string;name:string;folder:string;sort?:'custom'|'date'|'starred'|'title'}
export const TASKS_ID='sunrise-tasks';
export const DEFAULT_TASK_LIST:TaskListDefinition={id:'default',name:'My tasks',folder:'My tasks'};
export const TASK_FIELDS=['type','id','title','list','completed','starred','archived','created','order','date','endDate','start','end','allDay','location','icsUid'] as const;
export function parseTask(data:Record<string,unknown>,path:string,source:string,notes:string):CalendarEvent|null {
  if(typeof data.title!=='string'||data.date!==undefined&&data.date!==''&&!validDate(data.date))return null;
  const event:CalendarEvent={id:String(data.id||path),path,source,title:`[${data.completed===true?'x':' '}] ${taskTitle(data.title).label}`,date:typeof data.date==='string'?data.date:'',calendar:typeof data.list==='string'&&data.list?data.list:DEFAULT_TASK_LIST.id,
    list:typeof data.list==='string'&&data.list?data.list:DEFAULT_TASK_LIST.id,starred:data.starred===true,archived:data.archived===true,created:typeof data.created==='string'?data.created:undefined,order:typeof data.order==='number'&&Number.isFinite(data.order)?data.order:0,
    allDay:data.allDay!==false,start:validTime(data.start)?data.start:'09:00',end:validTime(data.end)?data.end:'10:00',location:typeof data.location==='string'?data.location:'',notes,icsUid:typeof data.icsUid==='string'?data.icsUid:undefined,...parseReminder(data)};
  if(data.endDate!==undefined){if(!validDate(data.endDate))return null;event.endDate=data.endDate;}
  if(event.date&&!event.allDay&&(!validTime(data.start)||!validTime(data.end)))return null;
  return eventError(event)?null:event;
}
export function taskYaml(event:CalendarEvent,extraYaml=''):string {
  const title=taskTitle(event.title);
  const values:Record<string,unknown>={type:'sunrise-task',id:event.id,title:title.label,list:event.list||DEFAULT_TASK_LIST.id,completed:isTaskDone(event),starred:!!event.starred,archived:!!event.archived,created:event.created||new Date().toISOString(),order:event.order??0};
  if(event.date){values.date=event.date;values.start=event.start;values.end=event.end;values.allDay=event.allDay;if(event.endDate!==undefined)values.endDate=event.endDate;}
  if(event.location)values.location=event.location;if(event.icsUid)values.icsUid=event.icsUid;
  Object.assign(values,reminderYaml(event));
  return Object.entries(values).map(([key,value])=>`${key}: ${JSON.stringify(value)}`).join('\n')+(extraYaml.trim()?'\n'+extraYaml.trim():'');
}
export type TaskFilter='starred'|'today'|'upcoming'|'completed'|'archive'|'all';
export const TASK_FILTERS=[['starred','Starred','star'],['today','Today','sun'],['upcoming','Upcoming','calendar-days'],['completed','Completed','circle-check'],['archive','Archive','archive']] as const;
export function reorderLists<T extends {id:string}>(items:readonly T[],id:string,target:string,after=false):T[] {
  const result=[...items],from=result.findIndex(item=>item.id===id);if(from<0||id===target||!result.some(item=>item.id===target))return result;
  const [moved]=result.splice(from,1);result.splice(result.findIndex(item=>item.id===target)+(after?1:0),0,moved);return result;
}
export function tasksFor(events:readonly CalendarEvent[],filter:TaskFilter|string,today=dateKey(new Date())):CalendarEvent[] {
  return events.filter(event=>{
    const task=taskTitle(event.title);if(!task.task)return false;
    const done=isTaskDone(event);
    if(filter==='archive')return !!event.archived;
    if(event.archived)return false;
    if(filter==='completed')return done;
    if(done)return false;
    if(filter==='all')return true;
    if(filter==='starred')return !!event.starred;
    if(filter==='today')return !!event.date&&event.date<=today;
    if(filter==='upcoming')return event.date>today;
    if(filter.startsWith('cal:'))return event.calendar===filter.slice(4);
    return (event.list||event.calendar)===(filter.startsWith('list:')?filter.slice(5):filter);
  }).sort((a,b)=>(a.order??0)-(b.order??0)||(a.date||'9999').localeCompare(b.date||'9999')||a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
}
