import type { App } from 'obsidian';

export interface CapturedTaskItem {
  title:string;
  meta:string;
  done:boolean;
  starred:boolean;
}

export interface CapturedColumn {
  title:string;
  tasks:CapturedTaskItem[];
  completedCount:number;
}

export interface BoardCaptureTheme {
  bg:string;
  panel:string;
  cardBg:string;
  line:string;
  text:string;
  muted:string;
  accent:string;
  font:string;
}

function readTaskTitle(row:HTMLElement):string {
  const copy=row.querySelector<HTMLElement>('.rise-task-copy');
  if(copy){
    // Clone or read direct text nodes excluding .rise-task-meta
    let text='';
    for(const node of Array.from(copy.childNodes)){
      if(node.nodeType===3)text+=node.textContent||'';
      else if(node instanceof HTMLElement&&!node.classList.contains('rise-task-meta'))text+=node.textContent||'';
    }
    const clean=text.trim();
    if(clean)return clean;
    const aria=copy.getAttribute('aria-label')?.trim();
    if(aria)return aria;
  }
  return row.querySelector('.rise-task-title,.rise-task-name')?.textContent?.trim()||'';
}

export function collectBoardColumns(board:HTMLElement):CapturedColumn[] {
  const columns:CapturedColumn[]=[];
  for(const col of Array.from(board.querySelectorAll<HTMLElement>('.rise-task-column'))){
    const title=col.querySelector('.rise-task-column-head h3')?.textContent?.trim()||'Tasks';
    const tasks:CapturedTaskItem[]=[];
    const body=col.querySelector<HTMLElement>('.rise-task-column-body')??col;
    // Direct active tasks in column body + any visible completed tasks if expanded
    const rows=Array.from(body.querySelectorAll<HTMLElement>('.rise-workspace-task,.rise-task-row'));
    for(const row of rows){
      // Skip collapsed <details> completed items so we show completedCount cleanly unless expanded
      const details=row.closest('details');
      if(details&&!details.open)continue;
      const label=readTaskTitle(row);
      if(!label)continue;
      const metaEl=row.querySelector<HTMLElement>('.rise-task-meta');
      const meta=metaEl
        ? (metaEl.textContent||'').replace(/\s+/g,' ').replace(/^\s*·\s*/,'').trim()
        : Array.from(row.querySelectorAll<HTMLElement>('.rise-task-date-pill,.rise-task-date,.rise-task-list-name'))
            .map(el=>el.textContent?.trim()||'')
            .filter(Boolean)
            .join(' · ');
      const checkBtn=row.querySelector<HTMLElement>('.rise-task-check');
      const box=row.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const done=checkBtn?.getAttribute('aria-checked')==='true'||!!box?.checked||row.classList.contains('is-done');
      const starred=!!row.querySelector('.rise-task-star.is-active,[aria-pressed="true"].rise-task-star');
      tasks.push({title:label,meta,done,starred});
    }
    const compSummary=col.querySelector('.rise-task-completed summary,.rise-completed-toggle')?.textContent?.trim()||'';
    const m=compSummary.match(/(\d+)/);
    const completedDetails=col.querySelector<HTMLDetailsElement>('.rise-task-completed');
    const completedCount=m&&(!completedDetails||!completedDetails.open)?Number(m[1]):0;
    columns.push({title,tasks,completedCount});
  }
  return columns;
}

export function wrapCanvasText(measure:(s:string)=>number,text:string,maxWidth:number):string[] {
  if(!text)return [''];
  const lines:string[]=[];
  let current='';
  for(const ch of Array.from(text)){
    if(ch==='\n'){lines.push(current);current='';continue;}
    const next=current+ch;
    if(current&&measure(next)>maxWidth){
      const spaceIdx=current.lastIndexOf(' ');
      if(spaceIdx>0&&spaceIdx>=current.length-18&&ch!==' '){
        lines.push(current.slice(0,spaceIdx));
        current=current.slice(spaceIdx+1)+ch;
      }else{
        lines.push(current);
        current=ch===' '?'':ch;
      }
    }else current=next;
  }
  if(current||!lines.length)lines.push(current);
  return lines;
}

export function readCaptureTheme(root:HTMLElement):BoardCaptureTheme {
  const css=getComputedStyle(root);
  const pick=(name:string,fallback:string)=>css.getPropertyValue(name).trim()||fallback;
  return {
    bg:pick('--r-side','#f7f7fc'),
    panel:pick('--r-panel','#ffffff'),
    cardBg:pick('--r-bg','#ffffff'),
    line:pick('--r-line','#e4e3ee'),
    text:pick('--r-text','#373649'),
    muted:pick('--r-muted','#7e7d91'),
    accent:pick('--r-purple','#7161ec'),
    font:pick('--sunrise-font','Inter, -apple-system, BlinkMacSystemFont, sans-serif')
  };
}

function roundRect(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,r:number):void {
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}

/**
 * Renders the entire Tasks board as a true horizontal Kanban image
 * (all columns side-by-side in one row, full height for every task past the viewport).
 */
export function renderBoardCanvas(columns:readonly CapturedColumn[],theme:BoardCaptureTheme,dateLabel:string):HTMLCanvasElement {
  const pad=28,gap=16,colW=288;
  const colCount=Math.max(1,columns.length);
  const totalW=pad*2+colCount*colW+(colCount-1)*gap;
  const headerH=44;
  const measureCanvas=document.createElement('canvas');
  const mctx=measureCanvas.getContext('2d')!;
  const bodyFont=`400 13px ${theme.font}`;
  const metaFont=`400 11px ${theme.font}`;
  const titleFont=`700 15px ${theme.font}`;
  const cardPadX=12,cardPadY=10,cardGap=8;
  const textMaxW=colW-24-cardPadX*2-24-16;

  interface MeasuredTask { item:CapturedTaskItem; lines:string[]; height:number; }
  interface MeasuredCol { col:CapturedColumn; items:MeasuredTask[]; height:number; }

  const measured:MeasuredCol[]=columns.map(col=>{
    mctx.font=bodyFont;
    const measure=(s:string)=>mctx.measureText(s).width;
    const items=col.tasks.map(item=>{
      const lines=wrapCanvasText(measure,item.title,textMaxW);
      const h=cardPadY*2+lines.length*18+(item.meta?16:0);
      return {item,lines,height:Math.max(38,h)};
    });
    const listH=items.length
      ? items.reduce((sum,it)=>sum+it.height,0)+cardGap*(items.length-1)
      : 34;
    const compH=col.completedCount>0?26:0;
    return {col,items,height:54+listH+compH+14};
  });

  const maxColH=Math.max(120,...measured.map(c=>c.height));
  const totalH=pad*2+headerH+maxColH;
  // Cap DPR gracefully so very wide/tall boards stay within browser canvas limits
  const maxDim=Math.max(totalW,totalH);
  const dpr=maxDim>6000?1:2;
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(totalW*dpr);
  canvas.height=Math.round(totalH*dpr);
  const ctx=canvas.getContext('2d')!;
  ctx.scale(dpr,dpr);

  // Board background
  ctx.fillStyle=theme.bg;
  ctx.fillRect(0,0,totalW,totalH);

  // Header
  ctx.fillStyle=theme.text;
  ctx.font=`700 18px ${theme.font}`;
  ctx.textBaseline='top';
  ctx.fillText('Sunrise Tasks',pad,pad);
  ctx.fillStyle=theme.muted;
  ctx.font=`400 12px ${theme.font}`;
  ctx.fillText(dateLabel,pad,pad+23);

  // Draw all columns side-by-side in one Kanban row
  const colY=pad+headerH;
  for(let i=0;i<measured.length;i++){
    const mc=measured[i];
    const x=pad+i*(colW+gap);
    const h=mc.height;

    // Kanban column container
    ctx.fillStyle=theme.panel;
    ctx.strokeStyle=theme.line;
    ctx.lineWidth=1;
    roundRect(ctx,x,colY,colW,h,10);
    ctx.fill();
    ctx.stroke();

    // Column title
    ctx.fillStyle=theme.text;
    ctx.font=titleFont;
    ctx.fillText(mc.col.title,x+14,colY+14,colW-28);

    // Header divider
    ctx.strokeStyle=theme.line;
    ctx.beginPath();
    ctx.moveTo(x+14,colY+42);
    ctx.lineTo(x+colW-14,colY+42);
    ctx.stroke();

    let ty=colY+52;
    if(!mc.items.length){
      ctx.fillStyle=theme.muted;
      ctx.font=`400 12px ${theme.font}`;
      ctx.fillText('No tasks',x+14,ty+4);
    }else{
      for(const mt of mc.items){
        const cardX=x+10,cardW=colW-20,cardH=mt.height;
        // Individual task card
        ctx.fillStyle=theme.cardBg;
        ctx.strokeStyle=theme.line;
        ctx.lineWidth=1;
        roundRect(ctx,cardX,ty,cardW,cardH,7);
        ctx.fill();
        ctx.stroke();

        // Checkbox
        const bx=cardX+cardPadX,by=ty+cardPadY+2,bs=13;
        ctx.strokeStyle=mt.item.done?theme.accent:theme.muted;
        ctx.lineWidth=1.5;
        roundRect(ctx,bx,by,bs,bs,3);
        if(mt.item.done){
          ctx.fillStyle=theme.accent;
          ctx.fill();
          ctx.strokeStyle='#ffffff';
          ctx.lineWidth=1.8;
          ctx.beginPath();
          ctx.moveTo(bx+3,by+6.8);
          ctx.lineTo(bx+5.6,by+9.5);
          ctx.lineTo(bx+10.2,by+4);
          ctx.stroke();
        }else{
          ctx.stroke();
        }

        // Task title lines
        const tx=bx+20;
        ctx.fillStyle=mt.item.done?theme.muted:theme.text;
        ctx.font=bodyFont;
        let ly=ty+cardPadY;
        for(const line of mt.lines){
          ctx.fillText(line,tx,ly);
          if(mt.item.done){
            const w=ctx.measureText(line).width;
            ctx.strokeStyle=theme.muted;
            ctx.lineWidth=1;
            ctx.beginPath();
            ctx.moveTo(tx,ly+7);
            ctx.lineTo(tx+w,ly+7);
            ctx.stroke();
          }
          ly+=18;
        }
        if(mt.item.meta){
          ctx.fillStyle=theme.muted;
          ctx.font=metaFont;
          ctx.fillText(mt.item.meta,tx,ly+1,cardW-cardPadX*2-24);
        }
        if(mt.item.starred){
          ctx.fillStyle=theme.accent;
          ctx.font=`700 13px ${theme.font}`;
          ctx.fillText('★',cardX+cardW-18,ty+cardPadY);
        }
        ty+=cardH+cardGap;
      }
    }
    if(mc.col.completedCount>0){
      ctx.fillStyle=theme.muted;
      ctx.font=metaFont;
      ctx.fillText(`Completed (${mc.col.completedCount})`,x+14,colY+h-24);
    }
  }
  return canvas;
}

export async function saveBoardCapturePng(app:App,board:HTMLElement,root:HTMLElement,isMobile:boolean,notify:(msg:string)=>void):Promise<string|null> {
  const cols=collectBoardColumns(board);
  if(!cols.length){notify('No task lists visible to capture.');return null;}
  const now=new Date();
  const stamp=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  const fileStamp=stamp.replace(/[: ]/g,'-');
  const canvas=renderBoardCanvas(cols,readCaptureTheme(root),stamp);
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob){notify('Could not create image.');return null;}
  const folder='Sunrise/Captures';
  if(!(await app.vault.adapter.exists(folder)))await app.vault.createFolder(folder).catch(()=>{});
  const path=`${folder}/Tasks-${fileStamp}.png`;
  const buf=await blob.arrayBuffer();
  await app.vault.createBinary(path,buf);
  if(!isMobile){
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download=`Sunrise-Tasks-${fileStamp}.png`;
    document.body.appendChild(link);link.click();link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),4000);
  }
  notify(`Saved capture: ${path}`);
  return path;
}

export function printBoardCapture(board:HTMLElement,root:HTMLElement,notify:(msg:string)=>void):void {
  const cols=collectBoardColumns(board);
  if(!cols.length){notify('No task lists visible to print.');return;}
  const now=new Date();
  const stamp=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  const canvas=renderBoardCanvas(cols,readCaptureTheme(root),stamp);
  const dataUrl=canvas.toDataURL('image/png');
  const frame=document.createElement('iframe');
  frame.style.position='fixed';frame.style.width='0';frame.style.height='0';frame.style.border='0';frame.style.opacity='0';
  document.body.appendChild(frame);
  const doc=frame.contentDocument;
  if(!doc||!frame.contentWindow){frame.remove();notify('Print is not available here.');return;}
  doc.open();
  doc.write(`<!doctype html><html><head><title>Sunrise Tasks</title><style>@page{margin:10mm;size:landscape;}body{margin:0;text-align:center;background:#fff;}img{max-width:100%;height:auto;display:block;margin:0 auto;}</style></head><body><img src="${dataUrl}" alt="Sunrise Tasks"/></body></html>`);
  doc.close();
  const cleanup=()=>{window.setTimeout(()=>frame.remove(),1500);};
  const win=frame.contentWindow;
  const img=doc.querySelector('img');
  const trigger=()=>{try{win.focus();win.print();}finally{cleanup();}};
  if(img&&!img.complete){img.onload=trigger;img.onerror=cleanup;}
  else window.setTimeout(trigger,50);
}
