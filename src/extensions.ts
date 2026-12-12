import type { Component, TFile } from 'obsidian';
import type { CalendarEvent, CalendarDefinition } from './model';
import type { MotionRequest } from './motion';

/** Optional UI ports only. Calendar imports no workspace implementation. */
export interface CalendarExtensionContext {
  compact:boolean;
  editorOpen:boolean;
  events:readonly CalendarEvent[];
  calendars:readonly CalendarDefinition[];
  owner:Component;
  refresh:(motion?:MotionRequest)=>void;
  navigate:(change:()=>void,motion?:MotionRequest)=>void;
  openEvent:(event:CalendarEvent)=>void;
  newEvent:()=>void;
  newTask:(list?:string)=>void;
  saveEvent:(event:CalendarEvent)=>Promise<boolean>;
  changeTheme:()=>void;
}
export interface CalendarExtension {
  renderSidebar?(parent:HTMLElement,context:CalendarExtensionContext):boolean;
  activate?(page:'tasks'|'notes'|'focus',full?:boolean):void;
  renderHeader(parent:HTMLElement,context:CalendarExtensionContext):boolean;
  renderNavigation(parent:HTMLElement,context:CalendarExtensionContext):void;
  renderBody(parent:HTMLElement,context:CalendarExtensionContext):boolean;
  renderAside(parent:HTMLElement,context:CalendarExtensionContext):void;
  renderFooter(parent:HTMLElement,context:CalendarExtensionContext):void;
  owns(file:TFile):boolean;
  openNote?(path:string,context:CalendarExtensionContext):Promise<void>;
  hasDraft():boolean;
  editing():boolean;
  destroy():void;
}
