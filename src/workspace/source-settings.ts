import { FuzzySuggestModal, Setting, TFolder, normalizePath } from 'obsidian';
import type CalendarPlugin from '../calendar-plugin';
import type { NoteSources } from './note-store';

export function noteSources(plugin:CalendarPlugin):NoteSources {
  const settings=plugin.settings.extensions??{};
  return {folder:normalizePath(plugin.settings.folder+'/Notes'),extraFolders:Array.isArray(settings.noteFolders)?settings.noteFolders.filter((folder):folder is string=>typeof folder==='string'&&!!folder):[],clippings:settings.clippings===true,clippingsFolder:typeof settings.clippingsFolder==='string'&&settings.clippingsFolder?settings.clippingsFolder:'Clippings'};
}
class FolderPicker extends FuzzySuggestModal<TFolder> {
  constructor(private plugin:CalendarPlugin,private chosen:(folder:TFolder)=>void){super(plugin.app);this.setPlaceholder('Choose a vault folder (includes its subfolders)');}
  getItems():TFolder[]{return this.app.vault.getAllLoadedFiles().filter((file):file is TFolder=>file instanceof TFolder&&!!file.path&&file.path!=='/'&&!file.path.split('/').some(part=>part.startsWith('.')));}
  getItemText(folder:TFolder):string{return folder.path;}
  onChooseItem(folder:TFolder):void{this.chosen(folder);}
}
export function renderNoteSources(plugin:CalendarPlugin,parent:HTMLElement):void {
  const container=parent.createDiv();
  const draw=()=>{
    container.empty();container.createEl('h3',{text:'Notes sources'});const options=noteSources(plugin);
    const update=async(values:Record<string,unknown>)=>{plugin.settings.extensions={...plugin.settings.extensions,...values};await plugin.saveSettings();draw();};
    new Setting(container).setName('Note text size').setDesc('Display size for Sunrise Notes without changing Markdown files.').addDropdown(drop=>drop.addOption('small','Small (12px)').addOption('large','Large (16px)').setValue(plugin.settings.extensions?.noteFontSize==='large'?'large':'small').onChange(value=>void update({noteFontSize:value==='large'?'large':'small'})));
    new Setting(container).setName('Show Web Clipper notes').setDesc('Show Markdown from the folder below without moving or copying it. Sunrise does not connect to Web Clipper or any other account.').addToggle(toggle=>toggle.setValue(options.clippings).onChange(value=>void update({clippings:value})));
    new Setting(container).setName('Web Clipper folder').setDesc(options.clippingsFolder).addButton(button=>button.setButtonText('Choose folder').onClick(()=>new FolderPicker(plugin,folder=>void update({clippingsFolder:folder.path})).open()));
    for(const folder of options.extraFolders)new Setting(container).setName(folder).setDesc('Includes Markdown in subfolders.').addExtraButton(button=>button.setIcon('x').setTooltip('Stop showing this folder').onClick(()=>void update({noteFolders:options.extraFolders.filter(item=>item!==folder)})));
    new Setting(container).setName('Other note folders').setDesc('For notes saved by an agent, meeting transcriber or any other tool. Turning a source off hides its automatic notes; explicitly adopted notes stay available.').addButton(button=>button.setButtonText('Add folder').onClick(()=>new FolderPicker(plugin,folder=>void update({noteFolders:[...new Set([...options.extraFolders,folder.path])]})).open()));
  };draw();
}
