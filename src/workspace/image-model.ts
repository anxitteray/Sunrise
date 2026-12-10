export interface NoteImage {target:string;alt:string;start:number;end:number}
/** Extract image embeds, not links, code examples, HTML or executable URL schemes. */
export function noteImages(markdown:string):NoteImage[] {
  const blank=(value:string)=>value.replace(/[^\r\n]/g,' ');
  const text=markdown.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\S\r\n]*$/gm,blank).replace(/(`+)[\s\S]*?\1/g,blank).replace(/<!--[\s\S]*?-->/g,blank);
  const pattern=/!\[\[([^\]\r\n]+)\]\]|!\[([^\]\r\n]*)\]\(/g,images:NoteImage[]=[];
  let match:RegExpExecArray|null;
  while((match=pattern.exec(text))){
    let escapes=0;for(let index=match.index-1;index>=0&&text[index]==='\\';index--)escapes++;if(escapes%2)continue;
    if(match[1]){images.push({target:match[1].split('|')[0].trim(),alt:match[1].split('|')[0].split('/').pop()||'',start:match.index,end:pattern.lastIndex});continue;}
    let index=pattern.lastIndex;while(/\s/.test(text[index]??'')&&index<text.length)index++;
    let target='';const angle=text[index]==='<';if(angle)index++;let depth=0,closed=false;
    for(;index<text.length;index++){
      const char=text[index];if(char==='\\'&&index+1<text.length){target+=text[++index];continue;}
      if(angle&&char==='>'){index++;closed=true;break;}
      if(!angle){if(char==='(')depth++;else if(char===')'){if(!depth){closed=true;break;}depth--;}if(/\s/.test(char)&&!depth){closed=true;break;}}
      if(char==='\n'||char==='\r')break;target+=char;
    }
    if(!closed||!target)continue;
    // Skip an optional quoted title and locate the closing image delimiter.
    if(text[index]!==')'){const rest=text.slice(index).match(/^\s*(?:"[^"\n]*"|'[^'\n]*')?\s*\)/);if(!rest)continue;index+=rest[0].length-1;}
    pattern.lastIndex=index+1;images.push({target,alt:match[2]||'',start:match.index,end:index+1});
  }
  return images;
}
export function withoutImageRange(markdown:string,start:number,end:number):string {return markdown.slice(0,start)+markdown.slice(end);}
export function withoutNoteImages(markdown:string):string {let text=markdown;for(const image of noteImages(markdown).reverse())text=withoutImageRange(text,image.start,image.end);return text;}
export function imageExcerpt(markdown:string):string {let text=markdown;for(const image of noteImages(markdown).reverse())text=text.slice(0,image.start)+text.slice(image.end);return text.replace(/^\s*#{1,6}\s+/gm,'').trim().slice(0,800);}
