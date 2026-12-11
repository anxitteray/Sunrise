import { EditorSelection, EditorState, RangeSetBuilder } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType, keymap, placeholder } from '@codemirror/view';

export type FormatAction='h1'|'h2'|'normal'|'bold'|'italic'|'underline'|'strike'|'clear'|'bullet'|'checkbox';

export interface ActiveFormats {
  h1:boolean;
  h2:boolean;
  normal:boolean;
  bold:boolean;
  italic:boolean;
  underline:boolean;
  strike:boolean;
  bullet:boolean;
  checkbox:boolean;
}

export interface TextEditResult {
  doc:string;
  from:number;
  to:number;
}

export interface LiveInlineToken {
  kind:'bold'|'italic'|'underline'|'strike';
  from:number;
  to:number;
  contentFrom:number;
  contentTo:number;
}

export interface LiveLineParse {
  block:'h1'|'h2'|'bullet'|'checkbox'|null;
  prefixLen:number;
  checked?:boolean;
  inlines:LiveInlineToken[];
}

const LINE_PREFIX_RE=/^(#{1,2}\s+|[-*]\s+\[(?: |x|X)\]\s+|[-*]\s+)/;
const H1_RE=/^#\s+/;
const H2_RE=/^##\s+/;
const CHECKBOX_RE=/^([-*]\s+\[)( |x|X)(\]\s+)/;
const BULLET_RE=/^([-*]\s+)/;

function lineBounds(doc:string,from:number,to:number):{start:number;end:number} {
  const start=doc.lastIndexOf('\n',Math.max(0,from-1))+1;
  let end=doc.indexOf('\n',to);
  if(end<0)end=doc.length;
  return {start,end};
}

export function applyHeading(doc:string,from:number,to:number,level:0|1|2):TextEditResult {
  const {start,end}=lineBounds(doc,from,to);
  const block=doc.slice(start,end);
  const lines=block.split('\n');
  const target=level===1?'# ':level===2?'## ':'';
  const allMatch=level>0&&lines.every(line=>level===1?H1_RE.test(line):H2_RE.test(line));
  const nextPrefix=allMatch?'':target;
  let deltaFrom=0,deltaTo=0,offset=start;
  const updated=lines.map(line=>{
    const match=line.match(LINE_PREFIX_RE);
    const oldLen=match?match[0].length:0;
    const stripped=line.slice(oldLen);
    const nextLine=nextPrefix+stripped;
    const diff=nextPrefix.length-oldLen;
    const lineEnd=offset+line.length;
    if(from>=offset&&from<=lineEnd)deltaFrom+=from-offset<oldLen?nextPrefix.length-(from-offset):diff;
    else if(from>lineEnd)deltaFrom+=diff;
    if(to>=offset&&to<=lineEnd)deltaTo+=to-offset<oldLen?nextPrefix.length-(to-offset):diff;
    else if(to>lineEnd)deltaTo+=diff;
    offset=lineEnd+1;
    return nextLine;
  });
  const nextDoc=doc.slice(0,start)+updated.join('\n')+doc.slice(end);
  const nextFrom=Math.max(0,Math.min(nextDoc.length,from+deltaFrom));
  const nextTo=Math.max(nextFrom,Math.min(nextDoc.length,to+deltaTo));
  return {doc:nextDoc,from:nextFrom,to:nextTo};
}

export function applyList(doc:string,from:number,to:number,kind:'bullet'|'checkbox'):TextEditResult {
  const {start,end}=lineBounds(doc,from,to);
  const block=doc.slice(start,end);
  const lines=block.split('\n');
  const isAlready=kind==='checkbox'
    ?lines.every(line=>CHECKBOX_RE.test(line))
    :lines.every(line=>BULLET_RE.test(line)&&!CHECKBOX_RE.test(line));
  const nextPrefix=isAlready?'':kind==='checkbox'?'- [ ] ':'- ';
  let deltaFrom=0,deltaTo=0,offset=start;
  const updated=lines.map(line=>{
    const match=line.match(LINE_PREFIX_RE);
    const oldLen=match?match[0].length:0;
    const stripped=line.slice(oldLen);
    const nextLine=nextPrefix+stripped;
    const diff=nextPrefix.length-oldLen;
    const lineEnd=offset+line.length;
    if(from>=offset&&from<=lineEnd)deltaFrom+=from-offset<oldLen?nextPrefix.length-(from-offset):diff;
    else if(from>lineEnd)deltaFrom+=diff;
    if(to>=offset&&to<=lineEnd)deltaTo+=to-offset<oldLen?nextPrefix.length-(to-offset):diff;
    else if(to>lineEnd)deltaTo+=diff;
    offset=lineEnd+1;
    return nextLine;
  });
  const nextDoc=doc.slice(0,start)+updated.join('\n')+doc.slice(end);
  const nextFrom=Math.max(0,Math.min(nextDoc.length,from+deltaFrom));
  const nextTo=Math.max(nextFrom,Math.min(nextDoc.length,to+deltaTo));
  return {doc:nextDoc,from:nextFrom,to:nextTo};
}

export function toggleInline(doc:string,from:number,to:number,open:string,close:string):TextEditResult {
  const selected=doc.slice(from,to);
  // Check if markers are immediately outside selection
  const before=doc.slice(Math.max(0,from-open.length),from);
  const after=doc.slice(to,to+close.length);
  const exactOutside=before===open&&after===close&&!(open==='*'&&doc[from-2]==='*'&&doc[to+1]==='*');
  if(exactOutside){
    const nextDoc=doc.slice(0,from-open.length)+selected+doc.slice(to+close.length);
    return {doc:nextDoc,from:from-open.length,to:to-open.length};
  }
  // Check if selection itself includes the markers
  if(selected.length>=open.length+close.length&&selected.startsWith(open)&&selected.endsWith(close)){
    const inner=selected.slice(open.length,selected.length-close.length);
    if(!(open==='*'&&selected.startsWith('**')&&selected.endsWith('**'))){
      const nextDoc=doc.slice(0,from)+inner+doc.slice(to);
      return {doc:nextDoc,from,to:from+inner.length};
    }
  }
  const nextDoc=doc.slice(0,from)+open+selected+close+doc.slice(to);
  return {doc:nextDoc,from:from+open.length,to:to+open.length};
}

function stripInlineSyntax(text:string):string {
  return text
    .replace(/<u>([\s\S]*?)<\/u>/gi,'$1')
    .replace(/\*\*([^*\n]+?)\*\*/g,'$1')
    .replace(/~~([^~\n]+?)~~/g,'$1')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g,'$1$2');
}

export function clearFormatting(doc:string,from:number,to:number):TextEditResult {
  if(from===to){
    const {start,end}=lineBounds(doc,from,to);
    const line=doc.slice(start,end);
    const cleaned=stripInlineSyntax(line.replace(LINE_PREFIX_RE,''));
    const nextDoc=doc.slice(0,start)+cleaned+doc.slice(end);
    const pos=Math.min(start+cleaned.length,Math.max(start,from-(line.length-cleaned.length)));
    return {doc:nextDoc,from:pos,to:pos};
  }
  // Strip prefixes on touched lines, and inline formatting within the selected slice
  const lineCleaned=applyHeading(doc,from,to,0);
  const slice=lineCleaned.doc.slice(lineCleaned.from,lineCleaned.to);
  const cleaned=stripInlineSyntax(slice);
  const nextDoc=lineCleaned.doc.slice(0,lineCleaned.from)+cleaned+lineCleaned.doc.slice(lineCleaned.to);
  return {doc:nextDoc,from:lineCleaned.from,to:lineCleaned.from+cleaned.length};
}

export function handleBackspaceListPrefix(doc:string,pos:number):TextEditResult|null {
  const lineStart=doc.lastIndexOf('\n',Math.max(0,pos-1))+1;
  const lineEndIdx=doc.indexOf('\n',pos);
  const lineEnd=lineEndIdx<0?doc.length:lineEndIdx;
  const line=doc.slice(lineStart,lineEnd);
  const parsed=parseLiveLine(line);
  if(!parsed.block||parsed.prefixLen<=0)return null;
  if(pos!==lineStart+parsed.prefixLen)return null;
  const nextDoc=doc.slice(0,lineStart)+doc.slice(lineStart+parsed.prefixLen);
  return {doc:nextDoc,from:lineStart,to:lineStart};
}

export function handleEnterListContinuation(doc:string,pos:number):TextEditResult|null {
  const lineStart=doc.lastIndexOf('\n',Math.max(0,pos-1))+1;
  const lineEndIdx=doc.indexOf('\n',pos);
  const lineEnd=lineEndIdx<0?doc.length:lineEndIdx;
  const line=doc.slice(lineStart,lineEnd);
  const checkMatch=line.match(CHECKBOX_RE);
  if(checkMatch){
    const prefixLen=checkMatch[0].length;
    if(pos<lineStart+prefixLen)return null;
    if(line.slice(prefixLen).trim().length===0){
      const nextDoc=doc.slice(0,lineStart)+doc.slice(lineEnd);
      return {doc:nextDoc,from:lineStart,to:lineStart};
    }
    const insert='\n- [ ] ';
    const nextDoc=doc.slice(0,pos)+insert+doc.slice(pos);
    return {doc:nextDoc,from:pos+insert.length,to:pos+insert.length};
  }
  const bulletMatch=line.match(BULLET_RE);
  if(bulletMatch){
    const prefixLen=bulletMatch[0].length;
    if(pos<lineStart+prefixLen)return null;
    if(line.slice(prefixLen).trim().length===0){
      const nextDoc=doc.slice(0,lineStart)+doc.slice(lineEnd);
      return {doc:nextDoc,from:lineStart,to:lineStart};
    }
    const marker=line.startsWith('* ')?'* ':'- ';
    const insert='\n'+marker;
    const nextDoc=doc.slice(0,pos)+insert+doc.slice(pos);
    return {doc:nextDoc,from:pos+insert.length,to:pos+insert.length};
  }
  return null;
}

export function parseLiveLine(text:string):LiveLineParse {
  let block:LiveLineParse['block']=null;
  let prefixLen=0;
  let checked:boolean|undefined;
  const h2=text.match(H2_RE);
  const h1=!h2?text.match(H1_RE):null;
  const cb=text.match(CHECKBOX_RE);
  const bl=!cb?text.match(BULLET_RE):null;
  if(h2){block='h2';prefixLen=h2[0].length;}
  else if(h1){block='h1';prefixLen=h1[0].length;}
  else if(cb){block='checkbox';prefixLen=cb[0].length;checked=cb[2].toLowerCase()==='x';}
  else if(bl){block='bullet';prefixLen=bl[0].length;}

  const inlines:LiveInlineToken[]=[];
  // Skip inline parsing inside backtick code spans
  const codeRanges:Array<[number,number]>=[];
  const codeRe=/`[^`\n]+`/g;
  let cm:RegExpExecArray|null;
  while((cm=codeRe.exec(text))!==null)codeRanges.push([cm.index,cm.index+cm[0].length]);
  const inCode=(a:number,b:number)=>codeRanges.some(([ca,cb])=>a<cb&&b>ca);

  const patterns:Array<{kind:LiveInlineToken['kind'];re:RegExp;openLen:number;closeLen:number}>=[
    {kind:'bold',re:/\*\*([^*\n]+?)\*\*/g,openLen:2,closeLen:2},
    {kind:'strike',re:/~~([^~\n]+?)~~/g,openLen:2,closeLen:2},
    {kind:'underline',re:/<u>([^<\n]+?)<\/u>/gi,openLen:3,closeLen:4},
    {kind:'italic',re:/(?<!\*)\*([^*\n]+?)\*(?!\*)/g,openLen:1,closeLen:1}
  ];
  for(const {kind,re,openLen,closeLen} of patterns){
    re.lastIndex=prefixLen;
    let m:RegExpExecArray|null;
    while((m=re.exec(text))!==null){
      const from=m.index,to=m.index+m[0].length;
      if(inCode(from,to))continue;
      inlines.push({kind,from,to,contentFrom:from+openLen,contentTo:to-closeLen});
    }
  }
  inlines.sort((a,b)=>a.from-b.from||a.to-b.to);
  return {block,prefixLen,checked,inlines};
}

export function activeFormats(doc:string,from:number,to:number):ActiveFormats {
  const {start,end}=lineBounds(doc,from,to);
  const line=doc.slice(start,end).split('\n')[0]??'';
  const parsed=parseLiveLine(line);
  const relFrom=Math.max(0,from-start),relTo=Math.max(relFrom,to-start);
  const touches=(kind:LiveInlineToken['kind'])=>parsed.inlines.some(tok=>tok.kind===kind&&relFrom<=tok.to&&relTo>=tok.from);
  const h1=parsed.block==='h1',h2=parsed.block==='h2',bullet=parsed.block==='bullet',checkbox=parsed.block==='checkbox';
  return {
    h1,h2,normal:!h1&&!h2&&!bullet&&!checkbox,
    bold:touches('bold'),
    italic:touches('italic'),
    underline:touches('underline'),
    strike:touches('strike'),
    bullet,checkbox
  };
}

class BulletWidget extends WidgetType {
  toDOM():HTMLElement {
    const span=document.createElement('span');
    span.className='rise-cm-bullet';
    span.textContent='•';
    span.setAttribute('aria-hidden','true');
    return span;
  }
  ignoreEvent():boolean {return false;}
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked:boolean,readonly bracketPos:number){super();}
  eq(other:CheckboxWidget):boolean {return other.checked===this.checked&&other.bracketPos===this.bracketPos;}
  toDOM(view:EditorView):HTMLElement {
    const wrap=document.createElement('span');
    wrap.className='rise-cm-checkbox-wrap';
    const box=document.createElement('input');
    box.type='checkbox';
    box.className='rise-cm-checkbox';
    box.checked=this.checked;
    box.setAttribute('aria-label',this.checked?'Mark incomplete':'Mark complete');
    box.addEventListener('mousedown',event=>{event.preventDefault();});
    box.addEventListener('click',event=>{
      event.preventDefault();
      event.stopPropagation();
      const pos=this.bracketPos;
      if(pos<0||pos+1>view.state.doc.length)return;
      const cur=view.state.doc.sliceString(pos,pos+1);
      const next=cur.toLowerCase()==='x'?' ':'x';
      view.dispatch({changes:{from:pos,to:pos+1,insert:next}});
    });
    wrap.appendChild(box);
    return wrap;
  }
  ignoreEvent():boolean {return true;}
}

const H1_LINE=Decoration.line({class:'rise-cm-h1'});
const H2_LINE=Decoration.line({class:'rise-cm-h2'});
const DONE_LINE=Decoration.line({class:'rise-cm-done'});
const INLINE_MARK:Record<LiveInlineToken['kind'],Decoration>={
  bold:Decoration.mark({class:'rise-cm-bold'}),
  italic:Decoration.mark({class:'rise-cm-italic'}),
  underline:Decoration.mark({class:'rise-cm-underline'}),
  strike:Decoration.mark({class:'rise-cm-strike'})
};
const SYNTAX_MARK=Decoration.mark({class:'rise-cm-syntax'});
const HIDE_MARK=Decoration.replace({});

function selectionOverlaps(state:EditorState,from:number,to:number):boolean {
  for(const range of state.selection.ranges)
    if(range.from<=to&&range.to>=from)return true;
  return false;
}

function buildLiveDecorations(view:EditorView):DecorationSet {
  const items:Array<{from:number;to:number;deco:Decoration}>=[];
  const {state}=view;
  const seenLines=new Set<number>();
  for(const {from,to} of view.visibleRanges){
    let pos=from;
    while(pos<=to){
      const line=state.doc.lineAt(pos);
      if(!seenLines.has(line.number)){
        seenLines.add(line.number);
        const parsed=parseLiveLine(line.text);
        if(parsed.block==='h1'){
          items.push({from:line.from,to:line.from,deco:H1_LINE});
          const pEnd=line.from+parsed.prefixLen;
          if(selectionOverlaps(state,line.from,pEnd-1))items.push({from:line.from,to:pEnd,deco:SYNTAX_MARK});
          else items.push({from:line.from,to:pEnd,deco:HIDE_MARK});
        }else if(parsed.block==='h2'){
          items.push({from:line.from,to:line.from,deco:H2_LINE});
          const pEnd=line.from+parsed.prefixLen;
          if(selectionOverlaps(state,line.from,pEnd-1))items.push({from:line.from,to:pEnd,deco:SYNTAX_MARK});
          else items.push({from:line.from,to:pEnd,deco:HIDE_MARK});
        }else if(parsed.block==='checkbox'){
          if(parsed.checked)items.push({from:line.from,to:line.from,deco:DONE_LINE});
          const pEnd=line.from+parsed.prefixLen;
          const bracketIdx=line.text.indexOf('[')+1;
          if(selectionOverlaps(state,line.from,pEnd-1))items.push({from:line.from,to:pEnd,deco:SYNTAX_MARK});
          else items.push({from:line.from,to:pEnd,deco:Decoration.replace({widget:new CheckboxWidget(!!parsed.checked,line.from+bracketIdx)})});
        }else if(parsed.block==='bullet'){
          const pEnd=line.from+parsed.prefixLen;
          if(selectionOverlaps(state,line.from,pEnd-1))items.push({from:line.from,to:pEnd,deco:SYNTAX_MARK});
          else items.push({from:line.from,to:pEnd,deco:Decoration.replace({widget:new BulletWidget()})});
        }
        for(const tok of parsed.inlines){
          const absFrom=line.from+tok.from,absTo=line.from+tok.to;
          const cFrom=line.from+tok.contentFrom,cTo=line.from+tok.contentTo;
          items.push({from:cFrom,to:cTo,deco:INLINE_MARK[tok.kind]});
          items.push({from:absFrom,to:cFrom,deco:HIDE_MARK});
          items.push({from:cTo,to:absTo,deco:HIDE_MARK});
        }
      }
      pos=line.to+1;
    }
  }
  items.sort((a,b)=>a.from-b.from||a.deco.startSide-b.deco.startSide||a.to-b.to);
  const builder=new RangeSetBuilder<Decoration>();
  let lastReplaceEnd=-1;
  for(const item of items){
    if(item.deco===HIDE_MARK||item.deco.spec.widget){
      if(item.from<lastReplaceEnd)continue;
      lastReplaceEnd=item.to;
    }
    builder.add(item.from,item.to,item.deco);
  }
  return builder.finish();
}

const livePreviewPlugin=ViewPlugin.fromClass(class {
  decorations:DecorationSet;
  constructor(view:EditorView){this.decorations=buildLiveDecorations(view);}
  update(update:ViewUpdate){
    if(update.docChanged||update.selectionSet||update.viewportChanged)
      this.decorations=buildLiveDecorations(update.view);
  }
},{decorations:v=>v.decorations});

export interface NoteLiveEditorOptions {
  parent:HTMLElement;
  value:string;
  placeholderText:string;
  onChange:(value:string)=>void;
  onSelectionChange:(info:{formats:ActiveFormats;hasSelection:boolean;focused:boolean})=>void;
  onPasteFiles:(files:File[])=>void;
  onDropFiles:(files:File[])=>void;
  onCaretActivity:()=>void;
}

export class NoteLiveEditor {
  readonly view:EditorView;
  readonly dom:HTMLElement;
  constructor(options:NoteLiveEditorOptions){
    const runFormat=(action:FormatAction)=>{this.applyFormat(action);return true;};
    const state=EditorState.create({
      doc:options.value,
      extensions:[
        EditorView.lineWrapping,
        EditorView.editorAttributes.of({class:'rise-note-cm'}),
        EditorView.theme({
          '&, .cm-scroller, .cm-content, .cm-line':{fontFamily:'var(--sunrise-font, var(--font-text, inherit))'}
        }),
        placeholder(options.placeholderText),
        livePreviewPlugin,
        keymap.of([
          {key:'Mod-b',run:()=>runFormat('bold')},
          {key:'Mod-i',run:()=>runFormat('italic')},
          {key:'Mod-u',run:()=>runFormat('underline')},
          {key:'Mod-Shift-x',run:()=>runFormat('strike')},
          {key:'Backspace',run:view=>{
            const sel=view.state.selection.main;
            if(!sel.empty)return false;
            const res=handleBackspaceListPrefix(view.state.doc.toString(),sel.head);
            if(!res)return false;
            view.dispatch({changes:{from:0,to:view.state.doc.length,insert:res.doc},selection:EditorSelection.cursor(res.from)});
            return true;
          }},
          {key:'Enter',run:view=>{
            const sel=view.state.selection.main;
            if(!sel.empty)return false;
            const res=handleEnterListContinuation(view.state.doc.toString(),sel.head);
            if(!res)return false;
            view.dispatch({changes:{from:0,to:view.state.doc.length,insert:res.doc},selection:EditorSelection.cursor(res.from)});
            return true;
          }}
        ]),
        EditorView.updateListener.of(update=>{
          if(update.docChanged)options.onChange(update.state.doc.toString());
          if(update.docChanged||update.selectionSet||update.focusChanged){
            const sel=update.state.selection.main;
            const doc=update.state.doc.toString();
            options.onSelectionChange({
              formats:activeFormats(doc,sel.from,sel.to),
              hasSelection:!sel.empty,
              focused:update.view.hasFocus
            });
            if(update.docChanged||update.selectionSet||update.focusChanged)options.onCaretActivity();
          }
        }),
        EditorView.domEventHandlers({
          beforeinput:(event,view)=>{
            if(event.inputType!=='deleteContentBackward')return false;
            const sel=view.state.selection.main;
            if(!sel.empty)return false;
            const res=handleBackspaceListPrefix(view.state.doc.toString(),sel.head);
            if(!res)return false;
            event.preventDefault();
            view.dispatch({changes:{from:0,to:view.state.doc.length,insert:res.doc},selection:EditorSelection.cursor(res.from)});
            return true;
          },
          paste:(event)=>{
            const files=Array.from(event.clipboardData?.files??[]).filter(file=>file.type.startsWith('image/'));
            if(files.length){event.preventDefault();options.onPasteFiles(files);return true;}
            return false;
          },
          dragover:(event,view)=>{
            if(event.dataTransfer?.types.includes('Files')){event.preventDefault();view.dom.classList.add('is-drop-target');return true;}
            return false;
          },
          dragleave:(_event,view)=>{view.dom.classList.remove('is-drop-target');return false;},
          drop:(event,view)=>{
            view.dom.classList.remove('is-drop-target');
            const files=Array.from(event.dataTransfer?.files??[]);
            if(files.length){event.preventDefault();event.stopPropagation();options.onDropFiles(files);return true;}
            return false;
          }
        }),
        EditorView.contentAttributes.of({
          'aria-label':'Note text (Markdown)',
          spellcheck:'true',
          autocorrect:'on',
          autocapitalize:'on'
        })
      ]
    });
    this.view=new EditorView({state,parent:options.parent});
    this.dom=this.view.dom;
  }

  get isConnected():boolean {return this.dom.isConnected;}
  get value():string {return this.view.state.doc.toString();}
  get selectionStart():number {return this.view.state.selection.main.from;}
  get selectionEnd():number {return this.view.state.selection.main.to;}
  get hasFocus():boolean {return this.view.hasFocus;}

  focus():void {this.view.focus();}

  setSelectionRange(from:number,to:number):void {
    const len=this.view.state.doc.length;
    const a=Math.max(0,Math.min(len,from)),b=Math.max(a,Math.min(len,to));
    this.view.dispatch({selection:EditorSelection.range(a,b)});
  }

  replaceRange(text:string,from:number,to:number,selectEnd=false):void {
    const len=this.view.state.doc.length;
    const a=Math.max(0,Math.min(len,from)),b=Math.max(a,Math.min(len,to));
    this.view.dispatch({
      changes:{from:a,to:b,insert:text},
      selection:selectEnd?EditorSelection.cursor(a+text.length):undefined
    });
  }

  setValue(text:string):void {
    const cur=this.value;
    if(cur===text)return;
    const sel=this.view.state.selection.main;
    this.view.dispatch({
      changes:{from:0,to:cur.length,insert:text},
      selection:EditorSelection.range(Math.min(sel.from,text.length),Math.min(sel.to,text.length))
    });
  }

  applyFormat(action:FormatAction):void {
    const doc=this.value;
    const sel=this.view.state.selection.main;
    let res:TextEditResult;
    if(action==='h1')res=applyHeading(doc,sel.from,sel.to,1);
    else if(action==='h2')res=applyHeading(doc,sel.from,sel.to,2);
    else if(action==='normal')res=applyHeading(doc,sel.from,sel.to,0);
    else if(action==='bold')res=toggleInline(doc,sel.from,sel.to,'**','**');
    else if(action==='italic')res=toggleInline(doc,sel.from,sel.to,'*','*');
    else if(action==='underline')res=toggleInline(doc,sel.from,sel.to,'<u>','</u>');
    else if(action==='strike')res=toggleInline(doc,sel.from,sel.to,'~~','~~');
    else if(action==='bullet')res=applyList(doc,sel.from,sel.to,'bullet');
    else if(action==='checkbox')res=applyList(doc,sel.from,sel.to,'checkbox');
    else res=clearFormatting(doc,sel.from,sel.to);
    this.view.dispatch({
      changes:{from:0,to:doc.length,insert:res.doc},
      selection:EditorSelection.range(res.from,res.to)
    });
    this.view.focus();
  }

  selectionRect():DOMRect|null {
    const sel=this.view.state.selection.main;
    if(sel.empty)return null;
    const start=this.view.coordsAtPos(sel.from);
    const end=this.view.coordsAtPos(sel.to);
    if(!start||!end)return null;
    const left=Math.min(start.left,end.left);
    const right=Math.max(start.right,end.right);
    const top=Math.min(start.top,end.top);
    const bottom=Math.max(start.bottom,end.bottom);
    return new DOMRect(left,top,Math.max(1,right-left),Math.max(1,bottom-top));
  }

  revealCaret(scroller:HTMLElement,bottomReserve=0):void {
    const head=this.view.state.selection.main.head;
    const coords=this.view.coordsAtPos(head);
    if(!coords)return;
    const scrollerRect=scroller.getBoundingClientRect();
    const visibleBottom=scrollerRect.bottom-bottomReserve;
    const margin=36;
    if(coords.bottom+margin>visibleBottom)
      scroller.scrollTop+=coords.bottom+margin-visibleBottom;
    else if(coords.top-16<scrollerRect.top)
      scroller.scrollTop-=scrollerRect.top-(coords.top-16);
  }

  destroy():void {this.view.destroy();}
}
