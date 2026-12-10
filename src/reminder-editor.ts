import { setIcon } from 'obsidian';
import type { CalendarEvent } from './model';
import { localInstant, prepareReminder, ReminderDefaults, timestampInZone } from './reminders';

export function renderReminder(parent:HTMLElement,event:CalendarEvent,defaults:ReminderDefaults):()=>void {
  const section=parent.createDiv({cls:'rise-reminder'}),row=section.createDiv({cls:'rise-reminder-head'});
  const toggle=row.createEl('button',{cls:'rise-icon rise-reminder-toggle',attr:{type:'button','aria-label':'Enable reminder marker'}});row.createSpan({text:'Reminder'});
  const fields=section.createDiv({cls:'rise-reminder-fields'}),hint=section.createEl('p',{cls:'rise-reminder-hint',text:'Metadata for an external agent. Sunrise does not send alerts.'});
  const make=(label:string,type:string,value:string)=>{const wrap=fields.createEl('label',{cls:'rise-field'});wrap.createSpan({text:label});const input=wrap.createEl('input',{value,attr:{type,'aria-label':label}});return input;};
  const modeWrap=fields.createEl('label',{cls:'rise-field'});modeWrap.createSpan({text:'When'});const mode=modeWrap.createEl('select',{attr:{'aria-label':'Reminder schedule'}});
  mode.createEl('option',{value:'start',text:'Follow event / task date'});mode.createEl('option',{value:'custom',text:'Custom date and time'});mode.value=event.remindMode||'start';
  const before=make('Minutes before start','number',String(event.remindBefore??0));before.min='0';before.max='10080';before.step='1';
  const time=make('All-day reminder time','time',event.remindTime||defaults.time);
  let customLocal='';if(event.remindAt)try{customLocal=timestampInZone(new Date(event.remindAt),event.remindTimezone||defaults.timezone).slice(0,16);}catch{/* Invalid external metadata is shown by validation below. */}
  const custom=make('Custom reminder date and time','datetime-local',customLocal);
  const timezone=make('Reminder time zone','text',event.remindTimezone||defaults.timezone);
  const output=fields.createDiv({cls:'rise-reminder-at',attr:{role:'status','aria-live':'polite'}});
  const customChanged=()=>{event.remindAt=undefined;if(custom.value)try{event.remindAt=timestampInZone(localInstant(custom.value,timezone.value.trim()),timezone.value.trim());}catch{/* Inline validation below keeps an invalid draft unsaved. */}};
  const refresh=()=>{
    fields.hidden=!event.remind;hint.hidden=!event.remind;toggle.setAttribute('aria-pressed',String(!!event.remind));toggle.setAttribute('aria-label',event.remind?'Disable reminder marker':'Enable reminder marker');toggle.toggleClass('is-active',!!event.remind);setIcon(toggle,event.remind?'bell-ring':'bell');
    const manual=event.remindMode==='custom';mode.value=event.remindMode||'start';custom.closest<HTMLElement>('.rise-field')!.hidden=!manual;time.closest<HTMLElement>('.rise-field')!.hidden=manual||!event.allDay;before.closest<HTMLElement>('.rise-field')!.hidden=manual||event.allDay;
    if(event.remind){let message='';try{message=prepareReminder(event,defaults).remindAt||'';}catch(error){message=error instanceof Error?error.message:String(error);}if(output.textContent!==message)output.textContent=message;}
  };
  toggle.addEventListener('click',()=>{event.remind=!event.remind;if(event.remind){event.remindMode??=event.date?'start':'custom';event.remindTimezone||=defaults.timezone;event.remindTime||=defaults.time;}refresh();});
  mode.addEventListener('change',()=>{event.remindMode=mode.value as 'start'|'custom';if(event.remindMode==='custom')customChanged();refresh();});
  before.addEventListener('input',()=>{event.remindBefore=before.value===''?0:Number(before.value);refresh();});
  time.addEventListener('input',()=>{event.remindTime=time.value;refresh();});
  custom.addEventListener('input',()=>{customChanged();refresh();});
  timezone.addEventListener('input',()=>{event.remindTimezone=timezone.value.trim();if(event.remindMode==='custom')customChanged();refresh();});
  // Only OTHER form fields need this fallback. Native selects dispatch input
  // before change: resetting mode.value during its bubbling input event erases
  // the user's new selection before our change handler can read it.
  const parentChanged=(change:Event)=>{if(!(change.target instanceof Node)||!section.contains(change.target))refresh();};
  parent.addEventListener('input',parentChanged);parent.addEventListener('change',parentChanged);parent.addEventListener('click',parentChanged);refresh();return refresh;
}
