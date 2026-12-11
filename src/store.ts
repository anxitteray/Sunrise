import { App, TFile, normalizePath, parseYaml, stringifyYaml } from 'obsidian';
import { CalendarEvent, CalendarDefinition, CALENDARS, calendarFolderName, eventFileName, eventError, validDate, validTime, mergeEventChanges, taskTitle, dateKey } from './model';
import { splitEventDocument, eventBody, eventYaml, EVENT_FIELDS } from './document';
import { TaskListDefinition, DEFAULT_TASK_LIST, TASK_FIELDS, parseTask } from './task-model';
import { renameWithLinks } from './file-operations';
import { parseReminder, prepareReminder, ReminderDefaults } from './reminders';
import { dedupeEventsByUid } from './icloud-core';

export class EventStore {
  issues:string[]=[];
  constructor(private app: App, public folder: string,private calendars:()=>CalendarDefinition[]=()=>CALENDARS,private lists:()=>TaskListDefinition[]=()=>[DEFAULT_TASK_LIST],private reminderDefaults?:()=>ReminderDefaults) {}
  calendarFolder(id:string):string {const cal=this.calendars().find(c=>c.id===id);return normalizePath(this.folder+'/Events/'+calendarFolderName(cal?.folder||cal?.name||id));}
  taskFolder(id:string):string {const list=this.lists().find(item=>item.id===id),cal=this.calendars().find(item=>item.id===id);return normalizePath(this.folder+'/Events/'+calendarFolderName(list?.folder||list?.name||cal?.folder||cal?.name||id));}
  private itemFolder(event:CalendarEvent):string {return taskTitle(event.title).task?this.taskFolder(event.list||this.lists()[0]?.id||DEFAULT_TASK_LIST.id):this.calendarFolder(event.calendar);}
  async ensureFolder(folder:string):Promise<void> {
    if(!folder||folder==='.'||folder.split('/').some(p=>p==='..'||p.startsWith('.')))throw new Error('Choose a visible folder inside your vault.');
    let current='';for(const part of normalizePath(folder).split('/')){current=current?`${current}/${part}`:part;if(!this.app.vault.getAbstractFileByPath(current)&&!await this.app.vault.adapter.exists(current)){try{await this.app.vault.createFolder(current);}catch(error){if((await this.app.vault.adapter.stat(current))?.type!=='folder')throw error;}}}
  }
  async organize(event:CalendarEvent):Promise<void> {
    if(!event.path)return;const file=this.app.vault.getAbstractFileByPath(event.path);if(!(file instanceof TFile))throw new Error('Note moved or deleted. Reload before organizing.');
    const folder=this.itemFolder(event);await this.ensureFolder(folder);let target=normalizePath(folder+'/'+file.name);let suffix=1;
    if(file.path===target)return;
    while(this.app.vault.getAbstractFileByPath(target))target=normalizePath(folder+'/'+file.basename+' '+suffix+++'.md');
    await renameWithLinks(this.app,file,target);event.path=target;
  }
  owns(file: TFile): boolean { const root=normalizePath(this.folder)+'/'; return file.extension === 'md' && file.path.startsWith(root) && !file.path.startsWith(root+'Backup/'); }
  async list(): Promise<CalendarEvent[]> {
    const files=this.app.vault.getMarkdownFiles().filter(f => this.owns(f));
    const issues:string[]=[];
    const results=await Promise.all(files.map(async file => {
      try { const content=await this.app.vault.cachedRead(file);const event=this.parse(content,file.path);if(!event&&/^---\r?\n[\s\S]*?\btype:\s*["']?(?:rise-event|sunrise-task)\b/.test(content))issues.push(file.path);return event; } catch { issues.push(file.path);return null; }
    }));
    this.issues=issues.sort();return dedupeEventsByUid(results.filter((event): event is CalendarEvent => event!==null)).unique;
  }
  private resolveListId(raw:unknown):string {
    const fallback=this.lists()[0]?.id||DEFAULT_TASK_LIST.id;
    if(typeof raw!=='string'||!raw.trim())return fallback;
    const trimmed=raw.trim(),lists=this.lists();
    const byId=lists.find(item=>item.id===trimmed);if(byId)return byId.id;
    const lower=trimmed.toLocaleLowerCase();
    const byName=lists.find(item=>item.name.toLocaleLowerCase()===lower);
    return byName?byName.id:trimmed;
  }
  private listYamlValue(listId?:string):string|undefined {
    if(!listId)return undefined;
    const lists=this.lists();
    const match=lists.find(item=>item.id===listId)||lists.find(item=>item.name.toLocaleLowerCase()===listId.toLocaleLowerCase());
    return match?match.name:listId;
  }
  parse(content: string, path: string): CalendarEvent | null {
    const document=splitEventDocument(content);
    if (!document) return null;
    const data=parseYaml(document.yaml);
    if(data?.type==='sunrise-task'){
      const parsed=parseTask(data,path,content,document.notes);
      if(parsed)parsed.list=this.resolveListId(parsed.list);
      return parsed;
    }
    if (!data || data.type!=='rise-event' || typeof data.title!=='string' || (!validDate(data.date)&&!(data.date===''&&taskTitle(data.title).task))) return null;
    if(data.allDay!==true&&(!validTime(data.start)||!validTime(data.end)))return null;
    const event: CalendarEvent={id:String(data.id || path),path,source:content,title:data.title,date:data.date,start:validTime(data.start)?data.start:'09:00',end:validTime(data.end)?data.end:'10:00',allDay:data.allDay===true,calendar:typeof data.calendar==='string'&&data.calendar?data.calendar:'personal',location:typeof data.location==='string'?data.location:'',url:typeof data.url==='string'&&data.url?data.url:undefined,notes:document.notes,icsUid:typeof data.icsUid==='string'?data.icsUid:undefined,recurrence:typeof data.recurrence==='string'?data.recurrence:undefined,readOnly:data.readOnly===true?true:undefined};
    if(data.endDate!==undefined){if(!validDate(data.endDate))return null;event.endDate=data.endDate;}
    if(taskTitle(event.title).task){event.list=this.resolveListId(data.list);if(typeof data.taskDone==='boolean')event.taskDone=data.taskDone;event.starred=data.starred===true;event.archived=data.archived===true;event.created=typeof data.created==='string'?data.created:undefined;event.order=typeof data.order==='number'&&Number.isFinite(data.order)?data.order:0;}
    Object.assign(event,parseReminder(data));
    return eventError(event) ? null : event;
  }
  async save(event: CalendarEvent): Promise<void> {
    const error=eventError(event); if(error) throw new Error(error);
    const task=taskTitle(event.title).task;
    if(task){event.list=event.list||this.lists()[0]?.id||DEFAULT_TASK_LIST.id;event.calendar=event.calendar||this.calendars()[0]?.id||'personal';event.created=event.created||new Date().toISOString();}
    const folder=this.itemFolder(event);
    if (!folder || folder==='.' || folder.split('/').some(p=>p==='..'||p.startsWith('.'))) throw new Error('Choose a visible folder inside your vault.');
    await this.ensureFolder(folder);
    const contentFor=(value:CalendarEvent,previous?:string):string=>{
      const document=previous===undefined?null:splitEventDocument(previous);
      const extra=document?parseYaml(document.yaml):{};
      const wasTask=extra.type==='sunrise-task';
      for(const key of EVENT_FIELDS)delete extra[key];
      const valueTask=taskTitle(value.title).task;
      if(valueTask||wasTask)for(const key of TASK_FIELDS)delete extra[key];
      const prepared=prepareReminder(value,this.reminderDefaults?.());
      const serialized=valueTask?{...prepared,list:this.listYamlValue(prepared.list)}:prepared;
      return `---\n${eventYaml(serialized,Object.keys(extra).length?stringifyYaml(extra):'')}\n---\n${eventBody(previous,value.notes)}`;
    };
    const {path}=event;
    if(path) {
      const file=this.app.vault.getAbstractFileByPath(path);
      if(!(file instanceof TFile)) throw new Error('This event note was moved or deleted. Reopen the calendar.');
      // Obsidian's atomic read/modify/write closes the read-then-overwrite race.
      let changedCalendar=false;
      const saved=await this.app.vault.process(file,current=>{
        const base=event.source===undefined?null:this.parse(event.source!,path);
        const latest=this.parse(current,path);
        if(!base||!latest)throw new Error('The event note changed or is no longer valid. Reopen it before saving. Your draft is kept.');
        const merged=mergeEventChanges(base,event,latest);
        changedCalendar=merged.calendar!==latest.calendar||merged.list!==latest.list||taskTitle(merged.title).task!==taskTitle(latest.title).task;
        const message=eventError(merged);if(message)throw new Error(message);
        return contentFor(merged,current);
      });event.source=saved;
      if(changedCalendar){const merged=this.parse(saved,path)!;await this.organize(merged);event.path=merged.path;}
    } else {
      const content=contentFor(event);const file=await this.app.vault.create(normalizePath(`${folder}/${eventFileName({...event,date:event.date||dateKey(new Date())})}`),content);
      event.path=file.path;event.source=content;
    }
  }
  /** Idempotent, restartable migration; only recognized app records are touched. */
  async migrate():Promise<void> {
    const files=this.app.vault.getMarkdownFiles().filter(file=>this.owns(file));
    for(const file of files){
      const event=this.parse(await this.app.vault.read(file),file.path);if(!event)continue;
      const originalYaml=parseYaml(splitEventDocument(event.source!)!.yaml),originalSource=event.source!;
      if(originalYaml?.type==='sunrise-task'){
        const backup=normalizePath('Sunrise Tasks Backup/'+file.path);
        if(!this.app.vault.getAbstractFileByPath(backup)){const parent=backup.split('/').slice(0,-1).join('/');await this.ensureFolder(parent);await this.app.vault.create(backup,originalSource);}
      }
      const needsListName=taskTitle(event.title).task&&typeof originalYaml?.list==='string'&&originalYaml.list!==this.listYamlValue(event.list);
      if(!originalYaml?.id||originalYaml?.type==='sunrise-task'||needsListName)await this.save(event);
      await this.organize(this.parse(await this.app.vault.read(file),file.path)!);
    }
  }
  async remove(event: CalendarEvent): Promise<void> {
    if(!event.path) return;
    const file=this.app.vault.getAbstractFileByPath(event.path);
    if(file instanceof TFile){if(event.source!==await this.app.vault.read(file))throw new Error('This note changed outside the editor. Reopen it before deleting.');const result:unknown=await this.app.fileManager.trashFile(file);if(result===false)throw new Error('Obsidian could not trash the file. Check its trash setting and try again.');}
  }
}
