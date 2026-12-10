import type { App, TAbstractFile } from 'obsidian';

/** Run Obsidian's own queued rename/link resolver with updates forced for THIS
 * operation only. FileManager.renameFile otherwise opens a skip-links prompt
 * when alwaysUpdateLinks is off. Never change/persist the user's preference,
 * patch the live manager, or implement a second Markdown-link parser.
 *
 * getConfig / queued updater are Obsidian compatibility seams, not public API.
 * If the host no longer supplies them, stop BEFORE moving anything. */
export async function renameWithLinks(app:App,file:TAbstractFile,newPath:string):Promise<void> {
  const native=app.fileManager as App['fileManager']&{runAsyncLinkUpdate?:unknown;updateAllLinks?:unknown};
  const vault=app.vault as App['vault']&{getConfig?:(key:string)=>unknown};
  const getConfig=vault.getConfig;
  if(typeof getConfig!=='function')throw new Error('This Obsidian version cannot guarantee safe link updates. No file was moved; update Obsidian before retrying.');
  if(typeof native.runAsyncLinkUpdate!=='function'||typeof native.updateAllLinks!=='function')throw new Error('This Obsidian version cannot force safe link updates. No file was moved; update Obsidian before retrying.');
  // Bind every real vault operation to the real vault. Only the configuration
  // read made by this isolated FileManager sees a different value.
  const localVault=new Proxy(vault,{get(target,key){
    if(key==='getConfig')return(name:string)=>name==='alwaysUpdateLinks'?true:getConfig.call(target,name);
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  const localApp=new Proxy(app,{get(target,key){return key==='vault'?localVault:Reflect.get(target,key,target);}});
  const operation=Object.create(native) as App['fileManager'];
  Object.defineProperties(operation,{app:{value:localApp},vault:{value:localVault},inProgressUpdates:{value:null,writable:true}});
  // The original native updateQueue is inherited, so unrelated FileManager
  // operations are still serialized; our batch state is private to this call.
  await operation.renameFile(file,newPath);
}
