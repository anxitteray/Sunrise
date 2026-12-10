/** Obsidian's file explorer supplies an obsidian://open URI via HTML drag data.
 * Accept one local-vault Markdown link only, never arbitrary text or remote URLs. */
export function droppedNotePath(text:string,vaultName:string):string|null {
  const entries=text.split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!line.startsWith('#'));
  if(entries.length!==1)return null;
  const value=entries[0];
  if(value.startsWith('[[')&&value.endsWith(']]'))return value.slice(2,-2).split('|')[0].split('#')[0]||null;
  try {
    const url=new URL(value);
    if(url.protocol!=='obsidian:'||url.hostname!=='open')return null;
    const vault=url.searchParams.get('vault');if(vault&&vault!==vaultName)return null;
    return url.searchParams.get('file')||null;
  }catch{return null;}
}
