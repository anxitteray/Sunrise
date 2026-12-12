import { ItemView, Notice, Plugin, PluginSettingTab, Setting, WorkspaceLeaf, TFile, normalizePath, ButtonComponent } from 'obsidian';
import { EventStore } from './store';
import { CalendarView, VIEW_TYPE } from './view';
import { CALENDARS, CALENDAR_COLORS, CalendarDefinition, calendarFolderName, CalendarEvent, taskTitle } from './model';
import { DEFAULT_TASK_LIST, TaskListDefinition } from './task-model';
import { CalendarManagerModal } from './manage';
import { IcsModal } from './transfer';
import type { CalendarExtension } from './extensions';
import { applyFontChoice, FONT_CHOICES, installFonts, SunriseFont, validFont } from './font';
import { deviceTimezone, validTimezone } from './reminders';
import { installNativeInputs } from './native-inputs';
import { installTooltips } from './tooltips';
import { SunriseSearchIndex } from './search-index';
import { eventUid } from './ics';
import { ICloudAccount, ICloudCalendar, appendSyncLog, createICloudCalendar, dedupeEventsByUid, deleteICloudEvent, discoverICloudCalendars, eventContentSignature, fetchICloudEvents, formatSyncLogEntry, iCloudCalendarKey, iCloudDiagnostics, clearICloudDiagnostics, iCloudEventHash, isICloudTwoWayEnabled, mapAppleColorToSunrise, normalizedEventUid, pendingPushMap, probeICloudCalendar, probeICloudEventExists, pushICloudEvent, pushMap, recordICloudNote, resolveFocusICloudCalendar, resolveICloudUrl, shouldProbeMissingLocalEvent, shouldStayLocal, syncLogEntries, targetICloudCalendar, withPendingPushMap, withPushMap } from './icloud';
import { renameWithLinks } from './file-operations';

export interface CalendarSettings { folder: string; theme: 'system'|'light'|'dark'; monday: boolean; hour24: boolean;calendars:CalendarDefinition[];taskLists:TaskListDefinition[];reminderTime?:string;reminderTimezone?:string;secondTimezone?:string;font?:SunriseFont;storageVersion?:number;icloud?:ICloudAccount;extensions?:Record<string,unknown>;mobileDefaultView?:'calendar'|'tasks'|'notes';openOnStartup?:boolean }
const DEFAULTS: CalendarSettings={folder:'Sunrise',theme:'system',monday:true,hour24:true,calendars:CALENDARS.map(c=>({...c})),taskLists:[{...DEFAULT_TASK_LIST}],mobileDefaultView:'calendar',openOnStartup:false};
const ICLOUD_SECRET_ID='sunrise-icloud-app-password';

export default class CalendarPlugin extends Plugin {
  settings: CalendarSettings=DEFAULTS;
  store!: EventStore;
  search!: SunriseSearchIndex;
  storageReady:Promise<void>=Promise.resolve();
  createExtension?:()=>CalendarExtension;
  renderAdditionalSettings(_container:HTMLElement):void {}
  async migrateAdditionalData():Promise<void> {}
  hasExtensionDrafts():boolean {return this.app.workspace.getLeavesOfType(VIEW_TYPE).some(leaf=>leaf.view instanceof CalendarView&&leaf.view.hasExtensionDraft());}
  private refreshTimer: number | undefined;
  private icloudQueue:Promise<void>=Promise.resolve();
  private icloudCalendars:ICloudCalendar[]=[];
  private icloudRawIcs=new Map<string,string>();
  private suppressICloudPush=false;
  private suppressVaultRefresh=false;
  private icloudPushRunning=false;
  async onload(): Promise<void> {
    await installFonts(this);
    this.register(installNativeInputs(document.body));
    this.register(installTooltips(document.body));
    let saved=await this.loadData();
    if(!saved){
      const legacy=normalizePath(this.app.vault.configDir+'/plugins/rise-calendar/data.json');
      if(await this.app.vault.adapter.exists(legacy)){try{saved=JSON.parse(await this.app.vault.adapter.read(legacy));}catch{new Notice('Could not read previous Rise settings. Check Sunrise’s event folder.');}}
      if(!saved?.folder&&this.app.vault.getAbstractFileByPath('Rise Calendar')&&!this.app.vault.getAbstractFileByPath('Sunrise'))saved={...saved,folder:'Rise Calendar'};
      if(saved)await this.saveData(saved);
    }
    this.settings={...DEFAULTS,...saved};
    const entries=Array.isArray(saved?.calendars)?saved.calendars:CALENDARS;
    this.settings.calendars=entries.filter((c:CalendarDefinition)=>c&&typeof c.id==='string'&&typeof c.name==='string'&&c.name.trim()).map((c:CalendarDefinition)=>({id:c.id,name:c.name.trim(),folder:calendarFolderName(c.folder||c.name),color:CALENDAR_COLORS.includes(c.color as typeof CALENDAR_COLORS[number])?c.color:'blue',...(c.icloudHref?{icloudHref:c.icloudHref}:{}),...(c.sort?{sort:c.sort}:{})}));
    if(!this.settings.calendars.length)this.settings.calendars=[{...CALENDARS[0]}];
    const lists=Array.isArray(saved?.taskLists)?saved.taskLists:[DEFAULT_TASK_LIST];
    this.settings.taskLists=lists.filter((list:TaskListDefinition)=>list&&typeof list.id==='string'&&list.id&&typeof list.name==='string'&&list.name.trim()).map((list:TaskListDefinition)=>({id:list.id,name:list.name.trim(),folder:calendarFolderName(list.folder||list.name),...(typeof list.sort==='string'&&['custom','date','starred','title'].includes(list.sort)?{sort:list.sort}:{})}));
    if(!this.settings.taskLists.length)this.settings.taskLists=[{...DEFAULT_TASK_LIST}];
    const legacyPassword=(this.settings.icloud as {appPassword?:string}|undefined)?.appPassword;
    if(legacyPassword){this.setICloudPassword(legacyPassword);delete (this.settings.icloud as {appPassword?:string}).appPassword;await this.saveData(this.settings);}
    if(this.settings.icloud?.appleId&&this.settings.icloud.twoWay===undefined&&Object.keys(pushMap(this.settings.extensions)).length){
      this.settings.icloud.twoWay=true;await this.saveData(this.settings);
    }
    const resetKey='icloudReset20261208';
    if(this.settings.extensions?.[resetKey]!==true){
      await this.clearAllICloud(false);
      this.settings.extensions={...this.settings.extensions,[resetKey]:true};
      await this.saveData(this.settings);
    }
    if(this.settings.secondTimezone&&!validTimezone(this.settings.secondTimezone))delete this.settings.secondTimezone;
    if(!validFont(this.settings.font))this.settings.font='inter';applyFontChoice(this.settings.font);
    this.store=new EventStore(this.app,this.settings.folder,()=>this.settings.calendars,()=>this.settings.taskLists,()=>({time:this.settings.reminderTime||'09:00',timezone:this.settings.reminderTimezone||deviceTimezone()}));
    const saveEvent=this.store.save.bind(this.store),removeEvent=this.store.remove.bind(this.store);
    this.store.save=async event=>{if(event.readOnly&&!this.suppressICloudPush)throw new Error('Repeating iCloud events are read-only in Sunrise. Edit them in Apple Calendar.');const prev=event.source&&event.path?this.store.parse(event.source,event.path):null;const icloudUnchanged=!!prev&&iCloudEventHash(prev)===iCloudEventHash(event)&&prev.calendar===event.calendar;await saveEvent(event);if(!this.suppressICloudPush&&!icloudUnchanged){if(this.isICloudLinkedEvent(event))await this.markPendingPush(event.id,'upsert');this.queueICloudSync(event);}};
    this.store.remove=async event=>{if(event.readOnly&&!this.suppressICloudPush)throw new Error('Repeating iCloud events are read-only in Sunrise. Edit them in Apple Calendar.');await removeEvent(event);if(!this.suppressICloudPush){if(pushMap(this.settings.extensions)[event.id])await this.markPendingPush(event.id,'delete');this.queueICloudDelete(event);}};
    this.search=new SunriseSearchIndex(this.app,()=>this.settings.folder);
    // Plugin onload can run before the vault index contains existing folders.
    this.storageReady=new Promise(resolve=>this.app.workspace.onLayoutReady(()=>{void this.prepareStorage().finally(()=>{resolve();this.refreshViews();});}));
    this.registerView(VIEW_TYPE,leaf=>new CalendarView(leaf,this));
    this.addRibbonIcon('calendar-days','Open Sunrise',()=>void this.openCalendar());
    this.addCommand({id:'open-calendar',name:'Open calendar',callback:()=>void this.openCalendar()});
    this.addCommand({id:'new-event',name:'New event or task',callback:()=>void this.openCalendar(true)});
    this.addCommand({id:'manage-calendars',name:'Manage calendars',callback:()=>new CalendarManagerModal(this).open()});
    this.addCommand({id:'ics-transfer',name:'Import or export ICS',callback:()=>new IcsModal(this).open()});
    this.addSettingTab(new SunriseSettingsTab(this));
    const refresh=(file: unknown) => {
      if(this.suppressVaultRefresh)return;
      if(file instanceof TFile && !this.store.owns(file)&&!this.app.workspace.getLeavesOfType(VIEW_TYPE).some(leaf=>leaf.view instanceof CalendarView&&leaf.view.extensionOwns(file))) return;
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer=window.setTimeout(()=>this.refreshViews(),180);
    };
    // An empty attachment folder has no calendar/Notes content. Rebuilding the
    // editor for its creation steals focus from a user's first image paste.
    this.registerEvent(this.app.vault.on('create',file=>{if(file instanceof TFile){this.search.changed(file);refresh(file);}}));
    this.registerEvent(this.app.vault.on('modify',file=>{if(file instanceof TFile)this.search.changed(file);refresh(file);}));
    this.registerEvent(this.app.vault.on('delete',file=>{if(file instanceof TFile)this.search.deleted(file.path);refresh(file);}));
    this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>{if(file instanceof TFile)this.search.renamed(oldPath,file);refresh(null);}));
    if(this.app.metadataCache?.on)this.registerEvent(this.app.metadataCache.on('changed',refresh));
    this.app.workspace.onLayoutReady(()=>{
      const requestIdle=(window as Window&{requestIdleCallback?:(callback:()=>void)=>number}).requestIdleCallback;
      if(requestIdle)requestIdle(()=>this.search.ensure());else window.setTimeout(()=>this.search.ensure(),2000);
    });
    this.register(()=>window.clearTimeout(this.refreshTimer));
    this.app.workspace.onLayoutReady(()=>{
      if(this.settings.openOnStartup)void this.openCalendar();
      window.setTimeout(()=>this.queueICloudPull(),1500);
      this.registerInterval(window.setInterval(()=>this.queueICloudPull(),3*60*1000));
    });
  }
  async openCalendar(create=false): Promise<void> {
    await this.storageReady;
    let leaf=this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if(!leaf) { leaf=this.app.workspace.getLeaf('tab'); await leaf.setViewState({type:VIEW_TYPE,active:true}); }
    await this.app.workspace.revealLeaf(leaf);
    if(create && leaf.view instanceof CalendarView) leaf.view.newEvent();
  }
  private async prepareStorage():Promise<void>{try{
    for(const cal of this.settings.calendars)await this.store.ensureFolder(this.store.calendarFolder(cal.id));
    await this.store.ensureFolder(this.settings.folder+'/Notes');
    if((this.settings.storageVersion??0)<2){
      await this.store.migrate();
      const map=(this.settings.extensions?.legacyTaskCalendarMap&&typeof this.settings.extensions.legacyTaskCalendarMap==='object')?this.settings.extensions.legacyTaskCalendarMap as Record<string,string>:{};
      for(const event of await this.store.list())if(taskTitle(event.title).task&&event.list&&map[event.list]&&map[event.list]!==event.list)await this.store.save({...event,list:map[event.list],calendar:map[event.list]});
      await this.discoverCalendars(await this.store.list());await this.migrateAdditionalData();this.settings.storageVersion=2;await this.saveData(this.settings);
      try{
        const legacy=normalizePath(this.settings.folder+'/Tasks');
        const removeEmpty=async(path:string):Promise<boolean>=>{
          const listed=await this.app.vault.adapter.list(path);
          if(listed.files.length)return false;
          for(const folder of listed.folders)if(!await removeEmpty(folder))return false;
          await this.app.vault.adapter.rmdir(path,true);return true;
        };
        await removeEmpty(legacy);
      }catch{/* An old Tasks folder with unrecognized files is kept rather than deleted. */}
    }
  }catch(error){new Notice('Sunrise folder migration stopped safely and will retry next launch: '+String(error),15000);}}

  icloudCache():ICloudCalendar[] {
    if(this.icloudCalendars.length)return this.icloudCalendars;
    const cached=this.settings.extensions?.icloudCalendars;return Array.isArray(cached)?cached.filter(item=>item&&typeof item.href==='string'&&typeof item.name==='string') as ICloudCalendar[]:[];
  }
  private hasSecretStorage():boolean {return !!this.app.secretStorage?.setSecret;}
  getICloudPassword():string {
    let secret='';
    if(this.hasSecretStorage()){try{secret=(this.app.secretStorage.getSecret(ICLOUD_SECRET_ID)||'').trim();}catch{/* ignore */}}
    if(secret)return secret;
    try{return (window.localStorage.getItem(ICLOUD_SECRET_ID)||'').trim();}catch{return '';}
  }
  setICloudPassword(password:string):void {
    const clean=password.trim();
    if(this.hasSecretStorage()){try{this.app.secretStorage.setSecret(ICLOUD_SECRET_ID,clean);}catch{/* ignore */}}
    try{window.localStorage.setItem(ICLOUD_SECRET_ID,clean);}catch{/* ignore */}
  }
  private clearICloudPassword():void {
    if(this.hasSecretStorage()){try{this.app.secretStorage.setSecret(ICLOUD_SECRET_ID,'');}catch{/* ignore */}}
    try{window.localStorage.removeItem(ICLOUD_SECRET_ID);}catch{/* ignore */}
  }
  async clearAllICloud(save=true):Promise<void> {
    this.clearICloudPassword();
    this.icloudCalendars=[];
    this.icloudRawIcs.clear();
    clearICloudDiagnostics();
    for(const calendar of this.settings.calendars)delete calendar.icloudHref;
    delete this.settings.icloud;
    if(this.settings.extensions){delete this.settings.extensions.icloudCalendars;delete this.settings.extensions.icloudPushMap;delete this.settings.extensions.icloudPendingPushes;delete this.settings.extensions.icloudSyncLog;delete this.settings.extensions.focusPendingOps;}
    if(save){await this.saveData(this.settings);this.refreshViews();}
  }
  disconnectICloud(save=true):void {void this.clearAllICloud(save);}
  async testICloud():Promise<ICloudCalendar[]> {
    const password=this.getICloudPassword(),account=this.settings.icloud||{};
    const calendars=await discoverICloudCalendars(account,password);
    this.icloudCalendars=calendars;
    if(this.settings.icloud&&account.homeUrl)this.settings.icloud.homeUrl=account.homeUrl;
    if(this.settings.icloud&&this.settings.icloud.focusCalendarHref===undefined){
      const preselected=resolveFocusICloudCalendar(calendars,undefined);
      if(preselected)this.settings.icloud.focusCalendarHref=preselected.href;
    }
    this.settings.extensions={...this.settings.extensions,icloudCalendars:calendars};
    await this.saveData(this.settings);
    return calendars;
  }
  private liveICloudBase():string|undefined {return this.icloudCache()[0]?.href||this.settings.icloud?.homeUrl||this.settings.icloud?.calendars?.[0];}
  private isICloudLinkedEvent(event:CalendarEvent):boolean {
    const account=this.settings.icloud;if(!account?.appleId||!isICloudTwoWayEnabled(account)||shouldStayLocal(event)||event.readOnly)return false;
    const cal=this.settings.calendars.find(c=>c.id===event.calendar);
    return !!cal?.icloudHref;
  }
  private async markPendingPush(id:string,op:'upsert'|'delete'):Promise<void> {
    const pending=pendingPushMap(this.settings.extensions);
    pending[id]={op,updated:new Date().toISOString()};
    this.settings.extensions=withPendingPushMap(this.settings.extensions,pending);
    await this.saveData(this.settings);
  }
  private async clearPendingPush(id:string):Promise<void> {
    const pending=pendingPushMap(this.settings.extensions);
    if(!pending[id])return;
    delete pending[id];
    this.settings.extensions=withPendingPushMap(this.settings.extensions,pending);
    await this.saveData(this.settings);
  }
  private queueICloudSync(event:CalendarEvent):void {this.icloudQueue=this.icloudQueue.then(async()=>{await this.syncICloudEvent(event);}).catch(error=>{new Notice('iCloud push: '+(error instanceof Error?error.message:String(error)),9000);});}
  private queueICloudDelete(event:CalendarEvent):void {this.icloudQueue=this.icloudQueue.then(async()=>{await this.deleteICloudCopy(event);}).catch(error=>{new Notice('iCloud delete: '+(error instanceof Error?error.message:String(error)),9000);});}
  private async deleteICloudCopy(event:CalendarEvent,sharedMap?:Record<string,{href:string;updated:string}>):Promise<boolean> {
    const account=this.settings.icloud,map=sharedMap||pushMap(this.settings.extensions),entry=map[event.id];if(!entry){if(!sharedMap)await this.clearPendingPush(event.id);return true;}if(!isICloudTwoWayEnabled(account))return false;const password=this.getICloudPassword();if(!account||!password)return false;
    if(!this.icloudCache().length){try{await this.testICloud();}catch{/* fall back to homeUrl/stored origin */}}
    try{await deleteICloudEvent(account,password,entry.href,this.liveICloudBase());}
    catch(error){
      try{await this.testICloud();await deleteICloudEvent(account,password,entry.href,this.liveICloudBase());}
      catch{throw error;}
    }
    delete map[event.id];
    if(!sharedMap){
      const pending=pendingPushMap(this.settings.extensions);delete pending[event.id];
      this.settings.extensions=withPendingPushMap(withPushMap(this.settings.extensions,map),pending);
      await this.saveData(this.settings);
    }
    return true;
  }
  private async syncICloudEvent(event:CalendarEvent,sharedMap?:Record<string,{href:string;updated:string}>,explicitTarget?:ICloudCalendar):Promise<boolean> {
    const account=this.settings.icloud,selected=account?.calendars||[],password=this.getICloudPassword();
    if(!explicitTarget&&!isICloudTwoWayEnabled(account)){
      recordICloudNote('PUSH-SKIP',event.calendar,0,'pull-only-mode',account||{});
      return false;
    }
    if(event.readOnly||!account?.appleId||(!explicitTarget&&!selected.length)){
      recordICloudNote('PUSH-SKIP',event.calendar,0,`readOnly=${!!event.readOnly} hasAppleId=${!!account?.appleId} selected=${selected.length}`,account||{});
      return false;
    }
    const localCal=this.settings.calendars.find(c=>c.id===event.calendar);
    if(!password){
      const isCloudTarget=!!explicitTarget||!!localCal?.icloudHref;
      recordICloudNote('PUSH-SKIP',event.calendar,0,`missing-password isCloudTarget=${isCloudTarget}`,account);
      if(isCloudTarget&&!sharedMap)new Notice('Saved locally. Enter your iCloud app-specific password on this device in Settings → iCloud Calendar to sync to Apple Calendar.',9000);
      return false;
    }
    const map=sharedMap||pushMap(this.settings.extensions);if(shouldStayLocal(event)){return await this.deleteICloudCopy(event,sharedMap);}
    let cached=this.icloudCache();
    if(!cached.length){try{cached=await this.testICloud();}catch{/* use empty cache */}}
    let target=explicitTarget||targetICloudCalendar(event,localCal?.name||event.calendar,cached,selected,localCal?.icloudHref);
    if(!target&&localCal?.icloudHref){
      try{
        cached=await this.testICloud();
        target=targetICloudCalendar(event,localCal.name,cached,selected,localCal.icloudHref);
      }catch{/* fall back below */}
      if(!target){
        const calKey=iCloudCalendarKey(localCal.icloudHref);
        if(selected.some(href=>iCloudCalendarKey(href)===calKey)){
          target={href:resolveICloudUrl(localCal.icloudHref,this.liveICloudBase()),name:localCal.name,color:localCal.color};
        }
      }
    }
    if(!target){
      recordICloudNote('PUSH-SKIP',event.calendar,0,`no-target cal=${localCal?.name||event.calendar} icloudHref=${localCal?.icloudHref||'none'} cached=${cached.length} selected=${selected.length}`,account);
      return false;
    }
    const old=map[event.id];
    let href:string|undefined=old?.href;
    const rawIcs=href?this.icloudRawIcs.get(iCloudCalendarKey(href)):undefined;
    const targetKey=iCloudCalendarKey(target.href);
    const sameCalendar=!!href&&iCloudCalendarKey(href).startsWith(targetKey+'/');
    if(href&&!sameCalendar){await deleteICloudEvent(account,password,href,target.href);href=undefined;}
    else if(href){href=resolveICloudUrl(href,target.href);}
    let pushed:{href:string;rawIcs:string};
    try{pushed=await pushICloudEvent(account,password,target,event,href,rawIcs);}
    catch(error){
      if(error instanceof Error&&error.message.includes('rejected'))throw error;
      try{
        cached=await this.testICloud();
        const refreshedTarget=(explicitTarget?resolveFocusICloudCalendar(cached,explicitTarget.href):targetICloudCalendar(event,localCal?.name||event.calendar,cached,selected,localCal?.icloudHref))||target;
        const rebasedHref=href&&!/\b404\b/.test(error instanceof Error?error.message:String(error))?resolveICloudUrl(href,refreshedTarget.href):undefined;
        pushed=await pushICloudEvent(account,password,refreshedTarget,event,rebasedHref,rawIcs);
      }catch{
        if(href&&/\b404\b/.test(error instanceof Error?error.message:String(error)))pushed=await pushICloudEvent(account,password,target,event,undefined,rawIcs);
        else throw error;
      }
    }
    href=pushed.href;
    this.icloudRawIcs.set(iCloudCalendarKey(href),pushed.rawIcs);
    if(!event.icsUid&&event.path){
      event.icsUid=eventUid(event);
      try{await this.savePulledEvent(event);}catch{/* best-effort local UID persist */}
    }
    map[event.id]={href,updated:new Date().toISOString()};
    if(!sharedMap){
      const pending=pendingPushMap(this.settings.extensions);delete pending[event.id];
      this.settings.extensions=withPendingPushMap(withPushMap(this.settings.extensions,map),pending);
      await this.saveData(this.settings);
    }
    return true;
  }
  async focusSave(event:CalendarEvent):Promise<void> {this.suppressICloudPush=true;try{await this.store.save(event);}finally{this.suppressICloudPush=false;}}
  async focusRemove(event:CalendarEvent):Promise<void> {this.suppressICloudPush=true;try{await this.store.remove(event);}finally{this.suppressICloudPush=false;}}
  async resolveFocusCalendar():Promise<{calendar:string;icloudConnected:boolean;hasICloudFocusTarget:boolean}> {
    const account=this.settings.icloud,password=this.getICloudPassword(),connected=Boolean(account?.appleId&&password);
    if(connected&&account){
      let calendars=this.icloudCache();
      if(!calendars.length){try{calendars=await this.testICloud();}catch{/* offline: use linked local definitions if picked */}}
      const target=resolveFocusICloudCalendar(calendars,account.focusCalendarHref);
      if(target){
        const beforeCals=JSON.stringify(this.settings.calendars),beforeFocus=account.focusCalendarHref;
        if(account.focusCalendarHref===undefined)account.focusCalendarHref=target.href;
        const id=this.calendarIdForICloud(target.name,target.href,target.color);
        if(beforeCals!==JSON.stringify(this.settings.calendars)||beforeFocus!==account.focusCalendarHref)await this.saveData(this.settings);
        return {calendar:id,icloudConnected:true,hasICloudFocusTarget:true};
      }
      if(account.focusCalendarHref){
        const offlineKey=iCloudCalendarKey(account.focusCalendarHref);
        const linked=this.settings.calendars.find(c=>c.icloudHref&&iCloudCalendarKey(c.icloudHref)===offlineKey);
        if(linked)return {calendar:linked.id,icloudConnected:true,hasICloudFocusTarget:true};
      }
      return {calendar:await this.ensureNamedCalendar('Focus'),icloudConnected:true,hasICloudFocusTarget:false};
    }
    return {calendar:await this.ensureNamedCalendar('Focus'),icloudConnected:false,hasICloudFocusTarget:false};
  }
  async createFocusICloudCalendar():Promise<ICloudCalendar> {
    const account=this.settings.icloud,password=this.getICloudPassword();
    if(!account?.appleId||!password)throw new Error('Enter your Apple ID and app-specific password on this device first.');
    let calendars=this.icloudCache();
    if(!calendars.length)calendars=await this.testICloud();
    const existingFocus=calendars.find(cal=>cal.name.trim().toLowerCase()==='focus');
    if(existingFocus){
      account.focusCalendarHref=existingFocus.href;
      await this.saveData(this.settings);
      return existingFocus;
    }
    if(!calendars.length)throw new Error('No iCloud calendar home found. Press Test connection first.');
    const createdHref=await createICloudCalendar(account,password,calendars[0],'Focus');
    let refreshed=calendars;
    try{refreshed=await this.testICloud();}catch{/* keep fallback */}
    const createdKey=iCloudCalendarKey(createdHref);
    const created=refreshed.find(cal=>iCloudCalendarKey(cal.href)===createdKey||cal.name.trim().toLowerCase()==='focus')||{href:createdHref,name:'Focus'};
    account.focusCalendarHref=created.href;
    const selected=account.calendars||[];
    if(!selected.some(href=>iCloudCalendarKey(href)===iCloudCalendarKey(created.href))){
      account.calendars=[...selected,created.href];
    }
    this.calendarIdForICloud(created.name,created.href,created.color);
    await this.saveData(this.settings);
    this.refreshViews();
    return created;
  }
  async focusPush(event:CalendarEvent):Promise<void> {
    const run=this.icloudQueue.then(async()=>{
      const account=this.settings.icloud,password=this.getICloudPassword();if(!account?.appleId||!password)return;
      let calendars=this.icloudCache();
      if(!calendars.length)calendars=await this.testICloud();
      const target=resolveFocusICloudCalendar(calendars,account.focusCalendarHref);
      if(!target)return;
      await this.syncICloudEvent(event,undefined,target);
    });
    this.icloudQueue=run.then(()=>undefined,()=>undefined);return run;
  }
  async focusDelete(id:string):Promise<void> {const run=this.icloudQueue.then(async()=>{await this.deleteICloudCopy({id} as CalendarEvent);});this.icloudQueue=run.then(()=>undefined,()=>undefined);return run;}
  async ensureNamedCalendar(name:string):Promise<string> {const before=this.settings.calendars.length,id=this.calendarIdForICloud(name);if(this.settings.calendars.length!==before)await this.saveData(this.settings);return id;}
  private yieldToUi():Promise<void> {return new Promise(resolve=>window.setTimeout(resolve,0));}
  async syncICloudNow():Promise<void> {
    const account=this.settings.icloud,selected=account?.calendars||[],password=this.getICloudPassword();
    if(!account?.appleId||!password||!selected.length){this.refreshViews();return;}
    const run=this.icloudQueue.then(()=>this.pullICloud(true));
    this.icloudQueue=run.then(()=>undefined,()=>undefined);
    await run;
    this.refreshViews();
  }
  async pushAllICloud(onProgress?:(done:number,total:number)=>void):Promise<number> {
    if(this.icloudPushRunning)throw new Error('iCloud push is already running.');
    this.icloudPushRunning=true;
    const run=this.icloudQueue.then(async()=>{
      const events=(await this.store.list()).filter(event=>!event.readOnly&&!shouldStayLocal(event));
      const map=pushMap(this.settings.extensions);
      let count=0,dirty=false;
      try{
        for(const event of events){
          await this.yieldToUi();
          await this.syncICloudEvent(event,map);
          count++;dirty=true;
          onProgress?.(count,events.length);
          if(count%20===0){this.settings.extensions=withPushMap(this.settings.extensions,map);await this.saveData(this.settings);dirty=false;}
        }
      }finally{
        if(dirty){this.settings.extensions=withPushMap(this.settings.extensions,map);await this.saveData(this.settings);}
      }
      return count;
    });
    this.icloudQueue=run.then(()=>undefined,()=>undefined);
    try{return await run;}finally{this.icloudPushRunning=false;}
  }
  async setICloudCalendarEnabled(cal:ICloudCalendar,enabled:boolean):Promise<void> {
    const acc=this.settings.icloud||(this.settings.icloud={}),current=acc.calendars||[],calKey=iCloudCalendarKey(cal.href);
    if(enabled){
      acc.calendars=[...current.filter(href=>iCloudCalendarKey(href)!==calKey),cal.href];
      const id=this.calendarIdForICloud(cal.name,cal.href,cal.color);
      try{await this.store.ensureFolder(this.store.calendarFolder(id));}catch{/* folder will be ensured on save */}
      await this.saveData(this.settings);
      this.refreshViews();
      this.queueICloudPull();
    }else{
      acc.calendars=current.filter(href=>iCloudCalendarKey(href)!==calKey);
      // Keep match.icloudHref intact so an untoggled iCloud calendar never turns into a Local calendar;
      // the sidebar and calendar views hide disabled iCloud calendars until toggled back on.
      await this.saveData(this.settings);
      this.refreshViews();
    }
  }
  private queueICloudPull():void {this.icloudQueue=this.icloudQueue.then(()=>this.pullICloud()).catch(error=>{new Notice('iCloud pull: '+(error instanceof Error?error.message:String(error)),9000);});}
  private async savePulledEvent(event:CalendarEvent):Promise<void> {this.suppressICloudPush=true;try{await this.store.save(event);}finally{this.suppressICloudPush=false;}}
  private async removePulledEvent(event:CalendarEvent):Promise<void> {this.suppressICloudPush=true;try{await this.store.remove(event);}finally{this.suppressICloudPush=false;}}
  private async localEventTime(event:CalendarEvent):Promise<number> {const file=event.path?this.app.vault.getAbstractFileByPath(event.path):null;return file instanceof TFile?file.stat.mtime:Date.now();}
  private calendarIdForICloud(name:string,href?:string,appleColor?:string):string {
    const mappedColor=appleColor?mapAppleColorToSunrise(appleColor):undefined,cleanName=name.trim()||name;
    const hrefKey=iCloudCalendarKey(href);
    if(hrefKey){
      const byHref=this.settings.calendars.find(calendar=>calendar.icloudHref&&iCloudCalendarKey(calendar.icloudHref)===hrefKey);
      if(byHref){
        byHref.icloudHref=href;
        if(cleanName&&byHref.name!==cleanName)byHref.name=cleanName;
        if(mappedColor&&byHref.color!==mappedColor)byHref.color=mappedColor;
        return byHref.id;
      }
    }
    const slug=cleanName.toLocaleLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'icloud';
    const existing=this.settings.calendars.find(calendar=>
      calendar.name.trim().toLocaleLowerCase()===cleanName.toLocaleLowerCase()
      ||(!calendar.icloudHref&&(calendar.id===slug||calendar.name.trim().toLocaleLowerCase()===slug))
    );
    if(existing){
      if(href)existing.icloudHref=href;
      if(cleanName&&existing.name!==cleanName)existing.name=cleanName;
      if(mappedColor&&existing.color!==mappedColor)existing.color=mappedColor;
      return existing.id;
    }
    let id=slug,suffix=2;const base=id;while(this.settings.calendars.some(calendar=>calendar.id===id))id=base+'-'+suffix++;
    this.settings.calendars.push({id,name:cleanName,folder:calendarFolderName(cleanName),color:mappedColor||'notion-blue',icloudHref:href});return id;
  }
  private async archiveRemovedICloudCalendar(href:string,map:Record<string,{href:string;updated:string}>,events:CalendarEvent[]):Promise<boolean> {
    const account=this.settings.icloud,hrefKey=iCloudCalendarKey(href);
    if(account?.calendars)account.calendars=account.calendars.filter(item=>iCloudCalendarKey(item)!==hrefKey);
    if(account?.focusCalendarHref&&iCloudCalendarKey(account.focusCalendarHref)===hrefKey)account.focusCalendarHref='';
    for(const [id,entry] of Object.entries(map))if(iCloudCalendarKey(entry.href).startsWith(hrefKey))delete map[id];
    const cal=this.settings.calendars.find(item=>item.icloudHref&&iCloudCalendarKey(item.icloudHref)===hrefKey);
    if(!cal)return false;
    const today=new Date().toISOString().slice(0,10);
    const backupDir=normalizePath(`${this.settings.folder}/Backup/Removed iCloud/${calendarFolderName(cal.name)}-${today}`);
    const folderPrefix=this.store.calendarFolder(cal.id)+'/';
    const toMove=new Map<string,TFile>();
    for(const event of events){
      if(event.calendar!==cal.id||!event.path)continue;
      const file=this.app.vault.getAbstractFileByPath(event.path);
      if(file instanceof TFile)toMove.set(file.path,file);
    }
    for(const file of this.app.vault.getMarkdownFiles()){
      if(file.path.startsWith(folderPrefix))toMove.set(file.path,file);
    }
    let moved=0;
    if(toMove.size){
      await this.store.ensureFolder(backupDir);
      for(const file of toMove.values()){
        let target=normalizePath(`${backupDir}/${file.name}`),n=2;
        while(await this.app.vault.adapter.exists(target)){
          target=normalizePath(`${backupDir}/${file.basename}-${n++}.${file.extension}`);
        }
        try{await renameWithLinks(this.app,file,target);moved++;}catch{/* keep file in place if move fails */}
      }
    }
    this.settings.calendars=this.settings.calendars.filter(item=>item.id!==cal.id);
    if(!this.settings.calendars.length)this.settings.calendars=[{...CALENDARS[0]}];
    new Notice(`iCloud calendar "${cal.name}" was removed on Apple.${moved?` Moved ${moved} note${moved===1?'':'s'} to ${backupDir}.`:''}`,9000);
    return true;
  }
  private async pullICloud(refreshList=true):Promise<void> {
    const account=this.settings.icloud,selected=account?.calendars||[],password=this.getICloudPassword();if(!account?.appleId||!password||!selected.length)return;
    let discovered=this.icloudCache(),refreshed=false;
    if(refreshList||!discovered.length){
      try{discovered=await this.testICloud();refreshed=true;}
      catch(error){if(!discovered.length)throw error;}
    }
    const twoWay=isICloudTwoWayEnabled(account);
    const addedLog:string[]=[],updatedLog:string[]=[],deletedLog:string[]=[],pushedLog:string[]=[];
    const rawEvents=await this.store.list(),map=pushMap(this.settings.extensions),pending=pendingPushMap(this.settings.extensions),beforeCalendars=JSON.stringify(this.settings.calendars),beforeMap=JSON.stringify(map),beforePending=JSON.stringify(pending),seenHrefs=new Set<string>(),seenUids=new Set<string>(),syncTime=new Date().toISOString(),focusDeletes=new Set((Array.isArray(this.settings.extensions?.focusPendingOps)?this.settings.extensions.focusPendingOps:[]).filter(item=>item&&typeof item==='object'&&(item as {kind?:string}).kind==='delete').map(item=>String((item as {id?:string}).id||'')));let changed=false;
    const {unique:events,duplicates}=dedupeEventsByUid(rawEvents,new Set(Object.keys(map)));
    // Flush any durable pending local pushes before pulling (only when two-way sync is enabled).
    if(twoWay){
      for(const [id,entry] of Object.entries({...pending})){
        try{
          if(entry.op==='delete'){
            if(await this.deleteICloudCopy({id} as CalendarEvent,map))delete pending[id];
          }else{
            const local=events.find(e=>e.id===id);
            if(!local){delete pending[id];continue;}
            if(await this.syncICloudEvent(local,map)){delete pending[id];pushedLog.push(local.title||local.id);}
          }
        }catch(error){
          recordICloudNote('PENDING-RETRY-FAIL',id,0,error instanceof Error?error.message:String(error),account);
        }
      }
    }
    const byUid=new Map<string,CalendarEvent>();for(const event of events)byUid.set(normalizedEventUid(event),event);
    const bySig=new Map<string,CalendarEvent>();for(const event of events)if(!event.icsUid)bySig.set(eventContentSignature(event),event);
    this.suppressVaultRefresh=true;
    try{
    for(const dup of duplicates){try{await this.removePulledEvent(dup);delete map[dup.id];changed=true;}catch{/* ignore */}}
    if(refreshed&&discovered.length){
      const byKey=new Map(discovered.map(item=>[iCloudCalendarKey(item.href),item]));
      const nextSelected:string[]=[];
      for(const href of [...(account.calendars||[])]){
        const key=iCloudCalendarKey(href),live=byKey.get(key);
        if(live){
          if(!nextSelected.includes(live.href))nextSelected.push(live.href);
          continue;
        }
        // Only treat a calendar as deleted on Apple after a direct 404 probe confirms it is truly gone.
        let confirmedDeleted=false;
        try{await probeICloudCalendar(account,password,{href:resolveICloudUrl(href,discovered[0]?.href||account.homeUrl),name:''});}
        catch(error){confirmedDeleted=/\b404\b/.test(error instanceof Error?error.message:String(error));}
        if(confirmedDeleted){
          if(await this.archiveRemovedICloudCalendar(href,map,events))changed=true;
        }else if(!nextSelected.includes(href)){
          nextSelected.push(href);
        }
      }
      account.calendars=nextSelected;
    }
    const activeKeys=new Set((account.calendars||[]).map(iCloudCalendarKey).filter(Boolean));
    const enabled=discovered.filter(calendar=>activeKeys.has(iCloudCalendarKey(calendar.href)));
    const syncedKeys=new Set<string>();
    for(const calendar of enabled){
      let targetCal=calendar,items:Awaited<ReturnType<typeof fetchICloudEvents>>|undefined;
      try{
        items=await fetchICloudEvents(account,password,targetCal);
      }catch(error){
        const is404=/\b404\b/.test(error instanceof Error?error.message:String(error));
        if(!is404)throw error;
        if(!refreshed){
          discovered=await this.testICloud();refreshed=true;
        }
        const calKey=iCloudCalendarKey(calendar.href);
        const replacement=discovered.find(item=>iCloudCalendarKey(item.href)===calKey);
        if(replacement&&replacement.href!==calendar.href){
          account.calendars=[...new Set((account.calendars||[]).map(href=>iCloudCalendarKey(href)===calKey?replacement.href:href))];
          const linked=this.settings.calendars.find(c=>c.icloudHref&&iCloudCalendarKey(c.icloudHref)===calKey);
          if(linked){linked.icloudHref=replacement.href;linked.name=replacement.name;if(replacement.color)linked.color=mapAppleColorToSunrise(replacement.color);}
          targetCal=replacement;
          items=await fetchICloudEvents(account,password,targetCal);
        }else if(!replacement){
          if(await this.archiveRemovedICloudCalendar(calendar.href,map,events))changed=true;
          continue;
        }else{
          throw error;
        }
      }
      syncedKeys.add(iCloudCalendarKey(targetCal.href));
      const calId=this.calendarIdForICloud(targetCal.name,targetCal.href,targetCal.color);
      const dupRe=new RegExp(`^${calId.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}-\\d+$`);
      this.settings.calendars=this.settings.calendars.filter(c=>c.icloudHref||c.name!==c.id||!dupRe.test(c.id)||events.some(e=>e.calendar===c.id));
      try{await this.store.ensureFolder(this.store.calendarFolder(calId));}catch{/* folder will be ensured on save */}
      for(const item of items){
        await this.yieldToUi();
        const itemKey=iCloudCalendarKey(item.href);
        seenHrefs.add(itemKey);
        if(item.rawIcs)this.icloudRawIcs.set(itemKey,item.rawIcs);
        const remote=item.events[0];if(!remote)continue;
        const uid=normalizedEventUid(remote);
        seenUids.add(uid);
        const existingEntry=Object.entries(map).find(([,entry])=>iCloudCalendarKey(entry.href)===itemKey),sigKey=eventContentSignature({...remote,calendar:calId}),local=byUid.get(uid)||events.find(event=>event.id===existingEntry?.[0])||bySig.get(sigKey);
        if(existingEntry&&focusDeletes.has(existingEntry[0]))continue;
        if(!local){
          remote.id=crypto.randomUUID();remote.calendar=calId;
          await this.savePulledEvent(remote);events.push(remote);byUid.set(uid,remote);map[remote.id]={href:item.href,updated:syncTime};addedLog.push(remote.title||remote.id);changed=true;continue;
        }
        bySig.delete(sigKey);
        byUid.set(uid,local);
        if(pending[local.id]?.op==='upsert')continue;
        remote.id=local.id;remote.path=local.path;remote.source=local.source;remote.calendar=calId;
        for(const key of ['list','starred','archived','created','order','taskDone'] as const)Object.assign(remote,{[key]:local[key]});
        const entry=map[local.id];if(entry)entry.href=item.href;else map[local.id]={href:item.href,updated:syncTime};
        if(iCloudEventHash(remote)===iCloudEventHash(local)&&local.calendar===calId)continue;
        await this.savePulledEvent(remote);map[local.id]={href:item.href,updated:syncTime};Object.assign(local,remote);updatedLog.push(remote.title||remote.id);changed=true;
      }
    }
    // Push any local Sunrise-created events on enabled iCloud calendars that have never reached Apple yet (two-way mode only).
    if(twoWay){
      for(const local of events){
        if(map[local.id]||local.readOnly||shouldStayLocal(local))continue;
        if(seenUids.has(normalizedEventUid(local)))continue;
        if(local.icsUid&&!local.icsUid.toLowerCase().endsWith('@sunrise.local'))continue;
        const localCal=this.settings.calendars.find(c=>c.id===local.calendar);
        if(!localCal?.icloudHref||!syncedKeys.has(iCloudCalendarKey(localCal.icloudHref)))continue;
        try{
          if(await this.syncICloudEvent(local,map)){delete pending[local.id];pushedLog.push(local.title||local.id);}
        }catch(error){
          recordICloudNote('ORPHAN-PUSH-FAIL',local.id,0,error instanceof Error?error.message:String(error),account);
        }
      }
    }
    const liveBase=discovered[0]?.href||this.liveICloudBase();
    for(const [id,entry] of Object.entries(map)){
      const local=events.find(event=>event.id===id);
      if(!local){
        const entryKey=iCloudCalendarKey(entry.href);
        if(!seenHrefs.has(entryKey)&&Array.from(syncedKeys).some(key=>entryKey.startsWith(key+'/')))delete map[id];
        continue;
      }
      if(!shouldProbeMissingLocalEvent({entryHref:entry.href,entryUpdated:entry.updated,local,seenHrefs,seenUids,syncedKeys,pending}))continue;
      // Only remove a local event after a direct 404/410 probe confirms Apple truly deleted it.
      const status=await probeICloudEventExists(account,password,entry.href,liveBase);
      if(status==='deleted'){
        await this.removePulledEvent(local);delete map[id];deletedLog.push(local.title||local.id);changed=true;
      }
    }
    }finally{this.suppressVaultRefresh=false;}
    const calendarsChanged=beforeCalendars!==JSON.stringify(this.settings.calendars);
    const hasLogDelta=addedLog.length||updatedLog.length||deletedLog.length||pushedLog.length;
    if(calendarsChanged||beforeMap!==JSON.stringify(map)||beforePending!==JSON.stringify(pending)||hasLogDelta||!syncLogEntries(this.settings.extensions).length){
      let nextExt=withPendingPushMap(withPushMap(this.settings.extensions,map),pending);
      if(hasLogDelta||!syncLogEntries(this.settings.extensions).length){
        nextExt=appendSyncLog(nextExt,{time:syncTime,added:addedLog,updated:updatedLog,deleted:deletedLog,pushed:pushedLog});
      }
      this.settings.extensions=nextExt;
      await this.saveData(this.settings);
    }
    if(changed||calendarsChanged)this.refreshViews();
  }
  refreshViews(): void { this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach(leaf=>{if(leaf.view instanceof CalendarView) void leaf.view.reload();}); }
  async saveSettings(): Promise<void> { if(this.store&&this.store.folder!==this.settings.folder)this.search?.reset(); this.store.folder=this.settings.folder; await this.saveData(this.settings); this.refreshViews(); }
  async discoverCalendars(events:CalendarEvent[]):Promise<void> {
    let changed=false;for(const event of events)if(!taskTitle(event.title).task&&!this.settings.calendars.some(c=>c.id===event.calendar)){
      const folder=this.uniqueCalendarFolder(event.calendar);this.settings.calendars.push({id:event.calendar,name:event.calendar,color:'blue',folder});changed=true;
    }else if(taskTitle(event.title).task&&event.list&&!this.settings.taskLists.some(list=>list.id===event.list)){
      const folder=this.uniqueTaskFolder(event.list);this.settings.taskLists.push({id:event.list,name:event.list,folder});changed=true;
    }if(changed)await this.saveData(this.settings);
  }
  uniqueTaskFolder(name:string,exceptId?:string):string {const base=calendarFolderName(name);let folder=base,index=2;while(this.settings.taskLists.some(list=>list.id!==exceptId&&list.folder.toLocaleLowerCase()===folder.toLocaleLowerCase())||this.settings.calendars.some(c=>c.folder.toLocaleLowerCase()===folder.toLocaleLowerCase()))folder=base+' '+index++;return folder;}
  uniqueCalendarFolder(name:string,exceptId?:string):string {
    const base=calendarFolderName(name);let folder=base,index=2;
    while(this.settings.calendars.some(c=>c.id!==exceptId&&c.folder.toLocaleLowerCase()===folder.toLocaleLowerCase()))folder=base+' '+index++;
    return folder;
  }
}
class SunriseSettingsTab extends PluginSettingTab {
  constructor(private plugin: CalendarPlugin) { super(plugin.app,plugin); }
  hide():void {this.containerEl.removeClass('sunrise-native-fields','sunrise-settings','rise-mouse-hover');}
  display(): void {
    const {containerEl}=this;applyFontChoice(this.plugin.settings.font||'inter',containerEl.ownerDocument); containerEl.addClass('sunrise-native-fields','sunrise-settings');containerEl.empty(); containerEl.createEl('h2',{text:`Sunrise ${this.plugin.manifest.version}`});
    containerEl.createEl('p',{cls:'sunrise-settings-lead',text:'A quieter place for your time. All events stay as Markdown in this vault.'});

    new Setting(containerEl).setName('General & startup').setHeading();
    new Setting(containerEl).setName('Sunrise folder').setDesc('New files use Events/<calendar> and Notes inside this folder. Checkbox tasks are events inside the same calendar folders. Changing this setting does not move existing files.').addText(text=>text.setValue(this.plugin.settings.folder).onChange(async value=>{
      const folder=normalizePath(value.trim()); if(!folder||folder==='.'||folder.split('/').some(p=>p==='..'||p.startsWith('.'))) return;
      this.plugin.settings.folder=folder; await this.plugin.saveSettings();
    }));
    new Setting(containerEl).setName('Open Sunrise when Obsidian starts').setDesc('Automatically open Sunrise when Obsidian launches (phone and desktop).').addToggle(toggle=>toggle.setValue(!!this.plugin.settings.openOnStartup).onChange(async value=>{this.plugin.settings.openOnStartup=value;await this.plugin.saveSettings();}));
    new Setting(containerEl).setName('Mobile default view').setDesc('Which view opens first when launching Sunrise on phone.').addDropdown(drop=>drop.addOptions({calendar:'Calendar',tasks:'Tasks',notes:'Notes'}).setValue(this.plugin.settings.mobileDefaultView||'calendar').onChange(async value=>{if(value==='calendar'||value==='tasks'||value==='notes'){this.plugin.settings.mobileDefaultView=value;await this.plugin.saveSettings();}}));

    new Setting(containerEl).setName('Appearance').setHeading();
    new Setting(containerEl).setName('Theme').addDropdown(drop=>drop.addOptions({system:'Match Obsidian',light:'Light',dark:'Dark'}).setValue(this.plugin.settings.theme).onChange(async value=>{this.plugin.settings.theme=value as CalendarSettings['theme'];await this.plugin.saveSettings();}));
    new Setting(containerEl).setName('Interface font').setDesc('Bundled for offline use. Chinese text still falls back to the system font.').addDropdown(drop=>{for(const [value,font] of Object.entries(FONT_CHOICES))drop.addOption(value,font.label);drop.setValue(this.plugin.settings.font||'inter').onChange(async value=>{if(!validFont(value))return;this.plugin.settings.font=value;applyFontChoice(value);applyFontChoice(value,containerEl.ownerDocument);await this.plugin.saveSettings();});});
    new Setting(containerEl).setName('Note text size').setDesc('Display size for Sunrise Notes without changing Markdown files.').addDropdown(drop=>drop.addOption('small','Small (12px)').addOption('large','Large (16px)').setValue(this.plugin.settings.extensions?.noteFontSize==='large'?'large':'small').onChange(async value=>{this.plugin.settings.extensions={...this.plugin.settings.extensions,noteFontSize:value==='large'?'large':'small'};await this.plugin.saveSettings();}));

    new Setting(containerEl).setName('Calendar & reminders').setHeading();
    new Setting(containerEl).setName('Start week on Monday').addToggle(toggle=>toggle.setValue(this.plugin.settings.monday).onChange(async value=>{this.plugin.settings.monday=value;await this.plugin.saveSettings();}));
    new Setting(containerEl).setName('24-hour time').addToggle(toggle=>toggle.setValue(this.plugin.settings.hour24).onChange(async value=>{this.plugin.settings.hour24=value;await this.plugin.saveSettings();}));
    new Setting(containerEl).setName('Second time zone').setDesc('Show a second IANA time-zone column beside the time ruler in 1 Day, 3 Days and Week. Events stay in device-local time.').addToggle(toggle=>toggle.setValue(!!this.plugin.settings.secondTimezone).onChange(async value=>{
      if(value)this.plugin.settings.secondTimezone=this.plugin.settings.secondTimezone||deviceTimezone();else delete this.plugin.settings.secondTimezone;
      await this.plugin.saveSettings();this.display();
    })).addText(text=>{text.setPlaceholder('Europe/London').setValue(this.plugin.settings.secondTimezone||'');text.inputEl.disabled=!this.plugin.settings.secondTimezone;text.onChange(async value=>{
      const zone=value.trim();if(!validTimezone(zone))return;this.plugin.settings.secondTimezone=zone;await this.plugin.saveSettings();
    });});
    new Setting(containerEl).setName('All-day reminder time').setDesc('Default for new reminder markers, in the time zone below. Sunrise writes metadata; an external agent sends reminders.').addText(text=>{text.inputEl.type='time';text.setValue(this.plugin.settings.reminderTime||'09:00').onChange(async value=>{if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return;this.plugin.settings.reminderTime=value;await this.plugin.saveSettings();});});
    new Setting(containerEl).setName('Reminder time zone').setDesc('IANA name. Each enabled item keeps its own zone and all-day time when moved between devices.').addText(text=>text.setPlaceholder(deviceTimezone()).setValue(this.plugin.settings.reminderTimezone||deviceTimezone()).onChange(async value=>{if(!validTimezone(value.trim()))return;this.plugin.settings.reminderTimezone=value.trim();await this.plugin.saveSettings();}));
    new Setting(containerEl).setName('Calendars and folders').setDesc('Add, rename, recolor or remove calendars. Existing notes are never deleted.').addButton(b=>b.setButtonText('Manage calendars').onClick(()=>new CalendarManagerModal(this.plugin).open()));

    this.plugin.renderAdditionalSettings(containerEl);

    new Setting(containerEl).setName('iCloud Calendar').setHeading();
    containerEl.createEl('p',{cls:'sunrise-settings-lead',text:'Uses CalDAV with an Apple app-specific password. The password is pasted once per device and kept in Obsidian secret storage when available, otherwise device-local storage; it is never written to synced vault data.'});
    const getAccount=():ICloudAccount=>this.plugin.settings.icloud||(this.plugin.settings.icloud={});
    let appleInput:HTMLInputElement|undefined;
    new Setting(containerEl).setName('Apple ID').setDesc('Shown in full so connection issues are never hidden by masking.').addText(text=>{
      appleInput=text.inputEl;
      text.setPlaceholder('name@example.com').setValue(this.plugin.settings.icloud?.appleId||'');
      text.onChange(async value=>{
        const clean=value.trim(),acc=getAccount(),changed=(acc.appleId||'')!==clean;
        if(!clean)delete acc.appleId;else acc.appleId=clean;
        if(changed)delete acc.homeUrl;
        await this.plugin.saveData(this.plugin.settings);
      });
    });
    let passwordInput:HTMLInputElement|undefined,passwordButton:ButtonComponent|undefined;
    new Setting(containerEl).setClass('sunrise-icloud-password').setName('App-specific password').setDesc('Paste once on this device. After saving it only shows *** and cannot be revealed; replacing it means pasting a new one.').addText(text=>{
      text.inputEl.type='password';passwordInput=text.inputEl;const set=this.plugin.getICloudPassword()!=='';text.setPlaceholder(set?'***':'Paste once on this device');text.setValue(set?'***':'');
      text.inputEl.addEventListener('focus',()=>{if(text.inputEl.value==='***')text.inputEl.select();});
    }).addButton(button=>{passwordButton=button;button.setButtonText(this.plugin.getICloudPassword()?'Replace password':'Save password').onClick(()=>{
      const value=passwordInput?.value.trim()||'';if(!value||value==='***'){new Notice(this.plugin.getICloudPassword()?'Paste a new app-specific password to replace it.':'Paste the app-specific password first.');return;}
      this.plugin.setICloudPassword(value);if(passwordInput)passwordInput.value='***';button.setButtonText('Replace password');new Notice('App-specific password saved on this device.');renderICloud();
    });});
    new Setting(containerEl).setName('Two-way sync (push edits to Apple)').setDesc('Off by default: pull-only from Apple Calendar. Turn on to push Sunrise event creations, edits and deletions to Apple.').addToggle(toggle=>toggle.setValue(isICloudTwoWayEnabled(this.plugin.settings.icloud)).onChange(async value=>{
      const acc=getAccount();acc.twoWay=value;await this.plugin.saveData(this.plugin.settings);renderICloud();
    }));
    const revoke=containerEl.createEl('p',{cls:'sunrise-icloud-revoke'});revoke.createEl('a',{text:'Revoke this password at account.apple.com',href:'https://account.apple.com'});
    const icloudBox=containerEl.createDiv();
    const renderICloud=()=>{
      icloudBox.empty();const calendars=this.plugin.icloudCache(),selected=this.plugin.settings.icloud?.calendars||[],twoWay=isICloudTwoWayEnabled(this.plugin.settings.icloud);
      new Setting(icloudBox).setClass('sunrise-icloud-connection').setName('Connection').setDesc(calendars.length?`${calendars.length} iCloud calendars found.`:'Test the connection, then choose calendars.').addButton(b=>b.setButtonText('Test connection').onClick(async()=>{
        b.setDisabled(true);b.setButtonText('Testing…');
        try{
          const typedApple=appleInput?.value.trim()||'';
          if(typedApple){const acc=getAccount();if(acc.appleId!==typedApple){acc.appleId=typedApple;delete acc.homeUrl;await this.plugin.saveData(this.plugin.settings);}}
          const pendingPassword=passwordInput?.value.trim()||'';
          if(pendingPassword&&pendingPassword!=='***'){this.plugin.setICloudPassword(pendingPassword);if(passwordInput)passwordInput.value='***';passwordButton?.setButtonText('Replace password');}
          await this.plugin.testICloud();
          new Notice('iCloud connection works.');
          renderICloud();
        }catch(error){
          new Notice(error instanceof Error?error.message:String(error),10000);
        }finally{
          b.setDisabled(false);b.setButtonText('Test connection');
        }
      })).addButton(b=>b.setButtonText('Push all now').setDisabled(!selected.length||!twoWay).onClick(()=>{b.setDisabled(true);b.setButtonText('Pushing…');void this.plugin.pushAllICloud((done,total)=>b.setButtonText(`Pushing ${done}/${total}…`)).then(count=>new Notice(`Pushed ${count} dated items toward iCloud.`)).catch(error=>new Notice(error instanceof Error?error.message:String(error),10000)).finally(()=>{b.setDisabled(false);b.setButtonText('Push all now');});})).addButton(b=>b.setButtonText('Clear all').setWarning().setClass('sunrise-destructive').onClick(async()=>{
        b.setDisabled(true);
        try{
          await this.plugin.clearAllICloud();
          new Notice('Cleared all iCloud account, password, and calendar data.');
          this.display();
        }finally{b.setDisabled(false);}
      })).addButton(b=>b.setButtonText('Copy diagnostics').onClick(()=>{
        const rows=iCloudDiagnostics().map(item=>`### ${item.method} ${item.url}\nStatus: ${item.status}\n${item.response}`).join('\n\n');
        void navigator.clipboard.writeText(rows||'No iCloud responses recorded yet. Press Test connection first.').then(()=>new Notice('iCloud diagnostics copied. Passwords and Apple ID are stripped.')).catch(()=>new Notice('Could not copy diagnostics.'));
      }));
      const selectedKeys=new Set(selected.map(iCloudCalendarKey).filter(Boolean));
      for(const cal of calendars)new Setting(icloudBox).setName(cal.name).addToggle(toggle=>toggle.setValue(selectedKeys.has(iCloudCalendarKey(cal.href))).onChange(async value=>{await this.plugin.setICloudCalendarEnabled(cal,value);renderICloud();}));
      const focusCandidates=new Map<string,ICloudCalendar>();
      for(const cal of calendars){const k=iCloudCalendarKey(cal.href);if(k)focusCandidates.set(k,cal);}
      for(const cal of this.plugin.settings.calendars){if(!cal.icloudHref)continue;const k=iCloudCalendarKey(cal.icloudHref);if(k&&!focusCandidates.has(k))focusCandidates.set(k,{href:cal.icloudHref,name:cal.name});}
      if(focusCandidates.size){
        const allCloud=Array.from(focusCandidates.values());
        const resolvedFocus=resolveFocusICloudCalendar(allCloud,this.plugin.settings.icloud?.focusCalendarHref);
        const currentFocusKey=resolvedFocus?iCloudCalendarKey(resolvedFocus.href):'';
        const hasAppleFocus=allCloud.some(cal=>cal.name.trim().toLowerCase()==='focus');
        const focusSetting=new Setting(icloudBox).setName('Focus calendar').setDesc('Apple iCloud calendar used for Focus timer iPhone alerts. If none is chosen, Focus runs locally only.').addDropdown(drop=>{
          drop.addOption('','None (local only)');
          for(const [key,cal] of focusCandidates)drop.addOption(key,cal.name);
          drop.setValue(currentFocusKey);
          drop.onChange(async key=>{
            const acc=getAccount();
            const picked=key?focusCandidates.get(key):undefined;
            acc.focusCalendarHref=picked?picked.href:'';
            await this.plugin.saveData(this.plugin.settings);
          });
        });
        if(!hasAppleFocus){
          focusSetting.addButton(b=>b.setButtonText('Create Focus in iCloud').onClick(async()=>{
            b.setDisabled(true);b.setButtonText('Creating…');
            try{
              const created=await this.plugin.createFocusICloudCalendar();
              new Notice(`Created "${created.name}" in iCloud and selected it for Focus.`);
              renderICloud();
            }catch(error){
              new Notice(error instanceof Error?error.message:String(error),10000);
            }finally{
              b.setDisabled(false);b.setButtonText('Create Focus in iCloud');
            }
          }));
        }
      }
      const logs=syncLogEntries(this.plugin.settings.extensions);
      const logSetting=new Setting(icloudBox).setName('Sync log').setDesc(logs.length?`Recent ${logs.length} sync runs (added, updated, pushed, trashed).`:'No sync runs recorded yet.');
      logSetting.addButton(b=>b.setButtonText('Copy log').setDisabled(!logs.length).onClick(()=>{
        const text=logs.map(formatSyncLogEntry).join('\n');
        void navigator.clipboard.writeText(text).then(()=>new Notice('Sync log copied.')).catch(()=>new Notice('Could not copy sync log.'));
      }));
      if(logs.length){
        const pre=icloudBox.createEl('pre',{cls:'sunrise-sync-log'});
        pre.textContent=logs.slice(0,10).map(formatSyncLogEntry).join('\n');
      }
    };renderICloud();
    new Setting(containerEl).setName('Import & export').setHeading();
    new Setting(containerEl).setName('ICS import / export').setDesc('Move supported events to and from Google Calendar without connecting an account.').addButton(b=>b.setButtonText('Import / export').onClick(()=>new IcsModal(this.plugin).open()));
    containerEl.createEl('p',{cls:'sunrise-settings-lead',text:'Tip: start a title with [ ] followed by a space. It instantly becomes a clickable task.'});
  }
}
