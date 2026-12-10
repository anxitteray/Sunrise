import { fuzzyTextMatch } from '../search-core';

/** Obsidian's metadata cache, not raw Markdown regexes, identifies inline tags. */
export function noteTags(inline:readonly {tag:string}[]|undefined,frontmatter:unknown):string[] {
  const tags=(value:unknown):string[]=>Array.isArray(value)?value.flatMap(tags):typeof value==='string'?value.split(/[\s,]+/).filter(Boolean):[];
  return [...new Set([...(inline??[]).map(item=>item.tag),...tags(frontmatter)].map(tag=>'#'+tag.replace(/^#+/,'')).filter(tag=>tag.length>1))];
}
export function matchesNote(note:{title:string;body:string;tags?:string[]},query:string):boolean {
  const tags=(note.tags??[]).map(tag=>tag.toLocaleLowerCase());
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(token=>token.startsWith('#')?tags.some(tag=>tag===token||tag.startsWith(token+'/')):fuzzyTextMatch(note.title,note.body,token));
}
