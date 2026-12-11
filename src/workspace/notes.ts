import { App, Component, FuzzySuggestModal, MarkdownRenderer, MarkdownView, Menu, Modal, Notice, Platform, TFile } from 'obsidian';
import { dateKey } from '../model';
import type { CalendarExtensionContext } from '../extensions';
import { NoteStore } from './note-store';
import { WorkspaceNote, clampCoverPosition, noteError } from './note-model';
import { action, compactSearch } from './ui';
import { matchesNote } from './note-search';
import { NoteImages, findObsidianDrawingCommand } from './note-images';

import { ImagePicker } from './image-picker';
import { growNativeTextarea } from '../native-inputs';
import { shareNote } from '../share';
import { withoutNoteImages } from './image-model';

/** Approximate rendered-text offsets in the Markdown source, skipping image embeds and common syntax. */
function markdownOffsetForPlainOffset(source:string,plainOffset:number):number {
  const visible:number[]=[];
  for(let index=0;index<source.length;index++){
    const rest=source.slice(index);
    if(rest.startsWith('![[')){const end=source.indexOf(']]',index+3);if(end>=0){index=end+1;continue;}}
    if(rest.startsWith('![')){const close=source.indexOf(')',index+2);if(close>=0){index=close;continue;}}
    if(rest.startsWith('[[')){const end=source.indexOf(']]',index+2);if(end>=0){const inner=source.slice(index+2,end),text=(inner.split('|')[1]??inner.split('|')[0]).split('#')[0];for(const offset of [...text].keys())visible.push(index+2+offset);index=end+1;continue;}}
    if(source[index]==='['){const close=source.indexOf('](',index),end=close>=0?source.indexOf(')',close+2):-1;if(close>index&&end>close){for(let offset=1;offset<close-index;offset++)visible.push(index+offset);index=end;continue;}}
    if(/[*_`~]/.test(source[index]))continue;
    visible.push(index);
  }
  if(plainOffset<=0)return visible[0]??0;
  if(plainOffset>=visible.length)return (visible[visible.length-1]??0)+1;
  return visible[plainOffset];
}

export class NotesModule {
  private draft:WorkspaceNote|null=null;
  private query='';
  private archive=false;
  private preview=false;
  private busy=false;
  private titleInput?:HTMLTextAreaElement;
  private titleResize?:ResizeObserver;
  private previewOwner?:Component;
  private generation=0;
  private message='';
  private saveButton?:HTMLButtonElement;
  private errorEl?:HTMLElement;
  private bodyInput?:HTMLTextAreaElement;
  private editCaret=0;
  private images:NoteImages;
  private pickers=new Set<ImagePicker>();
  constructor(private app:App,readonly store:NoteStore,private theme:()=>string=()=> 'system',private getFontSize:()=>'small'|'large'=()=>'small',private setFontSize:(size:'small'|'large')=>void=()=>{}){this.images=new NoteImages(app,store);}
  hasDraft():boolean {
    if(!this.draft)return false;const draft=this.draft;if(draft.source===undefined)return !!(draft.title||draft.body||draft.cover);
    try{const base=this.store.parse(draft.source,draft.path!);return (['title','body','pinned','pinnedAt','archived','cover','coverPosition'] as const).some(key=>base[key]!==draft[key]);}catch{return true;}
  }
  editing():boolean {return this.draft!==null;}
  focusTitle():void {this.titleInput?.focus();}
  create():void {if(this.busy||this.hasDraft()){new Notice('Save or close the current note first. Your draft is kept.');return;}this.draft={id:crypto.randomUUID(),title:'',body:'',pinned:false,archived:false,modified:Date.now(),added:Date.now(),origin:'created'};this.message='';this.preview=false;}
  private open(note:WorkspaceNote,context:CalendarExtensionContext):void {this.draft={...note};this.preview=true;this.message='';context.refresh();}
  async openPath(path:string,context:CalendarExtensionContext):Promise<void> {
    const file=this.app.vault.getAbstractFileByPath(path);if(!(file instanceof TFile))throw new Error('This note was moved or deleted.');
    const source=await this.app.vault.cachedRead(file);this.open(this.store.parse(source,file.path,file.stat.mtime,file.stat.ctime),context);
  }
  close(context:CalendarExtensionContext):void {
    if(this.busy)return;const close=()=>{this.draft=null;this.message='';this.preview=false;context.refresh();};
    if(this.hasDraft())new DiscardNoteModal(this.app,close,this.theme()).open();else close();
  }
  private clearPreview():void {this.generation++;this.previewOwner?.unload();this.previewOwner=undefined;this.titleResize?.disconnect();this.titleResize=undefined;}
  private markdownOwner():Component {if(!this.previewOwner){this.previewOwner=new Component();this.previewOwner.load();}return this.previewOwner;}
  destroy():void {this.clearPreview();for(const picker of this.pickers)picker.close();}
  render(parent:HTMLElement,context:CalendarExtensionContext):void {
    this.clearPreview();const token=this.generation;
    const pane=parent.createDiv({cls:'rise-notes-page rise-workspace-page'});
    if(this.draft){this.renderEditor(pane,context);return;}
    const tools=pane.createDiv({cls:'rise-workspace-controls'});
    const row=tools.createDiv({cls:'rise-notes-tools rise-compact-note-tools'});
    const capture=action(row,'Take a note…',()=>{this.create();context.refresh();this.focusTitle();},undefined,'rise-note-capture');
    capture.setAttribute('aria-label','New note');
    action(row,'Add existing note',()=>new ExistingNoteModal(this.app,async file=>{
      try{const note=await this.store.adopt(file);this.open(note,context);}catch(error){new Notice(String(error));}
    }).open(),'file-plus-2');
    const archive=action(row,this.archive?'Back to notes':'Archive',()=>{this.archive=!this.archive;context.refresh();},'archive');archive.setAttribute('aria-pressed',String(this.archive));
    let updateList=()=>{};compactSearch(row,this.archive?'Find archived notes…':'Find a note…',this.query,query=>{this.query=query;updateList();});
    const list=pane.createDiv({cls:'rise-workspace-list rise-notes-list'});list.createDiv({cls:'rise-workspace-empty',text:'Opening your notes…'});
    void this.store.list().then(notes=>{
      if(token!==this.generation||!list.isConnected)return;
      const render=()=>{list.empty();const visible=notes.filter(note=>note.archived===this.archive&&matchesNote(note,this.query));
        if(this.store.issues.length)action(list,`${this.store.issues.length} notes could not be read`,()=>new Notice('Open these notes in Obsidian to check their frontmatter:\n'+this.store.issues.join('\n'),10000),undefined,'rise-text-button');
        if(!visible.length)list.createDiv({cls:'rise-workspace-empty',text:this.query?'No matching notes.':this.archive?'Your archive is empty.':'A place for a thought. Add a note or choose an existing Markdown note.'});
        for(const pinned of [true,false]){const group=visible.filter(note=>note.pinned===pinned);if(!group.length)continue;
          if(!this.archive)list.createEl('h3',{cls:'rise-workspace-group',text:pinned?'Pinned':visible.some(note=>note.pinned)?'Other notes':'Notes'});
          const grid=list.createDiv({cls:'rise-notes-grid'});for(const note of group)this.renderCard(grid,note,context);
        }
      };updateList=render;render();
    }).catch(error=>{if(token===this.generation&&list.isConnected){list.empty();list.createDiv({cls:'rise-workspace-empty',text:'Could not load notes: '+String(error)});}});
  }
  private renderCard(parent:HTMLElement,note:WorkspaceNote,context:CalendarExtensionContext):void {
    const card=parent.createDiv({cls:'rise-note-card'});
    const open=card.createDiv({cls:'rise-note-card-content',attr:{role:'button',tabindex:'0','aria-label':'Open note: '+(note.title||'Untitled note')}});
    const activate=(event:MouseEvent|KeyboardEvent)=>{
      const target=event.target instanceof Element?event.target:null,tag=target?.closest('a.tag');
      if(tag){event.preventDefault();event.stopPropagation();this.query=tag.textContent?.trim()||'';context.refresh();return;}
      event.preventDefault();this.open(note,context);
    };
    open.addEventListener('click',activate);
    open.addEventListener('keydown',event=>{if(event.target===open&&(event.key==='Enter'||event.key===' '))activate(event);});
    const cover=this.images.cardCover(note);if(cover){const image=open.createEl('img',{cls:`rise-note-cover${cover.invert?' rise-image-invert':''}`,attr:{src:cover.src,alt:cover.alt,loading:'lazy',decoding:'async',referrerpolicy:'no-referrer'}});if(note.coverPosition!==undefined)image.style.objectPosition=`50% ${clampCoverPosition(note.coverPosition)}%`;image.addEventListener('error',()=>{image.hidden=true;});}
    const copy=open.createSpan({cls:'rise-note-card-copy'});copy.createSpan({text:note.title||'Untitled note'});
    const cardBody=withoutNoteImages(note.body).replace(/(^|\s)#[\p{L}\p{N}_/-]+/gu,'$1');if(cardBody.trim()){const preview=copy.createDiv({cls:'rise-note-card-preview markdown-rendered'});void MarkdownRenderer.render(this.app,cardBody,preview,note.path??'',this.markdownOwner());}
    if(note.tags?.length){const tags=card.createDiv({cls:'rise-note-tags'});for(const tag of note.tags.slice(0,3))action(tags,tag,()=>{this.query=tag;context.refresh();});if(note.tags.length>3)tags.createSpan({cls:'rise-note-tag-more',text:`+${note.tags.length-3}`});}
    const actions=card.createDiv({cls:'rise-note-card-actions'});
    const pin=action(actions,note.pinned?'Unpin note':'Pin note',()=>void this.update({...note,pinned:!note.pinned,pinnedAt:note.pinned?undefined:Date.now()},context),'pin');pin.setAttribute('aria-pressed',String(note.pinned));
    const archive=action(actions,note.archived?'Unarchive note':'Archive note',()=>void this.update({...note,archived:!note.archived},context),note.archived?'archive-restore':'archive');archive.setAttribute('aria-pressed',String(note.archived));
    action(actions,'Share note',()=>void shareNote(this.app,note),'share');
    action(actions,'Remove or delete note…',()=>this.remove(note,context),'trash-2');
    card.addEventListener('contextmenu',event=>{
      event.preventDefault();const menu=new Menu();
      menu.addItem(item=>item.setTitle(note.pinned?'Unpin note':'Pin note').setIcon('pin').onClick(()=>void this.update({...note,pinned:!note.pinned,pinnedAt:note.pinned?undefined:Date.now()},context)));
      menu.addItem(item=>item.setTitle(note.archived?'Unarchive note':'Archive note').setIcon(note.archived?'archive-restore':'archive').onClick(()=>void this.update({...note,archived:!note.archived},context)));
      menu.addItem(item=>item.setTitle('Share note').setIcon('share').onClick(()=>void shareNote(this.app,note)));
      menu.addItem(item=>item.setTitle('Remove or delete note…').setIcon('trash-2').onClick(()=>this.remove(note,context)));
      const bounds=actions.getBoundingClientRect();menu.showAtPosition({x:bounds.right-24,y:bounds.bottom});
    });
  }
  private remove(note:WorkspaceNote,context:CalendarExtensionContext):void {
    if(this.busy)return;
    new RemoveNoteModal(this.app,this.store,note,this.theme(),()=>{if(this.draft?.id===note.id)this.draft=null;context.refresh();}).open();
  }
  private async addImages(files:readonly File[],context:CalendarExtensionContext):Promise<void> {
    if(this.busy||!this.draft||!files.length)return;
    const draft=this.draft,placeholder='<!-- Sunrise image '+crypto.randomUUID()+' -->',input=this.bodyInput?.isConnected?this.bodyInput:undefined;let insertion='';
    this.busy=true;if(this.saveButton)this.saveButton.disabled=true;
    if(input){input.setRangeText('\n'+placeholder+'\n',input.selectionStart,input.selectionEnd,'end');draft.body=input.value;}
    else draft.body+='\n'+placeholder+'\n';
    try{const result=await this.images.add(files,draft);insertion=result.links.join('\n');draft.body=draft.body.includes(placeholder)?draft.body.replace(placeholder,insertion):draft.body+'\n'+insertion;
      this.message=result.errors.join('\n');if(result.errors.length)new Notice(this.message,9000);
    }catch(error){draft.body=draft.body.replace(placeholder,'');this.message=String(error);new Notice(this.message);}
    finally{this.busy=false;if(this.saveButton)this.saveButton.disabled=false;
      if(this.bodyInput?.isConnected&&this.draft===draft){const live=this.bodyInput,start=live.selectionStart,end=live.selectionEnd,index=live.value.indexOf(placeholder);
        if(index>=0){live.setRangeText(insertion,index,index+placeholder.length,'preserve');draft.body=live.value;}else{live.value=draft.body;live.setSelectionRange(Math.min(start,live.value.length),Math.min(end,live.value.length));}
      }
      if(this.errorEl)this.errorEl.textContent=this.message;if(this.preview)context.refresh();
    }
  }
  private async addCover(files:readonly File[],context:CalendarExtensionContext):Promise<void> {
    if(!this.draft||!files.length)return;const draft=this.draft;this.busy=true;
    try{const result=await this.images.add(files,draft);if(result.errors.length)new Notice(result.errors.join('\n'),9000);if(result.paths.length){draft.cover=result.paths[0];draft.coverPosition=50;if(draft.path)await this.store.save(draft);context.refresh();}}
    catch(error){new Notice(String(error));}finally{this.busy=false;}
  }
  private renderCover(fields:HTMLElement,draft:WorkspaceNote,context:CalendarExtensionContext):void {
    const cover=this.images.cover(draft);if(!cover)return;
    const wrap=fields.createDiv({cls:'rise-note-open-cover-wrap'});
    const initialPos=draft.coverPosition!==undefined?clampCoverPosition(draft.coverPosition):50;
    let livePos=initialPos,repositioning=false;
    const image=wrap.createEl('img',{cls:`rise-note-open-cover${cover.invert?' rise-image-invert':''}`,attr:{src:cover.src,alt:cover.alt,draggable:'false'}});
    image.style.objectPosition=`50% ${livePos}%`;
    image.addEventListener('error',()=>{wrap.hidden=true;});
    const controls=wrap.createDiv({cls:'rise-note-cover-controls'});
    const hint=wrap.createDiv({cls:'rise-note-cover-hint',text:'Drag image to reposition'});
    const drawControls=()=>{
      controls.empty();
      wrap.toggleClass('is-repositioning',repositioning);
      if(repositioning){
        action(controls,'Save position',()=>{
          repositioning=false;draft.coverPosition=clampCoverPosition(livePos);
          if(draft.path){void this.update(draft,context);}else{drawControls();}
        },undefined,'rise-note-cover-btn is-primary');
        action(controls,'Cancel',()=>{
          repositioning=false;livePos=draft.coverPosition!==undefined?clampCoverPosition(draft.coverPosition):50;
          image.style.objectPosition=`50% ${livePos}%`;drawControls();
        },undefined,'rise-note-cover-btn');
      }else{
        action(controls,'Reposition',()=>{repositioning=true;drawControls();},undefined,'rise-note-cover-btn');
        action(controls,'Remove cover',()=>{
          draft.cover=undefined;draft.coverPosition=undefined;
          if(draft.path){void this.update(draft,context);}else{context.refresh();}
        },undefined,'rise-note-cover-btn');
      }
    };
    drawControls();
    let dragging=false,startY=0,startPos=livePos;
    wrap.addEventListener('pointerdown',event=>{
      if(!repositioning)return;
      if((event.target as Element|null)?.closest('button'))return;
      event.preventDefault();dragging=true;startY=event.clientY;startPos=livePos;
      wrap.setPointerCapture?.(event.pointerId);
    });
    wrap.addEventListener('pointermove',event=>{
      if(!dragging)return;
      event.preventDefault();
      const height=Math.max(120,wrap.clientHeight||240);
      livePos=clampCoverPosition(startPos-((event.clientY-startY)/height)*100);
      image.style.objectPosition=`50% ${livePos}%`;
    });
    const finishDrag=(event:PointerEvent)=>{if(!dragging)return;dragging=false;wrap.releasePointerCapture?.(event.pointerId);};
    wrap.addEventListener('pointerup',finishDrag);
    wrap.addEventListener('pointercancel',finishDrag);
    void hint;
  }
  private async update(note:WorkspaceNote,context:CalendarExtensionContext):Promise<void> {
    if(this.busy)return;this.busy=true;try{await this.store.save(note);context.refresh();}catch(error){new Notice(String(error));}finally{this.busy=false;}
  }
  private async drawInObsidian(context:CalendarExtensionContext):Promise<void> {
    if(this.busy||!this.draft)return;
    const draft=this.draft;
    this.busy=true;
    if(this.saveButton)this.saveButton.disabled=true;
    try{
      if(!draft.title.trim()&&!draft.body.trim())draft.title='Drawing '+dateKey(new Date());
      if(!draft.path||this.hasDraft())await this.store.save(draft);
      this.draft={...draft};this.preview=true;this.message='';
      context.refresh();
      const file=draft.path?this.app.vault.getAbstractFileByPath(draft.path):null;
      if(!(file instanceof TFile))throw new Error('Could not find saved note file.');
      const leaf=this.app.workspace.getLeaf(true);
      await leaf.openFile(file,{state:{mode:'source'},active:true});
      this.app.workspace.setActiveLeaf(leaf,{focus:true});
      if(leaf.view instanceof MarkdownView){
        const editor=leaf.view.editor;
        const last=editor.lastLine();
        editor.setCursor({line:last,ch:editor.getLine(last).length});
        editor.focus();
      }
      const manager=(this.app as unknown as {commands?:{commands?:Record<string,{id?:string;name?:string}>;executeCommandById?:(id:string)=>boolean}}).commands;
      const commandId=findObsidianDrawingCommand(manager?.commands);
      let triggered=false;
      if(commandId&&manager?.executeCommandById){
        await new Promise<void>(resolve=>window.setTimeout(resolve,120));
        try{triggered=Boolean(manager.executeCommandById(commandId));}catch{triggered=false;}
      }
      if(!triggered)new Notice('Opened note in Obsidian — tap the attachment icon to draw.');
    }catch(error){
      const msg=error instanceof Error?error.message:String(error);
      this.message=msg;if(this.errorEl)this.errorEl.textContent=msg;new Notice(msg);
    }finally{
      this.busy=false;
      if(this.saveButton)this.saveButton.disabled=false;
    }
  }
  private renderEditor(parent:HTMLElement,context:CalendarExtensionContext):void {
    const draft=this.draft!,large=this.getFontSize()==='large',form=parent.createEl('form',{cls:'rise-note-editor'+(large?' is-note-large':'')});this.bodyInput=undefined;
    const top=form.createDiv({cls:'rise-note-editor-top'});
    if(!this.preview)action(top,'Done',()=>{this.preview=true;context.refresh();},undefined,'rise-note-done-btn');
    const sizeBtn=action(top,large?'Text size: Large (switch to Small)':'Text size: Small (switch to Large)',()=>{this.setFontSize(large?'small':'large');context.refresh();},'a-large-small',large?'is-active':'');
    sizeBtn.setAttribute('aria-pressed',String(large));
    const pin=action(top,draft.pinned?'Unpin note':'Pin note',()=>{draft.pinned=!draft.pinned;draft.pinnedAt=draft.pinned?Date.now():undefined;pin.setAttribute('aria-pressed',String(draft.pinned));pin.title=draft.pinned?'Unpin note':'Pin note';pin.setAttribute('aria-label',pin.title);},'pin');pin.setAttribute('aria-pressed',String(draft.pinned));
    action(top,draft.cover?'Change cover':'Add cover',()=>{if(this.busy)return;const picker=new ImagePicker(top.ownerDocument,files=>this.addCover(files,context),()=>this.pickers.delete(picker),error=>new Notice(String(error)));this.pickers.add(picker);try{picker.open();}catch(error){new Notice(String(error));}},'image');
    if(Platform.isMobile)action(top,'Draw',()=>{void this.drawInObsidian(context);},'pen-tool');
    if(draft.path)action(top,'Open note',()=>{void this.app.workspace.openLinkText(draft.path!,'',true);},'file-text');
    action(top,'Close note',()=>this.close(context),'x');
    const fields=form.createDiv({cls:'rise-note-scroll rise-editor-form'});
    this.renderCover(fields,draft,context);
    const title=fields.createEl('textarea',{cls:'rise-title-input rise-note-title-input',attr:{rows:'1',placeholder:'Untitled','aria-label':'Note title',autocomplete:'off'}});title.value=draft.title;this.titleInput=title;
    const growTitle=()=>{const min=large?44:34;if(growNativeTextarea(title,min))return;title.style.height='auto';title.style.height=Math.max(min,title.scrollHeight)+'px';};
    let titleWidth=0;this.titleResize=new ResizeObserver(()=>{const width=fields.clientWidth;if(width!==titleWidth){titleWidth=width;growTitle();}});this.titleResize.observe(fields);
    title.addEventListener('input',()=>{title.value=title.value.replace(/[\r\n]+/g,' ');draft.title=title.value;growTitle();});
    title.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();form.requestSubmit();}});growTitle();
    if(this.preview){
      if(draft.path){
        const owner=this.markdownOwner(),watchPath=draft.path;
        owner.registerEvent(this.app.vault.on('modify',file=>{
          if(!(file instanceof TFile)||file.path!==watchPath||this.draft?.path!==watchPath||!this.preview||this.hasDraft())return;
          void this.app.vault.cachedRead(file).then(source=>{
            if(this.draft?.path!==watchPath||!this.preview||this.hasDraft()||source===this.draft.source)return;
            this.draft={...this.store.parse(source,file.path,file.stat.mtime,file.stat.ctime)};
            context.refresh();
          });
        }));
      }
      const preview=fields.createDiv({cls:'rise-note-preview markdown-rendered'});const body=draft.body||'*A little space for a thought.*';void MarkdownRenderer.render(this.app,body,preview,draft.path??'',this.markdownOwner());
      preview.addEventListener('click',event=>{const target=event.target instanceof Element?event.target:null;if(target?.closest('a,input,button,img,textarea,select'))return;let caret=0;const doc=preview.ownerDocument,range=doc.caretRangeFromPoint?.(event.clientX,event.clientY);if(range){const before=range.cloneRange();before.selectNodeContents(preview);before.setEnd(range.startContainer,range.startOffset);caret=before.toString().length;}this.editCaret=caret;this.preview=false;context.refresh();window.setTimeout(()=>{const input=this.bodyInput;if(input){input.focus();const index=Math.min(markdownOffsetForPlainOffset(input.value,caret),input.value.length);input.setSelectionRange(index,index);}},30);});
    }
    else{const body=fields.createEl('textarea',{cls:'rise-note-body',attr:{placeholder:'Take a note… Markdown, [[links]] and images welcome.','aria-label':'Note text (Markdown)'}});this.bodyInput=body;body.value=draft.body;
      const growBody=()=>{const min=Math.max(200,Math.round(fields.clientHeight*0.55));if(growNativeTextarea(body,min))return;body.style.height='auto';body.style.height=Math.max(min,body.scrollHeight)+'px';};
      const revealCaret=()=>{
        const host=body.closest<HTMLElement>('.rise-native-control')??body;
        const pos=body.selectionStart??body.value.length;
        const before=body.value.slice(0,pos);
        const totalLines=Math.max(1,body.value.split('\n').length);
        const caretLine=before.split('\n').length;
        const css=getComputedStyle(body);
        const lineHeight=parseFloat(css.lineHeight)||(large?26:20);
        const approxY=host.offsetTop+Math.min(host.offsetHeight,Math.max(0,(caretLine-1)*lineHeight+lineHeight));
        const ratioY=host.offsetTop+(pos/Math.max(1,body.value.length))*host.offsetHeight;
        const caretY=totalLines>1?Math.max(approxY,ratioY*0.6+approxY*0.4):approxY;
        const viewTop=fields.scrollTop,viewBottom=viewTop+fields.clientHeight;
        const margin=Math.min(56,Math.max(28,lineHeight*2));
        if(caretY+margin>viewBottom)fields.scrollTop=Math.max(0,caretY+margin-fields.clientHeight);
        else if(caretY-lineHeight<viewTop)fields.scrollTop=Math.max(0,caretY-lineHeight-12);
      };
      body.addEventListener('input',()=>{draft.body=body.value;growBody();revealCaret();});
      body.addEventListener('focus',()=>{growBody();window.setTimeout(revealCaret,120);});
      body.addEventListener('keyup',revealCaret);
      const prevResize=this.titleResize;
      this.titleResize=new ResizeObserver(()=>{const width=fields.clientWidth;if(width!==titleWidth){titleWidth=width;growTitle();}growBody();if(fields.ownerDocument.activeElement===body)revealCaret();});
      prevResize?.disconnect();
      this.titleResize.observe(fields);
      growBody();
      window.requestAnimationFrame(()=>{if(body.isConnected)growBody();});
      body.addEventListener('paste',event=>{const files=Array.from(event.clipboardData?.files??[]).filter(file=>file.type.startsWith('image/'));if(files.length){event.preventDefault();void this.addImages(files,context);}});
      body.addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();body.addClass('is-drop-target');}});body.addEventListener('dragleave',()=>body.removeClass('is-drop-target'));
      body.addEventListener('drop',event=>{body.removeClass('is-drop-target');const files=Array.from(event.dataTransfer?.files??[]);if(files.length){event.preventDefault();event.stopPropagation();void this.addImages(files,context);}});
    }
    fields.addEventListener('click',event=>{
      if(this.preview){
        const target=event.target instanceof Element?event.target:null;
        if(target?.closest('a,input,button,img,textarea,select,.rise-note-preview,.rise-note-open-cover-wrap'))return;
        this.editCaret=draft.body.length;this.preview=false;context.refresh();
        window.setTimeout(()=>{const input=this.bodyInput;if(input){input.focus();const end=input.value.length;input.setSelectionRange(end,end);}},30);
      }else if(event.target===fields){this.preview=true;context.refresh();}
    });
    const error=fields.createDiv({cls:'rise-form-error',text:this.message,attr:{role:'alert'}});this.errorEl=error;
    const footer=form.createDiv({cls:'rise-note-footer'});
    action(footer,'Cancel',()=>this.close(context),undefined,'rise-note-cancel');
    const save=action(footer,'Save note',()=>{},undefined,'rise-primary');this.saveButton=save;save.type='submit';save.disabled=this.busy;
    form.addEventListener('submit',event=>{event.preventDefault();if(this.busy)return;const problem=noteError(draft);if(problem){error.textContent=problem;return;}
      this.busy=true;save.disabled=true;void this.store.save(draft).then(()=>{this.draft=null;this.message='';this.preview=false;context.refresh();}).catch(reason=>{this.message=reason instanceof Error?reason.message:String(reason);if(this.errorEl)this.errorEl.textContent=this.message;}).finally(()=>{this.busy=false;save.disabled=false;if(this.saveButton)this.saveButton.disabled=false;});
    });
  }
}
class ExistingNoteModal extends FuzzySuggestModal<TFile> {
  constructor(app:App,private chosen:(file:TFile)=>void){super(app);this.setPlaceholder('Choose an existing Markdown note');}
  getItems():TFile[]{return this.app.vault.getMarkdownFiles().filter(file=>!['rise-event','sunrise-task'].includes(this.app.metadataCache?.getFileCache?.(file)?.frontmatter?.type));}
  getItemText(file:TFile):string{return file.path;}
  onChooseItem(file:TFile):void{this.chosen(file);}
}
class DiscardNoteModal extends Modal {
  constructor(app:App,private discard:()=>void,private theme:string){super(app);}
  onOpen():void {this.modalEl.addClass('sunrise-calendar-modal','rise-prompt','rise-theme-'+this.theme);this.titleEl.setText('Discard unsaved note changes?');this.contentEl.createEl('p',{text:'Your saved Markdown note will not be deleted.'});const actions=this.contentEl.createDiv({cls:'rise-prompt-actions'});action(actions,'Keep editing',()=>this.close(),undefined,'rise-prompt-cancel');action(actions,'Discard changes',()=>{this.close();this.discard();},undefined,'sunrise-destructive');}
}
class RemoveNoteModal extends Modal {
  private busy=false;
  constructor(app:App,private store:NoteStore,private note:WorkspaceNote,private theme:string,private finished:()=>void){super(app);}
  onOpen():void {this.modalEl.addClass('sunrise-calendar-modal','rise-theme-'+this.theme);this.draw(false);}
  private draw(confirm:boolean):void {
    this.titleEl.setText(confirm?'Delete Markdown file?':'Remove note?');const el=this.contentEl;el.empty();
    el.createEl('p',{text:confirm?'This deletes the Markdown file using Obsidian’s configured trash setting. This is not just removing it from Sunrise Notes.':this.note.path?.startsWith(this.store.folder+'/')?'Remove it from Sunrise Notes while keeping the file, or choose to delete the file.':'This note comes from another folder. By default, only remove it from Sunrise Notes; the original file stays where it is.'});
    el.createEl('p',{cls:'sunrise-calendar-path',text:this.note.path??''});
    const run=async(remove:()=>Promise<void>)=>{if(this.busy)return;this.busy=true;try{await remove();this.close();this.finished();}catch(error){new Notice(String(error),9000);}finally{this.busy=false;}};
    const actions=el.createDiv({cls:'rise-prompt-actions'});action(actions,confirm?'Back':'Cancel',()=>confirm?this.draw(false):this.close());
    if(confirm)action(actions,'Delete file',()=>void run(()=>this.store.trash(this.note)),undefined,'sunrise-destructive');
    else{action(actions,'Delete file…',()=>this.draw(true),undefined,'rise-text-button');const remove=action(actions,'Remove from Notes',()=>void run(()=>this.store.remove(this.note)),undefined,'mod-cta');remove.focus();}
  }
}
