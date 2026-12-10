import { App, TFile, normalizePath } from 'obsidian';
import { dateKey, eventFileName } from '../model';
import { noteImages } from './image-model';
import type { WorkspaceNote } from './note-model';
import type { NoteStore } from './note-store';

const IMAGE=/^(png|jpe?g|gif|webp|svg|avif|bmp|ico|heic|heif)$/i;
export function hasInvertFragment(target:string):boolean {
  const hash=target.indexOf('#');
  return hash>=0&&/(?:^|[#&])invert(?:\b|$)/i.test(target.slice(hash+1));
}
export function findObsidianDrawingCommand(commands?:Record<string,{id?:string;name?:string}>):string|undefined {
  if(!commands)return 'editor:attach-file';
  const entries=Object.entries(commands);
  const direct=entries.find(([id,cmd])=>/^(editor|app):.*draw/i.test(id)||(id.startsWith('editor:')&&/\bdraw(ing)?\b/i.test(cmd?.name??'')));
  if(direct)return direct[0];
  if(commands['editor:attach-file'])return 'editor:attach-file';
  const attach=entries.find(([id,cmd])=>id.startsWith('editor:')&&/insert attachment/i.test(cmd?.name??''));
  return attach?.[0]??'editor:attach-file';
}
export class NoteImages {
  constructor(private app:App,private store:NoteStore){}
  private resolve(target:string,sourcePath:string):{src:string;alt:string;invert:boolean}|undefined {
    target=target.trim();
    if(target.startsWith('[[')&&target.endsWith(']]'))target=target.slice(2,-2);
    target=target.replace(/^!/, '').split('|')[0];
    const invert=hasInvertFragment(target);
    if(/^https?:\/\//i.test(target)){try{const url=new URL(target);if(url.protocol==='http:'||url.protocol==='https:')return {src:url.href,alt:target.split('/').pop()||'Cover',invert};}catch{}return undefined;}
    if(/^[a-z][a-z\d+.-]*:/i.test(target)||target.startsWith('//'))return undefined;
    let link=target.split('#')[0];try{link=decodeURIComponent(link);}catch{}
    const file=this.app.metadataCache.getFirstLinkpathDest(link,sourcePath);
    return file instanceof TFile&&IMAGE.test(file.extension)?{src:this.app.vault.getResourcePath(file),alt:file.basename,invert}:undefined;
  }
  cover(note:WorkspaceNote):{src:string;alt:string;invert:boolean}|undefined {
    return note.cover?this.resolve(note.cover,note.path??this.store.plannedPath(note)):undefined;
  }
  cardCover(note:WorkspaceNote):{src:string;alt:string;invert:boolean}|undefined {
    const explicit=this.cover(note);
    if(explicit)return explicit;
    const sourcePath=note.path??this.store.plannedPath(note);
    for(const image of noteImages(note.body)){
      const resolved=this.resolve(image.target,sourcePath);
      if(resolved)return resolved;
    }
    return undefined;
  }
  async add(files:readonly File[],note:WorkspaceNote):Promise<{links:string[];paths:string[];errors:string[]}> {
    const links:string[]=[],paths:string[]=[],errors:string[]=[];
    for(const image of files)try{
      const suffix=image.name.split('.').pop()||'',mime:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','image/svg+xml':'svg','image/avif':'avif','image/heic':'heic','image/heif':'heif'};
      const ext=IMAGE.test(suffix)?suffix.toLowerCase():mime[image.type];if(!ext)throw new Error('Choose an image file.');if(image.size>50_000_000)throw new Error('Choose an image smaller than 50 MB.');
      // Read before async vault work while the native picker grant is alive.
      const bytes=await image.arrayBuffer();
      const folder=this.store.folder+'/Attachments';await this.store.ensureFolder(folder);
      const name=eventFileName({id:crypto.randomUUID(),date:dateKey(new Date()),title:image.name.replace(/\.[^.]*$/,'')||'Image'}).replace(/\.md$/,'.'+ext);
      const file=await this.app.vault.createBinary(normalizePath(folder+'/'+name),bytes);
      links.push('!'+this.app.fileManager.generateMarkdownLink(file,note.path??this.store.plannedPath(note)));paths.push(file.path);
    }catch(error){errors.push(image.name+': '+(error instanceof Error?error.message:String(error)));}
    return {links,paths,errors};
  }
}
