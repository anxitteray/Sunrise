/** A mobile-selected File can depend on the live native input/URI grant.
 * Keep that input outside the rerendered editor until ALL async reads finish. */
export class ImagePicker {
  readonly input:HTMLInputElement;
  private active=true;
  constructor(private doc:Document,receive:(files:readonly File[])=>Promise<void>,private closed:()=>void,failed:(error:unknown)=>void) {
    this.input=doc.createElement('input');this.input.type='file';this.input.accept='image/*';this.input.multiple=true;this.input.hidden=true;
    this.input.setAttribute('aria-label','Choose images');
    this.input.addEventListener('change',()=>{if(!this.active)return;void (async()=>{try{await receive(Array.from(this.input.files??[]));}catch(error){failed(error);}finally{this.close();}})();},{once:true});
    this.input.addEventListener('cancel',()=>this.close(),{once:true});
  }
  open():void {if(!this.active)return;this.doc.body.appendChild(this.input);try{this.input.click();}catch(error){this.close();throw error;}}
  close():void {if(!this.active)return;this.active=false;this.input.remove();this.closed();}
}
