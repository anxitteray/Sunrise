/** Fractional webview bounds must not masquerade as a software keyboard. */
export function keyboardInset(contentBottom:number,viewportBottom:number):number {
  const overlap=Math.round(contentBottom-viewportBottom);
  return overlap>4?overlap:0;
}

/** Reserve only the native side strip the host has NOT already kept outside
 * this pane. Android landscape can inset the left edge but not its right nav. */
export function horizontalInsets(bounds:{left:number;right:number},viewportWidth:number,safeLeft:number,safeRight:number):{left:number;right:number} {
  const remaining=(safe:number,overlap:number)=>Math.max(0,Math.round(Math.min(safe,overlap)));
  return {left:remaining(safeLeft,safeLeft-bounds.left),right:remaining(safeRight,bounds.right-viewportWidth+safeRight)};
}
