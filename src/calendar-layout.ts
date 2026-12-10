import { CalendarEvent, CalendarDefinition, occursOn, occurrenceInstances, taskTitle, dayDistance, eventEndDate, minutes } from './model';

/** Date-spanning timed events of a day or longer belong only in the date band. */
export function dateBandEvent(event:CalendarEvent):boolean {
  return event.allDay||dayDistance(event.date,eventEndDate(event))*1440+minutes(event.end)-minutes(event.start)>=1440;
}

/** Tasks are their own visibility bucket, not an intersection with their calendar. */
export function calendarVisible(event:CalendarEvent, visible:ReadonlySet<string>, tasks:boolean):boolean {
  return taskTitle(event.title).task ? tasks&&!!event.date&&!event.archived : visible.has(event.calendar);
}
export function calendarOrder(calendars:readonly CalendarDefinition[]):(a:CalendarEvent,b:CalendarEvent)=>number {
  const ranks=new Map(calendars.map((c,i)=>[c.id,i]));
  return (a,b)=>(ranks.get(a.calendar)??calendars.length)-(ranks.get(b.calendar)??calendars.length)
    ||Number(b.allDay)-Number(a.allDay)||a.date.localeCompare(b.date)||a.start.localeCompare(b.start)
    ||a.title.localeCompare(b.title)||(a.path??a.id).localeCompare(b.path??b.id);
}
export function reorderCalendars(calendars:readonly CalendarDefinition[],id:string,target:string,after=false):CalendarDefinition[] {
  const result=[...calendars],from=result.findIndex(c=>c.id===id);
  if(from<0||id===target||!result.some(c=>c.id===target))return result;
  const [moved]=result.splice(from,1);result.splice(result.findIndex(c=>c.id===target)+(after?1:0),0,moved);return result;
}
export interface DateSpan {event:CalendarEvent;start:number;end:number;row:number;before:boolean;after:boolean}
/** One rectangle per event per visible date row; a midnight end is exclusive. */
export function dateSpans(events:readonly CalendarEvent[],days:readonly string[],compare:(a:CalendarEvent,b:CalendarEvent)=>number):DateSpan[] {
  const rows:boolean[][]=[],spans:DateSpan[]=[];
  const expanded=events.flatMap(event=>occurrenceInstances(event,days[0],days[days.length-1]));
  for(const event of [...expanded].sort(compare)){
    const covered=days.map((day,i)=>occursOn(event,day)?i:-1).filter(i=>i>=0);if(!covered.length)continue;
    const start=covered[0],end=covered[covered.length-1];let row=rows.findIndex(used=>covered.every(i=>!used[i]));
    if(row<0){row=rows.length;rows.push([]);}covered.forEach(i=>rows[row][i]=true);
    spans.push({event,start,end,row,before:event.date<days[0],after:occursOn(event,nextDate(days[days.length-1]))});
  }
  return spans;
}
function nextDate(key:string):string {const d=new Date(key+'T12:00:00');d.setDate(d.getDate()+1);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
