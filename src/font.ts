import type { Component } from 'obsidian';
import interRegular from '../assets/InterVariable.woff2';
import interItalic from '../assets/InterVariable-Italic.woff2';
import googleSansFlex from '../assets/GoogleSansFlexVariable.woff2';
import quattroRegular from '../assets/iAWriterQuattroS-Regular.woff2';
import quattroBold from '../assets/iAWriterQuattroS-Bold.woff2';
import quattroItalic from '../assets/iAWriterQuattroS-Italic.woff2';
import quattroBoldItalic from '../assets/iAWriterQuattroS-BoldItalic.woff2';

export type SunriseFont='inter'|'google-sans-flex'|'ia-writer-quattro';
const SYSTEM='Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif';
export const FONT_CHOICES:Record<SunriseFont,{label:string;stack:string}>={
  inter:{label:'Inter (default)',stack:`"Sunrise Inter",${SYSTEM}`},
  'google-sans-flex':{label:'Google Sans Flex',stack:`"Google Sans Flex",${SYSTEM}`},
  'ia-writer-quattro':{label:'iA Writer Quattro',stack:`"iA Writer Quattro S","iA Writer Quattro",${SYSTEM}`},
};
export function validFont(value:unknown):value is SunriseFont {return typeof value==='string'&&value in FONT_CHOICES;}
export function applyFontChoice(value:SunriseFont,doc=document):void {
  doc.documentElement.style.setProperty('--sunrise-font',FONT_CHOICES[value].stack);
  doc.documentElement.dataset.sunriseFont=value;
}
/** Bundled data URLs work offline in desktop, Android and iOS WebViews alike. */
export async function installFonts(owner:Component):Promise<void> {
  if(typeof FontFace==='undefined'||!document.fonts)return;
  let active=true;
  const faces=[
    new FontFace('Sunrise Inter',`url(${interRegular})`,{weight:'100 900',style:'normal',display:'swap'}),
    new FontFace('Sunrise Inter',`url(${interItalic})`,{weight:'100 900',style:'italic',display:'swap'}),
    new FontFace('Google Sans Flex',`url(${googleSansFlex})`,{weight:'100 1000',style:'normal',display:'swap'}),
    new FontFace('iA Writer Quattro S',`url(${quattroRegular})`,{weight:'400',style:'normal',display:'swap'}),
    new FontFace('iA Writer Quattro S',`url(${quattroBold})`,{weight:'700',style:'normal',display:'swap'}),
    new FontFace('iA Writer Quattro S',`url(${quattroItalic})`,{weight:'400',style:'italic',display:'swap'}),
    new FontFace('iA Writer Quattro S',`url(${quattroBoldItalic})`,{weight:'700',style:'italic',display:'swap'}),
  ];
  owner.register(()=>{active=false;for(const face of faces)document.fonts.delete(face);});
  await Promise.all(faces.map(async face=>{try{await face.load();if(active)document.fonts.add(face);}catch{console.warn('Sunrise: a bundled font could not load; using the local system fallback.');}}));
}
