import { App, Notice, Platform } from 'obsidian';
import { CalendarEvent, eventEndDate, taskTitle } from './model';

export function taskShareText(event:CalendarEvent):string {
  const parts=[taskTitle(event.title).label];
  if(event.date)parts.push(event.date+(event.allDay?' (all day)':' '+event.start)+(eventEndDate(event)!==event.date?' → '+eventEndDate(event)+(event.allDay?'':' '+event.end):event.allDay?'':' – '+event.end));
  if(event.notes)parts.push(event.notes);return parts.join('\n\n');
}
/** Invoke while the user's click still owns browser share permission. */
export async function shareTask(app:App,event:CalendarEvent):Promise<void> {
  const text=taskShareText(event);
  try{
    if(typeof navigator.share==='function'){await navigator.share({title:taskTitle(event.title).label,text});return;}
    // Official Obsidian mobile adapter opens the native sheet for a plain-text
    // cache export. It does not create a Markdown file or switch the active leaf.
    const adapter=app.vault.adapter as typeof app.vault.adapter&{exportTextFile?:(text:string,name:string)=>Promise<void>};
    if(Platform.isMobileApp&&adapter.exportTextFile){await adapter.exportTextFile(text,'Sunrise task.txt');return;}
    await navigator.clipboard.writeText(text);new Notice('Task copied. Paste it into your reminder app.');
  }catch(error){if(error instanceof Error&&(error.name==='AbortError'||/cancel|dismiss/i.test(error.message)))return;new Notice('Could not share task: '+String(error));}
}

export function noteShareText(note:{title:string;body:string}):string {
  return [note.title.trim(),note.body.trim()].filter(Boolean).join('\n\n');
}
/** Invoke while the user's click still owns browser share permission. */
export async function shareNote(app:App,note:{title:string;body:string}):Promise<void> {
  const text=noteShareText(note);
  try{
    if(typeof navigator.share==='function'){await navigator.share({title:note.title||'Sunrise note',text});return;}
    const adapter=app.vault.adapter as typeof app.vault.adapter&{exportTextFile?:(text:string,name:string)=>Promise<void>};
    if(Platform.isMobileApp&&adapter.exportTextFile){await adapter.exportTextFile(text,'Sunrise note.txt');return;}
    await navigator.clipboard.writeText(text);new Notice('Note copied. Paste it where you want to share it.');
  }catch(error){if(error instanceof Error&&(error.name==='AbortError'||/cancel|dismiss/i.test(error.message)))return;new Notice('Could not share note: '+String(error));}
}
