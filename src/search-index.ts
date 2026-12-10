import { App, TFile, normalizePath, parseYaml } from 'obsidian';
import { splitEventDocument } from './document';
import { taskTitle } from './model';
import { GroupedSearchResults, SearchDocument, searchDocuments } from './search-core';

function inFolder(path:string,folder:string):boolean {return path.startsWith(normalizePath(folder).replace(/\/$/,'')+'/');}

/** Lazy, chunked in-memory index of Sunrise-owned Markdown titles and bodies. */
export class SunriseSearchIndex {
  private documents=new Map<string,SearchDocument>();
  private building?:Promise<void>;
  private updates:Promise<void>=Promise.resolve();
  private built=false;
  private listeners=new Set<()=>void>();
  constructor(private app:App,private folder:()=>string){}
  get size():number {return this.documents.size;}
  get ready():boolean {return this.built;}
  listen(listener:()=>void):()=>void {this.listeners.add(listener);return()=>this.listeners.delete(listener);}
  private emit():void {for(const listener of this.listeners)listener();}
  reset():void {this.documents.clear();this.building=undefined;this.built=false;}
  ensure():void {if(!this.building)this.building=this.build().finally(()=>{this.building=undefined;});}
  search(query:string):GroupedSearchResults {this.ensure();return searchDocuments([...this.documents.values()],query);}
  changed(file:TFile):void {this.queue(async()=>{await this.building;if(!this.built)return;await this.update(file);});}
  deleted(path:string):void {this.queue(async()=>{await this.building;if(this.documents.delete(path))this.emit();});}
  renamed(oldPath:string,file:TFile):void {this.queue(async()=>{await this.building;this.documents.delete(oldPath);if(this.built)await this.update(file);this.emit();});}
  private queue(update:()=>Promise<void>):void {this.updates=this.updates.then(update).catch(()=>{});}
  private scoped(path:string):boolean {return inFolder(path,this.folder());}
  private async build():Promise<void> {
    const files=this.app.vault.getMarkdownFiles().filter(file=>this.scoped(file.path));
    const next=new Map<string,SearchDocument>();
    for(let index=0;index<files.length;index+=20){
      await Promise.all(files.slice(index,index+20).map(async file=>{
        const document=await this.read(file);if(document)next.set(file.path,document);
      }));
      this.documents=new Map(next);this.emit();
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    this.documents=next;this.built=true;this.emit();
  }
  private async update(file:TFile):Promise<void> {
    if(file.extension!=='md'||!this.scoped(file.path)){this.documents.delete(file.path);return;}
    const document=await this.read(file);
    if(document)this.documents.set(file.path,document);else this.documents.delete(file.path);this.emit();
  }
  private async read(file:TFile):Promise<SearchDocument|null> {
    try{
      const source=await this.app.vault.cachedRead(file),parsed=splitEventDocument(source);
      const notesFolder=normalizePath(this.folder()+'/Notes');
      if(!parsed)return inFolder(file.path,notesFolder)?{kind:'note',id:file.path,path:file.path,title:file.basename,body:source}:null;
      const data=parseYaml(parsed.yaml)??{};
      if(data.sunrise_hidden===true||data.sunrise_note===false)return null;
      if(data.type==='rise-event'&&typeof data.title==='string'){const parsedTitle=taskTitle(data.title);return {kind:parsedTitle.task?'task':'event',id:String(data.id||file.path),path:file.path,title:parsedTitle.label,body:parsed.notes};}
      if(data.type==='sunrise-task'&&typeof data.title==='string')return {kind:'task',id:String(data.id||file.path),path:file.path,title:taskTitle(data.title).label,body:parsed.notes};
      const note=inFolder(file.path,notesFolder)||data.sunrise_note===true;
      if(note&&data.type!=='rise-event'&&data.type!=='sunrise-task'){
        const title=typeof data.sunrise_title==='string'?data.sunrise_title:typeof data.title==='string'?data.title:file.basename;
        return {kind:'note',id:typeof data.sunrise_id==='string'?data.sunrise_id:file.path,path:file.path,title,body:parsed.notes};
      }
    }catch{}
    return null;
  }
}
