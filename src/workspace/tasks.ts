import { Menu, Modal, Notice, Platform, Setting, setIcon } from 'obsidian';
import type CalendarPlugin from '../calendar-plugin';
import { CalendarExtensionContext } from '../extensions';
import { CalendarDefinition, CalendarEvent, dateKey, dayDistance, taskTitle, toggleTitle, validDate } from '../model';
import { isICloudCalendarHidden } from '../icloud-core';
import { TASK_FILTERS, TaskListDefinition, reorderLists, tasksFor } from '../task-model';
import { fuzzyTextMatch } from '../search-core';
import { action, compactSearch } from './ui';
import { shareTask } from '../share';
import { prepareNativeInput } from '../native-inputs';
import { holdGesture, clearDragGhosts, DragAutoScroll, installHorizontalPan, resolveSiblingInsertAnchor } from '../gestures';
import { renameWithLinks } from '../file-operations';
import { printBoardCapture, saveBoardCapturePng } from './tasks-capture';

type BoardSort='custom'|'date'|'starred'|'title';
type SidebarSort='custom'|'date-desc'|'date-asc';
const BOARD_FILTERS=TASK_FILTERS.filter(([id])=>id==='starred'||id==='archive');

export class TasksModule {
  private filter='all';
  private query='';
  private quickTitle='';
  private quickDate='';
  private quickList='';
  private quickCalendar='';
  private busy=false;
  private quickInput?:HTMLInputElement;
  private addButton?:HTMLButtonElement;
  private visibleLists?:Set<string>;
  private visibleCalendars?:Set<string>;
  private refreshBoardSearch=()=>{};
  private knownLists=new Set<string>();
  private knownCalendars=new Set<string>();
  private composingList='';
  private composingTitle='';
  constructor(private plugin:CalendarPlugin){}
  focusAdd():void {prepareNativeInput(this.quickInput);this.quickInput?.focus();}
  selectedList():string|undefined {return this.filter.startsWith('list:')?this.filter.slice(5):this.quickList||undefined;}
  private createList():void {
    const modal=new Modal(this.plugin.app);modal.modalEl.addClass('sunrise-calendar-modal','rise-prompt','rise-theme-'+this.plugin.settings.theme);modal.titleEl.setText('Create new list');
    let name='';
    new Setting(modal.contentEl).setName('List name').addText(text=>{text.setPlaceholder('Personal, Errands…').onChange(value=>name=value);window.setTimeout(()=>text.inputEl.focus(),0);});
    new Setting(modal.contentEl).addButton(button=>button.setButtonText('Cancel').onClick(()=>modal.close())).addButton(button=>button.setButtonText('Create list').setCta().onClick(()=>void (async()=>{
      try{
        const trimmed=this.validateListName(name),folder=this.plugin.uniqueTaskFolder(trimmed),id=crypto.randomUUID();
        this.plugin.settings.taskLists.push({id,name:trimmed,folder});
        await this.plugin.store.ensureFolder(this.plugin.store.taskFolder(id));
        this.visibleLists?.add(id);this.knownLists.add(id);
        await this.plugin.saveSettings();modal.close();
      }catch(error){new Notice(String(error),9000);}
    })()));
    modal.open();
  }
  private syncVisibleLists():Set<string> {
    const lists=this.plugin.settings.taskLists;
    if(!this.visibleLists){this.visibleLists=new Set(lists.map(list=>list.id));lists.forEach(list=>this.knownLists.add(list.id));}
    for(const id of Array.from(this.knownLists))if(!lists.some(list=>list.id===id)){this.knownLists.delete(id);this.visibleLists.delete(id);}
    for(const list of lists)if(!this.knownLists.has(list.id)){this.knownLists.add(list.id);this.visibleLists.add(list.id);}
    return this.visibleLists;
  }
  private activeCalendars():CalendarDefinition[] {
    const enabled=this.plugin.settings.icloud?.calendars||[];
    return this.plugin.settings.calendars.filter(cal=>!isICloudCalendarHidden(cal.icloudHref,enabled));
  }
  private syncVisibleCalendars():Set<string> {
    const calendars=this.activeCalendars();
    if(!this.visibleCalendars){this.visibleCalendars=new Set(calendars.map(cal=>cal.id));calendars.forEach(cal=>this.knownCalendars.add(cal.id));}
    for(const id of Array.from(this.knownCalendars))if(!calendars.some(cal=>cal.id===id)){this.knownCalendars.delete(id);this.visibleCalendars.delete(id);}
    for(const cal of calendars)if(!this.knownCalendars.has(cal.id)){this.knownCalendars.add(cal.id);this.visibleCalendars.add(cal.id);}
    return this.visibleCalendars;
  }
  renderSidebar(parent:HTMLElement,context:CalendarExtensionContext):void {
    const side=parent.createEl('aside',{cls:'rise-sidebar rise-tasks-sidebar'});side.createDiv({cls:'rise-brand',text:'Tasks'});
    for(const [id,label,icon] of BOARD_FILTERS)action(side,label,()=>{this.filter=id;context.refresh();},icon,'rise-task-nav'+(this.filter===id?' is-active':''));
    for(const item of side.querySelectorAll<HTMLButtonElement>('.rise-task-nav'))item.createSpan({text:item.getAttribute('aria-label')||''});
    const calendars=this.activeCalendars(),visibleCals=this.syncVisibleCalendars();
    if(calendars.length){
      side.createDiv({cls:'rise-section-label rise-calendar-group-label',text:'Calendar'});
      for(const cal of calendars){
        const item=side.createDiv({cls:'rise-task-list-row rise-calendar-row',attr:{'data-task-cal-id':cal.id}});
        const row=item.createEl('label',{cls:`rise-calendar-option rise-task-list-toggle rise-${cal.color}`});
        const input=row.createEl('input',{attr:{type:'checkbox','aria-label':'Show calendar tasks: '+cal.name}});input.checked=visibleCals.has(cal.id);
        input.addEventListener('change',()=>{input.checked?visibleCals.add(cal.id):visibleCals.delete(cal.id);this.filter='all';context.refresh();});
        row.createSpan({text:cal.name});
        this.installSidebarListReorder(item,side,cal.id,cal.name,'calendar');
      }
    }
    side.createDiv({cls:'rise-section-label rise-calendar-group-label',text:'Tasks'});
    action(side,'Create new list',()=>this.createList(),'list-plus','rise-task-nav rise-task-create-list');
    const create=side.querySelector<HTMLButtonElement>('.rise-task-create-list');create?.createSpan({text:'Create new list'});
    const visible=this.syncVisibleLists();
    for(const list of this.plugin.settings.taskLists){
      const item=side.createDiv({cls:'rise-task-list-row',attr:{'data-task-list-id':list.id}});
      const row=item.createEl('label',{cls:'rise-task-list-toggle'});
      const input=row.createEl('input',{attr:{type:'checkbox','aria-label':'Show '+list.name}});input.checked=visible.has(list.id);
      input.addEventListener('change',()=>{input.checked?visible.add(list.id):visible.delete(list.id);this.filter='all';context.refresh();});
      row.createSpan({text:list.name});
      this.installSidebarListReorder(item,side,list.id,list.name,'list');
    }
  }
  render(parent:HTMLElement,context:CalendarExtensionContext,board=false):void {
    if(board){this.renderBoard(parent,context);return;}
    const lists=this.plugin.settings.taskLists;
    const allCals=this.activeCalendars(),visibleCals=this.syncVisibleCalendars();
    const tickedCals=allCals.filter(cal=>visibleCals.has(cal.id));
    const calendars=tickedCals.length?tickedCals:allCals;
    if(this.filter!=='all'&&!BOARD_FILTERS.some(([id])=>id===this.filter)&&!lists.some(list=>'list:'+list.id===this.filter)&&!calendars.some(cal=>'cal:'+cal.id===this.filter))this.filter='all';
    const selectedList=this.filter.startsWith('list:')?this.filter.slice(5):undefined;
    const selectedCal=this.filter.startsWith('cal:')?this.filter.slice(4):undefined;
    const pane=parent.createDiv({cls:'rise-tasks-page rise-workspace-page'});
    const controls=pane.createDiv({cls:'rise-workspace-controls'});
    const filterBar=controls.createDiv({cls:'rise-task-filter-bar'});
    const picker=filterBar.createDiv({cls:'rise-task-picker'});
    const select=picker.createEl('select',{attr:{'aria-label':'Task view'}});
    if(this.filter==='starred'||this.filter==='archive'){
      const activeOpt=select.createEl('option',{value:this.filter,text:this.filter==='starred'?'Starred':'Archive'});
      activeOpt.hidden=true;
    }
    select.createEl('option',{value:'all',text:'All'});
    if(calendars.length){
      const calGroup=select.createEl('optgroup',{attr:{label:'Calendar'}});
      for(const cal of calendars)calGroup.createEl('option',{value:'cal:'+cal.id,text:cal.name});
    }
    const listGroup=select.createEl('optgroup',{attr:{label:'Tasks'}});
    for(const list of lists)listGroup.createEl('option',{value:'list:'+list.id,text:list.name});
    select.value=this.filter;
    select.addEventListener('change',()=>{
      this.filter=select.value;
      if(this.filter.startsWith('list:')){this.quickList=this.filter.slice(5);}
      else{this.quickList=lists[0]?.id||'';}
      this.quickCalendar='';
      context.refresh();
    });
    const chevron=picker.createSpan({cls:'rise-task-picker-chevron',attr:{'aria-hidden':'true'}});setIcon(chevron,'chevron-down');
    const starFilter=action(filterBar,'Starred',()=>{
      this.filter=this.filter==='starred'?'all':'starred';
      this.quickList=lists[0]?.id||'';this.quickCalendar='';
      context.refresh();
    },'star','rise-task-filter-icon'+(this.filter==='starred'?' is-active':''));
    starFilter.setAttribute('aria-pressed',String(this.filter==='starred'));
    const archiveFilter=action(filterBar,'Archive',()=>{
      this.filter=this.filter==='archive'?'all':'archive';
      this.quickList=lists[0]?.id||'';this.quickCalendar='';
      context.refresh();
    },'archive','rise-task-filter-icon'+(this.filter==='archive'?' is-active':''));
    archiveFilter.setAttribute('aria-pressed',String(this.filter==='archive'));
    const views=controls.createDiv({cls:'rise-task-view-controls'+(this.filter==='archive'?' is-archive-only':'')});
    if(this.filter!=='archive'){
      const composer=views.createDiv({cls:'rise-task-sidebar-composer'});
      this.renderComposer(composer,context);
    }else{this.quickInput=undefined;}
    const sortButton=action(views,'Sort tasks',()=>this.showSidebarSortMenu(sortButton),'arrow-up-down','rise-task-sort');
    let updateList=()=>{};
    compactSearch(views,'Find a task…',this.query,query=>{this.query=query;updateList();});
    const content=pane.createDiv({cls:'rise-workspace-list rise-task-list'});
    content.addEventListener('dragover',event=>{
      if(!event.dataTransfer?.types.includes('text/sunrise-task'))return;
      event.preventDefault();event.dataTransfer.dropEffect='move';
      const over=(event.target as Element|null)?.closest<HTMLElement>('[data-event-id]');
      content.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));
      if(over)over.addClass(event.clientY>over.getBoundingClientRect().top+over.clientHeight/2?'is-drop-after':'is-drop-before');
    });
    content.addEventListener('dragleave',event=>{if(!content.contains(event.relatedTarget as Node))content.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));});
    content.addEventListener('drop',event=>{
      const id=event.dataTransfer?.getData('text/sunrise-task');if(!id)return;
      event.preventDefault();event.stopPropagation();
      const over=(event.target as Element|null)?.closest<HTMLElement>('[data-event-id]');
      const after=over?event.clientY>over.getBoundingClientRect().top+over.clientHeight/2:false;
      content.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));
      void this.moveSidebarTask(context,id,over?.dataset.eventId,after,this.visibleSidebarTasks(content,context));
    });
    const render=()=>{
      content.empty();const tasks=this.sortSidebarTasks(tasksFor(context.events,this.filter)).filter(event=>this.matches(event));
      if(!tasks.length)content.createDiv({cls:'rise-workspace-empty',text:this.query?'No matching tasks.':'Nothing here yet. Add a task above, with or without a date.'});
      for(const task of tasks)this.renderTask(content,task,context,true,!selectedList&&!selectedCal&&this.filter==='all'?false:true,true);
      this.renderCompleted(content,context,this.completedTasks(context.events).filter(event=>this.matches(event)),!selectedList&&!selectedCal&&this.filter==='all'?false:true);
    };
    updateList=render;render();
  }
  private matches(event:CalendarEvent):boolean {
    return fuzzyTextMatch(taskTitle(event.title).label,event.notes,this.query);
  }
  private sidebarSort():SidebarSort {
    const value=this.plugin.settings.extensions?.taskSidebarSort;
    return value==='date-desc'||value==='date-asc'||value==='custom'?value:'custom';
  }
  private showSidebarSortMenu(anchor:HTMLElement):void {
    const menu=new Menu(),sort=this.sidebarSort();
    const choose=(mode:SidebarSort)=>{this.plugin.settings.extensions={...this.plugin.settings.extensions,taskSidebarSort:mode};void this.plugin.saveSettings();};
    menu.addItem(item=>item.setTitle('Date, newest first').setIcon('arrow-down-wide-narrow').setChecked(sort==='date-desc').onClick(()=>choose('date-desc')));
    menu.addItem(item=>item.setTitle('Date, oldest first').setIcon('arrow-up-narrow-wide').setChecked(sort==='date-asc').onClick(()=>choose('date-asc')));
    menu.addItem(item=>item.setTitle('My order').setIcon('list').setChecked(sort==='custom').onClick(()=>choose('custom')));
    const rect=anchor.getBoundingClientRect();menu.showAtPosition({x:rect.right,y:rect.bottom});
  }
  private sortSidebarTasks(tasks:CalendarEvent[]):CalendarEvent[] {
    const mode=this.sidebarSort();if(mode==='custom')return tasks;
    const key=(event:CalendarEvent)=>event.date||(mode==='date-desc'?'':'9999');
    return [...tasks].sort((a,b)=>{
      const dates=mode==='date-desc'?key(b).localeCompare(key(a)):key(a).localeCompare(key(b));
      return dates||(a.order??0)-(b.order??0)||taskTitle(a.title).label.localeCompare(taskTitle(b.title).label)||a.id.localeCompare(b.id);
    });
  }
  private visibleSidebarTasks(container:HTMLElement,context:CalendarExtensionContext):CalendarEvent[] {
    return Array.from(container.querySelectorAll<HTMLElement>(':scope > [data-event-id]')).map(row=>context.events.find(event=>event.id===row.dataset.eventId)).filter((event):event is CalendarEvent=>!!event);
  }
  private async moveSidebarTask(context:CalendarExtensionContext,id:string,targetId:string|undefined,after:boolean,visible:CalendarEvent[]):Promise<void> {
    const task=context.events.find(item=>item.id===id&&taskTitle(item.title).task);if(!task)return;
    const without=visible.filter(item=>item.id!==id);
    let index=without.length;
    if(targetId){const target=without.findIndex(item=>item.id===targetId);if(target>=0)index=target+(after?1:0);}
    if(this.sidebarSort()!=='custom'){
      const reordered=[...without];reordered.splice(index,0,task);
      try{
        for(const [position,item] of reordered.entries())if((item.order??0)!==position+1)await this.plugin.store.save({...item,order:position+1});
        this.plugin.settings.extensions={...this.plugin.settings.extensions,taskSidebarSort:'custom'};await this.plugin.saveSettings();
      }catch(error){new Notice(String(error),9000);}
      return;
    }
    const previous=without[index-1],next=without[index];
    const order=previous&&next?((previous.order??0)+(next.order??0))/2:next?(next.order??0)-1:previous?(previous.order??0)+1:1;
    if(order===(previous?.order??NaN)||order===(next?.order??NaN)){
      const reordered=[...without];reordered.splice(index,0,task);
      for(const [position,item] of reordered.entries())await this.plugin.store.save({...item,order:position+1});
      context.refresh();return;
    }
    await context.saveEvent({...task,order});
  }
  private boardEl?:HTMLElement;
  private renderBoard(parent:HTMLElement,context:CalendarExtensionContext):void {
    if(this.filter!=='starred'&&this.filter!=='archive')this.filter='all';
    const pane=parent.createDiv({cls:'rise-tasks-page rise-workspace-page rise-tasks-board-page'});
    let updateList=()=>{};
    const content=pane.createDiv({cls:'rise-task-board'});
    this.boardEl=content;
    this.installBoardPan(content);
    const render=()=>{
      content.empty();
      if(this.filter==='starred'||this.filter==='archive'){this.renderSmartColumn(content,context);return;}
      const visibleCals=this.syncVisibleCalendars(),visible=this.syncVisibleLists();
      const calendars=this.activeCalendars().filter(cal=>visibleCals.has(cal.id));
      const lists=this.plugin.settings.taskLists.filter(list=>visible.has(list.id));
      if(!calendars.length&&!lists.length){content.createDiv({cls:'rise-workspace-empty rise-task-board-empty',text:'Choose at least one calendar or list on the left.'});return;}
      for(const cal of calendars)this.renderCalendarBoardColumn(content,context,cal);
      for(const list of lists)this.renderBoardColumn(content,context,list,render);
    };
    updateList=render;this.refreshBoardSearch=()=>updateList();render();
  }
  private installBoardPan(board:HTMLElement):void {
    installHorizontalPan(board,target=>!(target instanceof Element&&target.closest('.rise-task-column,button,input,select,textarea,a')));
  }
  renderBoardSearch(parent:HTMLElement):void {
    compactSearch(parent,'Find a task…',this.query,query=>{this.query=query;this.refreshBoardSearch();});
    const capBtn=action(parent,'Capture full board',()=>{
      const board=this.boardEl?.isConnected?this.boardEl:parent.closest('.rise-app')?.querySelector<HTMLElement>('.rise-task-board')??undefined;
      const root=parent.closest<HTMLElement>('.rise-app')??parent;
      if(!board){new Notice('Open full Tasks board first.');return;}
      const notify=(msg:string)=>new Notice(msg);
      if(Platform.isMobile){void saveBoardCapturePng(this.plugin.app,board,root,true,notify);return;}
      const menu=new Menu();
      menu.addItem(item=>item.setTitle('Save full image (PNG)').setIcon('camera').onClick(()=>{void saveBoardCapturePng(this.plugin.app,board,root,false,notify);}));
      menu.addItem(item=>item.setTitle('Print…').setIcon('printer').onClick(()=>{printBoardCapture(board,root,notify);}));
      const rect=capBtn.getBoundingClientRect();
      menu.showAtPosition({x:rect.left,y:rect.bottom+4});
    },'camera');
    capBtn.title=Platform.isMobile?'Save full board image':'Capture or print full board';
  }
  private renderSmartColumn(parent:HTMLElement,context:CalendarExtensionContext):void {
    const [id,label]=BOARD_FILTERS.find(([filter])=>filter===this.filter)!;
    const column=parent.createEl('section',{cls:'rise-task-column rise-task-smart-column',attr:{'aria-label':label}});
    const head=column.createDiv({cls:'rise-task-column-head'});head.createEl('h3',{text:label});
    const body=column.createDiv({cls:'rise-task-column-body'});
    const tasks=tasksFor(context.events,id).filter(event=>this.matches(event));
    if(!tasks.length)body.createDiv({cls:'rise-workspace-empty',text:id==='archive'?'Your archive is empty.':'Nothing starred yet.'});
    for(const task of tasks)this.renderTask(body,task,context,false,false);
  }
  private boardTasks(events:readonly CalendarEvent[],list:TaskListDefinition):CalendarEvent[] {
    const mode=(list.sort||'custom') as BoardSort;
    const compare=(a:CalendarEvent,b:CalendarEvent):number=>{
      if(mode==='date')return (a.date||'9999').localeCompare(b.date||'9999')||(a.order??0)-(b.order??0);
      if(mode==='starred')return Number(!!b.starred)-Number(!!a.starred)||(b.created||'').localeCompare(a.created||'')||(a.order??0)-(b.order??0);
      if(mode==='title')return taskTitle(a.title).label.localeCompare(taskTitle(b.title).label)||(a.order??0)-(b.order??0);
      return (a.order??0)-(b.order??0)||(a.date||'9999').localeCompare(b.date||'9999')||a.title.localeCompare(b.title)||a.id.localeCompare(b.id);
    };
    return events.filter(event=>taskTitle(event.title).task&&!taskTitle(event.title).done&&!event.archived&&event.list===list.id).sort((a,b)=>{
      const done=Number(taskTitle(a.title).done)-Number(taskTitle(b.title).done);
      return done||compare(a,b)||a.id.localeCompare(b.id);
    });
  }
  private renderCalendarBoardColumn(parent:HTMLElement,context:CalendarExtensionContext,cal:CalendarDefinition):void {
    const column=parent.createEl('section',{cls:`rise-task-column rise-task-calendar-column rise-${cal.color}`,attr:{'aria-label':'Calendar tasks: '+cal.name,'data-task-calendar':cal.id}});
    const head=column.createDiv({cls:'rise-task-column-head'});
    head.createEl('h3',{text:cal.name});
    this.installColumnReorder(head,column,cal.id,cal.name,'calendar');
    const body=column.createDiv({cls:'rise-task-column-body'});
    const tasks=context.events.filter(event=>taskTitle(event.title).task&&!taskTitle(event.title).done&&!event.archived&&!!event.date&&event.calendar===cal.id&&this.matches(event)).sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||(a.order??0)-(b.order??0)||a.id.localeCompare(b.id));
    if(!tasks.length)body.createDiv({cls:'rise-workspace-empty',text:'No [ ] tasks in this calendar.'});
    for(const task of tasks)this.renderTask(body,task,context,true,true);
    this.renderCompleted(body,context,context.events.filter(event=>taskTitle(event.title).task&&taskTitle(event.title).done&&!event.archived&&!!event.date&&event.calendar===cal.id&&this.matches(event)),true);
    body.addEventListener('dragover',event=>{
      if(!event.dataTransfer?.types.includes('text/sunrise-task'))return;
      event.preventDefault();event.dataTransfer.dropEffect='move';
      const over=(event.target as Element|null)?.closest<HTMLElement>('[data-event-id]');
      body.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));
      if(over)over.addClass(event.clientY>over.getBoundingClientRect().top+over.clientHeight/2?'is-drop-after':'is-drop-before');
    });
    body.addEventListener('dragleave',event=>{if(!body.contains(event.relatedTarget as Node))body.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));});
    body.addEventListener('drop',event=>{
      const id=event.dataTransfer?.getData('text/sunrise-task');if(!id)return;
      event.preventDefault();event.stopPropagation();
      body.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));
      void this.moveTaskToCalendar(context,id,cal.id);
    });
  }
  private renderBoardColumn(parent:HTMLElement,context:CalendarExtensionContext,list:TaskListDefinition,render:()=>void):void {
    const column=parent.createEl('section',{cls:'rise-task-column',attr:{'aria-label':'Task list: '+list.name,'data-task-list':list.id}});
    const head=column.createDiv({cls:'rise-task-column-head'});
    head.createEl('h3',{text:list.name});
    const menuButton=action(head,'List actions: '+list.name,()=>this.showListMenu(list,menuButton,context),'ellipsis','rise-task-list-menu');
    this.installColumnReorder(head,column,list.id,list.name,'list');
    if(this.composingList===list.id)this.renderColumnComposer(column,context,list,render);
    else {
      const add=column.createEl('button',{cls:'rise-task-column-add',attr:{type:'button','aria-label':'Add a task to '+list.name}});
      const icon=add.createSpan({attr:{'aria-hidden':'true'}});setIcon(icon,'plus');add.createSpan({text:'Add a task'});
      add.addEventListener('click',()=>{this.composingList=list.id;this.composingTitle='';render();});
    }
    const body=column.createDiv({cls:'rise-task-column-body'});
    const tasks=this.boardTasks(context.events,list).filter(event=>this.matches(event));
    if(!tasks.length)body.createDiv({cls:'rise-workspace-empty',text:'A little room to focus.'});
    for(const task of tasks)this.renderTask(body,task,context,true,true);
    this.renderCompleted(body,context,context.events.filter(event=>event.list===list.id&&taskTitle(event.title).done&&!event.archived&&this.matches(event)),true);
    body.addEventListener('dragover',event=>{
      if(!event.dataTransfer?.types.includes('text/sunrise-task'))return;
      event.preventDefault();event.dataTransfer.dropEffect='move';
      const over=(event.target as Element|null)?.closest<HTMLElement>('[data-event-id]');
      body.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));
      if(over)over.addClass(event.clientY>over.getBoundingClientRect().top+over.clientHeight/2?'is-drop-after':'is-drop-before');
    });
    body.addEventListener('dragleave',event=>{if(!body.contains(event.relatedTarget as Node))body.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));});
    body.addEventListener('drop',event=>{
      const id=event.dataTransfer?.getData('text/sunrise-task');if(!id)return;
      event.preventDefault();event.stopPropagation();
      const over=(event.target as Element|null)?.closest<HTMLElement>('[data-event-id]');
      const after=over?event.clientY>over.getBoundingClientRect().top+over.clientHeight/2:false;
      body.querySelectorAll('.is-drop-before,.is-drop-after').forEach(item=>item.removeClass('is-drop-before','is-drop-after'));
      void this.moveTask(context,id,list.id,over?.dataset.eventId,after);
    });
  }
  private renderColumnComposer(parent:HTMLElement,context:CalendarExtensionContext,list:TaskListDefinition,render:()=>void):void {
    const form=parent.createEl('form',{cls:'rise-task-column-composer'});
    const input=form.createEl('input',{value:this.composingTitle,attr:{type:'text',placeholder:'Add a task','aria-label':'New task in '+list.name,autocomplete:'off'}});
    input.addEventListener('input',()=>this.composingTitle=input.value);
    input.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();this.composingList='';this.composingTitle='';render();}});
    form.addEventListener('submit',event=>{event.preventDefault();void this.addToList(context,list.id);});
    window.setTimeout(()=>{prepareNativeInput(input);input.focus();},0);
  }
  private async addToList(context:CalendarExtensionContext,list:string):Promise<void> {
    const title=this.composingTitle.trim();if(!title||this.busy)return;
    const parsed=taskTitle(title),label=(parsed.task?parsed.label:title).trim();
    const order=Math.max(0,...context.events.filter(item=>item.list===list&&taskTitle(item.title).task).map(item=>item.order??0))+1;
    const defaultCal=this.plugin.settings.calendars[0]?.id||'personal';
    const task:CalendarEvent={id:crypto.randomUUID(),title:'['+(parsed.done?'x':' ')+'] '+label,date:'',start:'09:00',end:'10:00',allDay:true,calendar:defaultCal,list,starred:false,archived:false,created:new Date().toISOString(),location:'',notes:'',order};
    this.busy=true;
    try{if(await context.saveEvent(task)){this.composingTitle='';this.composingList=list;}}
    finally{this.busy=false;}
  }
  private taskDateLabel(date:string):{text:string;overdue:boolean} {
    if(!date)return {text:'Local only',overdue:false};
    const today=dateKey(new Date()),distance=dayDistance(today,date);
    if(distance===0)return {text:'Today',overdue:false};
    if(distance===1)return {text:'Tomorrow',overdue:false};
    if(distance<0)return {text:distance===-1?'1 day ago':`${-distance} days ago`,overdue:true};
    return {text:date,overdue:false};
  }
  private showListMenu(list:TaskListDefinition,anchor:HTMLElement,context:CalendarExtensionContext):void {
    const menu=new Menu(),sort=(list.sort||'custom') as BoardSort;
    const setSort=(mode:BoardSort)=>{list.sort=mode;void this.plugin.saveSettings();};
    menu.addItem(item=>item.setTitle('My order').setIcon('list').setChecked(sort==='custom').onClick(()=>setSort('custom')));
    menu.addItem(item=>item.setTitle('Date').setIcon('calendar-days').setChecked(sort==='date').onClick(()=>setSort('date')));
    menu.addItem(item=>item.setTitle('Recently starred').setIcon('star').setChecked(sort==='starred').onClick(()=>setSort('starred')));
    menu.addItem(item=>item.setTitle('Title').setIcon('case-sensitive').setChecked(sort==='title').onClick(()=>setSort('title')));
    menu.addSeparator();
    menu.addItem(item=>item.setTitle('Rename list').setIcon('pen-line').onClick(()=>this.renameList(list)));
    menu.addItem(item=>item.setTitle('Move list to first').setIcon('arrow-left-to-line').setDisabled(this.plugin.settings.taskLists[0]?.id===list.id).onClick(()=>{this.plugin.settings.taskLists=reorderLists(this.plugin.settings.taskLists,list.id,this.plugin.settings.taskLists[0].id,false);void this.plugin.saveSettings();}));
    const completed=context.events.filter(event=>event.list===list.id&&taskTitle(event.title).done&&!event.archived).length;
    menu.addItem(item=>item.setTitle('Delete all completed tasks').setIcon('circle-check').setDisabled(!completed).onClick(()=>this.confirmDeleteCompleted(list,context)));
    menu.addItem(item=>item.setTitle('Delete list').setIcon('trash-2').setWarning(true).setDisabled(this.plugin.settings.taskLists.length<2).onClick(()=>this.confirmDeleteList(list)));
    const rect=anchor.getBoundingClientRect();menu.showAtPosition({x:rect.right,y:rect.bottom});
  }
  private validateListName(value:string,exceptId?:string):string {
    const name=value.trim();if(!name)throw new Error('Enter a list name.');
    if(this.plugin.settings.taskLists.some(list=>list.id!==exceptId&&list.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw new Error('That list name is already used.');
    return name;
  }
  private renameList(list:TaskListDefinition):void {
    const modal=new Modal(this.plugin.app);modal.modalEl.addClass('sunrise-calendar-modal','rise-prompt','rise-theme-'+this.plugin.settings.theme);modal.titleEl.setText('Rename '+list.name);
    let name=list.name;
    new Setting(modal.contentEl).setName('List name').addText(text=>{text.setValue(list.name).onChange(value=>name=value);window.setTimeout(()=>text.inputEl.focus(),0);});
    new Setting(modal.contentEl).addButton(button=>button.setButtonText('Cancel').onClick(()=>modal.close())).addButton(button=>button.setButtonText('Rename list').setCta().onClick(()=>void (async()=>{
      try{
        const trimmed=this.validateListName(name,list.id),folder=this.plugin.uniqueTaskFolder(trimmed,list.id),oldPath=this.plugin.store.taskFolder(list.id),nextPath=this.plugin.settings.folder+'/Events/'+folder;
        const existing=this.plugin.app.vault.getAbstractFileByPath(oldPath);
        if(folder!==list.folder&&existing){if(await this.plugin.app.vault.adapter.exists(nextPath))throw new Error('That folder already exists. Choose another name.');await renameWithLinks(this.plugin.app,existing,nextPath);}
        Object.assign(list,{name:trimmed,folder});await this.plugin.saveSettings();
        for(const task of await this.plugin.store.list())if(taskTitle(task.title).task&&task.list===list.id)await this.plugin.store.save(task);
        modal.close();
      }catch(error){new Notice(String(error),9000);}
    })()));
    modal.open();
  }
  private confirmDeleteCompleted(list:TaskListDefinition,context:CalendarExtensionContext):void {
    const tasks=context.events.filter(event=>event.list===list.id&&taskTitle(event.title).done&&!event.archived);
    const modal=new Modal(this.plugin.app);modal.modalEl.addClass('sunrise-calendar-modal','rise-prompt','rise-theme-'+this.plugin.settings.theme);modal.titleEl.setText('Delete completed tasks in '+list.name+'?');
    modal.contentEl.createEl('p',{text:`Move ${tasks.length} completed task${tasks.length===1?'':'s'} to the Obsidian trash?`});
    new Setting(modal.contentEl).addButton(button=>button.setButtonText('Cancel').onClick(()=>modal.close())).addButton(button=>button.setButtonText('Delete completed tasks').setWarning().setClass('sunrise-destructive').onClick(()=>void (async()=>{
      modal.close();try{for(const task of tasks)await this.plugin.store.remove(task);context.refresh();}catch(error){new Notice(String(error),9000);}
    })()));
    modal.open();
  }
  private confirmDeleteList(list:TaskListDefinition):void {
    const modal=new Modal(this.plugin.app);modal.modalEl.addClass('sunrise-calendar-modal','rise-theme-'+this.plugin.settings.theme);modal.titleEl.setText('Delete '+list.name+'?');
    let target=this.plugin.settings.taskLists.find(item=>item.id!==list.id)!.id;
    modal.contentEl.createEl('p',{text:'All tasks, including completed and archived tasks, move to another list. No task files are deleted.'});
    new Setting(modal.contentEl).setName('Move tasks to').addDropdown(drop=>{for(const item of this.plugin.settings.taskLists)if(item.id!==list.id)drop.addOption(item.id,item.name);drop.setValue(target).onChange(value=>target=value);});
    new Setting(modal.contentEl).addButton(button=>button.setButtonText('Cancel').onClick(()=>modal.close())).addButton(button=>button.setButtonText('Move tasks and delete list').setWarning().setClass('sunrise-destructive').onClick(()=>void (async()=>{
      modal.close();try{
        for(const task of await this.plugin.store.list())if(taskTitle(task.title).task&&task.list===list.id)await this.plugin.store.save({...task,list:target});
        this.plugin.settings.taskLists=this.plugin.settings.taskLists.filter(item=>item.id!==list.id);await this.plugin.saveSettings();
      }catch(error){new Notice(String(error),9000);}
    })()));
    modal.open();
  }
  private async moveTask(context:CalendarExtensionContext,id:string,targetList:string,targetId?:string,after=false):Promise<void> {
    const task=context.events.find(item=>item.id===id&&taskTitle(item.title).task);if(!task)return;
    const siblings=context.events.filter(item=>item.id!==id&&item.list===targetList&&taskTitle(item.title).task&&!item.archived).sort((a,b)=>(a.order??0)-(b.order??0));
    let index=siblings.length;
    if(targetId){
      const found=siblings.findIndex(item=>item.id===targetId);
      if(found>=0)index=found+(after?1:0);
    }
    const previous=siblings[index-1],next=siblings[index];
    const order=previous&&next?((previous.order??0)+(next.order??0))/2:next?(next.order??0)-1:previous?(previous.order??0)+1:1;
    if(order===(previous?.order??NaN)||order===(next?.order??NaN)){
      const reordered=[...siblings];reordered.splice(index,0,{...task,list:targetList});
      for(const [position,item] of reordered.entries())await this.plugin.store.save({...item,list:targetList,order:position+1});
      context.refresh();return;
    }
    await context.saveEvent({...task,list:targetList,order});
  }
  private async moveTaskToCalendar(context:CalendarExtensionContext,id:string,targetCalendar:string):Promise<void> {
    const task=context.events.find(item=>item.id===id&&taskTitle(item.title).task);if(!task)return;
    await context.saveEvent({...task,calendar:targetCalendar,date:task.date||dateKey(new Date())});
  }
  private installTaskDrag(row:HTMLElement,grip:HTMLElement,event:CalendarEvent,context:CalendarExtensionContext):void {
    let targetList:string|undefined,targetCal:string|undefined,targetId:string|undefined,after=false;
    let ghost:HTMLElement|undefined,placeholder:HTMLElement|undefined,offsetX=0,offsetY=0,autoScroll:DragAutoScroll|undefined;
    const clear=()=>{
      row.removeClass('rise-is-dragging','is-trello-origin');
      ghost?.remove();ghost=undefined;
      placeholder?.remove();placeholder=undefined;
      autoScroll=undefined;
      document.querySelectorAll('.rise-task-column.is-drop-target').forEach(item=>item.removeClass('is-drop-target'));
    };
    holdGesture(grip,{mouse:true,mouseHold:false,holdMs:220,canStart:t=>!(t instanceof Element&&t.closest('button:not(.rise-task-copy)')),start:point=>{
      clearDragGhosts();
      try{navigator.vibrate?.(10);}catch{}
      const rect=row.getBoundingClientRect();
      offsetX=point.x-rect.left;offsetY=point.y-rect.top;autoScroll=new DragAutoScroll(point);
      ghost=row.cloneNode(true) as HTMLElement;
      ghost.addClass('rise-trello-card-ghost');
      Object.assign(ghost.style,{left:'0px',top:'0px',width:rect.width+'px',transform:`translate3d(${rect.left}px,${rect.top}px,0) rotate(2deg) scale(1.03)`});
      (row.closest<HTMLElement>('.rise-app')||document.body).appendChild(ghost);
      placeholder=document.createElement('div');
      placeholder.className='rise-trello-card-placeholder';
      placeholder.style.height=Math.max(40,rect.height)+'px';
      row.parentElement?.insertBefore(placeholder,row);
      row.addClass('rise-is-dragging','is-trello-origin');
      const startCol=row.closest<HTMLElement>('[data-task-list],[data-task-calendar]');
      targetList=startCol?.dataset.taskList;targetCal=startCol?.dataset.taskCalendar;targetId=undefined;after=false;
    },move:point=>{
      if(ghost)ghost.style.transform=`translate3d(${point.x-offsetX}px,${point.y-offsetY}px,0) rotate(2deg) scale(1.03)`;
      const hit=document.elementFromPoint(point.x,point.y),column=hit?.closest<HTMLElement>('.rise-task-column[data-task-list],.rise-task-column[data-task-calendar]');
      document.querySelectorAll('.rise-task-column.is-drop-target').forEach(item=>item.removeClass('is-drop-target'));
      if(column){
        column.addClass('is-drop-target');
        targetList=column.dataset.taskList;targetCal=column.dataset.taskCalendar;
        const body=column.querySelector<HTMLElement>('.rise-task-column-body');
        if(body&&placeholder){
          const cards=Array.from(body.querySelectorAll<HTMLElement>(':scope > [data-event-id]')).filter(el=>el!==row);
          let insertBefore:HTMLElement|null=null;
          targetId=undefined;after=false;
          for(const card of cards){
            const r=card.getBoundingClientRect();
            if(point.y<r.top+r.height/2){insertBefore=card;targetId=card.dataset.eventId;after=false;break;}
          }
          if(!insertBefore&&cards.length){const last=cards[cards.length-1];targetId=last.dataset.eventId;after=true;}
          const completed=body.querySelector<HTMLElement>(':scope > .rise-task-completed');
          const anchor=resolveSiblingInsertAnchor(cards,insertBefore,row,placeholder,completed);
          if((!anchor||anchor.parentElement===body)&&anchor!==placeholder&&(placeholder.parentElement!==body||placeholder.nextSibling!==anchor))body.insertBefore(placeholder,anchor);
          const rect=body.getBoundingClientRect();
          const delta=autoScroll?.step(point,rect.top,rect.bottom,performance.now())||0;
          if(delta)body.scrollTop+=delta;
        }
        const board=column.closest<HTMLElement>('.rise-task-board');
        if(board){const rect=board.getBoundingClientRect();if(point.x<rect.left+56)board.scrollLeft-=12;else if(point.x>rect.right-56)board.scrollLeft+=12;}
      }
    },end:()=>{
      const list=targetList,cal=targetCal,target=targetId,insertAfter=after;
      clear();
      if(list)void this.moveTask(context,event.id,list,target,insertAfter);
      else if(cal)void this.moveTaskToCalendar(context,event.id,cal);
    },cancel:clear});
  }
  private installColumnReorder(head:HTMLElement,column:HTMLElement,id:string,name:string,kind:'list'|'calendar'):void {
    const attr=kind==='list'?'data-task-list':'data-task-calendar';
    let ghost:HTMLElement|undefined,offsetX=0,offsetY=0,moved=false;
    const clear=()=>{
      column.removeClass('is-trello-placeholder');
      ghost?.remove();ghost=undefined;
      clearDragGhosts();
    };
    holdGesture(head,{mouse:true,mouseHold:false,holdMs:220,canStart:t=>!(t instanceof Element&&t.closest('button')),start:point=>{
      clearDragGhosts();
      try{navigator.vibrate?.(10);}catch{}
      const rect=column.getBoundingClientRect();
      offsetX=point.x-rect.left;offsetY=point.y-rect.top;moved=false;
      ghost=column.cloneNode(true) as HTMLElement;
      ghost.addClass('rise-trello-column-ghost');
      Object.assign(ghost.style,{left:'0px',top:'0px',width:rect.width+'px',height:rect.height+'px',transform:`translate3d(${rect.left}px,${rect.top}px,0) rotate(1.8deg) scale(1.02)`});
      (column.closest<HTMLElement>('.rise-app')||document.body).appendChild(ghost);
      column.addClass('is-trello-placeholder');
    },move:point=>{
      if(ghost)ghost.style.transform=`translate3d(${point.x-offsetX}px,${point.y-offsetY}px,0) rotate(1.8deg) scale(1.02)`;
      const board=column.parentElement;if(!board)return;
      const siblings=Array.from(board.querySelectorAll<HTMLElement>(`:scope > .rise-task-column[${attr}]`)).filter(el=>el!==column);
      let insertBefore:HTMLElement|null=null;
      for(const sib of siblings){
        const r=sib.getBoundingClientRect();
        if(point.x<r.left+r.width/2){insertBefore=sib;break;}
      }
      const groupTail=siblings.length?siblings[siblings.length-1].nextElementSibling:null;
      const anchor=insertBefore||groupTail;
      if(anchor!==column&&column.nextSibling!==anchor){
        const before=new Map(siblings.map(el=>[el,el.getBoundingClientRect().left]));
        board.insertBefore(column,anchor);moved=true;
        for(const el of siblings){
          const prevLeft=before.get(el),nextLeft=el.getBoundingClientRect().left;
          if(prevLeft!==undefined&&Math.abs(prevLeft-nextLeft)>0.5&&typeof el.animate==='function'){
            el.animate([{transform:`translateX(${prevLeft-nextLeft}px)`},{transform:'translateX(0)'}],{duration:160,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
          }
        }
      }
      const rect=board.getBoundingClientRect();
      if(point.x<rect.left+56)board.scrollLeft-=14;else if(point.x>rect.right-56)board.scrollLeft+=14;
    },end:()=>{
      const board=column.parentElement;
      const order=board?Array.from(board.querySelectorAll<HTMLElement>(`:scope > .rise-task-column[${attr}]`)).map(el=>el.getAttribute(attr)||'').filter(Boolean):[];
      const activeGhost=ghost,dest=column.getBoundingClientRect();
      let settled=false;
      const finish=()=>{
        if(settled)return;settled=true;
        clear();
        if(!moved||order.length<2)return;
        if(kind==='list'){
          const byId=new Map(this.plugin.settings.taskLists.map(item=>[item.id,item]));
          const visibleSet=new Set(order);
          const reordered=[...order.map(itemId=>byId.get(itemId)!).filter(Boolean),...this.plugin.settings.taskLists.filter(item=>!visibleSet.has(item.id))];
          this.plugin.settings.taskLists=reordered;
        }else{
          const byId=new Map(this.plugin.settings.calendars.map(item=>[item.id,item]));
          const visibleSet=new Set(order);
          const reordered=[...order.map(itemId=>byId.get(itemId)!).filter(Boolean),...this.plugin.settings.calendars.filter(item=>!visibleSet.has(item.id))];
          this.plugin.settings.calendars=reordered;
        }
        void this.plugin.saveSettings();
      };
      if(activeGhost&&dest.width>0&&typeof activeGhost.animate==='function'){
        const anim=activeGhost.animate([
          {transform:activeGhost.style.transform,boxShadow:'0 18px 38px rgba(15,15,25,.24)'},
          {transform:`translate3d(${dest.left}px,${dest.top}px,0) rotate(0deg) scale(1)`,boxShadow:'0 2px 6px rgba(15,15,25,.08)'}
        ],{duration:150,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'forwards'});
        window.setTimeout(finish,260);
        void anim.finished.then(finish,finish);
      }else finish();
    },cancel:clear});
  }
  private installSidebarTaskDrag(row:HTMLElement,grip:HTMLElement,event:CalendarEvent,context:CalendarExtensionContext):void {
    let ghost:HTMLElement|undefined,placeholder:HTMLElement|undefined,offsetY=0,cardLeft=0,moved=false,autoScroll:DragAutoScroll|undefined;
    const container=row.parentElement;
    const clear=()=>{row.removeClass('rise-is-dragging','is-trello-origin');ghost?.remove();ghost=undefined;placeholder?.remove();placeholder=undefined;autoScroll=undefined;};
    const movePlaceholder=(anchor:HTMLElement|null)=>{
      if(!container||!placeholder)return;
      if(anchor===placeholder)return;
      if(anchor&&anchor.parentElement!==container)return;
      if(anchor&&placeholder.nextSibling===anchor)return;
      if(!anchor){
        let last=container.lastElementChild;
        while(last===row)last=last.previousElementSibling;
        if(placeholder===last)return;
      }
      const siblings=Array.from(container.querySelectorAll<HTMLElement>(':scope > [data-event-id]')).filter(el=>el!==row);
      const before=new Map(siblings.map(el=>[el,el.getBoundingClientRect().top]));
      if(anchor)container.insertBefore(placeholder,anchor);else container.appendChild(placeholder);
      moved=true;
      for(const el of siblings){
        const prevTop=before.get(el),nextTop=el.getBoundingClientRect().top;
        if(prevTop!==undefined&&Math.abs(prevTop-nextTop)>0.5&&typeof el.animate==='function'){
          el.animate([{transform:`translateY(${prevTop-nextTop}px)`},{transform:'translateY(0)'}],{duration:160,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
        }
      }
    };
    holdGesture(grip,{mouse:true,mouseHold:false,holdMs:220,captureTouch:false,canStart:target=>!(target instanceof Element&&target.closest('input,select,textarea,a,.rise-task-check,.rise-task-star,.rise-task-more')),start:point=>{
      clearDragGhosts();
      try{navigator.vibrate?.(10);}catch{}
      const r=row.getBoundingClientRect();
      offsetY=point.y-r.top;cardLeft=r.left;moved=false;autoScroll=new DragAutoScroll(point);
      ghost=row.cloneNode(true) as HTMLElement;
      ghost.addClass('rise-trello-card-ghost');
      ghost.style.width=r.width+'px';ghost.style.height=r.height+'px';
      ghost.style.left='0px';ghost.style.top='0px';
      ghost.style.transform=`translate3d(${cardLeft}px,${point.y-offsetY}px,0) rotate(1.2deg) scale(1.02)`;
      (row.closest<HTMLElement>('.rise-app')||document.body).appendChild(ghost);
      placeholder=document.createElement('div');
      placeholder.className='rise-trello-card-placeholder';
      placeholder.style.height=Math.max(40,r.height)+'px';
      row.parentElement?.insertBefore(placeholder,row);
      row.addClass('rise-is-dragging','is-trello-origin');
    },move:point=>{
      if(ghost)ghost.style.transform=`translate3d(${cardLeft}px,${point.y-offsetY}px,0) rotate(1.2deg) scale(1.02)`;
      if(!container||!placeholder)return;
      const cards=Array.from(container.querySelectorAll<HTMLElement>(':scope > [data-event-id]')).filter(el=>el!==row);
      let insertBefore:HTMLElement|null=null;
      for(const card of cards){
        const cr=card.getBoundingClientRect();
        if(point.y<cr.top+cr.height/2){insertBefore=card;break;}
      }
      const completed=container.querySelector<HTMLElement>(':scope > .rise-task-completed');
      movePlaceholder(insertBefore||completed||null);
      const rect=container.getBoundingClientRect();
      const delta=autoScroll?.step(point,rect.top,rect.bottom,performance.now())||0;
      if(delta)container.scrollTop+=delta;
    },end:()=>{
      let target:string|undefined,insertAfter=false;
      if(placeholder){
        let next=placeholder.nextElementSibling as HTMLElement|null;
        while(next&&next===row)next=next.nextElementSibling as HTMLElement|null;
        let prev=placeholder.previousElementSibling as HTMLElement|null;
        while(prev&&prev===row)prev=prev.previousElementSibling as HTMLElement|null;
        if(next&&next.dataset.eventId){target=next.dataset.eventId;insertAfter=false;}
        else if(prev&&prev.dataset.eventId){target=prev.dataset.eventId;insertAfter=true;}
      }
      const activeGhost=ghost,dest=placeholder?.getBoundingClientRect();
      let settled=false;
      const finish=()=>{
        if(settled)return;settled=true;
        clear();
        if(container&&moved&&target)void this.moveSidebarTask(context,event.id,target,insertAfter,this.visibleSidebarTasks(container,context));
      };
      if(activeGhost&&dest&&typeof activeGhost.animate==='function'){
        const anim=activeGhost.animate([
          {transform:activeGhost.style.transform,boxShadow:'0 14px 32px rgba(0,0,0,.22)'},
          {transform:`translate3d(${dest.left}px,${dest.top}px,0) rotate(0deg) scale(1)`,boxShadow:'0 2px 6px rgba(0,0,0,.08)'}
        ],{duration:150,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'forwards'});
        window.setTimeout(finish,260);
        void anim.finished.then(finish,finish);
      }else finish();
    },cancel:clear});
  }
  private installSidebarListReorder(row:HTMLElement,side:HTMLElement,id:string,_name:string,kind:'list'|'calendar'):void {
    const attr=kind==='list'?'data-task-list-id':'data-task-cal-id';
    let ghost:HTMLElement|undefined,placeholder:HTMLElement|undefined,offsetY=0,rowLeft=0,moved=false;
    const clear=()=>{row.removeClass('is-reordering','is-trello-origin');ghost?.remove();ghost=undefined;placeholder?.remove();placeholder=undefined;};
    const movePlaceholder=(anchor:HTMLElement|null)=>{
      if(!placeholder)return;
      if(anchor===placeholder)return;
      if(anchor&&anchor.parentElement!==side)return;
      if(anchor&&placeholder.nextSibling===anchor)return;
      if(!anchor&&placeholder===side.lastElementChild)return;
      const siblings=Array.from(side.querySelectorAll<HTMLElement>(`:scope > .rise-task-list-row[${attr}]`)).filter(el=>el!==row);
      const before=new Map(siblings.map(el=>[el,el.getBoundingClientRect().top]));
      if(anchor)side.insertBefore(placeholder,anchor);else side.appendChild(placeholder);
      moved=true;
      for(const el of siblings){
        const prevTop=before.get(el),nextTop=el.getBoundingClientRect().top;
        if(prevTop!==undefined&&Math.abs(prevTop-nextTop)>0.5&&typeof el.animate==='function'){
          el.animate([{transform:`translateY(${prevTop-nextTop}px)`},{transform:'translateY(0)'}],{duration:160,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
        }
      }
    };
    holdGesture(row,{mouse:true,mouseHold:false,holdMs:220,captureTouch:false,canStart:t=>!(t instanceof Element&&t.closest('input')),start:point=>{
      clearDragGhosts();
      try{navigator.vibrate?.(10);}catch{}
      const r=row.getBoundingClientRect();
      offsetY=point.y-r.top;rowLeft=r.left;moved=false;
      ghost=row.cloneNode(true) as HTMLElement;
      ghost.addClass('rise-calendar-reorder-ghost','rise-task-list-ghost');
      ghost.style.width=r.width+'px';ghost.style.height=r.height+'px';
      ghost.style.left='0px';ghost.style.top='0px';
      ghost.style.transform=`translate3d(${rowLeft}px,${point.y-offsetY}px,0) scale(1.03)`;
      (row.closest<HTMLElement>('.rise-app')||document.body).appendChild(ghost);
      placeholder=document.createElement('div');
      placeholder.className='rise-trello-card-placeholder rise-calendar-reorder-placeholder';
      placeholder.style.height=Math.max(28,r.height)+'px';
      row.parentElement?.insertBefore(placeholder,row);
      row.addClass('is-reordering','is-trello-origin');
    },move:point=>{
      if(ghost)ghost.style.transform=`translate3d(${rowLeft}px,${point.y-offsetY}px,0) scale(1.03)`;
      const siblings=Array.from(side.querySelectorAll<HTMLElement>(`:scope > .rise-task-list-row[${attr}]`)).filter(el=>el!==row);
      let insertBefore:HTMLElement|null=null;
      for(const sib of siblings){
        const sr=sib.getBoundingClientRect();
        if(point.y<sr.top+sr.height/2){insertBefore=sib;break;}
      }
      let tail:HTMLElement|null=siblings.length?siblings[siblings.length-1].nextElementSibling as HTMLElement|null:null;
      while(tail&&(tail===placeholder||tail===row))tail=tail.nextElementSibling as HTMLElement|null;
      movePlaceholder(insertBefore||tail);
    },end:()=>{
      let targetId:string|undefined,insertAfter=false;
      if(placeholder){
        let next=placeholder.nextElementSibling as HTMLElement|null;
        while(next&&next===row)next=next.nextElementSibling as HTMLElement|null;
        let prev=placeholder.previousElementSibling as HTMLElement|null;
        while(prev&&prev===row)prev=prev.previousElementSibling as HTMLElement|null;
        if(next&&next.getAttribute(attr)){targetId=next.getAttribute(attr)||undefined;insertAfter=false;}
        else if(prev&&prev.getAttribute(attr)){targetId=prev.getAttribute(attr)||undefined;insertAfter=true;}
      }
      const activeGhost=ghost,dest=placeholder?.getBoundingClientRect();
      let settled=false;
      const finish=()=>{
        if(settled)return;settled=true;
        clear();
        if(!moved||!targetId||targetId===id)return;
        if(kind==='list')this.plugin.settings.taskLists=reorderLists(this.plugin.settings.taskLists,id,targetId,insertAfter);
        else this.plugin.settings.calendars=reorderLists(this.plugin.settings.calendars,id,targetId,insertAfter);
        void this.plugin.saveSettings();
      };
      if(activeGhost&&dest&&typeof activeGhost.animate==='function'){
        const anim=activeGhost.animate([
          {transform:activeGhost.style.transform,boxShadow:'0 14px 32px rgba(33,31,59,.22)'},
          {transform:`translate3d(${dest.left}px,${dest.top}px,0) scale(1)`,boxShadow:'0 2px 6px rgba(33,31,59,.08)'}
        ],{duration:150,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'forwards'});
        window.setTimeout(finish,260);
        void anim.finished.then(finish,finish);
      }else finish();
    },cancel:clear});
  }
  private completedTasks(events:readonly CalendarEvent[]):CalendarEvent[] {
    if(this.filter==='archive'||this.filter==='starred')return [];
    if(this.filter==='completed')return [];
    const selectedList=this.filter.startsWith('list:')?this.filter.slice(5):undefined;
    const selectedCal=this.filter.startsWith('cal:')?this.filter.slice(4):undefined;
    return events.filter(event=>taskTitle(event.title).task&&taskTitle(event.title).done&&!event.archived&&(!selectedList||event.list===selectedList)&&(!selectedCal||event.calendar===selectedCal)).sort((a,b)=>(a.order??0)-(b.order??0)||a.id.localeCompare(b.id));
  }
  private renderCompleted(parent:HTMLElement,context:CalendarExtensionContext,tasks:CalendarEvent[],hideList=false):void {
    if(!tasks.length)return;
    const details=parent.createEl('details',{cls:'rise-task-completed'});
    const summary=details.createEl('summary',{text:`Completed (${tasks.length})`});
    summary.setAttribute('aria-label',`Show ${tasks.length} completed tasks`);
    const body=details.createDiv({cls:'rise-task-completed-body'});
    for(const task of tasks)this.renderTask(body,task,context,false,hideList);
  }
  private renderComposer(parent:HTMLElement,context:CalendarExtensionContext):void {
    const form=parent.createEl('form',{cls:'rise-task-composer'}),row=form.createDiv({cls:'rise-task-add-row'});
    const input=row.createEl('input',{value:this.quickTitle,attr:{type:'text',placeholder:'Add a task…','aria-label':'New task title',required:true,autocomplete:'off'}});this.quickInput=input;input.addEventListener('input',()=>this.quickTitle=input.value);
    const add=action(row,'Add task',()=>{});this.addButton=add;add.type='submit';add.hidden=true;add.disabled=this.busy;
    const details=form.createDiv({cls:'rise-task-add-details'}),dateChip=details.createEl('label',{cls:'rise-quick-date'});
    const dateIcon=dateChip.createSpan({attr:{'aria-hidden':'true'}});setIcon(dateIcon,'calendar-days');
    const dateText=dateChip.createSpan({text:this.quickDate||'Local only'});
    const date=dateChip.createEl('input',{attr:{type:'date','aria-label':'Task date (optional)'}});date.value=this.quickDate;
    date.addEventListener('input',()=>{this.quickDate=date.value;dateText.textContent=date.value||'Local only';});
    const listWrap=details.createDiv({cls:'rise-task-add-select'});
    const list=listWrap.createEl('select',{attr:{'aria-label':'Task list'}});
    for(const item of this.plugin.settings.taskLists)list.createEl('option',{value:item.id,text:item.name});
    this.quickList=this.plugin.settings.taskLists.some(item=>item.id===this.quickList)?this.quickList:this.plugin.settings.taskLists[0].id;
    this.quickCalendar='';
    list.value=this.quickList;
    list.addEventListener('change',()=>{this.quickCalendar='';this.quickList=list.value;});
    const listChevron=listWrap.createSpan({cls:'rise-task-picker-chevron',attr:{'aria-hidden':'true'}});setIcon(listChevron,'chevron-down');
    form.addEventListener('focusin',()=>form.addClass('is-composing'));
    form.addEventListener('focusout',event=>{if(!form.contains(event.relatedTarget as Node))form.removeClass('is-composing');});
    form.addEventListener('submit',event=>{event.preventDefault();void this.add(context,add);});
  }
  renderTask(parent:HTMLElement,event:CalendarEvent,context:CalendarExtensionContext,draggable=false,hideList=false,sidebarDrag=false):void {
    const task=taskTitle(event.title),list=this.plugin.settings.taskLists.find(item=>item.id===event.list);
    const row=parent.createDiv({cls:'rise-workspace-task rise-purple'+(task.done?' is-done':''),attr:{'data-event-id':event.id}});
    if(draggable){if(sidebarDrag)this.installSidebarTaskDrag(row,row,event,context);else this.installTaskDrag(row,row,event,context);}
    const check=action(row,(task.done?'Mark incomplete: ':'Complete: ')+task.label,()=>{if(!this.busy)void context.saveEvent({...event,title:toggleTitle(event.title)});},'check','rise-task-check');check.setAttribute('role','checkbox');check.setAttribute('aria-checked',String(task.done));
    const copy=action(row,task.label,()=>context.openEvent(event),undefined,'rise-task-copy');
    const meta=copy.createSpan({cls:'rise-task-meta'});
    const date=this.taskDateLabel(event.date);date.text&&meta.createSpan({cls:'rise-task-date-pill'+(date.overdue?' is-overdue':''),text:date.text});
    if(!hideList)meta.createSpan({cls:'rise-task-list-name',text:' · '+(list?.name??'My tasks')});
    if(!event.allDay&&event.date)meta.createSpan({text:' · '+event.start});
    const star=action(row,(event.starred?'Unstar task: ':'Star task: ')+task.label,()=>void context.saveEvent({...event,starred:!event.starred}),'star','rise-task-star'+(event.starred?' is-active':''));star.setAttribute('aria-pressed',String(!!event.starred));
    action(row,'More task actions: '+task.label,()=>{
      const menu=new Menu();
      menu.addItem(item=>item.setTitle('Share task').setIcon('share').onClick(()=>{void shareTask(this.plugin.app,event);}));
      if(event.path)menu.addItem(item=>item.setTitle('Open Markdown note').setIcon('file-text').onClick(()=>{void this.plugin.app.workspace.openLinkText(event.path!,'',true);}));
      menu.addItem(item=>item.setTitle(event.archived?'Restore from Archive':'Archive task').setIcon(event.archived?'archive-restore':'archive').onClick(()=>{void context.saveEvent({...event,archived:!event.archived});}));
      menu.addSeparator();
      menu.addItem(item=>item.setTitle('Delete task').setIcon('trash-2').setWarning(true).onClick(()=>this.confirmDeleteTask(event,context)));
      menu.showAtPosition({x:row.getBoundingClientRect().right-20,y:row.getBoundingClientRect().bottom});
    },'ellipsis','rise-task-more');
  }
  private confirmDeleteTask(event:CalendarEvent,context:CalendarExtensionContext):void {
    const modal=new Modal(this.plugin.app);
    modal.modalEl.addClass('sunrise-calendar-modal','rise-prompt','rise-theme-'+this.plugin.settings.theme);
    modal.titleEl.setText('Delete task?');
    modal.contentEl.createEl('p',{text:`Move "${taskTitle(event.title).label}" to the Obsidian trash?`});
    const actions=modal.contentEl.createDiv({cls:'rise-prompt-actions'});
    action(actions,'Cancel',()=>modal.close(),undefined,'rise-prompt-cancel');
    action(actions,'Delete task',async()=>{
      modal.close();
      try{await this.plugin.store.remove(event);context.refresh();}
      catch(error){new Notice(String(error),9000);}
    },undefined,'sunrise-destructive');
    modal.open();
  }
  private async add(context:CalendarExtensionContext,button:HTMLButtonElement):Promise<void> {
    if(this.busy)return;const parsed=taskTitle(this.quickTitle),title=(parsed.task?parsed.label:this.quickTitle).trim();
    if(!title||this.quickDate&&!validDate(this.quickDate)){new Notice('Add a task title and, optionally, a valid date.');return;}
    const order=Math.max(0,...context.events.filter(item=>taskTitle(item.title).task).map(item=>item.order??0))+1;
    const targetList=this.quickList||this.plugin.settings.taskLists[0]?.id||'default';
    const targetCal=this.quickCalendar||this.plugin.settings.calendars[0]?.id||'personal';
    const taskDate=this.quickDate||(this.quickCalendar?dateKey(new Date()):'');
    const task:CalendarEvent={id:crypto.randomUUID(),title:'['+(parsed.done?'x':' ')+'] '+title,date:taskDate,start:'09:00',end:'10:00',allDay:true,calendar:targetCal,list:targetList,starred:this.filter==='starred',archived:false,created:new Date().toISOString(),location:'',notes:'',order};
    this.busy=true;button.disabled=true;
    try{if(await context.saveEvent(task)){this.quickTitle='';if(this.quickInput){this.quickInput.value='';this.focusAdd();}}}
    finally{this.busy=false;button.disabled=false;if(this.addButton)this.addButton.disabled=false;}
  }
}
