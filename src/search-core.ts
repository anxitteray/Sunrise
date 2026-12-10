export type SearchKind='event'|'task'|'note';
export interface SearchDocument {kind:SearchKind;id:string;path:string;title:string;body:string}
export interface TextRange {start:number;end:number}
export interface TextMatch extends TextRange {score:number}
export interface SearchResult extends SearchDocument {score:number;titleRanges:TextRange[];bodyRanges:TextRange[]}
export interface GroupedSearchResults {events:SearchResult[];tasks:SearchResult[];notes:SearchResult[];total:number}

const WORD=/[\p{L}\p{N}_]+/gu;
function lower(value:string):string {return value.toLocaleLowerCase();}
function boundary(text:string,index:number):boolean {return index===0||!/[a-z0-9_]/i.test(text[index-1]||'');}

/** Damerau-Levenshtein with an early cap; adjacent transpositions count as one typo. */
export function editDistance(a:string,b:string,max=2):number {
  if(Math.abs(a.length-b.length)>max)return max+1;
  const rows:number[][]=[];
  for(let i=0;i<=a.length;i++){rows[i]=[i];for(let j=1;j<=b.length;j++)rows[i][j]=i===0?j:0;}
  for(let i=1;i<=a.length;i++){
    let rowMin=Infinity;
    for(let j=1;j<=b.length;j++){
      const cost=a[i-1]===b[j-1]?0:1;
      let value=Math.min(rows[i-1][j]+1,rows[i][j-1]+1,rows[i-1][j-1]+cost);
      if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])value=Math.min(value,rows[i-2][j-2]+1);
      rows[i][j]=value;rowMin=Math.min(rowMin,value);
    }
    if(rowMin>max)return max+1;
  }
  return rows[a.length][b.length];
}

/** Best exact/prefix/typo-tolerant match for one token, with offsets in the original text. */
export function tokenMatch(token:string,text:string):TextMatch|null {
  const query=lower(token.trim()),source=lower(text);
  if(!query||!source)return null;
  let best:TextMatch|null=null;
  const choose=(start:number,end:number,score:number)=>{if(!best||score>best.score||(score===best.score&&start<best.start))best={start,end,score};};
  let index=source.indexOf(query);
  while(index>=0){
    const score=index===0?125:boundary(source,index)?112:84-Math.min(20,index/100);
    choose(index,index+query.length,score);
    index=source.indexOf(query,index+1);
  }
  if(query.length>2){
    const allowed=query.length<=6?1:2;
    WORD.lastIndex=0;
    for(const match of source.matchAll(WORD)){
      const word=match[0],start=match.index??0;
      if(word.length>32||word.length<query.length-allowed||word.length>query.length+allowed+4)continue;
      if(word[0]!==query[0]&&!word.slice(0,2).includes(query[0]))continue;
      for(const width of [query.length,query.length-1,query.length+1]){
        if(width<2||word.length<width)continue;
        for(let offset=0;offset<=word.length-width;offset++){
          const distance=editDistance(query,word.slice(offset,offset+width),allowed);
          if(distance<=allowed)choose(start+offset,start+offset+width,66-distance*9-(start+offset)/100);
        }
      }
    }
  }
  return best;
}

export function scoreDocument(document:SearchDocument,query:string):SearchResult|null {
  const tokens=lower(query).split(/\s+/).filter(Boolean);
  if(!tokens.length)return null;
  const titleRanges:TextRange[]=[],bodyRanges:TextRange[]=[];let score=0,tier=1;
  for(const token of tokens){
    const title=tokenMatch(token,document.title),body=tokenMatch(token,document.body);
    if(!title&&!body)return null;
    if(title){titleRanges.push({start:title.start,end:title.end});tier=Math.max(tier,title.start===0?3:2);}
    if(body)bodyRanges.push({start:body.start,end:body.end});
    score+=Math.max((title?.score??0)+35,body?.score??0);
  }
  return {...document,score:tier*1000+score,titleRanges,bodyRanges};
}

export function searchDocuments(documents:readonly SearchDocument[],query:string,perGroup=8):GroupedSearchResults {
  const results=documents.map(document=>scoreDocument(document,query)).filter((result):result is SearchResult=>!!result)
    .sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title)||a.path.localeCompare(b.path));
  const pick=(kind:SearchKind)=>results.filter(result=>result.kind===kind).slice(0,perGroup);
  return {events:pick('event'),tasks:pick('task'),notes:pick('note'),total:results.length};
}

export function fuzzyTextMatch(title:string,body:string,query:string):boolean {
  if(!query.trim())return true;
  return !!scoreDocument({kind:'note',id:'',path:'',title,body},query);
}

export function mergeRanges(ranges:readonly TextRange[],length:number):TextRange[] {
  const sorted=ranges.filter(range=>range.end>range.start&&range.start<length).map(range=>({start:Math.max(0,range.start),end:Math.min(length,range.end)})).sort((a,b)=>a.start-b.start||a.end-b.end);
  const merged:TextRange[]=[];
  for(const range of sorted){const last=merged[merged.length-1];if(last&&range.start<=last.end)last.end=Math.max(last.end,range.end);else merged.push({...range});}
  return merged;
}
