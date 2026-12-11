import { eventBody, splitEventDocument } from '../document';

export interface WorkspaceNote {id:string;path?:string;title:string;body:string;pinned:boolean;pinnedAt?:number;archived:boolean;cover?:string;coverPosition?:number;source?:string;modified:number;added?:number;removed?:boolean;origin?:'manual'|'folder'|'created';tags?:string[]}
export const NOTE_FIELDS=['cover','sunrise_cover_position','sunrise_note','sunrise_id','sunrise_title','sunrise_pinned','sunrise_pinned_at','sunrise_archived','sunrise_added','sunrise_hidden','sunrise_source'] as const;
export function clampCoverPosition(value:number):number {return Math.round(Math.max(0,Math.min(100,value)));}
export function noteError(note:WorkspaceNote):string|null {return note.title.trim()||note.body.trim()?null:'Add a title or some note text first.';}
export function mergeNote(base:WorkspaceNote,draft:WorkspaceNote,latest:WorkspaceNote):WorkspaceNote {
  const result={...latest};
  for(const field of ['id','title','body','pinned','pinnedAt','archived','cover','coverPosition','removed','origin'] as const){
    if(draft[field]===base[field])continue;
    if(latest[field]!==base[field]&&latest[field]!==draft[field])throw new Error(`This note’s ${field} changed outside Sunrise. Your draft is kept; reopen the note before saving.`);
    Object.assign(result,{[field]:draft[field]});
  }
  return result;
}
/** App-owned fields are namespaced; ordinary note type/title/tags stay untouched. */
export function noteDocument(note:WorkspaceNote,previous:string|undefined,extraYaml=''):string {
  const values:Record<string,unknown>={sunrise_note:!note.removed,sunrise_id:note.id,sunrise_title:note.title,sunrise_pinned:note.pinned,sunrise_archived:note.archived};
  if(note.cover)values.cover=note.cover;
  if(note.cover&&note.coverPosition!==undefined&&Number.isFinite(note.coverPosition))values.sunrise_cover_position=clampCoverPosition(note.coverPosition);
  if(note.pinned&&note.pinnedAt!==undefined)values.sunrise_pinned_at=new Date(note.pinnedAt).toISOString();
  if(note.added!==undefined)values.sunrise_added=new Date(note.added).toISOString();
  if(note.removed)values.sunrise_hidden=true;
  if(note.origin)values.sunrise_source=note.origin;
  const yaml=Object.entries(values).map(([key,value])=>`${key}: ${JSON.stringify(value)}`).join('\n')+(extraYaml.trim()?'\n'+extraYaml.trim():'');
  const parsed=previous===undefined?null:splitEventDocument(previous);
  const body=previous!==undefined&&!parsed&&previous===note.body?previous:eventBody(previous,note.body);
  return `---\n${yaml}\n---\n${body}`;
}
