import { ItemView, Notice, WorkspaceLeaf, setIcon, TFile, Platform, Modal, App, Scope, Menu } from 'obsidian';
import type SunrisePlugin from './calendar-plugin';
import type { CalendarExtension, CalendarExtensionContext } from './extensions';
import { CalendarManagerModal } from './manage';
import { IcsModal } from './transfer';
import { holdGesture, clearDragGhosts, selectedTimeRange, Point, DragAutoScroll, isEventDraggable, shouldClearDropHighlight, settleDragAnimation, resolveSiblingInsertAnchor } from './gestures';
import { horizontalInsets, keyboardInset } from './viewport';
import { growNativeTextarea } from './native-inputs';
import { deviceTimezone, prepareReminder, validTimezone } from './reminders';
import { renderReminder } from './reminder-editor';
import { shareTask } from './share';
import { SunriseMotion, MotionRequest, nextTheme } from './motion';
import { dateSwipe } from './swipe';
import { dateLabel } from './date-label';
import { droppedNotePath } from './note-drop';
import { calendarVisible, calendarOrder, reorderCalendars, dateSpans, dateBandEvent, DateSpan } from './calendar-layout';
import { SearchResult, mergeRanges } from './search-core';
import { isICloudCalendarHidden } from './icloud';
import { CalendarEvent, CalendarId, CALENDARS, addDays, dateKey, localDate, weekStart, shiftMonths, monthDays, taskTitle, isTaskDone, toggleEventTask, minutes, timeString, readableLayout, eventError, mergeEventChanges, eventChanged, timedMove, eventEndDate, occursOn, occurrenceInstances, daySegment, moveToDate, validDate } from './model';

export const VIEW_TYPE='sunrise-calendar-view';
const HOUR_HEIGHT=64;
type ViewMode='week'|'three'|'day'|'month'|'agenda';
function button(parent: HTMLElement, text: string, action: ()=>void, cls='', icon?: string): HTMLButtonElement {
  const b=parent.createEl('button',{text,cls,attr:{type:'button'}}); b.addEventListener('click',action);
  if(icon) { b.empty();setIcon(b,icon);b.setAttribute('aria-label',text);b.title=text; } return b;
}
function dateNumberButton(parent: HTMLElement, text: string, action: ()=>void, cls=''): HTMLButtonElement {
  const b=button(parent,text,action,cls);b.empty();b.createSpan({cls:'rise-date-num',text});return b;
}

function appendHighlighted(parent:HTMLElement,text:string,ranges:readonly {start:number;end:number}[]):void {
  let position=0;
  for(const range of mergeRanges(ranges,text.length)){
    if(range.start>position)parent.append(parent.ownerDocument.createTextNode(text.slice(position,range.start)));
    const strong=parent.createEl('strong');strong.textContent=text.slice(range.start,range.end);position=range.end;
  }
  if(position<text.length)parent.append(parent.ownerDocument.createTextNode(text.slice(position)));
}
export class CalendarView extends ItemView {
  private extension?:CalendarExtension;
  private anchor=new Date();
  private month=new Date();
  private events: CalendarEvent[]=[];
  private visible=new Set<CalendarId>();
  private tasksVisible=true;
  private filterCleanups:(()=>void)[]=[];
  private knownCalendars=new Set<CalendarId>();
  private gestureCleanups:(()=>void)[]=[];
  private layoutFrame=0;
  private viewportGeometry='';
  private get calendars(){
    const selected=this.plugin.settings.icloud?.calendars||[];
    return this.plugin.settings.calendars.filter(cal=>!isICloudCalendarHidden(cal.icloudHref,selected));
  }
  private clearGestures():void {for(const clean of this.gestureCleanups)clean();this.gestureCleanups=[];}
  private mode: ViewMode='month';
  private compact=Platform.isMobile;
  private short=false;
  private constrained=false;
  private sidebarCollapsed=false;
  private sidebarOverride=false;
  private query='';
  private searchOpen=false;
  private root!: HTMLElement;
  private motion!:SunriseMotion;
  private main!: HTMLElement;
  private editor: CalendarEvent | null=null;
  private editorConflict='';
  private lastMove:{before:CalendarEvent;after:CalendarEvent}|null=null;
  private loading=0;
  private pending=false;
  private loaded=false;
  constructor(leaf: WorkspaceLeaf,private plugin: SunrisePlugin) {
    super(leaf);this.extension=plugin.createExtension?.();this.scope=new Scope(this.app.scope);
    this.scope.register(['Mod'],'Enter',()=>{const form=this.root?.querySelector<HTMLFormElement>(this.editor?'.rise-inspector form':'form');if(form&&!form.closest('.rise-motion-layer')){form.requestSubmit();return false;}});
    this.scope.register([],'Escape',()=>{if(this.editor){this.closeEditor();return false;}});
    this.scope.register(['Mod'],'z',e=>{if(this.lastMove&&!this.isTextInput(e.target)){void this.undoMove();return false;}});
    this.scope.register([],'c',e=>{if(!this.isTextInput(e.target)&&!this.editor){this.showSearch();return false;}});
  }
  private isTextInput(target:EventTarget|null):boolean {return target instanceof HTMLElement&&!!target.closest('input,textarea,select,[contenteditable=true]');}
  private openTools(tool:'calendars'|'ics'):void {if(this.dirty()){new Notice('Save or close the current draft first.');return;}if(tool==='ics')new IcsModal(this.plugin).open();else new CalendarManagerModal(this.plugin).open();}
  private revealFocusedField():void {
    const field=document.activeElement;if(!(field instanceof HTMLElement)||!this.root.contains(field))return;
    const form=field.closest<HTMLElement>('.rise-editor-form');if(!form)return;const rect=field.getBoundingClientRect(),bounds=form.getBoundingClientRect();
    if(rect.top<bounds.top||rect.bottom>bounds.bottom)form.scrollTop+=rect.top-bounds.top-Math.max(0,(bounds.height-rect.height)/2);
  }
  private updateViewport():void {
    if(!this.root?.isConnected)return;const bounds=this.root.getBoundingClientRect();const viewport=window.visualViewport;
    const keyboard=keyboardInset(bounds.bottom,viewport?viewport.offsetTop+viewport.height:window.innerHeight);
    let inset=Platform.isMobile?0:12;
    for(const overlay of Array.from(document.querySelectorAll<HTMLElement>('.status-bar,.embedded-backlinks,.mobile-navbar'))){if(this.root.contains(overlay))continue;const rect=overlay.getBoundingClientRect();if(rect.height>0&&Math.min(bounds.right,rect.right)-Math.max(bounds.left,rect.left)>20&&rect.top>bounds.top&&rect.top<bounds.bottom&&rect.bottom>=bounds.bottom-3)inset=Math.max(inset,bounds.bottom-rect.top+(overlay.classList.contains('mobile-navbar')?0:12));}
    const set=(name:string,value:number)=>{const text=Math.round(value)+'px';if(this.root.style.getPropertyValue(name)!==text)this.root.style.setProperty(name,text);};
    set('--rise-host-inset',inset);set('--rise-keyboard-inset',keyboard);
    const hostStyle=getComputedStyle(document.body);const sides=Platform.isMobile?horizontalInsets(bounds,window.innerWidth,parseFloat(hostStyle.getPropertyValue('--safe-area-inset-left'))||0,parseFloat(hostStyle.getPropertyValue('--safe-area-inset-right'))||0):{left:0,right:0};
    set('--rise-safe-left',sides.left);set('--rise-safe-right',sides.right);
    const height=this.contentEl.clientHeight-Math.max(keyboard,inset);const short=this.compact&&height<520;
    // The native host may shrink the pane while visualViewport stays full-size.
    const hostKeyboard=parseFloat(getComputedStyle(this.root).getPropertyValue('--keyboard-height'))||0;
    this.root.toggleClass('rise-keyboard-visible',hostKeyboard>4||keyboard>0);
    // Measure the whole pane so hiding its header cannot make this oscillate.
    const paneHeight=Math.max(this.contentEl.clientHeight,this.containerEl.clientHeight)-Math.max(keyboard,inset);
    this.root.toggleClass('rise-tiny',this.compact&&paneHeight<260);
    if(short!==this.short){this.short=short;this.root.toggleClass('rise-short',short);const heading=this.root.querySelector('.rise-toolbar-date h2');if(heading)heading.textContent=dateLabel(this.anchor,{month:this.compact&&!short?'long':'short'});}
    // Host animations/scrolling mutate classes and styles throughout the body.
    // Only a real viewport change may reveal the focused field; doing so on
    // every mutation pulls manual touch scrolling back to the title forever.
    const geometry=[bounds.top,bounds.left,bounds.width,bounds.height,keyboard,inset,paneHeight,sides.left,sides.right].map(Math.round).join(':');
    if(geometry!==this.viewportGeometry){this.viewportGeometry=geometry;requestAnimationFrame(()=>this.revealFocusedField());}
  }
  private dirty():boolean {
    if(!this.editor)return false;
    if(!this.editor.path)return !!(this.editor.title.trim()||this.editor.notes||this.editor.location||this.editor.url);
    const base=this.editor.source?this.plugin.store.parse(this.editor.source,this.editor.path):null;
    return !base||eventChanged(base,this.editor);
  }
  private openEditor(event:CalendarEvent):void {if(event.readOnly){new Notice('Repeating iCloud events are read-only in Sunrise. Edit them in Apple Calendar.');return;}if(this.dirty()){new Notice('Save or close your current draft before opening another event.');return;}this.editor={...event};this.editorConflict='';this.render(false,{kind:'editor'});}
  private closeEditor():void {const close=()=>{this.editor=null;this.editorConflict='';this.render(false,{kind:'editor'});};if(this.dirty())new DiscardDraftModal(this.app,close,this.plugin.settings.theme).open();else close();}

  getViewType(): string {return VIEW_TYPE;}
  getDisplayText(): string {return 'Sunrise';}
  getIcon(): string {return 'calendar-days';}
  async onOpen(): Promise<void> {
    this.contentEl.empty(); this.contentEl.addClass('rise-host');
    this.root=this.contentEl.createDiv({cls:'rise-app'});
    this.motion=new SunriseMotion(this.root);
    this.register(this.plugin.search.listen(()=>{if(this.query&&this.main?.isConnected)this.renderMain();}));
    this.root.addEventListener('focusin',()=>{this.updateViewport();window.setTimeout(()=>this.revealFocusedField(),160);});
    const viewport=()=>this.updateViewport();window.visualViewport?.addEventListener('resize',viewport);window.visualViewport?.addEventListener('scroll',viewport);
    this.register(()=>{window.visualViewport?.removeEventListener('resize',viewport);window.visualViewport?.removeEventListener('scroll',viewport);});
    const overlays=new MutationObserver(()=>{cancelAnimationFrame(this.layoutFrame);this.layoutFrame=requestAnimationFrame(()=>this.updateViewport());});overlays.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['style','class']});this.register(()=>{overlays.disconnect();cancelAnimationFrame(this.layoutFrame);});
    this.compact=Platform.isMobile || (this.contentEl.clientWidth>0&&this.contentEl.clientWidth<700);
    this.short=this.compact&&this.contentEl.clientHeight<520;
    this.constrained=this.contentEl.clientWidth<1100;this.sidebarCollapsed=this.constrained;
    const observer=new ResizeObserver(()=>{
      const compact=Platform.isMobile || this.contentEl.clientWidth<700;const constrained=this.contentEl.clientWidth<1100;
      if(compact!==this.compact||constrained!==this.constrained){this.compact=compact;this.constrained=constrained;if(!this.sidebarOverride)this.sidebarCollapsed=constrained;if(compact&&this.mode==='week')this.mode='three';this.render();}
      this.updateViewport();
    });observer.observe(this.contentEl);this.register(()=>observer.disconnect());
    this.registerInterval(window.setInterval(()=>this.updateNow(),60000));
    const mobileStart=this.plugin.settings.mobileDefaultView;
    if(Platform.isMobile&&(mobileStart==='tasks'||mobileStart==='notes'))this.extension?.activate?.(mobileStart,false);
    // A restored leaf must not hold layout-ready hostage to its own migration.
    if(this.app.workspace.layoutReady)await this.reload();else void this.reload();
  }
  async onClose(): Promise<void> {this.loading++;clearDragGhosts(this.root);this.motion?.destroy();this.clearGestures();this.filterCleanups.splice(0).forEach(clean=>clean());this.extension?.destroy();}
  extensionOwns(file:TFile):boolean {return this.extension?.owns(file)??false;}
  hasExtensionDraft():boolean {return this.extension?.hasDraft()??false;}
  openWorkspace(page:'tasks'|'notes'|'focus',full=false):void {if(this.dirty()){new Notice('Save or close the current draft first.');return;}this.extension?.activate?.(page,full);this.render(false,{kind:'page'});}
  private cycleTheme():void {
    const snap=this.motion.capture(this.root);
    const hostIsDark=this.root.ownerDocument.body.classList.contains('theme-dark');
    const prevWasDark=this.plugin.settings.theme==='dark'||(this.plugin.settings.theme==='system'&&hostIsDark);
    const next=nextTheme(this.plugin.settings.theme,hostIsDark);
    if(snap){
      snap.copy.classList.remove('rise-theme-system','rise-theme-light','rise-theme-dark');
      snap.copy.classList.add(prevWasDark?'rise-theme-dark':'rise-theme-light');
    }
    this.plugin.settings.theme=next;
    this.root.classList.remove('rise-theme-system','rise-theme-light','rise-theme-dark');
    this.root.classList.add('rise-theme-'+next);
    const themeBtn=this.root.querySelector<HTMLButtonElement>('[aria-label="Change appearance"]');
    if(themeBtn)themeBtn.title=`Appearance: ${next}. Click to switch.`;
    this.motion.fadeTheme(snap,900);
    for(const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE))if(leaf.view instanceof CalendarView&&leaf.view!==this)leaf.view.syncThemeClass(next);
    void this.plugin.saveData(this.plugin.settings);
  }
  syncThemeClass(theme:'system'|'light'|'dark'):void {
    if(!this.root)return;
    this.root.classList.remove('rise-theme-system','rise-theme-light','rise-theme-dark');
    this.root.classList.add('rise-theme-'+theme);
  }
  private extensionContext():CalendarExtensionContext {
    return {compact:this.compact,editorOpen:!!this.editor,events:this.events,calendars:this.calendars,owner:this,
      refresh:motion=>this.render(false,motion),navigate:(change,motion)=>{if(this.dirty()){new Notice('Save or close the current draft first.');return;}change();this.editor=null;this.render(false,motion);},
      openEvent:event=>this.openEditor(event),newEvent:()=>this.newEvent(),newTask:list=>this.newTask(list),saveEvent:event=>this.persist(event),changeTheme:()=>this.cycleTheme()};
  }
  async reload(): Promise<void> {
    const token=++this.loading;
    try { await this.plugin.storageReady;const events=await this.plugin.store.list(); if(token!==this.loading) return;
      this.editorConflict='';
      if(this.editor?.path){
        const current=this.editor;const latest=events.find(e=>e.path===current.path);
        if(!latest)this.editorConflict='This note was moved, deleted or became invalid. Copy any unsaved text before closing.';
        else if(current.source!==latest.source){try{
          const base=current.source?this.plugin.store.parse(current.source,current.path!):null;
          if(!base)throw new Error('Reload this note before saving.');
          this.editor=mergeEventChanges(base,current,latest);
        }catch(error){this.editorConflict=error instanceof Error?error.message:String(error);}}
      }
      await this.plugin.discoverCalendars(events);
      const activeIds=new Set(this.calendars.map(c=>c.id));
      for(const id of Array.from(this.visible))if(!activeIds.has(id)){this.visible.delete(id);this.knownCalendars.delete(id);}
      for(const cal of this.calendars)if(!this.knownCalendars.has(cal.id)){this.knownCalendars.add(cal.id);this.visible.add(cal.id);}
      this.events=events;this.loaded=true;this.render(); }
    catch(error) {new Notice(`Sunrise: ${String(error)}`);}
  }
  private days(): Date[] {
    if(this.mode==='month') return monthDays(this.anchor,this.plugin.settings.monday);
    const start=this.mode!=='week'?this.anchor:weekStart(this.anchor,this.plugin.settings.monday);
    return Array.from({length:this.mode==='day'?1:this.mode==='three'?3:7},(_,i)=>addDays(start,i));
  }
  private filtered(): CalendarEvent[] {
    const events=this.events.filter(e=>calendarVisible(e,this.visible,this.tasksVisible) && (!this.query || `${taskTitle(e.title).label} ${e.notes} ${e.location} ${e.url||''}`.toLowerCase().includes(this.query.toLowerCase())));
    if(this.editor&&!this.editor.path&&validDate(this.editor.date))events.push({...this.editor,title:this.editor.title||'New event'});return events.sort(calendarOrder(this.calendars));
  }
  private render(resetScroll=false,motion?:MotionRequest): void {
    if(!this.root) return;
    this.motion.cancel();
    const selector=motion?.kind==='panel'?'.rise-workspace-side':motion?.kind==='editor'?'.rise-inspector':motion?.kind==='drawer'?'.rise-today-drawer':'.rise-body';
    const before=motion?this.motion.capture(this.root.querySelector<HTMLElement>(selector)):undefined;
    this.filterCleanups.splice(0).forEach(clean=>clean());
    const scroll=this.root.querySelector('.rise-time-scroll')?.scrollTop;
    const listScroll=this.root.querySelector('.rise-list-scroll')?.scrollTop;
    const boardScroll=this.root.querySelector('.rise-task-board')?.scrollLeft;
    this.clearGestures();this.root.empty();this.root.className=`rise-app rise-theme-${this.plugin.settings.theme} rise-view-${this.mode}${this.editor?' rise-editing':''}${this.compact?' rise-compact':''}${this.short?' rise-short':''}${this.constrained?' rise-constrained':''}`;
    this.renderSidebar(); this.main=this.root.createDiv({cls:'rise-main'});this.renderHeader(); this.renderBody();
    this.root.toggleClass('rise-extension-editing',this.extension?.editing()??false);
    this.extension?.renderFooter(this.main,this.extensionContext());
    this.extension?.renderAside(this.root,this.extensionContext());
    if(this.editor) this.renderEditor();
    const scroller=this.root.querySelector<HTMLElement>('.rise-time-scroll');if(scroller) scroller.scrollTop=resetScroll?7.5*HOUR_HEIGHT:scroll??(7.5*HOUR_HEIGHT);
    const list=this.root.querySelector<HTMLElement>('.rise-list-scroll');if(list)list.scrollTop=resetScroll?0:listScroll??0;
    const board=this.root.querySelector<HTMLElement>('.rise-task-board');
    if(board&&typeof boardScroll==='number')board.scrollLeft=boardScroll;
    if(this.editor)this.revealEditingTaskColumn();
    this.updateNow();this.updateViewport();
    if(motion)this.motion.transition(before,this.root.querySelector<HTMLElement>(selector),motion);
  }
  private revealEditingTaskColumn():void {
    if(!this.editor)return;
    const cards=this.eventElements(this.editor.id).filter(el=>el.hasClass('rise-workspace-task'));
    cards.forEach(card=>card.addClass('is-editing'));
    const board=this.root.querySelector<HTMLElement>('.rise-task-board');
    const card=cards.find(el=>board?.contains(el));
    const col=card?.closest<HTMLElement>('.rise-task-column');
    if(!board||!col)return;
    requestAnimationFrame(()=>{
      const boardRect=board.getBoundingClientRect();
      const inspector=this.root.querySelector<HTMLElement>('.rise-inspector');
      const visibleRight=inspector?Math.min(boardRect.right,inspector.getBoundingClientRect().left-12):boardRect.right-12;
      const colRect=col.getBoundingClientRect();
      const visibleLeft=boardRect.left+12;
      if(colRect.right>visibleRight){
        board.scrollLeft+=colRect.right-visibleRight;
      }else if(colRect.left<visibleLeft){
        board.scrollLeft-=visibleLeft-colRect.left;
      }
      card?.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  }
  private goToDate(date:Date):void {const direction=Math.sign(date.getTime()-this.anchor.getTime());if(!direction)return;this.anchor=date;this.month=new Date(date);this.render(true,{kind:'date',direction});}
  private navigate(amount:number):void {this.goToDate(this.mode==='month'?shiftMonths(this.anchor,amount):addDays(this.anchor,amount*(this.mode==='day'?1:this.mode==='three'?3:7)));}
  private setMode(mode:ViewMode):void {if(mode===this.mode)return;clearDragGhosts(this.root);const order=['agenda','day','three','week','month'];const direction=Math.sign(order.indexOf(mode)-order.indexOf(this.mode));this.mode=mode;this.render(true,{kind:'view',direction});}
  private renderSidebar():void {
    if(this.extension?.renderSidebar?.(this.root,this.extensionContext()))return;
    if(this.sidebarCollapsed||this.compact)return;
    const side=this.root.createEl('aside',{cls:'rise-sidebar'});
    const mini=side.createDiv({cls:'rise-mini'});const head=mini.createDiv({cls:'rise-mini-head'});
    head.createSpan({text:dateLabel(this.month,{month:'long',year:'numeric'})});
    const arrows=head.createDiv();button(arrows,'Previous month',()=>{this.month=new Date(this.month.getFullYear(),this.month.getMonth()-1,1);this.render();},'rise-icon','chevron-up');button(arrows,'Next month',()=>{this.month=new Date(this.month.getFullYear(),this.month.getMonth()+1,1);this.render();},'rise-icon','chevron-down');
    const grid=mini.createDiv({cls:'rise-mini-grid'});const names=this.plugin.settings.monday?['M','T','W','T','F','S','S']:['S','M','T','W','T','F','S'];grid.createSpan({text:'W',cls:'rise-mini-weekday'});names.forEach(n=>grid.createSpan({text:n,cls:'rise-mini-weekday'}));
    const start=weekStart(new Date(this.month.getFullYear(),this.month.getMonth(),1,12),this.plugin.settings.monday);const selected=this.days().map(dateKey);
    for(let i=0;i<42;i++) { const date=addDays(start,i),key=dateKey(date);if(i%7===0){const thursday=addDays(weekStart(addDays(date,this.plugin.settings.monday?0:1),true),3);const yearStart=new Date(thursday.getFullYear(),0,1,12);const week=Math.ceil(((Date.UTC(thursday.getFullYear(),thursday.getMonth(),thursday.getDate())-Date.UTC(yearStart.getFullYear(),0,1))/86400000+1)/7);grid.createSpan({text:String(week),cls:'rise-mini-week-number'});} const cls=['rise-mini-date',date.getMonth()!==this.month.getMonth()?'is-muted':'',selected.includes(key)?'is-selected':'',key===dateKey(new Date())?'is-today':''].join(' ');
      const b=button(grid,String(date.getDate()),()=>this.goToDate(date),cls);b.setAttribute('aria-label',dateLabel(date,{dateStyle:'full'}));b.setAttribute('aria-current',key===dateKey(this.anchor)?'date':'false'); }
    const searchWrap=side.createDiv({cls:'rise-search'});setIcon(searchWrap.createSpan(),'search');const search=searchWrap.createEl('input',{attr:{type:'search',placeholder:'Find an event or task…','aria-label':'Find an event or task'},value:this.query});
    search.addEventListener('input',()=>{this.query=search.value;this.renderMain(true);});
    const calHead=side.createDiv({cls:'rise-section-head'});
    calHead.createDiv({cls:'rise-section-label',text:'CALENDARS'});
    const syncBtn=button(calHead,'Sync iCloud calendars',()=>{
      if(syncBtn.disabled)return;
      syncBtn.disabled=true;syncBtn.addClass('is-spinning');
      void this.plugin.syncICloudNow().then(()=>new Notice('iCloud calendars synced.')).catch(error=>new Notice('iCloud sync: '+(error instanceof Error?error.message:String(error)),9000)).finally(()=>{syncBtn.disabled=false;syncBtn.removeClass('is-spinning');});
    },'rise-icon rise-icloud-refresh','refresh-cw');
    this.renderCalendarFilters(side,true);
    button(side,'Manage calendars',()=>this.openTools('calendars'),'rise-text-button');button(side,'Import / export ICS',()=>this.openTools('ics'),'rise-text-button');
    if(this.loaded && !this.events.length) button(side,'Explore with sample events',()=>void this.addSamples(),'rise-demo');
  }
  private renderMain(resetScroll=false):void {
    clearDragGhosts(this.root);
    // Keep search/filter controls mounted so typing never loses focus on a phone.
    const body=this.main.querySelector<HTMLElement>('.rise-body');if(!body)return;
    this.motion.cancel();
    const scroll=resetScroll?7.5*HOUR_HEIGHT:body.querySelector('.rise-time-scroll')?.scrollTop;
    const listScroll=resetScroll?0:body.querySelector('.rise-list-scroll')?.scrollTop;
    this.clearGestures();body.remove();this.renderBody();const el=this.main.querySelector<HTMLElement>('.rise-time-scroll');if(el)el.scrollTop=scroll??7.5*HOUR_HEIGHT;
    const list=this.main.querySelector<HTMLElement>('.rise-list-scroll');if(list)list.scrollTop=listScroll??0;this.updateNow();
  }
  private renderHeader():void {
    if(this.extension?.renderHeader(this.main,this.extensionContext()))return;
    const top=this.main.createEl('header',{cls:'rise-toolbar'});if(!this.compact){const toggle=button(top,this.sidebarCollapsed?'Show calendar sidebar':'Hide calendar sidebar',()=>{this.sidebarOverride=true;this.sidebarCollapsed=!this.sidebarCollapsed;this.render();},'rise-icon','panel-left');toggle.setAttribute('aria-expanded',String(!this.sidebarCollapsed));}
    const date=top.createDiv({cls:'rise-toolbar-date'});const days=this.days();
    if(this.compact){
      const jump=date.createEl('button',{cls:'rise-toolbar-date-button',attr:{type:'button','aria-label':`${dateLabel(this.anchor,{month:'short'})} ${this.anchor.getFullYear()} — jump to Today`,title:'Jump to Today'}});
      jump.createEl('h2',{text:dateLabel(this.anchor,{month:'short'})});
      jump.createSpan({text:String(this.anchor.getFullYear()),cls:'rise-year'});
      jump.addEventListener('click',()=>this.goToDate(new Date()));
    }else{
      date.createEl('h2',{text:dateLabel(this.anchor,{month:'short'})});date.createSpan({text:String(this.anchor.getFullYear()),cls:'rise-year'});
      const nav=top.createDiv({cls:'rise-week-nav'});
      button(nav,'Previous',()=>this.navigate(-1),'rise-icon','chevron-left');
      button(nav,'Today',()=>this.goToDate(new Date()),'rise-today-button');
      button(nav,'Next',()=>this.navigate(1),'rise-icon','chevron-right');
    }
    const actions=top.createDiv({cls:'rise-toolbar-actions'});
    if(!this.compact||!this.extension){
      const schedule=button(actions,'Schedule',()=>this.newEvent(),'rise-primary rise-schedule','plus');if(!this.compact)schedule.createSpan({text:'Schedule'});schedule.setAttribute('aria-label','Schedule a new event');schedule.title='Schedule a new event';
    }
    if(this.compact){
      this.renderMobileFilters(actions);
      const search=button(actions,'Find an event or task',()=>this.showSearch(),'rise-icon rise-find','search');
      search.setAttribute('aria-expanded',String(this.searchOpen||!!this.query));
    }else{
      const select=actions.createEl('select',{cls:'rise-mode',attr:{'aria-label':'Calendar view'}});
      for(const [value,text] of [['agenda','Agenda'],['day','1 Day'],['three','3 Days'],['week','Week'],['month','Month']])select.createEl('option',{value,text});
      select.value=this.mode;select.addEventListener('change',()=>this.setMode(select.value as ViewMode));
    }
    const theme=button(actions,'Change appearance',()=>this.cycleTheme(),'rise-icon','sun-moon');theme.title=`Appearance: ${this.plugin.settings.theme}. Click to switch.`;
    if(this.compact){
      this.renderMobileControls();
    }else if(this.mode!=='month'){
      const sub=this.main.createDiv({cls:'rise-subtitle'});sub.createSpan({text:`${dateLabel(days[0],{month:'short',day:'numeric'})}${days.length>1?' – '+dateLabel(days[days.length-1],{month:'short',day:'numeric'}):''}`});sub.createSpan({text:'Your time, thoughtfully planned.',cls:'rise-subtitle-note'});
    }
    this.extension?.renderNavigation(top,this.extensionContext());
  }
  private showSearch():void {
    if(this.compact){this.searchOpen=true;this.render();}
    this.root.querySelector<HTMLInputElement>('input[type=search],input[role=searchbox]')?.focus();
  }
  private renderMobileControls():void {
    const tabs=this.main.createDiv({cls:'rise-mobile-tabs',attr:{'aria-label':'Calendar views'}});
    for(const mode of ['agenda','day','three','month'] as const){const b=button(tabs,mode==='three'?'3 Days':mode==='day'?'1 Day':mode[0].toUpperCase()+mode.slice(1),()=>this.setMode(mode),this.mode===mode?'is-active':'');b.setAttribute('aria-pressed',String(this.mode===mode));}
    if(this.searchOpen||this.query){const tools=this.main.createDiv({cls:'rise-mobile-tools'});
      const search=tools.createEl('input',{value:this.query,attr:{type:'search',placeholder:'Find an event or task…','aria-label':'Find an event or task'}});search.addEventListener('input',()=>{this.query=search.value;this.renderMain(true);});
      button(tools,'Close and clear search',()=>{this.query='';this.searchOpen=false;this.render(true);this.root.querySelector<HTMLButtonElement>('.rise-find')?.focus();},'rise-icon','x');
      search.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();this.query='';this.searchOpen=false;this.render(true);this.root.querySelector<HTMLButtonElement>('.rise-find')?.focus();}});
    }
  }
  private renderMobileFilters(parent:HTMLElement):void {
    const filters=parent.createEl('details',{cls:'rise-mobile-filters'});filters.createEl('summary',{text:'Calendars'});const options=filters.createDiv();
    const syncMobile=button(options,'Sync iCloud',()=>{
      if(syncMobile.disabled)return;
      syncMobile.disabled=true;syncMobile.textContent='Syncing…';
      void this.plugin.syncICloudNow().then(()=>new Notice('iCloud calendars synced.')).catch(error=>new Notice('iCloud sync: '+(error instanceof Error?error.message:String(error)),9000)).finally(()=>{syncMobile.disabled=false;syncMobile.textContent='Sync iCloud';});
    },'rise-text-button');
    button(options,'Manage calendars',()=>this.openTools('calendars'),'rise-text-button');button(options,'Import / export ICS',()=>this.openTools('ics'),'rise-text-button');
    this.renderCalendarFilters(options,false);
  }
  private renderCalendarFilters(parent:HTMLElement,sortable:boolean):void {
    const selectedKeys=new Set((this.plugin.settings.icloud?.calendars||[]).map(href=>href.replace(/^https?:\/\/[^/]+/i,'').replace(/\/+$/,'').toLowerCase()).filter(Boolean));
    const icloud=this.plugin.icloudCache().filter(item=>selectedKeys.has(item.href.replace(/^https?:\/\/[^/]+/i,'').replace(/\/+$/,'').toLowerCase())),cloudNames=new Set(icloud.map(item=>item.name.trim().toLocaleLowerCase()));
    const isCloud=(cal:typeof this.calendars[number])=>!!cal.icloudHref||cloudNames.has(cal.name.trim().toLocaleLowerCase());
    const renderRows=(items:typeof this.calendars)=>{for(const cal of items){
      const row=parent.createDiv({cls:'rise-calendar-row',attr:{'data-calendar-id':cal.id}});
      const label=row.createEl('label',{cls:`rise-calendar-option rise-${cal.color}`});
      const input=label.createEl('input',{attr:{type:'checkbox'}});input.checked=this.visible.has(cal.id);
      input.addEventListener('change',()=>{input.checked?this.visible.add(cal.id):this.visible.delete(cal.id);this.renderMain();});label.createSpan({text:cal.name});
      if(sortable){
        row.tabIndex=0;
        row.addEventListener('keydown',e=>{if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;e.preventDefault();const index=this.calendars.findIndex(c=>c.id===cal.id),target=this.calendars[index+(e.key==='ArrowUp'?-1:1)];if(target)void this.saveCalendarOrder(cal.id,target.id,e.key==='ArrowDown');});
        let ghost:HTMLElement|null=null,placeholder:HTMLElement|null=null,offsetY=0,rowLeft=0,moved=false;
        const clear=()=>{ghost?.remove();ghost=null;placeholder?.remove();placeholder=null;row.removeClass('is-reordering','is-trello-origin');};
        const movePlaceholder=(anchor:HTMLElement|null)=>{
          if(!placeholder||!parent)return;
          if(anchor===placeholder)return;
          if(anchor&&anchor.parentElement!==parent)return;
          if(anchor&&placeholder.nextSibling===anchor)return;
          if(!anchor){
            let last=parent.lastElementChild;
            while(last===row)last=last.previousElementSibling;
            if(placeholder===last)return;
          }
          const siblings=Array.from(parent.querySelectorAll<HTMLElement>(':scope > .rise-calendar-row[data-calendar-id]')).filter(el=>el!==row);
          const before=new Map(siblings.map(el=>[el,el.getBoundingClientRect().top]));
          if(anchor)parent.insertBefore(placeholder,anchor);else parent.appendChild(placeholder);
          moved=true;
          for(const el of siblings){
            const prevTop=before.get(el),nextTop=el.getBoundingClientRect().top;
            if(prevTop!==undefined&&Math.abs(prevTop-nextTop)>0.5&&typeof el.animate==='function'){
              el.animate([{transform:`translateY(${prevTop-nextTop}px)`},{transform:'translateY(0)'}],{duration:160,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
            }
          }
        };
        this.filterCleanups.push(holdGesture(row,{mouse:true,mouseHold:false,holdMs:220,captureTouch:false,canStart:target=>!this.dirty()&&!(target instanceof HTMLInputElement),start:point=>{
          clearDragGhosts(this.root);
          try{navigator.vibrate?.(10);}catch{}
          const r=row.getBoundingClientRect();
          offsetY=point.y-r.top;rowLeft=r.left;moved=false;
          ghost=row.cloneNode(true) as HTMLElement;
          ghost.addClass('rise-calendar-reorder-ghost');
          ghost.style.width=r.width+'px';ghost.style.height=r.height+'px';
          ghost.style.left='0px';ghost.style.top='0px';
          ghost.style.transform=`translate3d(${rowLeft}px,${point.y-offsetY}px,0) scale(1.03)`;
          this.root.appendChild(ghost);
          placeholder=document.createElement('div');
          placeholder.className='rise-trello-card-placeholder rise-calendar-reorder-placeholder';
          placeholder.style.height=Math.max(28,r.height)+'px';
          row.parentElement?.insertBefore(placeholder,row);
          row.addClass('is-reordering','is-trello-origin');
        },move:point=>{
          if(ghost)ghost.style.transform=`translate3d(${rowLeft}px,${point.y-offsetY}px,0) scale(1.03)`;
          const siblings=Array.from(parent.querySelectorAll<HTMLElement>(':scope > .rise-calendar-row[data-calendar-id]')).filter(el=>el!==row);
          let insertBefore:HTMLElement|null=null;
          for(const sib of siblings){
            const sr=sib.getBoundingClientRect();
            if(point.y<sr.top+sr.height/2){insertBefore=sib;break;}
          }
          movePlaceholder(resolveSiblingInsertAnchor(siblings,insertBefore,row,placeholder));
        },end:()=>{
          let target:string|undefined,after=false;
          if(placeholder){
            let next=placeholder.nextElementSibling as HTMLElement|null;
            while(next&&next===row)next=next.nextElementSibling as HTMLElement|null;
            let prev=placeholder.previousElementSibling as HTMLElement|null;
            while(prev&&prev===row)prev=prev.previousElementSibling as HTMLElement|null;
            if(next&&next.dataset.calendarId){target=next.dataset.calendarId;after=false;}
            else if(prev&&prev.dataset.calendarId){target=prev.dataset.calendarId;after=true;}
          }
          const activeGhost=ghost,dest=placeholder?.getBoundingClientRect();
          settleDragAnimation(activeGhost,dest,()=>{clear();if(moved&&target&&target!==cal.id)void this.saveCalendarOrder(cal.id,target,after);});
        },cancel:clear}));
      }
  }};
    const cloud=this.calendars.filter(isCloud),local=this.calendars.filter(cal=>!isCloud(cal));
    if(cloud.length)parent.createDiv({cls:'rise-section-label rise-calendar-group-label',text:'iCloud'});
    renderRows(cloud);
    if(local.length)parent.createDiv({cls:'rise-section-label rise-calendar-group-label',text:'Local'});
    renderRows(local);
    const label=parent.createEl('label',{cls:'rise-calendar-option rise-tasks-filter'});label.title='Tasks across all calendars. Calendar switches show or hide events, not tasks.';
    const input=label.createEl('input',{attr:{type:'checkbox'}});input.checked=this.tasksVisible;input.addEventListener('change',()=>{this.tasksVisible=input.checked;this.renderMain();});label.createSpan({text:'Tasks'});
  }
  private async saveCalendarOrder(id:string,target:string,after:boolean):Promise<void> {
    if(this.dirty()){new Notice('Save or close the current draft before reordering calendars.');return;}
    this.plugin.settings.calendars=reorderCalendars(this.calendars,id,target,after);
    try{await this.plugin.saveSettings();new Notice('Calendar order saved.');}catch(error){new Notice('Could not save calendar order: '+String(error));}
  }
  private eventForResult(result:SearchResult):CalendarEvent|undefined {
    return this.events.find(event=>event.path===result.path)||this.events.find(event=>event.id===result.id);
  }
  private resultMeta(result:SearchResult):string {
    const event=this.eventForResult(result);
    if(result.kind==='event'&&event)return `${event.date} · ${event.allDay?'All day':event.start+' – '+event.end} · ${this.calendars.find(calendar=>calendar.id===event.calendar)?.name||event.calendar}`;
    if(result.kind==='task'&&event)return `${event.date||'Local only'} · ${this.plugin.settings.taskLists.find(list=>list.id===event.list)?.name||event.list||'Tasks'}`;
    return 'Sunrise note';
  }
  private appendResultExcerpt(parent:HTMLElement,result:SearchResult):void {
    if(!result.body.trim())return;const body=result.body;
    const first=result.bodyRanges[0],max=180;let start=0;
    if(first&&first.start>90)start=Math.max(0,first.start-50);
    const end=Math.min(body.length,start+max),prefix=start>0?1:0,suffix=end<body.length?1:0;
    const text=(prefix?'…':'')+body.slice(start,end)+(suffix?'…':'');
    const ranges=result.bodyRanges.map(range=>({start:range.start-start+prefix,end:range.end-start+prefix})).filter(range=>range.end>0&&range.start<text.length);
    appendHighlighted(parent,text,ranges);
  }
  private renderSearchGroup(parent:HTMLElement,label:string,results:SearchResult[]):void {
    if(!results.length)return;
    const group=parent.createDiv({cls:'rise-search-result-group'});group.createEl('h3',{text:label});
    for(const result of results){
      const row=group.createEl('button',{cls:'rise-search-result',attr:{type:'button'}});
      const title=row.createDiv({cls:'rise-search-result-title'});appendHighlighted(title,result.title,result.titleRanges);
      row.createDiv({cls:'rise-search-result-meta',text:this.resultMeta(result)});
      const excerpt=row.createDiv({cls:'rise-search-result-excerpt'});this.appendResultExcerpt(excerpt,result);excerpt.hidden=!excerpt.textContent;
      row.addEventListener('click',()=>this.openSearchResult(result));
    }
  }
  private openSearchResult(result:SearchResult):void {
    if(result.kind==='note'){
      if(!this.extension?.openNote){new Notice('Notes are turned off in Sunrise settings.');return;}
      void this.extension.openNote(result.path,this.extensionContext()).catch(error=>new Notice('Could not open note: '+String(error)));
      return;
    }
    const event=this.eventForResult(result);
    if(event)this.openEditor(event);else new Notice('This search result is still indexing. Try again in a moment.');
  }
  private renderSearchResults(body:HTMLElement):void {
    const results=this.plugin.search.search(this.query);
    const page=body.createDiv({cls:'rise-search-results rise-list-scroll'});
    page.createDiv({cls:'rise-search-results-count',text:results.total?`${results.total} result${results.total===1?'':'s'} across Events, Tasks and Notes`:(this.plugin.search.ready?'No results':'Indexing Sunrise…')});
    this.renderSearchGroup(page,'Events',results.events);
    this.renderSearchGroup(page,'Tasks',results.tasks);
    this.renderSearchGroup(page,'Notes',results.notes);
    if(results.total){
      const shown=results.events.length+results.tasks.length+results.notes.length;
      if(shown<results.total)page.createDiv({cls:'rise-search-results-more',text:`Showing the first ${shown} strongest matches.`});
    }
  }
  private renderBody():void {
    const body=this.main.createDiv({cls:'rise-body'});
    if(this.extension?.renderBody(body,this.extensionContext()))return;
    if(this.query){this.renderSearchResults(body);return;}
    if(this.compact)this.gestureCleanups.push(dateSwipe(body,{allowed:()=>{this.motion.cancel();return !this.editor&&!this.dirty();},motion:()=>this.motion.enabled,navigate:direction=>this.navigate(direction),cancel:transform=>this.motion.animate(body,[{transform},{transform:'translate3d(0,0,0)'}],180)}));
    if(this.mode==='month')this.renderMonth(body);else if(this.mode==='agenda')this.renderAgenda(body);else this.renderGrid(body);
  }
  private renderMonth(parent:HTMLElement):void {
    const days=this.days(),filtered=this.filtered();const month=parent.createDiv({cls:'rise-month-view rise-list-scroll'});
    const weekdays=month.createDiv({cls:'rise-month-weekdays'});
    days.slice(0,7).forEach(day=>weekdays.createSpan({text:dateLabel(day,{weekday:'short'})}));
    const grid=month.createDiv({cls:'rise-month-grid'});grid.style.setProperty('--rise-weeks',String(days.length/7));
    for(let index=0;index<days.length;index+=7){const weekDays=days.slice(index,index+7),keys=weekDays.map(dateKey),spans=dateSpans(filtered,keys,calendarOrder(this.calendars));
      const week=grid.createDiv({cls:'rise-month-week'}),limit=this.compact?2:6;week.style.setProperty('--rise-month-rows',String(limit));
      for(const day of weekDays){const key=dateKey(day);
      const cell=week.createDiv({cls:`rise-month-cell${day.getMonth()!==this.anchor.getMonth()?' is-outside':''}${key===dateKey(new Date())?' is-today':''}${key===dateKey(this.anchor)?' is-picked':''}${day.getDay()%6===0?' is-weekend':''}`,attr:{'data-date':key}});
      const head=cell.createDiv({cls:'rise-month-cell-head'});
      const openDay=()=>{this.anchor=day;this.month=day;this.mode='day';this.render(true);};
      const date=dateNumberButton(head,String(day.getDate()),openDay,'rise-month-date');date.setAttribute('aria-label',`Open ${dateLabel(day,{dateStyle:'full'})} in 1 Day view`);
      button(head,`Add event on ${key}`,()=>this.newEvent(day),'rise-month-add rise-icon','plus');
      cell.addEventListener('click',e=>{if(e.target!==cell&&e.target!==head)return;openDay();});
      this.dateDropTarget(cell,day);
      const overflow=spans.filter(span=>span.row>=limit&&span.start<=keys.indexOf(key)&&span.end>=keys.indexOf(key)).length;
      if(overflow)button(cell,`+${overflow} more`,()=>{this.anchor=day;this.mode='agenda';this.render(true);},'rise-month-more');
      }
      const layer=week.createDiv({cls:'rise-span-layer rise-month-spans'});this.spanDropTarget(layer,weekDays);
      for(const span of spans.filter(span=>span.row<limit))this.renderSpan(layer,span,weekDays,true);
    }
    if(this.compact){const selected=month.createDiv({cls:'rise-selected-day'});this.renderAgendaDay(selected,this.anchor,filtered);}
    this.renderStatus(parent,filtered.filter(e=>days.some(day=>day.getMonth()===this.anchor.getMonth()&&occursOn(e,dateKey(day)))),'Select a date · + to schedule');
  }
  private renderSpan(parent:HTMLElement,span:DateSpan,days:Date[],month=false):void {
    const card=this.renderEvent(parent,span.event);card.addClass('rise-date-span');if(month)card.addClass('rise-month-event');
    card.style.gridColumn=`${span.start+1} / ${span.end+2}`;card.style.gridRow=String(span.row+1);
    card.dataset.spanStart=dateKey(days[span.start]);card.dataset.spanEnd=dateKey(days[span.end]);
    if(span.before){card.addClass('rise-span-before');const marker=card.createSpan({cls:'rise-span-continuation',attr:{'aria-hidden':'true'}});setIcon(marker,'chevron-left');card.prepend(marker);}
    if(span.after){card.addClass('rise-span-after');setIcon(card.createSpan({cls:'rise-span-continuation',attr:{'aria-hidden':'true'}}),'chevron-right');}
    if(!span.event.allDay&&(!this.compact||span.end>span.start))card.createSpan({cls:'rise-span-time',text:month&&span.end===span.start?span.event.start:span.event.start+' → '+span.event.end});
    card.addEventListener('dragstart',e=>{const day=this.spanDayAt(parent,{x:e.clientX,y:e.clientY});if(day)e.dataTransfer?.setData('text/rise-event-offset',String(this.dateOffset(span.event.date,day)));});
  }
  private dateOffset(from:string,to:string):number {return Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000);}
  private spanDayAt(layer:HTMLElement,point:Point):string|undefined {
    if(!layer.dataset.spanStart)return;const rect=layer.getBoundingClientRect(),count=Number(layer.dataset.spanDays);if(!count||rect.width<=0)return;
    return dateKey(addDays(localDate(layer.dataset.spanStart),Math.max(0,Math.min(count-1,Math.floor((point.x-rect.left)/rect.width*count)))));
  }
  private spanDropTarget(layer:HTMLElement,days:Date[]):void {
    layer.dataset.spanStart=dateKey(days[0]);layer.dataset.spanDays=String(days.length);layer.style.setProperty('--rise-span-days',String(days.length));
    layer.addEventListener('dragover',e=>this.acceptDrop(e,layer));layer.addEventListener('dragleave',e=>{if(shouldClearDropHighlight(layer,e.relatedTarget))layer.removeClass('rise-drag-over');});
    layer.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();layer.removeClass('rise-drag-over');const date=this.spanDayAt(layer,{x:e.clientX,y:e.clientY});if(!date)return;this.dropOnDate(e,localDate(date),layer.hasClass('rise-allday-spans'));});
  }
  private dropOnDate(drop:DragEvent,day:Date,allDay=false):void {
    const event=this.events.find(item=>item.path===drop.dataTransfer?.getData('text/rise-event'));
    if(event){const offset=Number(drop.dataTransfer?.getData('text/rise-event-offset')||0);void this.moveEvent(moveToDate(event,dateKey(addDays(day,Number.isFinite(offset)?-offset:0))));}
    else this.dropNote(drop,day,'09:00',allDay);
  }
  private renderAgenda(parent:HTMLElement):void {
    const list=parent.createDiv({cls:'rise-agenda rise-list-scroll'});const filtered=this.filtered();const days=this.days().filter(day=>!this.query||filtered.some(event=>occursOn(event,dateKey(day))));for(const day of days)this.renderAgendaDay(list,day,filtered);if(this.query&&!days.length)list.createDiv({cls:'rise-agenda-empty',text:'No matches in these seven days. Try another date or clear the search.'});
    if(this.loaded&&!this.events.length)button(list,'Explore with sample events',()=>void this.addSamples(),'rise-demo');
    this.renderStatus(parent,filtered.filter(e=>this.days().some(day=>occursOn(e,dateKey(day)))),'Next 7 days');
  }
  private renderAgendaDay(parent:HTMLElement,day:Date,events:CalendarEvent[]):void {
    const section=parent.createEl('section',{cls:`rise-agenda-day${dateKey(day)===dateKey(new Date())?' is-today':''}`,attr:{'aria-label':dateLabel(day,{dateStyle:'full'})}});
    const header=section.createDiv({cls:'rise-agenda-heading'});const date=button(header,dateLabel(day,{weekday:'short',month:'short',day:'numeric'}),()=>{this.anchor=day;this.mode='three';this.render();},'rise-agenda-date');
    if(dateKey(day)===dateKey(new Date()))date.createSpan({text:'Today',cls:'rise-agenda-today'});
    button(header,`Add event on ${dateKey(day)}`,()=>this.newEvent(day),'rise-icon','plus');
    const items=events.filter(e=>occursOn(e,dateKey(day))).sort(calendarOrder(this.calendars));
    if(!items.length){button(section,this.query?'No matching events':'Nothing planned. Make some space?',()=>this.newEvent(day),'rise-agenda-empty');return;}
    for(const event of items){const row=section.createDiv({cls:'rise-agenda-row'});row.createSpan({cls:'rise-agenda-time',text:event.allDay?'All-day':event.date===dateKey(day)?event.start:'00:00'});const card=this.renderEvent(row,event);card.addClass('rise-agenda-event');}
  }
  private renderStatus(parent:HTMLElement,count:CalendarEvent[],hint:string):void {
    const tasks=count.filter(e=>taskTitle(e.title).task);const status=parent.createDiv({cls:'rise-status'});status.createSpan({text:`${count.length} planned · ${tasks.filter(e=>isTaskDone(e)).length}/${tasks.length} tasks complete`});status.createSpan({text:this.query?'Filtered results':hint});
    if(this.plugin.store.issues.length)button(status,`${this.plugin.store.issues.length} invalid notes`,()=>new Notice(`Fix the YAML, date or time in:\n${this.plugin.store.issues.join('\n')}`,12000),'rise-invalid-notes');
  }
  private dateDropTarget(el:HTMLElement,day:Date):void {
    el.addEventListener('dragover',e=>this.acceptDrop(e,el));el.addEventListener('dragleave',e=>{if(!el.contains(e.relatedTarget as Node))el.removeClass('rise-drag-over');});
    el.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();el.removeClass('rise-drag-over');this.dropOnDate(e,day);});
  }
  private autoScroll(point:Point,scroll:DragAutoScroll|null):void {
    const target=document.elementFromPoint(point.x,point.y)?.closest<HTMLElement>('.rise-time-scroll,.rise-list-scroll');if(!scroll||!target||!this.root.contains(target))return;const rect=target.getBoundingClientRect();target.scrollTop+=scroll.step(point,rect.top,rect.bottom,performance.now());
  }
  private touchMove(el:HTMLElement,event:CalendarEvent):void {
    let ghost:HTMLElement|null=null,offset=0,dateOffset=0,updated:CalendarEvent|null=null,scroll:DragAutoScroll|null=null;
    const clear=()=>{ghost?.remove();ghost=null;this.root.querySelectorAll('.rise-drag-over').forEach(e=>e.removeClass('rise-drag-over'));};
    this.gestureCleanups.push(holdGesture(el,{canStart:target=>target instanceof HTMLElement&&!target.closest('button,input'),start:point=>{offset=point.y-el.getBoundingClientRect().top;const grabbed=el.hasClass('rise-date-span')?this.spanDayAt(el.parentElement!,point):undefined;dateOffset=grabbed?this.dateOffset(event.date,grabbed):0;scroll=new DragAutoScroll(point);ghost=this.root.createDiv({cls:'rise-touch-ghost',text:taskTitle(event.title).label});this.motion.lift(el);this.motion.animate(ghost,[{opacity:0},{opacity:1}],120);},move:point=>{
      if(!ghost)return;this.autoScroll(point,scroll);ghost.style.transform=`translate3d(${Math.max(8,Math.min(window.innerWidth-180,point.x-70))}px,${point.y-35}px,0)`;
      const target=document.elementFromPoint(point.x,point.y)?.closest<HTMLElement>('.rise-day-column,.rise-month-cell,.rise-allday-cell,.rise-span-layer');this.root.querySelectorAll('.rise-drag-over').forEach(e=>e.removeClass('rise-drag-over'));updated=null;
      const targetDate=target&&(target.dataset.date||this.spanDayAt(target,point));
      if(target&&this.root.contains(target)&&targetDate){target.addClass('rise-drag-over');if(target.hasClass('rise-day-column')){const start=Math.max(0,Math.round((point.y-target.getBoundingClientRect().top-offset)/HOUR_HEIGHT*4)*15);updated=timedMove(event,targetDate,start);}else updated={...moveToDate(event,dateKey(addDays(localDate(targetDate),-dateOffset))),allDay:target.hasClass('rise-allday-cell')&&!el.hasClass('rise-date-span')?true:event.allDay};ghost.textContent=updated?taskTitle(event.title).label+' · '+updated.date+' '+this.scheduleLabel(updated):'Move would cross midnight';}
    },end:()=>{const value=updated;clear();if(value)void this.moveEvent(value);else new Notice('Drop on a date or valid time. Nothing changed.');},cancel:clear}));
  }
  private timeSelection(col:HTMLElement,day:Date):void {
    let start=0,range={start:0,end:15},preview:HTMLElement|null=null,scroll:DragAutoScroll|null=null;
    const minute=(point:Point)=>Math.max(0,Math.min(1439,(point.y-col.getBoundingClientRect().top)/HOUR_HEIGHT*60));
    const clear=()=>{preview?.remove();preview=null;};
    this.gestureCleanups.push(holdGesture(col,{mouse:true,canStart:target=>target===col,start:point=>{start=minute(point);scroll=new DragAutoScroll(point);preview=col.createDiv({cls:'rise-time-selection'});this.motion.animate(preview,[{opacity:0},{opacity:1}],120);},move:point=>{if(!preview)return;this.autoScroll(point,scroll);range=selectedTimeRange(start,minute(point));preview.style.top=range.start/60*HOUR_HEIGHT+'px';preview.style.height=(range.end-range.start)/60*HOUR_HEIGHT+'px';preview.textContent=timeString(range.start)+' – '+timeString(range.end);},end:()=>{clear();this.newEvent(day,timeString(range.start),false,timeString(range.end));},cancel:clear}));
  }
  private secondTimezone():string|undefined {
    const zone=this.plugin.settings.secondTimezone;
    return zone&&validTimezone(zone)?zone:undefined;
  }
  private zoneName(zone?:string):string {
    const options:Intl.DateTimeFormatOptions={timeZoneName:'short'};if(zone)options.timeZone=zone;
    return new Intl.DateTimeFormat('en',options).formatToParts(new Date()).find(part=>part.type==='timeZoneName')?.value||(zone||'Local');
  }
  private zoneHourLabels(zone:string,day:Date):string[] {
    const hour24=this.plugin.settings.hour24;
    const format=new Intl.DateTimeFormat(hour24?'en-GB':'en-US',{timeZone:zone,hour:hour24?'2-digit':'numeric',minute:'2-digit',hourCycle:hour24?'h23':'h12'});
    return Array.from({length:24},(_,hour)=>{
      const instant=new Date(day);instant.setHours(hour,0,0,0);
      const parts=format.formatToParts(instant),value=(type:string)=>parts.find(part=>part.type===type)?.value||'';
      if(hour24)return value('hour')+':'+value('minute');
      return value('minute')==='00'?value('hour')+' '+value('dayPeriod').toUpperCase():value('hour')+':'+value('minute')+' '+value('dayPeriod').toUpperCase();
    });
  }
  private renderGrid(parent:HTMLElement):void {
    const days=this.days(), filtered=this.filtered();const calendar=parent.createDiv({cls:'rise-calendar'});calendar.style.setProperty('--rise-days',String(days.length));
    const secondZone=this.secondTimezone();calendar.style.setProperty('--rise-ruler-width',secondZone?(this.compact?'78px':'94px'):(this.compact?'50px':'58px'));
    const dayHeaders=calendar.createDiv({cls:'rise-day-headers'});const zoneHead=dayHeaders.createDiv({cls:'rise-timezone'+(secondZone?' has-second':'')});
    zoneHead.createSpan({text:this.zoneName()});
    if(secondZone)zoneHead.createSpan({text:this.zoneName(secondZone)});
    for(const day of days) {const cell=dayHeaders.createDiv({cls:`rise-day-header${dateKey(day)===dateKey(new Date())?' is-today':''}${day.getDay()%6===0?' is-weekend':''}`});cell.createSpan({cls:'rise-day-name',text:dateLabel(day,{weekday:'short'})});dateNumberButton(cell,String(day.getDate()),()=>{this.anchor=day;this.mode='three';this.render();},'rise-day-number');}
    const allDay=calendar.createDiv({cls:'rise-allday'});allDay.createSpan({cls:'rise-allday-label',text:'all-day / multi-day'});
    const spans=dateSpans(filtered.filter(dateBandEvent),days.map(dateKey),calendarOrder(this.calendars));
    const rows=Math.max(1,...spans.map(span=>span.row+1));allDay.style.height=Math.max(36,rows*26+8)+'px';
    for(const day of days) {const cell=allDay.createDiv({cls:'rise-allday-cell',attr:{'data-date':dateKey(day)}});cell.setAttribute('aria-label',`All-day ${dateKey(day)}`);cell.addEventListener('click',e=>{if(e.target===cell)this.newEvent(day,'09:00',true);});this.dropTarget(cell,day,true);}
    const spanLayer=allDay.createDiv({cls:'rise-span-layer rise-allday-spans'});this.spanDropTarget(spanLayer,days);for(const span of spans)this.renderSpan(spanLayer,span,days);
    const scroller=calendar.createDiv({cls:'rise-time-scroll'});const grid=scroller.createDiv({cls:'rise-time-grid'});const ruler=grid.createDiv({cls:'rise-time-ruler'+(secondZone?' has-second':'')});
    const primaryTimes=ruler.createDiv({cls:'rise-zone-times'});
    for(let h=0;h<24;h++){const label=primaryTimes.createSpan({cls:'rise-hour',text:this.plugin.settings.hour24?`${String(h).padStart(2,'0')}:00`:`${h%12||12} ${h<12?'AM':'PM'}`});label.style.top=`${h*HOUR_HEIGHT}px`;}
    if(secondZone){const secondaryTimes=ruler.createDiv({cls:'rise-zone-times rise-zone-secondary'});for(const [h,text] of this.zoneHourLabels(secondZone,days[0]).entries()){const label=secondaryTimes.createSpan({cls:'rise-hour',text});label.style.top=`${h*HOUR_HEIGHT}px`;}}
    const columns=days.map(day=>{const col=grid.createDiv({cls:`rise-day-column${day.getDay()%6===0?' is-weekend':''}`,attr:{'data-date':dateKey(day),'aria-label':dateLabel(day,{dateStyle:'full'})}});
      col.addEventListener('click',e=>{if(e.target!==col)return;const rect=col.getBoundingClientRect();const value=Math.min(1425,Math.floor((e.clientY-rect.top)/HOUR_HEIGHT*4)*15);this.newEvent(day,timeString(Math.max(0,value)));});this.dropTarget(col,day,false);this.timeSelection(col,day);
      return {day,col};});
    // Create all columns, then measure all widths, then write all cards. Never
    // force layout once PER day by mixing each column's reads and event writes.
    const capacities=columns.map(({col})=>Math.max(2,Math.min(6,Math.floor(col.getBoundingClientRect().width/92))));
    for(const [index,{day,col}] of columns.entries()) {
      const capacity=capacities[index];
      const originals=new Map<CalendarEvent,CalendarEvent>();
      for(const original of filtered){if(dateBandEvent(original))continue;for(const instance of occurrenceInstances(original,dateKey(day),dateKey(day))){const segment=daySegment(instance,dateKey(day));if(segment)originals.set(segment,original);}}
      const layout=readableLayout([...originals.keys()],capacity,calendarOrder(this.calendars));
      for(const group of layout.overflow){
        const reveal=()=>{this.anchor=day;this.month=day;this.mode='agenda';this.render(true);};
        const slot=col.createDiv({cls:'rise-overflow-slot'});slot.style.top=group.start/60*HOUR_HEIGHT+'px';slot.style.height=Math.max(26,(group.end-group.start)/60*HOUR_HEIGHT-3)+'px';slot.style.left='calc('+group.lane/group.lanes*100+'% + 3px)';slot.style.width='calc('+100/group.lanes+'% - 6px)';
        slot.addEventListener('click',e=>{if(e.target===slot){e.stopPropagation();reveal();}});
        const more=button(slot,'+'+group.events.length+' more',reveal,'rise-overflow-event');more.title='View all overlapping events in Agenda';more.setAttribute('aria-label','View all '+group.events.length+' more overlapping events on '+dateKey(day)+' in Agenda');more.addEventListener('click',e=>e.stopPropagation());
      }
      for(const {event,lane,lanes} of layout.visible) {const el=this.renderEvent(col,originals.get(event)!);el.style.top=`${minutes(event.start)/60*HOUR_HEIGHT}px`;el.style.height=`${Math.max(24,(minutes(event.end)-minutes(event.start))/60*HOUR_HEIGHT-3)}px`;el.style.left=`calc(${lane/lanes*100}% + 3px)`;el.style.width=`calc(${100/lanes}% - 6px)`;if(minutes(event.end)-minutes(event.start)<=45)el.addClass('rise-event-short');}
    }
    const nowLine=grid.createDiv({cls:'rise-now-line'});nowLine.createSpan({cls:'rise-now-label'});nowLine.createSpan({cls:'rise-now-today'});
    this.renderStatus(parent,filtered.filter(e=>days.some(d=>occursOn(e,dateKey(d)))),'Click to schedule · Drop a note · Hold and drag to move or choose a duration');
  }
  private scheduleLabel(event:CalendarEvent):string {
    if(eventEndDate(event)===event.date)return event.allDay?'All-day':event.start+' – '+event.end;
    return event.date+(event.allDay?'':' '+event.start)+' → '+eventEndDate(event)+(event.allDay?'':' '+event.end);
  }
  private renderEvent(parent:HTMLElement,event:CalendarEvent):HTMLElement {
    const task=taskTitle(event.title),done=isTaskDone(event);const cal=task.task?{color:'purple',name:'Tasks'}:this.calendars.find(c=>c.id===event.calendar)||CALENDARS[0];
    const el=parent.createDiv({cls:`rise-event rise-${cal.color}${task.task?' is-task':''}${done?' is-done':''}`,attr:{tabindex:'0',role:'button','aria-label':`${task.label}, ${event.allDay?'all day':event.start+' to '+event.end}${task.task?', task':''}`,'data-event-id':event.id}});
    el.title=`${task.label} · ${this.scheduleLabel(event)}`;el.setAttribute('aria-label',`${task.label}, ${this.scheduleLabel(event)}${task.task?', task':''}`);
    if(this.editor&&(event.path?event.path===this.editor.path:event.id===this.editor.id))el.addClass('is-selected');
    if(isEventDraggable(event))this.touchMove(el,event);
    el.draggable=isEventDraggable(event);el.addEventListener('dragstart',e=>{e.dataTransfer?.setData('text/rise-event',event.path!);if(e.dataTransfer)e.dataTransfer.effectAllowed='move';this.motion.lift(el);});
    el.addEventListener('dragend',()=>{this.root.querySelectorAll('.rise-drag-over').forEach(node=>node.removeClass('rise-drag-over'));});
    el.addEventListener('click',e=>{e.stopPropagation();this.openEditor(event);});el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();this.openEditor(event);}});
    const title=el.createDiv({cls:'rise-event-title'});
    if(task.task) {const checkbox=button(title,`${done?'Mark incomplete':'Complete'}: ${task.label}`,()=>{if(event.readOnly)new Notice('Repeating iCloud events are read-only in Sunrise. Edit them in Apple Calendar.');else void this.persist(toggleEventTask(event));},'rise-task-check');checkbox.empty();setIcon(checkbox,'check');checkbox.setAttribute('role','checkbox');checkbox.setAttribute('aria-label',`${done?'Mark incomplete':'Complete'}: ${task.label}`);checkbox.setAttribute('aria-checked',String(done));checkbox.addEventListener('keydown',e=>e.stopPropagation());checkbox.addEventListener('click',e=>e.stopPropagation());}

    title.createSpan({text:task.label});
    if(event.remind){const marker=title.createSpan({cls:'rise-reminder-marker',attr:{'aria-label':'Reminder marker enabled'}});setIcon(marker,'bell');}
    if(eventEndDate(event)!==event.date)el.createDiv({cls:'rise-event-range',text:this.scheduleLabel(event)});
    else if(!event.allDay) el.createDiv({cls:'rise-event-time',text:event.start});
    if(event.location) el.createDiv({cls:'rise-event-location',text:event.location});return el;
  }
  private dropTarget(el:HTMLElement,day:Date,allDay:boolean):void {
    el.addEventListener('dragover',e=>this.acceptDrop(e,el));el.addEventListener('dragleave',e=>{if(!el.contains(e.relatedTarget as Node))el.removeClass('rise-drag-over');});
    el.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();el.removeClass('rise-drag-over');const event=this.events.find(item=>item.path===e.dataTransfer?.getData('text/rise-event'));const value=allDay?540:Math.max(0,Math.min(1425,Math.floor((e.clientY-el.getBoundingClientRect().top)/HOUR_HEIGHT*4)*15));if(!event){this.dropNote(e,day,timeString(value),allDay);return;}
      if(allDay&&e.dataTransfer?.getData('text/rise-event-offset')){this.dropOnDate(e,day);return;}
      let updated:CalendarEvent|null={...moveToDate(event,dateKey(day)),allDay};if(!allDay){const value=Math.max(0,Math.min(1425,Math.floor((e.clientY-el.getBoundingClientRect().top)/HOUR_HEIGHT*4)*15));updated=timedMove(event,dateKey(day),value);}if(!updated){new Notice('That move would cross midnight. Nothing changed; choose an earlier time or edit the end date.');return;}void this.moveEvent(updated);});
  }
  private async moveEvent(updated:CalendarEvent):Promise<void> {
    const before=this.events.find(e=>e.path===updated.path);if(!before)return;
    if(await this.persist(updated)){const after=this.events.find(e=>e.path===updated.path);if(!after)return;this.lastMove={before:{...before},after:{...after}};const message=document.createDocumentFragment();message.append('Moved to '+after.date+', '+(after.allDay?'all-day':after.start+' – '+after.end)+'. ');const undo=document.createElement('button');undo.textContent='Undo';undo.addEventListener('click',()=>void this.undoMove());message.append(undo);new Notice(message,9000);}
  }
  private acceptDrop(event:DragEvent,target:HTMLElement):void {
    const data=event.dataTransfer;if(!data)return;
    if(data.types.some(type=>['text/rise-event','text/uri-list','text/plain'].includes(type))){event.preventDefault();event.stopPropagation();data.dropEffect=data.types.includes('text/rise-event')?'move':'link';target.addClass('rise-drag-over');}
  }
  private dropNote(drop:DragEvent,day:Date,start:string,allDay:boolean):void {
    const data=drop.dataTransfer;
    if(!data||data.types.includes('text/rise-event'))return;
    const path=droppedNotePath(data.getData('text/uri-list')||data.getData('text/plain'),this.app.vault.getName());
    const file=path?this.app.metadataCache.getFirstLinkpathDest(path,''):null;
    if(!(file instanceof TFile)||file.extension!=='md'){new Notice('Drag one Markdown note from this vault’s file explorer. Nothing changed.');return;}
    this.newEvent(day,start,allDay,undefined,file);
  }
  private async undoMove():Promise<void> {const move=this.lastMove;if(!move)return;if(await this.persist({...move.after,date:move.before.date,endDate:move.before.endDate,start:move.before.start,end:move.before.end,allDay:move.before.allDay})){this.lastMove=null;new Notice('Move undone.');}}
  private updateNow():void {
    const now=new Date();const line=this.root?.querySelector<HTMLElement>('.rise-now-line');if(!line)return;const days=this.days();line.hidden=!days.some(day=>dateKey(day)===dateKey(now));line.style.top=`${(now.getHours()+now.getMinutes()/60)*HOUR_HEIGHT}px`;const label=line.querySelector<HTMLElement>('.rise-now-label');if(label)label.textContent=`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    const segment=line.querySelector<HTMLElement>('.rise-now-today');if(segment){segment.style.left=`${days.findIndex(day=>dateKey(day)===dateKey(now))/days.length*100}%`;segment.style.width=`${100/days.length}%`;}
  }
  newEvent(day=this.anchor,start='09:00',allDay=false,end?:string,note?:TFile):void {
    if(this.dirty()){new Notice('Save or close your current draft before starting another event.');return;}this.editorConflict='';
    const calendar=this.calendars.find(c=>this.visible.has(c.id))?.id||this.calendars[0]?.id||this.plugin.settings.calendars[0].id;
    this.editor={id:crypto.randomUUID(),title:note?.basename||'',date:dateKey(day),start,end:end||timeString(Math.min(1439,minutes(start)+60)),allDay,calendar,location:'',notes:note?this.app.fileManager.generateMarkdownLink(note,this.plugin.store.calendarFolder(calendar)+'/event.md'):''};this.render(false,{kind:'editor'});this.motion.appear(this.eventElements(this.editor.id));window.setTimeout(()=>this.root.querySelector<HTMLInputElement>('.rise-inspector .rise-title-input')?.focus(),30);
  }
  private newTask(list?:string):void {
    if(this.dirty()){new Notice('Save or close your current draft before starting another task.');return;}this.editorConflict='';
    const taskList=this.plugin.settings.taskLists.find(item=>item.id===list)?.id||this.plugin.settings.taskLists[0].id;
    const defaultCal=this.calendars[0].id;
    this.editor={id:crypto.randomUUID(),title:'[ ] ',date:'',start:'09:00',end:'10:00',allDay:true,calendar:defaultCal,list:taskList,location:'',notes:''};this.render(false,{kind:'editor'});window.setTimeout(()=>this.root.querySelector<HTMLTextAreaElement>('.rise-inspector .rise-title-input')?.focus(),30);
  }
  private eventElements(id:string):HTMLElement[] {return Array.from(this.root.querySelectorAll<HTMLElement>('[data-event-id]')).filter(element=>element.dataset.eventId===id);}
  private async persist(event:CalendarEvent):Promise<boolean> {
    if(this.pending)return false;this.pending=true;
    const previous=this.events.find(item=>item.id===event.id),elements=this.eventElements(event.id),rects=elements.map(element=>element.getBoundingClientRect());
    const check=!!previous&&taskTitle(previous.title).task&&taskTitle(event.title).task&&isTaskDone(previous)!==isTaskDone(event);
    const moved=!!previous&&['date','endDate','start','end','allDay'].some(key=>previous[key as keyof CalendarEvent]!==event[key as keyof CalendarEvent]);
    if(check)for(const element of elements){element.toggleClass('is-done',isTaskDone(event));element.querySelector('.rise-task-check')?.setAttribute('aria-checked',String(isTaskDone(event)));this.motion.check(element);}
    const departing=check?elements.filter(element=>element.hasClass('rise-workspace-task')).map(element=>this.motion.capture(element)):[];
    try{await this.plugin.store.save(event);await this.reload();const after=this.eventElements(event.id);
      if(check){after.forEach(element=>this.motion.check(element));if(!after.some(element=>element.hasClass('rise-workspace-task')))for(const snapshot of departing)if(snapshot)this.motion.taskExit(snapshot);}
      else if(moved)after.forEach((element,index)=>this.motion.settle(rects[index]??rects[0],element));else if(!previous)this.motion.appear(after);
      return true;
    }catch(error){new Notice(`Could not save: ${error instanceof Error?error.message:String(error)}`);await this.reload();return false;}finally{this.pending=false;}
  }
  private renderEditor():void {
    const event=this.editor!,editingTask=taskTitle(event.title).task;const panel=this.root.createEl('aside',{cls:'rise-inspector',attr:{'aria-label':editingTask?(event.path?'Task details':'New task'):event.path?'Event details':'New event'}});
    const top=panel.createDiv({cls:'rise-inspector-top'});top.createSpan({text:editingTask?'Your task':event.path?'Your schedule':'New on your calendar'});if(editingTask)button(top,'Share task',()=>void shareTask(this.app,event),'rise-icon','share');button(top,'Close editor',()=>this.closeEditor(),'rise-icon','x');
    const form=panel.createEl('form',{cls:'rise-editor-form'});
    if(this.editorConflict){const warning=form.createDiv({cls:'rise-editor-conflict',attr:{role:'alert'}});warning.createEl('p',{text:this.editorConflict});const latest=this.events.find(e=>e.path===event.path);if(latest)button(warning,'Reload note (discard draft)',()=>{this.editor={...latest};this.editorConflict='';this.render();},'rise-text-button');}
    const initialTask=taskTitle(event.title);let taskMode=initialTask.task,taskDone=isTaskDone(event),updateTypeFields=()=>{},saveButton:HTMLButtonElement|undefined;
    const titleRow=form.createDiv({cls:'rise-editor-title'});const checkHit=titleRow.createEl('label',{cls:'rise-editor-check-hit'});const checkbox=checkHit.createEl('input',{cls:'rise-editor-check',attr:{type:'checkbox','aria-label':'Task completed'}});const titleHost=titleRow.createDiv({cls:'rise-editor-title-text'});const title=titleHost.createEl('textarea',{cls:'rise-title-input',attr:{placeholder:'Add a title…','aria-label':'Event title',required:true,autocomplete:'off',rows:'1'}});title.value=initialTask.label;
    const growTitle=()=>{const min=this.compact?36:28;if(growNativeTextarea(title,min))return;title.style.height='auto';title.style.height=Math.max(min,title.scrollHeight)+'px';};
    let titleWidth=0;const titleResize=new ResizeObserver(()=>{const width=titleRow.clientWidth;if(width!==titleWidth){titleWidth=width;growTitle();}});titleResize.observe(titleRow);this.filterCleanups.push(()=>titleResize.disconnect());
    const hint=form.createDiv({cls:'rise-title-hint'});
    const updateTitle=()=>{const parsed=taskTitle(title.value.trimStart());if(parsed.task){taskMode=true;taskDone=parsed.done;title.value=parsed.label;}const isCalTask=!!(event.date||event.icsUid);if(taskMode&&isCalTask){event.title=`[${initialTask.done?'x':' '}] ${title.value}`;event.taskDone=taskDone;}else{event.title=taskMode?`[${taskDone?'x':' '}] ${title.value}`:title.value;event.taskDone=undefined;}title.setAttribute('aria-label',taskMode?'Task title':'Event title');if(saveButton)saveButton.textContent=taskMode?'Save task':'Save event';titleRow.toggleClass('is-task',taskMode);checkHit.hidden=!taskMode;checkbox.hidden=!taskMode;checkbox.checked=taskDone;hint.textContent=taskMode?'A task in your list. A date is optional.':'Tip: type [ ] then a space to add a checkbox.';updateTypeFields();};
    title.addEventListener('input',()=>{updateTitle();growTitle();this.renderMain();});checkbox.addEventListener('change',()=>{taskDone=checkbox.checked;updateTitle();this.renderMain();});updateTitle();growTitle();
    const field=(label:string,type:string,value:string,onChange:(value:string)=>void,parent:HTMLElement=form):HTMLInputElement=>{const wrap=parent.createEl('label',{cls:'rise-field'});wrap.createSpan({text:label});const input=wrap.createEl('input',{value,attr:{type,'aria-label':label}});input.addEventListener('input',()=>onChange(input.value));return input;};
    const dates=form.createDiv({cls:'rise-date-fields'});
    const startDate=field('Start date','date',event.date,value=>{const previous=event.date;event.date=value;if(!value&&taskMode)event.endDate=undefined;else if(validDate(value)&&validDate(previous))event.endDate=moveToDate({...event,date:previous},value).endDate;endDate.value=eventEndDate(event);endDate.min=value;updateTypeFields();},dates);
    const endDate=field('End date','date',eventEndDate(event),value=>event.endDate=value,dates);startDate.required=true;endDate.required=true;endDate.min=event.date;
    const optionsRow=form.createDiv({cls:'rise-editor-options'});
    const allday=optionsRow.createEl('label',{cls:'rise-allday-toggle'});const toggle=allday.createEl('input',{attr:{type:'checkbox'}});toggle.checked=event.allDay;allday.createSpan({text:'All-day'});
    const times=form.createDiv({cls:'rise-time-fields'});const timeField=(label:string,value:string,change:(v:string)=>void)=>{const wrap=times.createEl('label');wrap.createSpan({text:label});const input=wrap.createEl('input',{value,attr:{type:'time','aria-label':label,required:true}});input.addEventListener('input',()=>change(input.value));};timeField('Starts',event.start,v=>event.start=v);times.createSpan({text:'→',cls:'rise-time-arrow'});timeField('Ends',event.end,v=>event.end=v);
    const rangeHint=form.createDiv({cls:'rise-range-hint',text:'All-day includes the end date.'});rangeHint.hidden=!event.allDay;
    times.hidden=event.allDay;times.querySelectorAll('input').forEach(input=>input.required=!event.allDay);toggle.addEventListener('change',()=>{event.allDay=toggle.checked;times.hidden=event.allDay;rangeHint.hidden=!event.allDay;times.querySelectorAll('input').forEach(input=>input.required=!event.allDay);});
    const calLabel=form.createEl('label',{cls:'rise-field'});calLabel.createSpan({text:'Calendar'});const cal=calLabel.createEl('select',{attr:{'aria-label':'Calendar'}});
    for(const item of this.calendars)cal.createEl('option',{value:item.id,text:item.name});
    if(!this.calendars.some(item=>item.id===event.calendar)&&this.calendars.length)event.calendar=this.calendars[0].id;
    cal.value=event.calendar;
    cal.addEventListener('change',()=>{event.calendar=cal.value;});
    const listLabel=form.createEl('label',{cls:'rise-field'});listLabel.createSpan({text:'List'});const listSelect=listLabel.createEl('select',{attr:{'aria-label':'List'}});
    for(const item of this.plugin.settings.taskLists)listSelect.createEl('option',{value:item.id,text:item.name});
    listSelect.addEventListener('change',()=>{event.list=listSelect.value;});
    let showingTasks:boolean|undefined;
    updateTypeFields=()=>{
      if(showingTasks!==taskMode){showingTasks=taskMode;
        listLabel.hidden=!taskMode;
        calLabel.hidden=editingTask&&!event.icsUid&&!event.path;
        if(taskMode){
          const lists=this.plugin.settings.taskLists;
          event.list=lists.some(item=>item.id===event.list)?event.list:lists[0].id;
          listSelect.value=event.list!;
        }else if(!event.date){
          event.date=dateKey(this.anchor);startDate.value=event.date;endDate.value=event.date;
        }
      }
      startDate.required=!taskMode;endDate.required=!taskMode;const undated=taskMode&&!event.date;
      endDate.closest<HTMLElement>('label')!.hidden=undated;toggle.disabled=undated;times.hidden=undated||event.allDay;rangeHint.hidden=undated||!event.allDay;
      times.querySelectorAll('input').forEach(input=>input.required=!undated&&!event.allDay);
    };updateTypeFields();
    field('Location','text',event.location,v=>event.location=v).placeholder='Add a place';
    const urlInput=field('URL','text',event.url||'',v=>event.url=v.trim()||undefined);urlInput.placeholder='https://…';urlInput.inputMode='url';urlInput.autocapitalize='off';urlInput.spellcheck=false;
    const notesLabel=form.createEl('label',{cls:'rise-field'});notesLabel.createSpan({text:'Notes'});const notes=notesLabel.createEl('textarea',{attr:{'aria-label':'Notes',placeholder:'A little context…',rows:'4'}});notes.value=event.notes;notes.addEventListener('input',()=>event.notes=notes.value);
    const reminderDefaults={time:this.plugin.settings.reminderTime||'09:00',timezone:this.plugin.settings.reminderTimezone||deviceTimezone()};renderReminder(form,event,reminderDefaults);
    const error=form.createDiv({cls:'rise-form-error',attr:{role:'alert'}});const footer=panel.createDiv({cls:'rise-editor-footer'});form.id=`sunrise-form-${crypto.randomUUID()}`;
    const save=footer.createEl('button',{text:taskMode?'Save task':'Save event',cls:'rise-primary',attr:{type:'submit',form:form.id}});saveButton=save;
    button(footer,'Cancel',()=>this.closeEditor(),'rise-text-button rise-close-action');
    form.addEventListener('input',()=>{if(!eventError(event))error.textContent='';});
    const submit=async()=>{updateTitle();event.title=event.title.trim();const message=eventError(event);if(message){error.textContent=message;return;}try{prepareReminder(event,reminderDefaults);}catch(problem){error.textContent=problem instanceof Error?problem.message:String(problem);return;}save.disabled=true;save.textContent='Saving…';const moved=!!event.date&&!this.days().some(day=>occursOn(event,dateKey(day)));if(await this.persist(event)){if(moved){this.anchor=localDate(event.date);this.month=this.anchor;}this.editor=null;this.render(false,{kind:'editor'});this.motion.appear(this.eventElements(event.id));}else{save.disabled=false;save.textContent=taskMode?'Save task':'Save event';}};
    form.addEventListener('submit',e=>{e.preventDefault();void submit();});form.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();e.stopPropagation();void submit();}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();this.closeEditor();}});
    if(event.path) {button(footer,'Open note',()=>{const file=this.app.vault.getAbstractFileByPath(event.path!);if(file instanceof TFile)void this.app.workspace.getLeaf('tab').openFile(file);},'rise-text-button');const actions=footer.createDiv({cls:'rise-editor-secondary'});
      button(actions,'Duplicate',()=>{if(this.dirty()){new Notice('Save or close your draft before duplicating.');return;}this.editor={...event,id:crypto.randomUUID(),path:undefined,source:undefined,icsUid:undefined};this.render();},'rise-text-button');let confirm=false;const del=button(actions,taskMode?'Delete task':'Delete event',()=>{if(!confirm){confirm=true;del.textContent='Confirm delete';del.addClass('rise-delete-confirm');return;}void this.plugin.store.remove(event).then(()=>{this.editor=null;void this.reload();}).catch(error=>new Notice(String(error)));},'rise-text-button rise-delete');}
    panel.createDiv({cls:'rise-inspector-note',text:'Markdown in your vault. Always yours.'});
  }
  private async addSamples():Promise<void> {
    if(this.pending)return;this.pending=true;
    try{const start=weekStart(this.anchor,this.plugin.settings.monday);const samples:[number,string,string,string,CalendarId,boolean][]=[
      [0,'Weekly intentions','09:00','09:45','focus',false],[0,'[ ] Plan the week','10:30','11:30','personal',false],[0,'Lunch & a walk','12:30','13:15','focus',false],
      [1,'Design catch-up','09:30','10:30','work',false],[1,'[ ] Make something meaningful','11:00','12:30','personal',false],
      [2,'[ ] A little room to think','09:00','10:30','focus',false],[2,'Team sync','11:00','11:45','work',false],[2,'Coffee with Sam','14:00','15:00','personal',false],
      [3,'Deep work','09:00','11:00','focus',false],[3,'[x] Review the first draft','13:00','14:00','work',false],
      [4,'[ ] Send the proposal','10:00','11:00','work',false],[4,'Friday wind-down','15:00','16:00','personal',false],
      [5,'Outdoors, offline','10:00','12:00','focus',false],[6,'[ ] Read a chapter','16:00','17:00','personal',false],[2,'[ ] Book a weekend away','09:00','10:00','personal',true]];
      for(const [offset,title,startTime,end,calendar,allDay] of samples) await this.plugin.store.save({id:crypto.randomUUID(),title,date:dateKey(addDays(start,offset)),start:startTime,end,calendar:this.calendars.some(c=>c.id===calendar)?calendar:this.calendars[0].id,allDay,location:'',notes:'Sample event — edit or delete me.'});await this.reload();new Notice('Sample events added to your vault.');
    }catch(error){new Notice(String(error));}finally{this.pending=false;}
  }
}

class DiscardDraftModal extends Modal {
  constructor(app:App,private discard:()=>void,private theme:string){super(app);}
  onOpen():void {this.modalEl.addClass('sunrise-calendar-modal','rise-prompt','rise-theme-'+this.theme);this.titleEl.setText('Discard unsaved changes?');this.contentEl.createEl('p',{text:'Your saved Markdown is unchanged. Keep editing to save this draft.'});const actions=this.contentEl.createDiv({cls:'modal-button-container'});button(actions,'Keep editing',()=>this.close(),'mod-cta');button(actions,'Discard draft',()=>{this.close();this.discard();},'mod-warning');}
}
