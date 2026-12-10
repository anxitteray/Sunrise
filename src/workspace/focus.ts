import { Notice } from 'obsidian';
import type CalendarPlugin from '../calendar-plugin';
import { CalendarExtensionContext } from '../extensions';
import { CalendarEvent, dateKey, eventEndDate, timeString } from '../model';
import { deviceTimezone, timestampInZone } from '../reminders';
import { action } from './ui';

type FocusPhase='focus'|'break';
type FocusStatus='running'|'paused';
interface FocusState {phase:FocusPhase;status:FocusStatus;startedAt:string;endsAt:string;remainingMs:number;eventId?:string}
type FocusPending={kind:'push';event:CalendarEvent}|{kind:'delete';id:string};
export const FOCUS_CHOICES=[5,10,15,20,25] as const;
type FocusMinutes=typeof FOCUS_CHOICES[number];
const BREAK_MS=5*60*1000,STATE_KEY='focusTimer',PENDING_KEY='focusPendingOps',MINUTES_KEY='focusMinutes';
const cleanEvent=(event:CalendarEvent):CalendarEvent=>({...event,source:undefined,remoteUpdated:undefined});

export class FocusModule {
  private timer:number|undefined;
  private advancing=false;
  private flushing=false;
  private online=()=>{void this.flushPending();};
  private resumeTick=()=>{if(typeof document==='undefined'||!document.hidden)this.tick();};
  constructor(private plugin:CalendarPlugin){
    this.timer=window.setInterval(()=>this.tick(),1000);
    window.addEventListener('online',this.online);
    window.addEventListener('focus',this.resumeTick);
    document.addEventListener('visibilitychange',this.resumeTick);
    window.setTimeout(()=>void this.flushPending(),1200);
  }
  destroy():void {
    window.clearInterval(this.timer);
    window.removeEventListener('online',this.online);
    window.removeEventListener('focus',this.resumeTick);
    document.removeEventListener('visibilitychange',this.resumeTick);
  }
  private state():FocusState|undefined {
    const raw=this.plugin.settings.extensions?.[STATE_KEY];if(!raw||typeof raw!=='object')return undefined;
    const value=raw as Partial<FocusState>;
    if((value.phase!=='focus'&&value.phase!=='break')||(value.status!=='running'&&value.status!=='paused')||typeof value.endsAt!=='string')return undefined;
    return {phase:value.phase,status:value.status,startedAt:typeof value.startedAt==='string'?value.startedAt:new Date().toISOString(),endsAt:value.endsAt,remainingMs:typeof value.remainingMs==='number'?value.remainingMs:0,eventId:typeof value.eventId==='string'?value.eventId:undefined};
  }
  private async writeState(state?:FocusState):Promise<void> {
    this.plugin.settings.extensions={...this.plugin.settings.extensions,[STATE_KEY]:state};
    await this.plugin.saveData(this.plugin.settings);
  }
  private pending():FocusPending[] {
    const raw=this.plugin.settings.extensions?.[PENDING_KEY];if(!Array.isArray(raw))return [];
    return raw.filter(item=>item&&typeof item==='object'&&((item as {kind?:string}).kind==='push'||(item as {kind?:string}).kind==='delete')) as FocusPending[];
  }
  private async writePending(items:FocusPending[]):Promise<void> {
    this.plugin.settings.extensions={...this.plugin.settings.extensions,[PENDING_KEY]:items};
    await this.plugin.saveData(this.plugin.settings);
  }
  private async addPending(item:FocusPending):Promise<void> {
    const id=item.kind==='push'?item.event.id:item.id;
    const items=this.pending().filter(existing=>(existing.kind==='push'?existing.event.id:existing.id)!==id||existing.kind!==item.kind);
    items.push(item);await this.writePending(items);
  }
  private async removePendingFor(id:string):Promise<void> {await this.writePending(this.pending().filter(item=>(item.kind==='push'?item.event.id:item.id)!==id));}
  async flushPending():Promise<void> {
    if(this.flushing||!navigator.onLine)return;this.flushing=true;
    try{
      for(const item of this.pending()){
        try{
          if(item.kind==='push')await this.plugin.focusPush(item.event);else await this.plugin.focusDelete(item.id);
          const id=item.kind==='push'?item.event.id:item.id;await this.writePending(this.pending().filter(existing=>existing.kind!==item.kind||(existing.kind==='push'?existing.event.id:existing.id)!==id));
        }catch{break;}
      }
    }finally{this.flushing=false;}
  }
  private focusMinutes():FocusMinutes {
    const raw=this.plugin.settings.extensions?.[MINUTES_KEY];
    return typeof raw==='number'&&(FOCUS_CHOICES as readonly number[]).includes(raw)?raw as FocusMinutes:25;
  }
  private focusMs():number {return this.focusMinutes()*60*1000;}
  private async setFocusMinutes(minutes:FocusMinutes,context:CalendarExtensionContext):Promise<void> {
    this.plugin.settings.extensions={...this.plugin.settings.extensions,[MINUTES_KEY]:minutes};
    await this.plugin.saveData(this.plugin.settings);
    context.refresh();
  }
  private remaining(state:FocusState):number {return state.status==='paused'?state.remainingMs:Math.max(0,Date.parse(state.endsAt)-Date.now());}
  private tick():void {
    const state=this.state(),left=state?this.remaining(state):0;
    for(const el of Array.from(document.querySelectorAll<HTMLElement>('.rise-focus-time')))el.textContent=state?formatClock(left):formatClock(this.focusMs());
    if(state?.status==='running'&&left<=0)void this.advance();
  }
  private async advance():Promise<void> {
    if(this.advancing)return;this.advancing=true;
    try{
      const state=this.state();if(!state||state.status!=='running'||this.remaining(state)>0)return;
      await this.writeState(undefined);
      new Notice('Focus session finished.');
      this.plugin.refreshViews();
    }finally{this.advancing=false;}
  }
  private async createPhaseEvent(phase:FocusPhase,duration:number):Promise<{event:CalendarEvent;startMs:number;endMs:number}> {
    const startMs=Date.now(),endMs=startMs+duration,ringStart=new Date(endMs),ringEnd=new Date(endMs+BREAK_MS),target=await this.plugin.resolveFocusCalendar();
    const mins=Math.max(1,Math.round(duration/60000));
    const event:CalendarEvent={
      id:crypto.randomUUID(),
      title:phase==='focus'?`Focus done (${mins}m)`:'Break done',
      date:dateKey(ringStart),
      start:timeString(ringStart.getHours()*60+ringStart.getMinutes()),
      end:timeString(ringEnd.getHours()*60+ringEnd.getMinutes()),
      allDay:false,
      calendar:target.calendar,
      location:'',
      notes:'Created by Sunrise Focus timer.',
      remind:true,
      remindMode:'start',
      remindAt:timestampInZone(ringStart,deviceTimezone()),
      remindTimezone:deviceTimezone(),
      remindBefore:0
    };
    const endDay=dateKey(ringEnd);if(endDay!==event.date)event.endDate=endDay;
    await this.plugin.focusSave(event);
    if(target.hasICloudFocusTarget){
      try{await this.plugin.focusPush(event);}catch{await this.addPending({kind:'push',event:cleanEvent(event)});}
    }else if(target.icloudConnected){
      new Notice('Focus timer is running locally. Choose a Focus calendar in Settings → iCloud Calendar for iPhone alerts.',8000);
    }
    return {event,startMs,endMs};
  }
  private async deleteEvent(id:string):Promise<void> {
    await this.removePendingFor(id);
    const event=(await this.plugin.store.list()).find(item=>item.id===id);
    if(event)await this.plugin.focusRemove(event);
    try{await this.plugin.focusDelete(id);}catch{await this.addPending({kind:'delete',id});}
  }
  private async start(context:CalendarExtensionContext):Promise<void> {
    if(this.state())return;
    const duration=this.focusMs();
    const created=await this.createPhaseEvent('focus',duration);
    await this.writeState({phase:'focus',status:'running',startedAt:new Date(created.startMs).toISOString(),endsAt:new Date(created.endMs).toISOString(),remainingMs:duration,eventId:created.event.id});
    context.refresh();
  }
  private async pause(context:CalendarExtensionContext):Promise<void> {
    const state=this.state();if(!state||state.status!=='running')return;
    const remainingMs=this.remaining(state),eventId=state.eventId;
    if(eventId)await this.deleteEvent(eventId);
    await this.writeState({...state,status:'paused',remainingMs,eventId:undefined});context.refresh();
  }
  private async resume(context:CalendarExtensionContext):Promise<void> {
    const state=this.state();if(!state||state.status!=='paused')return;
    const duration=Math.max(1000,state.remainingMs),created=await this.createPhaseEvent(state.phase,duration);
    await this.writeState({...state,status:'running',startedAt:new Date(created.startMs).toISOString(),endsAt:new Date(created.endMs).toISOString(),remainingMs:duration,eventId:created.event.id});context.refresh();
  }
  private async cancel(context:CalendarExtensionContext):Promise<void> {
    const state=this.state();if(!state)return;
    if(state.eventId)await this.deleteEvent(state.eventId);
    await this.writeState(undefined);context.refresh();
  }
  render(parent:HTMLElement,context:CalendarExtensionContext):void {
    const state=this.state(),minutes=this.focusMinutes(),left=state?this.remaining(state):minutes*60*1000;
    const pane=parent.createDiv({cls:'rise-focus-page rise-workspace-page'});
    const card=pane.createDiv({cls:'rise-focus-card'});
    card.createDiv({cls:'rise-focus-phase',text:state?state.phase==='focus'?'Focus':'Break':'Ready'});
    card.createDiv({cls:'rise-focus-time',text:formatClock(left)});
    if(!state){
      const presets=card.createDiv({cls:'rise-focus-presets',attr:{role:'radiogroup','aria-label':'Focus duration'}});
      for(const choice of FOCUS_CHOICES){
        const btn=presets.createEl('button',{cls:'rise-focus-preset'+(choice===minutes?' is-active':''),text:`${choice}m`,attr:{type:'button',role:'radio','aria-checked':String(choice===minutes),'aria-label':`${choice} minutes`}});
        btn.addEventListener('click',()=>void this.setFocusMinutes(choice,context));
      }
    }
    card.createDiv({cls:'rise-focus-caption',text:state?state.status==='paused'?'Paused':'Rings at '+timeString(new Date(state.endsAt).getHours()*60+new Date(state.endsAt).getMinutes()):`${minutes} minutes focus`});
    const buttons=card.createDiv({cls:'rise-focus-actions'});
    if(!state)action(buttons,'Start focus',()=>void this.start(context).catch(error=>new Notice(String(error),9000)),undefined,'rise-primary rise-focus-start');
    else{
      if(state.status==='running')action(buttons,'Pause',()=>void this.pause(context).catch(error=>new Notice(String(error),9000)),undefined,'rise-primary');
      else action(buttons,'Resume',()=>void this.resume(context).catch(error=>new Notice(String(error),9000)),undefined,'rise-primary');
      action(buttons,'Cancel',()=>void this.cancel(context).catch(error=>new Notice(String(error),9000)),undefined,'rise-focus-cancel');
    }
    card.createDiv({cls:'rise-focus-note',text:'Starting creates an Apple Focus calendar event at the end time with an at-start alert. The countdown here is display only.'});
  }
}
function formatClock(ms:number):string {const total=Math.ceil(ms/1000),minutes=Math.floor(total/60),seconds=total%60;return String(minutes).padStart(2,'0')+':'+String(seconds).padStart(2,'0');}
