import { Modal, Notice, Setting, normalizePath } from 'obsidian';
import type SunrisePlugin from './calendar-plugin';
import { IcsPreview, parseIcs, exportIcs, eventUid } from './ics';
import { validDate } from './model';

export class IcsModal extends Modal {
  private preview:IcsPreview|null=null;
  private calendar:string;
  private busy=false;
  private report!:HTMLElement;
  constructor(private plugin:SunrisePlugin){super(plugin.app);this.calendar=plugin.settings.calendars[0].id;}
  onOpen():void {
    this.modalEl.addClass('sunrise-calendar-modal','rise-theme-'+this.plugin.settings.theme);
    this.titleEl.setText('ICS import / export');const el=this.contentEl;
    el.createEl('p',{text:'Local file transfer, not account sync. Supports timed, overnight and multi-day events, including all-day ranges. Repeats and missing timezone definitions are listed as skipped before import. No notes are overwritten.'});
    new Setting(el).setName('Calendar').setDesc('Import into this calendar, or export this calendar.').addDropdown(d=>{for(const c of this.plugin.settings.calendars)d.addOption(c.id,c.name);d.setValue(this.calendar).onChange(v=>this.calendar=v);});
    const choose=el.createDiv({cls:'sunrise-ics-file'});
    const browse=choose.createEl('button',{text:'Choose file',attr:{type:'button','aria-label':'Choose ICS file'}});
    const filename=choose.createSpan({text:'No file selected',attr:{'aria-live':'polite'}});
    // Keep the real native picker, but paint an ordinary Sunrise button rather
    // than an unstyleable/unevenly measured platform file-selector shadow part.
    const file=el.createEl('input',{attr:{type:'file',accept:'.ics,text/calendar','aria-label':'ICS file'}});file.hidden=true;file.style.display='none';
    browse.addEventListener('click',()=>file.click());
    file.addEventListener('change',()=>{const chosen=file.files?.[0];if(!chosen)return;filename.textContent=chosen.name;this.preview=null;this.report.empty();void this.run(async()=>{if(chosen.size>10_000_000)throw new Error('Choose an ICS file smaller than 10 MB.');this.preview=parseIcs(await chosen.text(),this.calendar);this.showPreview();});});
    this.report=el.createDiv({cls:'sunrise-transfer-report',attr:{'aria-live':'polite'}});
    const actions=el.createDiv({cls:'sunrise-ics-actions'});
    new Setting(actions).addButton(b=>b.setButtonText('Import').setCta().onClick(()=>void this.run(async()=>{
      if(!this.preview)throw new Error('Choose an ICS file and review the preview first.');
      const existing=new Set((await this.plugin.store.list()).map(eventUid));let imported=0,duplicates=0;
      for(const event of this.preview.events){if(existing.has(eventUid(event))){duplicates++;continue;}await this.plugin.store.save({...event,calendar:this.calendar});existing.add(eventUid(event));imported++;}
      this.plugin.refreshViews();this.report.empty();this.report.createEl('p',{text:`Imported ${imported}; ${duplicates} existing UIDs left unchanged; ${this.preview.warnings.length} unsupported/skipped. Re-import skips existing events, not updates them.`});this.showWarnings();new Notice(`Imported ${imported} events.`);
    })))
    .addButton(b=>b.setButtonText('Export calendar').onClick(()=>void this.run(()=>this.export(false))))
    .addButton(b=>b.setButtonText('Export all').onClick(()=>void this.run(()=>this.export(true))));
    actions.querySelector('button')?.setAttribute('aria-label','Import supported events');
    el.createEl('p',{text:'Exports are .ics files in your vault’s Sunrise Exports folder. Import one in Google Calendar → Settings → Import & export. Export from Google Calendar there too, unzip its download, then choose the .ics file here. Tasks are exported as events with their [ ] / [x] title. A 15-minute Google sync belongs in your separately authorized agent routine.'});
  }
  private showPreview():void{this.report.empty();this.report.createEl('p',{text:`${this.preview!.total} events found: ${this.preview!.events.length} supported; ${this.preview!.warnings.length} skipped. Review before importing.`});this.showWarnings();}
  private showWarnings():void{if(!this.preview?.warnings.length)return;const list=this.report.createEl('ul');for(const warning of this.preview.warnings)list.createEl('li',{text:warning});}
  private async run(action:()=>Promise<void>):Promise<void>{if(this.busy)return;this.busy=true;this.contentEl.querySelectorAll('button,input,select').forEach(el=>(el as HTMLInputElement).disabled=true);try{await action();}catch(e){new Notice(String(e),12000);}finally{this.busy=false;this.contentEl.querySelectorAll('button,input,select').forEach(el=>(el as HTMLInputElement).disabled=false);}}
  private async export(all:boolean):Promise<void>{const events=(await this.plugin.store.list()).filter(e=>validDate(e.date)&&!e.archived&&(all||e.calendar===this.calendar));const text=exportIcs(events,all?'Sunrise':this.plugin.settings.calendars.find(c=>c.id===this.calendar)!.name);const folder='Sunrise Exports';await this.plugin.store.ensureFolder(folder);const path=normalizePath(folder+'/Sunrise '+new Date().toISOString().replace(/[:.]/g,'-')+'.ics');await this.app.vault.create(path,text);this.report.empty();this.report.createEl('p',{text:`Exported ${events.length} dated, unarchived items to ${path}. Timed events use this device’s timezone and are written as UTC instants. Undated tasks stay in Tasks and are not exported.`});new Notice('ICS saved: '+path,12000);}
}
