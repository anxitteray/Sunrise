import { buildSync } from 'esbuild';
import { posix } from 'node:path';
import { splitEventDocument } from '../src/document';

/** Store contract double, not an Obsidian/YAML parser reimplementation.
 * Fixtures deliberately use JSON-compatible YAML values; runtime QA uses Obsidian. */
export function parseYaml(source:string):Record<string,any> {
  const result:Record<string,unknown>={};for(const line of source.split(/\r?\n/)){
    if(!line.trim()||line.trimStart().startsWith('#'))continue;const match=line.match(/^([^:]+):\s*(.*)$/);if(!match)throw new Error('Invalid fixture YAML');
    let value:unknown;try{value=JSON.parse(match[2]);}catch{value=match[2];}result[match[1].trim()]=value;
  }return result;
}
export function stringifyYaml(data:Record<string,unknown>):string {return Object.entries(data).map(([key,value])=>key+': '+JSON.stringify(value)).join('\n')+'\n';}
export class MockFile {
  stat={ctime:0,mtime:0,size:0};constructor(public path:string){}
  get name():string{return posix.basename(this.path);}get basename():string{return this.name.replace(/\.[^.]*$/,'');}get extension():string{return this.name.split('.').pop()??'';}
}
const api={TFile:MockFile,normalizePath:(path:string)=>path.replace(/\\/g,'/').replace(/\/{2,}/g,'/').replace(/\/$/,''),parseYaml,stringifyYaml};
export function loadStore<T>(entry:string):T {
  const code=buildSync({entryPoints:[entry],bundle:true,platform:'node',format:'cjs',external:['obsidian'],write:false}).outputFiles[0].text;
  const module={exports:{}};new Function('require','module','exports',code)((name:string)=>{if(name==='obsidian')return api;throw new Error('Unexpected test import: '+name);},module,module.exports);return module.exports as T;
}
export function vaultMock(initial:Record<string,string>={}) {
  const files=new Map<string,{file:MockFile;content:string|ArrayBuffer}>(),folders=new Set<string>(),moves:{from:string;to:string}[]=[],writes:string[]=[],trashed:string[]=[];
  let clock=Date.UTC(2026,10,27);
  const put=(path:string,content:string|ArrayBuffer)=>{const file=new MockFile(path);file.stat={ctime:clock++,mtime:clock++,size:typeof content==='string'?content.length:content.byteLength};files.set(path,{file,content});let parent=posix.dirname(path);while(parent!=='.'&&parent){folders.add(parent);parent=posix.dirname(parent);}return file;};
  for(const [path,source] of Object.entries(initial))put(path,source);
  const read=(file:MockFile)=>{const entry=files.get(file.path);if(!entry||typeof entry.content!=='string')throw new Error('Missing text file: '+file.path);return entry.content;};
  const modify=(file:MockFile,source:string)=>{files.get(file.path)!.content=source;file.stat.mtime=clock++;writes.push(file.path);};
  const vault={getConfig:()=>false,getMarkdownFiles:()=>[...files.values()].map(entry=>entry.file).filter(file=>file.extension==='md'),getAbstractFileByPath:(path:string)=>files.get(path)?.file??(folders.has(path)?{path}:null),
    adapter:{exists:async(path:string)=>files.has(path)||folders.has(path),stat:async(path:string)=>folders.has(path)?{type:'folder'}:files.has(path)?{type:'file'}:null},
    read:async(file:MockFile)=>read(file),cachedRead:async(file:MockFile)=>read(file),createFolder:async(path:string)=>{folders.add(path);},
    create:async(path:string,source:string)=>{if(files.has(path))throw new Error('File exists');return put(path,source);},createBinary:async(path:string,content:ArrayBuffer)=>put(path,content),
    process:async(file:MockFile,change:(source:string)=>string)=>{const source=change(read(file));modify(file,source);return source;},getResourcePath:(file:MockFile)=>'app://test-vault/'+encodeURI(file.path)};
  const fileManager={app:{vault},runAsyncLinkUpdate(){},updateAllLinks(){},renameFile:async(file:MockFile,newPath:string)=>{
    const old=file.path,entry=files.get(old);if(!entry)throw new Error('Missing rename source');if(files.has(newPath))throw new Error('Rename collision');files.delete(old);file.path=newPath;files.set(newPath,entry);moves.push({from:old,to:newPath});
  },processFrontMatter:async(file:MockFile,change:(data:Record<string,unknown>)=>void)=>{const document=splitEventDocument(read(file))!;const data=parseYaml(document.yaml);change(data);modify(file,'---\n'+stringifyYaml(data)+'---\n'+document.body);},
  trashFile:async(file:MockFile)=>{trashed.push(file.path);files.delete(file.path);},generateMarkdownLink:(file:MockFile)=>'[['+file.path+']]'};
  const metadataCache={getFileCache:(file:MockFile)=>{const document=splitEventDocument(read(file));return {frontmatter:document?parseYaml(document.yaml):{}};},getFirstLinkpathDest:(target:string,source:string)=>files.get(target)?.file??files.get(posix.normalize(posix.join(posix.dirname(source),target)))?.file??null};
  return {app:{vault,fileManager,metadataCache},files,folders,moves,writes,trashed,read,modify,put};
}
