import { Notice, Setting } from 'obsidian';
import CalendarPlugin from './calendar-plugin';
import { moduleOptions, WorkspaceHost } from './workspace';
import { NoteStore } from './workspace/note-store';
import { noteSources, renderNoteSources } from './workspace/source-settings';
import { CalendarView, VIEW_TYPE } from './view';

/** The only composition root. calendar-plugin.ts builds alone without workspace/. */
export default class SunrisePlugin extends CalendarPlugin {
  async onload():Promise<void> {this.createExtension=()=>new WorkspaceHost(this);await super.onload();this.addCommand({id:'open-tasks',name:'Open full-page Tasks',callback:()=>{void this.openCalendar().then(()=>{const view=this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]?.view;if(view instanceof CalendarView)view.openWorkspace('tasks',true);});}});}
  async migrateAdditionalData():Promise<void> {await new NoteStore(this.app,()=>noteSources(this)).migrate();}
  renderAdditionalSettings(container:HTMLElement):void {
    new Setting(container).setName('Workspace').setHeading();
    for(const [key,label] of [['tasks','Tasks'],['notes','Notes']] as const){
      new Setting(container).setName(label).setDesc(key==='tasks'?'A quick task list and today’s pull-up drawer. Calendar task checkboxes work even when this is off.':'Quick Markdown notes, pins and archive. Turning this off never removes your notes.')
        .addToggle(toggle=>toggle.setValue(moduleOptions(this)[key]).onChange(async enabled=>{
          if(!enabled&&this.hasExtensionDrafts()){toggle.setValue(true);new Notice('Save or close the unsaved note before disabling a module.');return;}
          this.settings.extensions={...this.settings.extensions,[key]:enabled};await this.saveSettings();
        }));
    }
    renderNoteSources(this,container);
  }
}
