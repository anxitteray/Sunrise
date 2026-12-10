import ICAL from 'ical.js';
import { CalendarEvent, addDays, dateKey, eventEndDate, eventError, localDate } from './model';
import { deviceTimezone, localInstant, timestampInZone, validTimezone } from './reminders';

export interface IcsPreview {events:CalendarEvent[];warnings:string[];total:number}
export function eventUid(event:CalendarEvent):string{return event.icsUid||event.id+'@sunrise.local';}
const pad2=(n:number)=>String(n).padStart(2,'0');
function resolveIcalDate(component:ICAL.Component,propName:'dtstart'|'dtend',time:ICAL.Time):Date {
  const tzid=component.getFirstProperty(propName)?.getParameter('tzid');
  if(typeof tzid==='string'&&!ICAL.TimezoneService.has(tzid)){
    if(!validTimezone(tzid))throw new Error('missing VTIMEZONE definition for '+tzid);
    const local=`${time.year}-${pad2(time.month)}-${pad2(time.day)}T${pad2(time.hour)}:${pad2(time.minute)}`;
    return new Date(localInstant(local,tzid).getTime()+time.second*1000);
  }
  return time.toJSDate();
}
function parseValarm(component:ICAL.Component,allDay:boolean,startDate:string,startInstant:Date,endInstant:Date):Partial<CalendarEvent> {
  const alarms=component.getAllSubcomponents('valarm');
  for(const alarm of alarms){
    const action=String(alarm.getFirstPropertyValue('action')||'DISPLAY').toUpperCase();
    if(action==='NONE')continue;
    const triggerProp=alarm.getFirstProperty('trigger');if(!triggerProp)continue;
    const raw=triggerProp.getFirstValue();if(!raw)continue;
    const zone=deviceTimezone();
    let triggerInstant:Date|undefined,beforeMinutes:number|undefined;
    if(raw instanceof ICAL.Time){
      triggerInstant=raw.toJSDate();
      if(!allDay){
        const diff=Math.round((startInstant.getTime()-triggerInstant.getTime())/60000);
        if(Number.isInteger(diff)&&diff>=0&&diff<=10080)beforeMinutes=diff;
      }
    }else if(raw instanceof ICAL.Duration){
      const related=String(triggerProp.getParameter('related')||'START').toUpperCase();
      const anchor=allDay?localDate(startDate):(related==='END'?endInstant:startInstant);
      const offsetSec=raw.toSeconds();
      triggerInstant=new Date(anchor.getTime()+offsetSec*1000);
      if(!allDay&&related!=='END'&&offsetSec<=0){
        const diff=Math.round(-offsetSec/60)||0;
        if(Number.isInteger(diff)&&diff>=0&&diff<=10080)beforeMinutes=diff;
      }
    }
    if(!triggerInstant||!Number.isFinite(triggerInstant.getTime()))continue;
    const remindAt=timestampInZone(triggerInstant,zone);
    if(!allDay&&beforeMinutes!==undefined)return {remind:true,remindAt,remindTimezone:zone,remindMode:'start',remindBefore:beforeMinutes};
    return {remind:true,remindAt,remindTimezone:zone,remindMode:'custom'};
  }
  return {};
}
/** Parse before writing anything. Unsupported events are enumerated, never half-imported. */
export function parseIcs(text:string,calendar:string,allowRecurring=false):IcsPreview {
  if(text.length>10_000_000)throw new Error('ICS is too large (10 MB maximum). Export a smaller calendar.');
  const root=new ICAL.Component(ICAL.parse(text));if(root.name!=='vcalendar')throw new Error('Choose a VCALENDAR .ics file.');
  const components=root.getAllSubcomponents('vevent');if(components.length>10000)throw new Error('Too many events. Export a smaller calendar (10,000 maximum).');
  const todos=root.getAllSubcomponents('vtodo');const result:IcsPreview={events:[],warnings:[],total:components.length+todos.length};const seen=new Set<string>();
  ICAL.TimezoneService.reset();
  try {
    for(const zone of root.getAllSubcomponents('vtimezone')){const id=zone.getFirstPropertyValue('tzid');if(typeof id==='string')ICAL.TimezoneService.register(new ICAL.Timezone({component:zone,tzid:id}),id);}
    for(const component of components){const title=String(component.getFirstPropertyValue('summary')||'Untitled event');
      try {
        const recurring=['rrule','rdate','recurrence-id','exdate'].some(p=>component.hasProperty(p));
        if(recurring&&!allowRecurring)throw new Error('recurring events are not supported yet');
        if(String(component.getFirstPropertyValue('status')).toUpperCase()==='CANCELLED')throw new Error('cancelled event');
        const uid=String(component.getFirstPropertyValue('uid')||'');if(!uid)throw new Error('missing UID');if(seen.has(uid))throw new Error('duplicate UID in this file');seen.add(uid);
        if(!component.hasProperty('dtstart'))throw new Error('missing start');
        const hasEnd=component.hasProperty('dtend')||component.hasProperty('duration');
        const item=new ICAL.Event(component);const start=item.startDate;const allDay=start.isDate;
        const end=hasEnd?item.endDate:undefined;
        if(end&&allDay!==end.isDate)throw new Error('mixed all-day/timed bounds');
        const startInstant=allDay?localDate(`${start.year}-${pad2(start.month)}-${pad2(start.day)}`):resolveIcalDate(component,'dtstart',start);
        let endInstant:Date;
        if(allDay){
          const startDateStr=`${start.year}-${pad2(start.month)}-${pad2(start.day)}`;
          const endDateStr=end?`${end.year}-${pad2(end.month)}-${pad2(end.day)}`:dateKey(addDays(localDate(startDateStr),1));
          endInstant=localDate(endDateStr);
        }else if(end){
          endInstant=component.hasProperty('dtend')?resolveIcalDate(component,'dtend',end):new Date(startInstant.getTime()+item.duration.toSeconds()*1000);
          if(endInstant.getTime()===startInstant.getTime())endInstant=new Date(startInstant.getTime()+30*60000);
        }else{
          endInstant=new Date(startInstant.getTime()+30*60000);
        }
        const startDate=allDay?`${start.year}-${pad2(start.month)}-${pad2(start.day)}`:dateKey(startInstant);
        const endDate=allDay?dateKey(endInstant):dateKey(endInstant);
        const lastDate=allDay?dateKey(addDays(localDate(endDate),-1)):endDate;
        const clock=(date:Date)=>pad2(date.getHours())+':'+pad2(date.getMinutes());
        let startClock=allDay?'09:00':clock(startInstant),endClock=allDay?'10:00':clock(endInstant),finalLastDate=lastDate;
        if(!allDay&&finalLastDate===startDate&&endClock===startClock){
          const bumped=new Date(startInstant.getTime()+30*60000);
          endClock=clock(bumped);finalLastDate=dateKey(bumped);
        }
        const recurrence=component.hasProperty('rrule')?String(component.getFirstPropertyValue('rrule')||''):undefined,modified=String(component.getFirstPropertyValue('last-modified')||component.getFirstPropertyValue('dtstamp')||'');
        const url=String(component.getFirstPropertyValue('url')||'').trim()||undefined;
        const alarmFields=parseValarm(component,allDay,startDate,startInstant,endInstant);
        const event:CalendarEvent={id:crypto.randomUUID(),title,date:startDate,start:startClock,end:endClock,allDay,calendar,location:String(component.getFirstPropertyValue('location')||''),url,notes:String(component.getFirstPropertyValue('description')||''),icsUid:uid,recurrence,readOnly:recurring?true:undefined,remoteUpdated:modified||undefined,...alarmFields};
        if(finalLastDate!==startDate)event.endDate=finalLastDate;
        const error=eventError(event);if(error)throw new Error(error);result.events.push(event);
      }catch(error){result.warnings.push(title+': '+(error instanceof Error?error.message:String(error)));}
    }
  }finally{ICAL.TimezoneService.reset();}
  for(const todo of todos)result.warnings.push(String(todo.getFirstPropertyValue('summary')||'Untitled task')+': VTODO tasks are not supported');
  if(!components.length&&!todos.length)result.warnings.push('No VEVENT entries found.');
  return result;
}

function applySunriseFields(component:ICAL.Component,event:CalendarEvent,uid:string):void {
  if(!component.hasProperty('uid'))component.addPropertyWithValue('uid',uid);
  const setOrRemove=(name:string,value:string|undefined)=>{
    component.removeAllProperties(name);
    if(value)component.addPropertyWithValue(name,value);
  };
  component.removeAllProperties('dtstamp');
  component.addPropertyWithValue('dtstamp',ICAL.Time.fromJSDate(new Date(),true));
  component.removeAllProperties('summary');
  component.addPropertyWithValue('summary',event.title);
  setOrRemove('description',event.notes);
  setOrRemove('location',event.location);
  setOrRemove('url',event.url?.trim());
  component.removeAllProperties('dtstart');
  component.removeAllProperties('dtend');
  component.removeAllProperties('duration');
  if(event.allDay){
    component.addPropertyWithValue('dtstart',ICAL.Time.fromDateString(event.date));
    component.addPropertyWithValue('dtend',ICAL.Time.fromDateString(dateKey(addDays(localDate(eventEndDate(event)),1))));
  }else{
    for(const [key,day,time] of [['dtstart',event.date,event.start],['dtend',eventEndDate(event),event.end]]){
      const date=new Date(day+'T'+time+':00');
      const clock=String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
      if(dateKey(date)!==day||clock!==time)throw new Error(event.title+': local time does not exist in this timezone (DST).');
      component.addPropertyWithValue(key,ICAL.Time.fromJSDate(date,true));
    }
  }
  for(const alarm of component.getAllSubcomponents('valarm')){
    const action=String(alarm.getFirstPropertyValue('action')||'DISPLAY').toUpperCase();
    if(action!=='NONE')component.removeSubcomponent(alarm);
  }
  if(event.remind&&event.remindAt&&Number.isFinite(Date.parse(event.remindAt))){
    const alarm=new ICAL.Component(['valarm',[],[]]);
    alarm.addPropertyWithValue('action','DISPLAY');
    if(!event.allDay&&event.remindMode==='start'&&typeof event.remindBefore==='number'&&Number.isInteger(event.remindBefore)&&event.remindBefore>=0){
      alarm.addPropertyWithValue('trigger',ICAL.Duration.fromSeconds(-event.remindBefore*60));
    }else{
      alarm.addPropertyWithValue('trigger',ICAL.Time.fromJSDate(new Date(event.remindAt),true));
    }
    alarm.addPropertyWithValue('description',event.title);
    component.addSubcomponent(alarm);
  }
}

/** Patch an existing Apple/CalDAV .ics in place, replacing only the fields Sunrise owns and preserving all other properties (ATTENDEE, ATTACH, X-APPLE-STRUCTURED-LOCATION, travel time, etc.). */
export function patchIcs(originalIcs:string,event:CalendarEvent):string {
  const error=eventError(event);if(error)throw new Error(event.title+': '+error);
  const uid=eventUid(event);
  try{
    const root=new ICAL.Component(ICAL.parse(originalIcs));
    if(root.name!=='vcalendar')return exportIcs([event]);
    const events=root.getAllSubcomponents('vevent');
    const target=events.find(c=>String(c.getFirstPropertyValue('uid')||'')===uid)||events[0];
    if(!target)return exportIcs([event]);
    applySunriseFields(target,event,uid);
    return root.toString()+'\r\n';
  }catch{
    return exportIcs([event]);
  }
}

export function exportIcs(events:CalendarEvent[],name='Sunrise'):string {
  const root=new ICAL.Component(['vcalendar',[],[]]);root.addPropertyWithValue('version','2.0');root.addPropertyWithValue('prodid','-//Sunrise for Obsidian//EN');root.addPropertyWithValue('calscale','GREGORIAN');root.addPropertyWithValue('x-wr-calname',name);root.addPropertyWithValue('x-wr-timezone',Intl.DateTimeFormat().resolvedOptions().timeZone);
  const seen=new Set<string>();
  for(const event of events){const error=eventError(event);if(error)throw new Error(event.title+': '+error);const uid=eventUid(event);if(seen.has(uid))throw new Error('Duplicate event UID: '+uid+'. Give those notes unique IDs before export.');seen.add(uid);
    const component=new ICAL.Component(['vevent',[],[]]);
    applySunriseFields(component,event,uid);
    root.addSubcomponent(component);
  }
  return root.toString()+'\r\n';
}
