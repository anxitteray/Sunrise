import test from 'node:test';
import assert from 'node:assert/strict';
import type { App, TFile } from 'obsidian';
import { renameWithLinks } from '../src/file-operations';

/** Contract double for the inspected native FileManager seam. The real app's
 * own resolver, all link syntax and actual settings are exercised by runtime QA. */
function host(preference:unknown=false){
  const prompts:string[]=[],updates:string[]=[],calls:string[]=[],file={path:'Old/note.md'},setConfig=()=>{throw new Error('Preferences must not be changed');};
  const vault={getConfig:(name:string)=>name==='alwaysUpdateLinks'?preference:'unchanged',setConfig,async rename(target:typeof file,path:string){assert.equal(this,vault);target.path=path;calls.push(path);}};
  const app={vault} as unknown as App;
  class Manager {
    app=app;inProgressUpdates:(()=>Promise<void>)[]|null=null;
    updateQueue={tail:Promise.resolve(),queue<T>(run:()=>Promise<T>):Promise<T>{const result=this.tail.then(run);this.tail=result.then(()=>{},()=>{});return result;}};
    get vault(){return this.app.vault as unknown as typeof vault;}
    async renameFile(target:typeof file,path:string){await this.runAsyncLinkUpdate(()=>this.vault.rename(target,path));}
    async runAsyncLinkUpdate(run:()=>Promise<void>){if(this.inProgressUpdates){this.inProgressUpdates.push(run);return;}
      await this.updateQueue.queue(async()=>{this.inProgressUpdates=[];try{await run();}finally{this.inProgressUpdates=null;}await this.updateAllLinks();});}
    async updateAllLinks(){if(this.vault.getConfig('alwaysUpdateLinks')===true)updates.push(file.path);else prompts.push(file.path);assert.equal(this.vault.getConfig('other'),'unchanged');}
  }
  const native=new Manager();(app as unknown as {fileManager:unknown}).fileManager=native;
  return {app,native,vault,file,prompts,updates,calls};
}
test('operation-local link updates are mandatory with the real preference off and do not mutate native objects/settings',async()=>{
  const fixture=host(false),{app,native,vault,file}=fixture;const originalApp=native.app,originalVault=native.vault,originalGet=vault.getConfig;
  await renameWithLinks(app,file as TFile,'New/note.md');assert.deepEqual(fixture.updates,['New/note.md']);assert.deepEqual(fixture.prompts,[]);assert.equal(vault.getConfig('alwaysUpdateLinks'),false);assert.equal(vault.getConfig,originalGet);assert.equal(native.app,originalApp);assert.equal(native.vault,originalVault);assert.equal(native.inProgressUpdates,null);
});
test('scoped forced renames inherit the native queue, not its in-progress batch, and await each move',async()=>{
  const fixture=host(false);fixture.native.inProgressUpdates=[];
  await Promise.all([renameWithLinks(fixture.app,fixture.file as TFile,'First/note.md'),renameWithLinks(fixture.app,fixture.file as TFile,'Second/note.md')]);
  assert.deepEqual(fixture.calls,['First/note.md','Second/note.md']);assert.deepEqual(fixture.updates,fixture.calls);assert.deepEqual(fixture.native.inProgressUpdates,[]);assert.equal(fixture.vault.getConfig('alwaysUpdateLinks'),false);
});
test('unsupported forced-update hosts fail before any file move instead of offering a skip-links prompt',async()=>{
  const fixture=host(false);(fixture.native as unknown as {updateAllLinks:unknown}).updateAllLinks=undefined;
  await assert.rejects(()=>renameWithLinks(fixture.app,fixture.file as TFile,'New/note.md'),/cannot force safe link updates/);assert.equal(fixture.file.path,'Old/note.md');assert.deepEqual(fixture.calls,[]);
});
test('already-enabled hosts also retain their true preference and native queued link updates',async()=>{
  const fixture=host(true);await renameWithLinks(fixture.app,fixture.file as TFile,'New/note.md');assert.deepEqual(fixture.updates,['New/note.md']);assert.deepEqual(fixture.prompts,[]);assert.equal(fixture.vault.getConfig('alwaysUpdateLinks'),true);
});
