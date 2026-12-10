import { setIcon } from 'obsidian';
import { prepareNativeInput } from '../native-inputs';

export function action(parent:HTMLElement,label:string,run:()=>void,icon?:string,cls=''):HTMLButtonElement {
  const button=parent.createEl('button',{cls:icon?'rise-icon '+cls:cls,text:icon?undefined:label,attr:{type:'button','aria-label':label}});
  if(icon){setIcon(button,icon);button.title=label;}button.addEventListener('click',run);return button;
}

/** Search replaces a toolbar row, rather than permanently taking another one. */
export function compactSearch(parent:HTMLElement,label:string,value:string,changed:(query:string)=>void):HTMLInputElement {
  const controls=Array.from(parent.children) as HTMLElement[];
  const open=action(parent,label,()=>show(true),'search','rise-search-toggle');
  const input=parent.createEl('input',{cls:'rise-toolbar-search',attr:{type:'search',placeholder:label,'aria-label':label}});input.value=value;
  const close=action(parent,'Cancel',()=>{input.value='';changed('');show(false);open.focus();},undefined,'rise-search-cancel');
  const show=(expanded:boolean,focus=true)=>{for(const control of controls)control.hidden=expanded;open.hidden=expanded;input.hidden=!expanded;close.hidden=!expanded;open.setAttribute('aria-expanded',String(expanded));if(expanded&&focus){prepareNativeInput(input);input.focus();}};
  input.addEventListener('input',()=>changed(input.value));
  input.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close.click();}});
  show(!!value,false);return input;
}
