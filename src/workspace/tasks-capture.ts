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
  line:string;
  text:string;
  muted:string;
  accent:string;
  font:string;
}

export function collectBoardColumns(board:HTMLElement):CapturedColumn[] {
  const columns:CapturedColumn[]=[];
  for(const col of Array.from(board.querySelectorAll<HTMLElement>('.rise-task-column'))){
    const title=col.querySelector('.rise-task-column-head h3')?.textContent?.trim()||'Tasks';
    const tasks:CapturedTaskItem[]=[];
    for(const row of Array.from(col.querySelectorAll<HTMLElement>('.rise-task-row'))){
      const label=row.querySelector('.rise-task-title')?.textContent?.trim()||row.querySelector('.rise-task-name')?.textContent?.trim()||'';
      if(!label)continue;
      const metaParts=Array.from(row.querySelectorAll<HTMLElement>('.rise-task-date,.rise-task-meta,.rise-task-list-tag'))
        .map(el=>el.textContent?.trim()||'')
        .filter(Boolean);
      const box=row.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const done=!!box?.checked||row.classList.contains('is-done');
      const starred=!!row.querySelector('.rise-task-star.is-active,[aria-pressed="true"].rise-task-star');
      tasks.push({title:label,meta:metaParts.join(' · '),done,starred});
    }
    const compText=col.querySelector('.rise-completed-toggle')?.textContent?.trim()||'';
    const m=compText.match(/(\d+)/);
    const completedCount=m?Number(m[1]):0;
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
      // Try breaking at last space if ASCII word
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
    bg:pick('--r-bg','#f7f7fc'),
    panel:pick('--r-panel','#ffffff'),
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

export function renderBoardCanvas(columns:readonly CapturedColumn[],theme:BoardCaptureTheme,dateLabel:string):HTMLCanvasElement {
  const pad=28,gap=18,colW=300,colsPerRow=Math.max(1,Math.min(3,columns.length));
  const totalW=pad*2+colsPerRow*colW+(colsPerRow-1)*gap;
  const headerH=42;
  const measureCanvas=document.createElement('canvas');
  const mctx=measureCanvas.getContext('2d')!;
  const bodyFont=`400 13px ${theme.font}`;
  const metaFont=`400 11px ${theme.font}`;
  const titleFont=`700 15px ${theme.font}`;
  const textMaxW=colW-54;

  interface MeasuredTask { item:CapturedTaskItem; lines:string[]; height:number; }
  interface MeasuredCol { col:CapturedColumn; items:MeasuredTask[]; height:number; }

  const measured:MeasuredCol[]=columns.map(col=>{
    mctx.font=bodyFont;
    const measure=(s:string)=>mctx.measureText(s).width;
    const items=col.tasks.map(item=>{
      const lines=wrapCanvasText(measure,item.title,textMaxW);
      const h=lines.length*18+(item.meta?16:0)+12;
      return {item,lines,height:h};
    });
    const bodyH=items.length?items.reduce((sum,it)=>sum+it.height,0):28;
    const footerH=col.completedCount>0?24:0;
    return {col,items,height:44+bodyH+footerH+14};
  });

  // Pack columns into rows of colsPerRow
  const rows:MeasuredCol[][]=[];
  for(let i=0;i<measured.length;i+=colsPerRow)rows.push(measured.slice(i,i+colsPerRow));
  const rowHeights=rows.map(row=>Math.max(...row.map(c=>c.height),90));
  const totalH=pad*2+headerH+rowHeights.reduce((a,b)=>a+b,0)+Math.max(0,rows.length-1)*gap;

  const scale=2;
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(totalW*scale);
  canvas.height=Math.ceil(totalH*scale);
  const ctx=canvas.getContext('2d')!;
  ctx.scale(scale,scale);

  // Background
  ctx.fillStyle=theme.bg;
  ctx.fillRect(0,0,totalW,totalH);

  // Header
  ctx.fillStyle=theme.text;
  ctx.font=`700 18px ${theme.font}`;
  ctx.textBaseline='top';
  ctx.fillText('Sunrise Tasks',pad,pad);
  ctx.fillStyle=theme.muted;
  ctx.font=`500 12px ${theme.font}`;
  ctx.fillText(dateLabel,pad,pad+22);

  let y=pad+headerH;
  for(let r=0;r<rows.length;r++){
    const row=rows[r],rowH=rowHeights[r];
    for(let c=0;c<row.length;c++){
      const mc=row[c];
      const x=pad+c*(colW+gap);
      roundRect(ctx,x,y,colW,rowH,12);
      ctx.fillStyle=theme.panel;
      ctx.fill();
      ctx.strokeStyle=theme.line;
      ctx.lineWidth=1;
      ctx.stroke();

      // Column title
      ctx.fillStyle=theme.text;
      ctx.font=titleFont;
      ctx.fillText(mc.col.title,x+16,y+14,colW-32);

      // Divider
      ctx.beginPath();
      ctx.moveTo(x+12,y+38);
      ctx.lineTo(x+colW-12,y+38);
      ctx.strokeStyle=theme.line;
      ctx.stroke();

      let ty=y+46;
      if(!mc.items.length){
        ctx.fillStyle=theme.muted;
        ctx.font=metaFont;
        ctx.fillText('No tasks',x+16,ty+4);
      }
      for(const mt of mc.items){
        // Checkbox
        roundRect(ctx,x+16,ty+2,14,14,3.5);
        if(mt.item.done){
          ctx.fillStyle=theme.accent;
          ctx.fill();
          ctx.strokeStyle='#ffffff';
          ctx.lineWidth=1.8;
          ctx.beginPath();
          ctx.moveTo(x+19.5,ty+9);
          ctx.lineTo(x+22.2,ty+11.8);
          ctx.lineTo(x+27,ty+6);
          ctx.stroke();
        }else{
          ctx.strokeStyle=theme.muted;
          ctx.lineWidth=1.3;
          ctx.stroke();
        }

        // Title lines
        ctx.fillStyle=mt.item.done?theme.muted:theme.text;
        ctx.font=bodyFont;
        for(let li=0;li<mt.lines.length;li++){
          const ly=ty+li*18;
          ctx.fillText(mt.lines[li],x+38,ly);
          if(mt.item.done){
            const w=Math.min(textMaxW,ctx.measureText(mt.lines[li]).width);
            ctx.beginPath();
            ctx.moveTo(x+38,ly+7);
            ctx.lineTo(x+38+w,ly+7);
            ctx.strokeStyle=theme.muted;
            ctx.lineWidth=1;
            ctx.stroke();
          }
        }
        if(mt.item.starred){
          ctx.fillStyle=theme.accent;
          ctx.font=`700 12px ${theme.font}`;
          ctx.fillText('★',x+colW-22,ty);
        }
        if(mt.item.meta){
          ctx.fillStyle=theme.muted;
          ctx.font=metaFont;
          ctx.fillText(mt.item.meta,x+38,ty+mt.lines.length*18+1,textMaxW);
        }
        ty+=mt.height;
      }
      if(mc.col.completedCount>0){
        ctx.fillStyle=theme.muted;
        ctx.font=metaFont;
        ctx.fillText(`Completed (${mc.col.completedCount})`,x+16,ty+4);
      }
    }
    y+=rowH+gap;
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
  doc.write(`<!doctype html><html><head><title>Sunrise Tasks</title><style>@page{margin:10mm;}body{margin:0;text-align:center;background:#fff;}img{max-width:100%;height:auto;display:block;margin:0 auto;}</style></head><body><img src="${dataUrl}" alt="Sunrise Tasks"/></body></html>`);
  doc.close();
  const run=()=>{
    try{frame.contentWindow?.focus();frame.contentWindow?.print();}finally{window.setTimeout(()=>frame.remove(),2000);}
  };
  const img=doc.querySelector('img');
  if(img&&!img.complete)img.onload=run;else window.setTimeout(run,60);
}
