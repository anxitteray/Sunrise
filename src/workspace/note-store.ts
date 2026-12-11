import { App, TFile, normalizePath, parseYaml, stringifyYaml } from 'obsidian';
import { splitEventDocument } from '../document';
import { dateKey, eventFileName } from '../model';
import { WorkspaceNote, NOTE_FIELDS, clampCoverPosition, mergeNote, noteDocument, noteError } from './note-model';
import { renameWithLinks } from '../file-operations';
import { noteTags } from './note-search';

export const NOTES_FOLDER='Sunrise/Notes';
const LEGACY_NOTES_FOLDER='Sunrise Notes';
export interface NoteSources {folder:string;extraFolders:string[];clippings:boolean;clippingsFolder:string}
export function inFolder(path:string,folder:string):boolean {return !!folder&&path.startsWith(normalizePath(folder).replace(/\/$/,'')+'/');}
export class NoteStore {
  private managed=new Set<string>();
  issues:string[]=[];
  constructor(private app:App,private options:()=>NoteSources=()=>({folder:NOTES_FOLDER,extraFolders:[],clippings:false,clippingsFolder:'Clippings'})){}
  get folder():string {return normalizePath(this.options().folder);}
  private watched(path:string):boolean {const options=this.options();return [...options.extraFolders,...(options.clippings?[options.clippingsFolder]:[])].some(folder=>inFolder(path,folder));}
  owns(file:TFile):boolean {
    const data=this.app.metadataCache?.getFileCache?.(file)?.frontmatter;
    return file.extension==='md'&&(inFolder(file.path,this.folder)||this.watched(file.path)||this.managed.has(file.path)||data?.sunrise_note===true&&data?.sunrise_source!=='folder');
  }
  private metadata(source:string):Record<string,unknown>{
    const document=splitEventDocument(source);if(!document)return {};
    const data=parseYaml(document.yaml)??{};
    if(typeof data!=='object'||Array.isArray(data))throw new Error('This note has invalid frontmatter. Fix it in Obsidian before editing it in Sunrise.');return data;
  }
  parse(source:string,path:string,modified=0,created=modified):WorkspaceNote {
    const data=this.metadata(source),document=splitEventDocument(source);
    if(data.type==='rise-event'||data.type==='sunrise-task')throw new Error('Events and tasks already have their own views. Choose a regular note.');
    const stamp=typeof data.sunrise_added==='string'?Date.parse(data.sunrise_added):NaN,pinnedStamp=typeof data.sunrise_pinned_at==='string'?Date.parse(data.sunrise_pinned_at):NaN;
    const origin=data.sunrise_source==='folder'?'folder':data.sunrise_source==='created'?'created':data.sunrise_note===true?'manual':this.watched(path)?'folder':'manual';
    const file=this.app.vault.getAbstractFileByPath(path),cache=file instanceof TFile?this.app.metadataCache?.getFileCache?.(file):null;
    return {id:typeof data.sunrise_id==='string'?data.sunrise_id:path,path,title:typeof data.sunrise_title==='string'?data.sunrise_title:typeof data.title==='string'?data.title:path.split('/').pop()!.replace(/\.md$/i,''),body:document?document.notes:source,pinned:data.sunrise_pinned===true,pinnedAt:Number.isFinite(pinnedStamp)?pinnedStamp:undefined,archived:data.sunrise_archived===true,cover:typeof data.cover==='string'?data.cover:undefined,coverPosition:typeof data.sunrise_cover_position==='number'&&Number.isFinite(data.sunrise_cover_position)?clampCoverPosition(data.sunrise_cover_position):undefined,source,modified,added:Number.isFinite(stamp)?stamp:created,removed:data.sunrise_hidden===true||data.sunrise_note===false,origin,tags:noteTags(cache?.tags,cache?.frontmatter?.tags??data.tags)};
  }
  async list():Promise<WorkspaceNote[]> {
    const issues:string[]=[];
    const notes=await Promise.all(this.app.vault.getMarkdownFiles().filter(file=>this.owns(file)).map(async file=>{
      try{const source=await this.app.vault.cachedRead(file),data=this.metadata(source);
        if(data.type==='rise-event'||data.type==='sunrise-task')return null;
        if(!inFolder(file.path,this.folder)&&!this.watched(file.path)&&!(data.sunrise_note===true&&data.sunrise_source!=='folder'))return null;
        const note=this.parse(source,file.path,file.stat.mtime,file.stat.ctime);return note.removed?null:note;
      }catch{issues.push(file.path);return null;}
    }));this.issues=issues;
    return notes.filter((note):note is WorkspaceNote=>note!==null).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||(b.modified||b.added||0)-(a.modified||a.added||0)||(b.pinnedAt??0)-(a.pinnedAt??0)||(b.added??0)-(a.added??0)||a.title.localeCompare(b.title));
  }
  async adopt(file:TFile):Promise<WorkspaceNote> {
    const source=await this.app.vault.read(file),note=this.parse(source,file.path,file.stat.mtime,file.stat.ctime);
    if(typeof this.metadata(source).sunrise_id!=='string')note.id=crypto.randomUUID();
    note.removed=false;note.origin='manual';note.added=Date.now();await this.save(note);return note;
  }
  plannedPath(note:WorkspaceNote):string {return normalizePath(this.folder+'/'+eventFileName({id:note.id,title:note.title||'Untitled note',date:dateKey(new Date(note.added??Date.now()))}));}
  async ensureFolder(folder:string):Promise<void> {
    if(!folder||folder==='.'||folder.split('/').some(part=>part==='..'||part.startsWith('.')))throw new Error('Choose a visible folder inside your vault.');
    let current='';for(const part of normalizePath(folder).split('/')){current=current?current+'/'+part:part;
      if(!this.app.vault.getAbstractFileByPath(current)&&!await this.app.vault.adapter.exists(current)){try{await this.app.vault.createFolder(current);}catch(error){if((await this.app.vault.adapter.stat(current))?.type!=='folder')throw error;}}
    }
  }
  async save(note:WorkspaceNote):Promise<void> {
    const error=noteError(note);if(error)throw new Error(error);
    const contentFor=(value:WorkspaceNote,previous?:string):string=>{
      const extra=previous===undefined?{}:this.metadata(previous);for(const key of NOTE_FIELDS)delete extra[key];
      return noteDocument(value,previous,Object.keys(extra).length?stringifyYaml(extra):'');
    };
    if(note.path){
      const file=this.app.vault.getAbstractFileByPath(note.path);if(!(file instanceof TFile))throw new Error('This note was moved or deleted. Your draft is kept.');
      const baseSource=note.source;if(baseSource===undefined)throw new Error('Reopen this note before saving. Your draft is kept.');
      if(typeof this.metadata(baseSource).sunrise_id!=='string')note.id=crypto.randomUUID();
      const saved=await this.app.vault.process(file,current=>{
        if(this.metadata(baseSource).sunrise_note===true&&this.metadata(current).sunrise_note!==true)throw new Error('Sunrise metadata was removed outside this editor. Reopen this note before saving.');
        return contentFor(mergeNote(this.parse(baseSource,file.path,file.stat.mtime,file.stat.ctime),note,this.parse(current,file.path,file.stat.mtime,file.stat.ctime)),current);
      });Object.assign(note,this.parse(saved,file.path,file.stat.mtime,file.stat.ctime));if(note.origin!=='folder')this.managed.add(file.path);
    }else{
      note.added=note.added??Date.now();note.origin='created';await this.ensureFolder(this.folder);
      const source=contentFor(note),file=await this.app.vault.create(this.plannedPath(note),source);
      Object.assign(note,{path:file.path,source,modified:file.stat.mtime});this.managed.add(file.path);
    }
  }
  async remove(note:WorkspaceNote):Promise<void> {await this.save({...note,removed:true});}
  async trash(note:WorkspaceNote):Promise<void> {
    const file=note.path?this.app.vault.getAbstractFileByPath(note.path):null;
    if(!(file instanceof TFile))throw new Error('This note was moved or deleted.');
    if(note.source!==await this.app.vault.read(file))throw new Error('This note changed. Reopen it before deleting the file.');
    const result:unknown=await this.app.fileManager.trashFile(file);if(result===false)throw new Error('Obsidian could not trash the file. Check its trash setting and try again.');this.managed.delete(file.path);
  }
  /** Only old Sunrise-owned notes move; adopted notes and watched folders stay put. */
  async migrate():Promise<void> {
    await this.ensureFolder(this.folder);
    for(const file of this.app.vault.getMarkdownFiles().filter(file=>inFolder(file.path,LEGACY_NOTES_FOLDER))){
      if(this.metadata(await this.app.vault.read(file)).sunrise_note!==true)continue;
      let target=normalizePath(this.folder+'/'+file.name),suffix=1;
      while(this.app.vault.getAbstractFileByPath(target))target=normalizePath(this.folder+'/'+file.basename+' '+suffix+++'.md');
      await renameWithLinks(this.app,file,target);
    }
  }
}
