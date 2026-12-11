import { TFile } from 'obsidian';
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
export function moduleOptions(plugin:CalendarPlugin):{tasks:boolean;notes:boolean} {const settings=plugin.settings.extensions??{};return {tasks:settings.tasks!==false,notes:settings.notes!==false};}

/** Composition adapter: optional modules depend on calendar ports, never the reverse. */
export class WorkspaceHost implements CalendarExtension {
  private active:Page='calendar';
  private drawer=false;
  private fullTasks=false;
  private tasks:TasksModule;
  private notes:NotesModule;
  private focus:FocusModule;
  constructor(private plugin:CalendarPlugin){this.tasks=new TasksModule(plugin);this.notes=new NotesModule(plugin.app,new NoteStore(plugin.app,()=>noteSources(plugin)),()=>plugin.settings.theme,()=>plugin.settings.extensions?.noteFontSize==='large'?'large':'small',size=>{plugin.settings.extensions={...plugin.settings.extensions,noteFontSize:size};void plugin.saveSettings();});this.focus=new FocusModule(plugin);}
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
    const order=['calendar','tasks','notes'];const direction=Math.sign(order.indexOf(page)-order.indexOf(this.current()));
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
    const header=parent.createEl('header',{cls:'rise-workspace-toolbar'});header.createEl('h2',{text:heading==='tasks'?'Tasks':heading==='notes'?'Notes':'Focus'});this.icons(header,context,true);
    if(heading!=='focus')action(header,heading==='tasks'?'Add a task':'New note',()=>{if(heading==='tasks')context.newTask(this.tasks.selectedList());else{this.notes.create();context.refresh();this.notes.focusBody();}},'plus','rise-primary');
    if(full)this.tasks.renderBoardSearch(header);
    action(header,'Change appearance',context.changeTheme,'sun-moon');return true;
  }
  renderNavigation(parent:HTMLElement,context:CalendarExtensionContext):void {if(context.compact)this.icons(parent,context,true);}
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
    if(!context.compact||context.editorOpen||!this.options.tasks||this.current()!=='calendar')return;
    const today=dateKey(new Date()),tasks=context.events.filter(event=>taskTitle(event.title).task&&!event.archived&&occursOn(event,today)),open=tasks.filter(event=>!isTaskDone(event));
    const drawer=parent.createEl('section',{cls:'rise-today-drawer'+(this.drawer?' is-open':'')});
    const handle=action(drawer,`Today's tasks · ${open.length}`,()=>{this.drawer=!this.drawer;context.refresh({kind:'drawer'});},undefined,'rise-today-handle');handle.setAttribute('aria-expanded',String(this.drawer));
    let start:number|undefined;
    handle.addEventListener('touchstart',event=>{if(event.touches.length===1)start=event.touches[0].clientY;},{passive:true});
    handle.addEventListener('touchend',event=>{if(start===undefined)return;const touch=event.changedTouches[0];if(!touch){start=undefined;return;}const delta=touch.clientY-start;start=undefined;if(Math.abs(delta)>18){event.preventDefault();this.drawer=delta<0;context.refresh({kind:'drawer'});}});
    if(!this.drawer)return;
    const list=drawer.createDiv({cls:'rise-today-list'});if(!tasks.length)list.createDiv({cls:'rise-workspace-empty',text:'Nothing due today. A little breathing room.'});
    for(const task of tasks)this.tasks.renderTask(list,task,context);
    action(drawer,'Open Tasks',()=>this.navigate('tasks',context),undefined,'rise-text-button');
  }
}
