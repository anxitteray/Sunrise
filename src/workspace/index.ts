import { TFile, setIcon } from 'obsidian';
import type CalendarPlugin from '../calendar-plugin';
import type { CalendarExtension, CalendarExtensionContext } from '../extensions';
import { dateKey, isTaskDone, occursOn, taskTitle } from '../model';
import { TasksModule } from './tasks';
import { NotesModule } from './notes';
import { FocusModule } from './focus';
import { NoteStore } from './note-store';
import { noteSources } from './source-settings';
import { action } from './ui';

type Page='calendar'|'tasks'|'notes'|'focus';
export type MobileBottomNavStyle='pill'|'bar';
export function moduleOptions(plugin:CalendarPlugin):{tasks:boolean;notes:boolean} {const settings=plugin.settings.extensions??{};return {tasks:settings.tasks!==false,notes:settings.notes!==false};}

/** Composition adapter: optional modules depend on calendar ports, never the reverse. */
export class WorkspaceHost implements CalendarExtension {
  private active:Page='calendar';
  private drawer=false;
  private fullTasks=false;
  private bottomNavStyle:MobileBottomNavStyle='pill';
  private tasks:TasksModule;
  private notes:NotesModule;
  private focus:FocusModule;
  constructor(private plugin:CalendarPlugin){this.tasks=new TasksModule(plugin);this.notes=new NotesModule(plugin.app,new NoteStore(plugin.app,()=>noteSources(plugin)),()=>plugin.settings.theme,()=>plugin.settings.extensions?.noteFontSize==='large'?'large':'small',size=>{plugin.settings.extensions={...plugin.settings.extensions,noteFontSize:size};void plugin.saveSettings();});this.focus=new FocusModule(plugin);}
  setBottomNavStyle(style:MobileBottomNavStyle):void {this.bottomNavStyle=style;}
  private get options(){return moduleOptions(this.plugin);}
  private current():Page {return this.active==='tasks'&&!this.options.tasks||this.active==='notes'&&!this.options.notes?'calendar':this.active;}
  owns(file:TFile):boolean {return this.options.notes&&this.notes.store.owns(file);}
  async openNote(path:string,context:CalendarExtensionContext):Promise<void> {this.active='notes';await this.notes.openPath(path,context);}
  hasDraft():boolean {return this.notes.hasDraft();}
  editing():boolean {return this.current()==='notes'&&this.notes.editing();}
  destroy():void {this.notes.destroy();this.focus.destroy();}
  activate(page:'tasks'|'notes'|'focus',full=false):void {this.active=page;this.fullTasks=page==='tasks'&&full;}
  renderSidebar(parent:HTMLElement,context:CalendarExtensionContext):boolean {if(context.compact||!this.options.tasks||!this.fullTasks)return false;this.tasks.renderSidebar(parent,context);return true;}
  private navigate(page:Page,context:CalendarExtensionContext):void {
    const keepFull=!context.compact&&this.options.tasks&&this.fullTasks&&page!=='calendar';
    if(page===this.current()&&keepFull===this.fullTasks)return;
    const leavingFull=!context.compact&&this.fullTasks&&page==='calendar';
    const order=['calendar','tasks','notes','focus'];const direction=Math.sign(order.indexOf(page)-order.indexOf(this.current()));
    context.navigate(()=>{this.active=page;this.fullTasks=keepFull;},{kind:context.compact||leavingFull?'page':'panel',direction:context.compact?direction:1});
  }
  private icons(parent:HTMLElement,context:CalendarExtensionContext,calendar:boolean):void {
    if(!this.options.tasks&&!this.options.notes)return;
    const full=!context.compact&&this.options.tasks&&this.fullTasks;
    const nav=parent.createDiv({cls:'rise-workspace-nav',attr:{'aria-label':'Sunrise pages'}});
    for(const [id,label,icon] of [['calendar','Calendar','calendar-days'],['tasks','Tasks','list-checks'],['notes','Notes','sticky-note'],['focus','Focus','timer']] as const){
      if(id==='calendar'&&!calendar||id==='tasks'&&!this.options.tasks||id==='notes'&&!this.options.notes)continue;
      const active=this.current()===id,selected=active||(full&&calendar&&id==='tasks');
      const target=!context.compact&&active?(full?'tasks':'calendar'):id;
      const button=action(nav,label,()=>this.navigate(target,context),icon,selected?'is-active':'');button.setAttribute('aria-pressed',String(selected));
    }
  }
  renderHeader(parent:HTMLElement,context:CalendarExtensionContext):boolean {
    const page=this.current(),full=!context.compact&&this.options.tasks&&this.fullTasks;
    if((!context.compact&&!full)||(!full&&page==='calendar'))return false;
    const heading=full?'tasks':page;
    const header=parent.createEl('header',{cls:'rise-workspace-toolbar'+(context.compact?' is-mobile-minimal':'')});header.createEl('h2',{text:heading==='tasks'?'Tasks':heading==='notes'?'Notes':'Focus'});
    if(!context.compact){
      this.icons(header,context,true);
      if(heading!=='focus')action(header,heading==='tasks'?'Add a task':'New note',()=>{if(heading==='tasks')context.newTask(this.tasks.selectedList());else{this.notes.create();context.refresh();this.notes.focusBody();}},'plus','rise-primary');
      if(full)this.tasks.renderBoardSearch(header);
    }
    action(header,'Change appearance',context.changeTheme,'sun-moon');return true;
  }
  renderNavigation(_parent:HTMLElement,_context:CalendarExtensionContext):void {
    // On mobile (compact), workspace navigation lives in the bottom tab bar (renderFooter).
  }
  renderBody(parent:HTMLElement,context:CalendarExtensionContext):boolean {
    const page=this.current(),full=!context.compact&&this.options.tasks&&this.fullTasks;
    if((!context.compact&&!full)||(!full&&page==='calendar'))return false;
    if(full||page==='tasks')this.tasks.render(parent,context,full);else if(page==='notes')this.notes.render(parent,context);else this.focus.render(parent,context);return true;
  }
  renderAside(parent:HTMLElement,context:CalendarExtensionContext):void {
    if(context.compact||!this.options.tasks&&!this.options.notes)return;
    const page=this.current(),full=this.options.tasks&&this.fullTasks;
    if(page!=='calendar'&&!context.editorOpen&&!(full&&page==='tasks')){const panel=parent.createEl('aside',{cls:'rise-workspace-side',attr:{'aria-label':page==='tasks'?'Tasks panel':page==='notes'?'Notes panel':'Focus panel'}});
      const head=panel.createDiv({cls:'rise-workspace-panel-header'});head.createEl('h2',{text:page==='tasks'?'Tasks':page==='notes'?'Notes':'Focus'});if(page==='tasks')action(head,'Open full-page Tasks',()=>context.navigate(()=>{this.fullTasks=true;},{kind:'page'}),'maximize-2');action(head,'Close '+(page==='tasks'?'Tasks':page==='notes'?'Notes':'Focus')+' panel',()=>this.navigate(full?'tasks':'calendar',context),'x');
      if(page==='tasks')this.tasks.render(panel,context);else if(page==='notes')this.notes.render(panel,context);else this.focus.render(panel,context);
    }
    const rail=parent.createEl('aside',{cls:'rise-workspace-rail',attr:{'aria-label':'Sunrise side panel'}});this.icons(rail,context,false);
  }
  renderFooter(parent:HTMLElement,context:CalendarExtensionContext):void {
    if(!context.compact)return;
    const hideChrome=context.editorOpen||this.notes.hasDraft()||this.notes.editing();
    if(hideChrome)return;
    const page=this.current();
    const dock=parent.createDiv({cls:`rise-bottom-dock rise-bottom-dock--${this.bottomNavStyle}`});
    if(page!=='focus'){
      const fabLabel=page==='calendar'?'Schedule a new event':page==='tasks'?'Add a task':'New note';
      const fab=dock.createEl('button',{cls:'rise-mobile-fab',attr:{type:'button','aria-label':fabLabel,title:fabLabel}});
      setIcon(fab,'plus');
      fab.addEventListener('click',()=>{
        if(page==='calendar')context.newEvent();
        else if(page==='tasks')context.newTask(this.tasks.selectedList());
        else{this.notes.create();context.refresh();this.notes.focusBody();}
      });
    }
    if(this.options.tasks||this.options.notes){
      const nav=dock.createEl('nav',{cls:`rise-bottom-nav rise-bottom-nav--${this.bottomNavStyle}`,attr:{'aria-label':'Sunrise pages'}});
      for(const [id,label,icon] of [['calendar','Calendar','calendar-days'],['tasks','Tasks','list-checks'],['notes','Notes','sticky-note'],['focus','Focus','timer']] as const){
        if(id==='tasks'&&!this.options.tasks||id==='notes'&&!this.options.notes)continue;
        const selected=page===id;
        const tab=nav.createEl('button',{cls:'rise-bottom-tab'+(selected?' is-active':''),attr:{type:'button','aria-label':label,'aria-pressed':String(selected),...(selected?{'aria-current':'page'}:{})}});
        const iconWrap=tab.createSpan({cls:'rise-bottom-tab-icon'});
        setIcon(iconWrap,icon);
        tab.createSpan({cls:'rise-bottom-tab-label',text:label});
        tab.addEventListener('click',()=>this.navigate(id,context));
      }
    }
    // Auto-hide bottom dock on downward scroll so stacked Obsidian mobile bars never feel cramped.
    const scroller=parent.querySelector<HTMLElement>('.rise-workspace-page,.rise-month-wrap,.rise-grid-scroll,.rise-agenda');
    if(scroller){
      let lastY=scroller.scrollTop;
      scroller.addEventListener('scroll',()=>{
        const y=scroller.scrollTop;
        if(y<=12||y<lastY-8)dock.removeClass('is-scroll-hidden');
        else if(y>lastY+16&&y>48)dock.addClass('is-scroll-hidden');
        lastY=y;
      },{passive:true});
    }
  }
}
