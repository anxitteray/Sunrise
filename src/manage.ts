import { Modal, Notice, Setting } from 'obsidian';
import type SunrisePlugin from './calendar-plugin';
import { CALENDAR_COLORS, CALENDAR_COLOR_NAMES, CalendarDefinition } from './model';
import { renameWithLinks } from './file-operations';
import { ICloudCalendar, iCloudCalendarKey, mapAppleColorToSunrise } from './icloud';

export class CalendarManagerModal extends Modal {
  private busy=false;
  constructor(private plugin:SunrisePlugin){super(plugin.app);}
  onOpen():void{this.styleModal(this);this.draw();}
  private styleModal(modal:Modal):void {modal.modalEl.addClass('sunrise-calendar-modal','rise-theme-'+this.plugin.settings.theme);}
  private colorPicker(parent:HTMLElement,value:string,name:string,onChange:(color:string)=>void):void {
    const picker=parent.createEl('details',{cls:'sunrise-color-picker'});
    const summary=picker.createEl('summary');const swatch=summary.createSpan({cls:'sunrise-color-swatch rise-'+value,attr:{'aria-hidden':'true'}});const label=summary.createSpan({text:CALENDAR_COLOR_NAMES[value]||value});
    const options=picker.createDiv({cls:'sunrise-color-options',attr:{'aria-label':'Calendar colors'}});
    const update=(color:string)=>{swatch.className='sunrise-color-swatch rise-'+color;label.setText(CALENDAR_COLOR_NAMES[color]||color);summary.setAttribute('aria-label',`Color for ${name}: ${label.textContent}`);};update(value);
    for(const color of CALENDAR_COLORS){const option=options.createEl('button',{cls:'sunrise-color-option',attr:{type:'button','aria-pressed':String(color===value),'data-color':color}});option.createSpan({cls:'sunrise-color-swatch rise-'+color,attr:{'aria-hidden':'true'}});option.createSpan({text:CALENDAR_COLOR_NAMES[color]});option.addEventListener('click',()=>{onChange(color);update(color);for(const item of Array.from(options.querySelectorAll('button')))item.setAttribute('aria-pressed',String(item===option));picker.open=false;summary.focus();});}
  }
  private editRow(parent:HTMLElement,name:string,onName:(name:string)=>void,save:()=>void,remove?:()=>void,locked=false):HTMLElement {
    const row=parent.createDiv({cls:'sunrise-calendar-edit'+(locked?' is-locked':'')});
    const input=row.createEl('input',{cls:'sunrise-calendar-name',value:name,attr:{type:'text',placeholder:'Calendar name','aria-label':locked?'iCloud calendar name (read-only): '+name:(name?'Calendar name: '+name:'New calendar name')}});
    if(locked){input.readOnly=true;input.disabled=true;input.title='Managed by Apple iCloud. Rename in Apple Calendar.';}
    else{input.addEventListener('input',()=>onName(input.value));input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();save();}});}
    const add=row.createEl('button',{text:locked?'Save color':(remove?'Save':'Add'),cls:remove||locked?'':'mod-cta',attr:{type:'button','aria-label':locked?'Save color for '+name:(remove?'Save '+name:'Add calendar')}});add.addEventListener('click',save);
    if(remove&&!locked){const button=row.createEl('button',{text:'Remove…',attr:{type:'button','aria-label':'Remove '+name}});button.disabled=this.plugin.settings.calendars.length<2;button.addEventListener('click',remove);}return row;
  }
  private draw():void {
    this.titleEl.setText('Your calendars');const el=this.contentEl;const scroll=el.scrollTop;el.empty();
    el.createEl('p',{text:'Notes stay in Sunrise’s calendar folders. Removing a local calendar moves its events, never deletes them.'});
    el.createEl('p',{cls:'sunrise-palette-version',text:`${CALENDAR_COLORS.length} named colors · Sunrise ${this.plugin.manifest.version}`});
    const selectedKeys=new Set((this.plugin.settings.icloud?.calendars||[]).map(iCloudCalendarKey).filter(Boolean));
    const cachedCloud=this.plugin.icloudCache();
    const cloudByKey=new Map<string,ICloudCalendar>();
    for(const item of cachedCloud){const k=iCloudCalendarKey(item.href);if(k)cloudByKey.set(k,item);}
    for(const cal of this.plugin.settings.calendars){
      if(!cal.icloudHref)continue;
      const k=iCloudCalendarKey(cal.icloudHref);
      if(k&&!cloudByKey.has(k))cloudByKey.set(k,{href:cal.icloudHref,name:cal.name});
    }
    const cloudNames=new Set(Array.from(cloudByKey.values()).filter(item=>selectedKeys.has(iCloudCalendarKey(item.href))).map(item=>item.name.trim().toLocaleLowerCase()));
    const isCloud=(cal:CalendarDefinition)=>!!cal.icloudHref||cloudNames.has(cal.name.trim().toLocaleLowerCase());
    if(cloudByKey.size){
      el.createDiv({cls:'sunrise-calendar-group',text:'iCloud'});
      el.createDiv({cls:'sunrise-calendar-lock-note',text:'Synced from Apple Calendar. Toggle to show or hide in Sunrise.'});
      for(const [key,item] of cloudByKey){
        const linked=this.plugin.settings.calendars.find(c=>c.icloudHref&&iCloudCalendarKey(c.icloudHref)===key);
        const color=item.color?mapAppleColorToSunrise(item.color):(linked?.color||'notion-blue');
        const enabled=selectedKeys.has(key);
        const row=el.createDiv({cls:'sunrise-calendar-manager sunrise-icloud-toggle-row'});
        row.createSpan({cls:'sunrise-color-swatch rise-'+color,attr:{'aria-hidden':'true'}});
        row.createSpan({cls:'sunrise-calendar-summary-name',text:item.name});
        const toggle=row.createEl('label',{cls:'sunrise-switch',attr:{'aria-label':`${enabled?'Hide':'Show'} iCloud calendar ${item.name}`}});
        const input=toggle.createEl('input',{attr:{type:'checkbox'}});
        input.checked=enabled;
        toggle.createSpan({cls:'sunrise-switch-track',attr:{'aria-hidden':'true'}});
        input.addEventListener('change',()=>void this.run(async()=>{await this.plugin.setICloudCalendarEnabled(item,input.checked);}));
      }
    }
    const drawLocal=(parent:HTMLElement,cal:CalendarDefinition)=>{
      const details=parent.createEl('details',{cls:'sunrise-calendar-manager sunrise-calendar-collapsible'});const summary=details.createEl('summary',{cls:'sunrise-calendar-summary'});
      summary.createSpan({cls:'sunrise-color-swatch rise-'+cal.color,attr:{'aria-hidden':'true'}});summary.createSpan({cls:'sunrise-calendar-summary-name',text:cal.name});
      const row=details.createDiv({cls:'sunrise-calendar-editor'});let name=cal.name,color=cal.color;
      this.editRow(row,name,v=>name=v,()=>void this.run(async()=>{
          if(!name.trim())throw new Error('Enter a name.');if(this.plugin.settings.calendars.some(c=>c.id!==cal.id&&c.name.toLocaleLowerCase()===name.trim().toLocaleLowerCase()))throw new Error('That name is already used.');
          const folder=this.plugin.uniqueCalendarFolder(name,cal.id);const oldPath=this.plugin.store.calendarFolder(cal.id);const nextPath=this.plugin.settings.folder+'/Events/'+folder;
          const existing=this.app.vault.getAbstractFileByPath(oldPath);
          if(folder!==cal.folder&&existing){if(await this.app.vault.adapter.exists(nextPath))throw new Error('A folder with that name exists. Choose another calendar name.');await renameWithLinks(this.app,existing,nextPath);}
          Object.assign(cal,{name:name.trim(),color,folder});await this.plugin.saveSettings();
        }),()=>this.confirmRemove(cal));
      row.createDiv({cls:'sunrise-calendar-path',text:this.plugin.store.calendarFolder(cal.id)});
      this.colorPicker(row,color,cal.name,v=>color=v);
    };
    const local=this.plugin.settings.calendars.filter(cal=>!isCloud(cal));
    if(local.length){el.createDiv({cls:'sunrise-calendar-group',text:'Local'});for(const cal of local)drawLocal(el,cal);}
    let name='',color='blue';const add=el.createDiv({cls:'sunrise-calendar-manager'});
    this.editRow(add,name,v=>name=v,()=>void this.run(async()=>{
        if(!name.trim())throw new Error('Enter a name.');if(this.plugin.settings.calendars.some(c=>c.name.toLocaleLowerCase()===name.trim().toLocaleLowerCase()))throw new Error('That name is already used.');
        const cal={id:crypto.randomUUID(),name:name.trim(),color,folder:this.plugin.uniqueCalendarFolder(name)};
        await this.plugin.store.ensureFolder(this.plugin.settings.folder+'/Events/'+cal.folder);this.plugin.settings.calendars.push(cal);await this.plugin.saveSettings();
      }));
    add.createDiv({cls:'sunrise-calendar-path',text:'New calendar'});this.colorPicker(add,color,'new calendar',v=>color=v);
    const organize=el.createEl('details',{cls:'sunrise-organize'});organize.createEl('summary',{text:'Organize existing notes'});
    new Setting(organize).setDesc('Optional: move old event notes into calendar folders. Back up first; Obsidian may update links.')
      .addButton(b=>b.setButtonText('Organize…').onClick(()=>{const confirm=new Modal(this.app);this.styleModal(confirm);confirm.titleEl.setText('Organize existing event notes?');confirm.contentEl.createEl('p',{text:'All Sunrise event notes will move to their calendar folders. Obsidian updates links according to your vault settings. Other Markdown is not moved.'});new Setting(confirm.contentEl).addButton(b=>b.setButtonText('Cancel').onClick(()=>confirm.close())).addButton(b=>b.setButtonText('Move event notes').setCta().onClick(()=>{confirm.close();void this.run(async()=>{for(const event of await this.plugin.store.list())await this.plugin.store.organize(event);this.plugin.refreshViews();new Notice('Event notes organized into calendar folders.');});}));confirm.open();}));
    el.scrollTop=scroll;
  }
  private async run(action:()=>Promise<void>):Promise<void>{if(this.busy)return;this.busy=true;this.contentEl.querySelectorAll('button').forEach(b=>b.disabled=true);try{await action();}catch(e){new Notice(String(e),9000);}finally{this.busy=false;this.draw();}}
  private confirmRemove(cal:CalendarDefinition):void {
    const modal=new Modal(this.app);this.styleModal(modal);modal.titleEl.setText('Remove '+cal.name+'?');let target=this.plugin.settings.calendars.find(c=>c.id!==cal.id)!.id;
    modal.contentEl.createEl('p',{text:'Events will be reassigned and moved, not deleted. Any unrelated files and empty folders are kept.'});
    new Setting(modal.contentEl).setName('Move events to').addDropdown(d=>{for(const c of this.plugin.settings.calendars)if(c.id!==cal.id)d.addOption(c.id,c.name);d.setValue(target).onChange(v=>target=v);});
    new Setting(modal.contentEl).addButton(b=>b.setButtonText('Cancel').onClick(()=>modal.close())).addButton(b=>b.setButtonText('Move events and remove calendar').setWarning().setClass('sunrise-destructive').onClick(()=>{modal.close();void this.run(async()=>{
      for(const event of await this.plugin.store.list())if(event.calendar===cal.id)await this.plugin.store.save({...event,calendar:target});
      this.plugin.settings.calendars=this.plugin.settings.calendars.filter(c=>c.id!==cal.id);await this.plugin.saveSettings();
    });}));modal.open();
  }
}
