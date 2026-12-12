import test from 'node:test';
import assert from 'node:assert/strict';
import { appendSyncLog, dedupeEventsByUid, formatSyncLogEntry, iCloudCalendarKey, iCloudEventHash, isICloudCalendarHidden, isICloudTwoWayEnabled, mapAppleColorToSunrise, maskAppleId, normalizedEventUid, parentCalendarHome, parseCalendarList, parseCalendarResponses, parseHrefInside, pendingPushMap, resolveFocusICloudCalendar, resolveICloudUrl, shouldProbeMissingLocalEvent, shouldStayLocal, syncLogEntries, targetICloudCalendar, withPendingPushMap, xmlTagValues } from '../src/icloud-core';
import { exportIcs, parseIcs, patchIcs } from '../src/ics';
import { isTaskDone, toggleEventTask } from '../src/model';

test('Apple calendar-color parses from CalDAV PROPFIND and maps to nearest Sunrise palette color',()=>{
 const xml=`<?xml version="1.0" encoding="UTF-8"?>
<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:A="http://apple.com/ns/ical/">
  <response>
    <href>/123/calendars/home/</href>
    <propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname><A:calendar-color>#FF2968FF</A:calendar-color></prop><status>HTTP/1.1 200 OK</status></propstat>
  </response>
</multistatus>`;
 const list=parseCalendarList(xml,'https://p42-caldav.icloud.com/123/calendars/');
 assert.equal(list[0].color,'#FF2968FF');
 assert.equal(mapAppleColorToSunrise('#EE000EFF'),'notion-red');
 assert.equal(mapAppleColorToSunrise('#2EA043'),'notion-green');
 assert.equal(mapAppleColorToSunrise('#7463E6FF'),'purple');
 assert.equal(mapAppleColorToSunrise(undefined),'notion-blue');
});

test('iCloud target matches strictly by permanent icloudHref or exact enabled name and never falls back to another calendar',()=>{
 const calendars=[{href:'https://x/focus/',name:'Focus'},{href:'https://x/work/',name:'Work Renamed'}];
 assert.equal(targetICloudCalendar({calendar:'work'} as never,'Old Local Name',calendars,['https://x/focus/','https://x/work/'],'https://x/work/')?.href,'https://x/work/');
 assert.equal(targetICloudCalendar({calendar:'work'} as never,'Work Renamed',calendars,['https://x/focus/','https://x/work/'])?.href,'https://x/work/');
 // Local-only calendar with no matching icloudHref or name must NOT fall back to Focus (enabled[0])
 assert.equal(targetICloudCalendar({calendar:'other'} as never,'Other',calendars,['https://x/focus/','https://x/work/']),undefined);
 // Disabled icloudHref must NOT fall back to Focus either
 assert.equal(targetICloudCalendar({calendar:'work'} as never,'Work Renamed',calendars,['https://x/focus/'],'https://x/work/'),undefined);
});
test('undated or archived items stay local',()=>{
 assert.equal(shouldStayLocal({date:'',archived:false} as never),true);
 assert.equal(shouldStayLocal({date:'2026-12-07',archived:true} as never),true);
 assert.equal(shouldStayLocal({date:'2026-12-07',archived:false} as never),false);
});

test('Apple IDs are half-masked after saving',()=>{
 assert.equal(maskAppleId('alice@example.com'),'a***@example.com');
 assert.equal(maskAppleId(''),'');
});
test('iCloud hash compares editable event content',()=>{
 const base={title:'A',date:'2026-12-07',start:'09:00',end:'10:00',allDay:false,location:'',notes:'',recurrence:undefined} as never;
 assert.equal(iCloudEventHash(base),iCloudEventHash({...base as object,id:'different'} as never));
 assert.notEqual(iCloudEventHash(base),iCloudEventHash({...base as object,title:'B'} as never));
});
test('CalDAV XML parser extracts principal and calendar-home-set across namespaces, multiline XML, and empty 404 propstats',()=>{
 const principalXml=`\uFEFF<?xml version='1.0' encoding='UTF-8'?>
<multistatus xmlns='DAV:'>
  <response>
    <href>/</href>
    <propstat>
      <prop><current-user-principal/></prop>
      <status>HTTP/1.1 404 Not Found</status>
    </propstat>
    <propstat>
      <prop>
        <current-user-principal>
          <href>/123456789/principal/</href>
        </current-user-principal>
      </prop>
      <status>HTTP/1.1 200 OK</status>
    </propstat>
  </response>
</multistatus>`;
 assert.equal(parseHrefInside(principalXml,'current-user-principal'),'/123456789/principal/');

 const homeXml=`<?xml version="1.0" encoding="UTF-8"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:response>
    <D:href>/123456789/principal/</D:href>
    <D:propstat>
      <D:prop>
        <C:calendar-home-set>
          <D:href>https://p42-caldav.icloud.com:443/123456789/calendars/</D:href>
        </C:calendar-home-set>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>`;
 assert.equal(parseHrefInside(homeXml,'calendar-home-set'),'https://p42-caldav.icloud.com:443/123456789/calendars/');

 const missingPrincipalXml=`<?xml version='1.0'?><multistatus xmlns='DAV:'><response><href>/</href></response></multistatus>`;
 assert.equal(parseHrefInside(missingPrincipalXml,'current-user-principal'),'');
});
test('CalDAV calendar list parser extracts real calendars, decodes entities/CJK, and skips non-calendar collections',()=>{
 const homeUrl='https://p42-caldav.icloud.com:443/123456789/calendars/';
 const listXml=`<?xml version='1.0' encoding='UTF-8'?>
<multistatus xmlns='DAV:' xmlns:C='urn:ietf:params:xml:ns:caldav'>
  <response>
    <href>/123456789/calendars/</href>
    <propstat><prop><resourcetype><collection/></resourcetype></prop></propstat>
  </response>
  <response>
    <href>/123456789/calendars/inbox/</href>
    <propstat><prop><resourcetype><collection/><C:schedule-inbox/></resourcetype><displayname>Inbox</displayname></prop></propstat>
  </response>
  <response>
    <href>/123456789/calendars/home/</href>
    <propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>日曆 &amp; Work</displayname></prop></propstat>
  </response>
  <response>
    <href>/123456789/calendars/space/</href>
    <propstat><prop><resourcetype><collection/><calendar xmlns='urn:ietf:params:xml:ns:caldav'/></resourcetype><displayname><![CDATA[Space]]></displayname></prop></propstat>
  </response>
</multistatus>`;
 const calendars=parseCalendarList(listXml,homeUrl);
 assert.deepEqual(calendars,[
  {href:'https://p42-caldav.icloud.com/123456789/calendars/home/',name:'日曆 & Work'},
  {href:'https://p42-caldav.icloud.com/123456789/calendars/space/',name:'Space'}
 ]);
});
test('CalDAV REPORT response parser extracts href, etag and calendar-data',()=>{
 const reportXml=`<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/123/calendars/home/abc.ics</d:href>
    <d:propstat>
      <d:prop>
        <d:getetag>&quot;etag-1&quot;</d:getetag>
        <c:calendar-data>BEGIN:VCALENDAR
SUMMARY:Hello
END:VCALENDAR</c:calendar-data>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>`;
 const rows=parseCalendarResponses(reportXml);
 assert.equal(rows.length,1);
 assert.equal(rows[0].href,'/123/calendars/home/abc.ics');
 assert.equal(rows[0].etag,'"etag-1"');
 assert.ok(rows[0].data.includes('SUMMARY:Hello'));
 assert.deepEqual(xmlTagValues('<d:href>/a/b/</d:href>','href'),['/a/b/']);
});
test('parentCalendarHome resolves parent calendars collection from a calendar href',()=>{
 assert.equal(parentCalendarHome('https://p42-caldav.icloud.com/123/calendars/home/'),'https://p42-caldav.icloud.com/123/calendars/');
 assert.equal(parentCalendarHome('https://p42-caldav.icloud.com/123/calendars/home'),'https://p42-caldav.icloud.com/123/calendars/');
});
test('iCloudCalendarKey matches same calendar across Apple shard hosts, :443 port, and trailing slash',()=>{
 const a='https://p42-caldav.icloud.com:443/123456/calendars/5F3A-1234/';
 const b='https://p105-caldav.icloud.com/123456/calendars/5f3a-1234';
 assert.equal(iCloudCalendarKey(a),'/123456/calendars/5f3a-1234');
 assert.equal(iCloudCalendarKey(a),iCloudCalendarKey(b));
 const calendars=[{href:b,name:'Apple Agenda'}];
 assert.equal(targetICloudCalendar({calendar:'apple-agenda'} as never,'Apple Agenda',calendars,[a],a)?.href,b);
});
test('resolveICloudUrl rebases stored event and calendar URLs onto current Apple server origin',()=>{
 const oldEvent='https://p42-caldav.icloud.com:443/123456/calendars/5F3A-1234/evt-1.ics';
 const liveCal='https://p105-caldav.icloud.com/123456/calendars/5F3A-1234/';
 assert.equal(resolveICloudUrl(oldEvent,liveCal),'https://p105-caldav.icloud.com/123456/calendars/5F3A-1234/evt-1.ics');
 assert.equal(resolveICloudUrl('/123456/calendars/5F3A-1234/evt-1.ics',liveCal),'https://p105-caldav.icloud.com/123456/calendars/5F3A-1234/evt-1.ics');
 assert.equal(resolveICloudUrl(oldEvent,undefined),oldEvent);
});
test('untoggling an iCloud calendar with existing events keeps icloudHref and hides it from sidebar/view without turning it Local',()=>{
 const appleAgenda={id:'apple-agenda',name:'Apple Agenda',folder:'Apple Agenda',color:'notion-red',icloudHref:'https://p42-caldav.icloud.com:443/123/calendars/5F3A/'};
 const localPersonal={id:'personal',name:'Personal',folder:'Personal',color:'blue'};
 // Enabled (even on a different shard host): visible under iCloud
 assert.equal(isICloudCalendarHidden(appleAgenda.icloudHref,['https://p105-caldav.icloud.com/123/calendars/5f3a/']),false);
 // Untoggled: icloudHref remains intact (still iCloud, NOT Local), and view hides it
 assert.equal(Boolean(appleAgenda.icloudHref),true);
 assert.equal(isICloudCalendarHidden(appleAgenda.icloudHref,[]),true);
 // Local calendars without icloudHref are never hidden by iCloud toggles
 assert.equal(isICloudCalendarHidden(undefined,[]),false);
 assert.equal(isICloudCalendarHidden((localPersonal as {icloudHref?:string}).icloudHref,[]),false);
});
test('resolveFocusICloudCalendar preselects Apple Focus when present, matches chosen ID across shards, and never silently falls back',()=>{
 const agenda={href:'https://p105-caldav.icloud.com/123/calendars/5f3a/',name:'Apple Agenda'};
 const work={href:'https://p105-caldav.icloud.com/123/calendars/work-9/',name:'Work'};
 const focus={href:'https://p105-caldav.icloud.com/123/calendars/focus-1/',name:'Focus'};
 // Preselects Apple Focus when focusCalendarHref is unset (undefined)
 assert.equal(resolveFocusICloudCalendar([agenda,focus],undefined)?.href,focus.href);
 // Never silently falls back to Apple Agenda / Work when no Apple Focus exists and none is picked
 assert.equal(resolveFocusICloudCalendar([agenda,work],undefined),undefined);
 // Explicitly chosen calendar matches strictly by permanent path ID across Apple shard hosts / :443
 assert.equal(resolveFocusICloudCalendar([agenda,work],'https://p42-caldav.icloud.com:443/123/calendars/5F3A')?.href,agenda.href);
 // Explicitly set to '' ("None (local only)") disables iCloud push even when Apple Focus exists
 assert.equal(resolveFocusICloudCalendar([agenda,focus],''),undefined);
});
test('Calendar Task titles with [ ] round-trip through ICS unchanged and ticking never renames title to Task/Done',()=>{
 const base={id:'evt-1',title:'[ ] Buy milk',date:'2026-12-11',start:'10:00',end:'11:00',allDay:false,calendar:'home',location:'',notes:'',icsUid:'APPLE-UID-1'};
 const exported=exportIcs([base]);
 const parsed=parseIcs(exported,'home',true).events[0];
 assert.equal(parsed.title,'[ ] Buy milk');
 assert.equal(parsed.icsUid,'APPLE-UID-1');
 assert.equal(iCloudEventHash(parsed),iCloudEventHash(base));
 const ticked=toggleEventTask(base);
 assert.equal(ticked.title,'[ ] Buy milk');
 assert.equal(isTaskDone(ticked),true);
 assert.doesNotMatch(ticked.title,/^(?:Task|Done|\[x\])/i);
 assert.equal(iCloudEventHash(ticked),iCloudEventHash(base));
 const patched=patchIcs(exported,ticked);
 const reparsed=parseIcs(patched,'home',true).events[0];
 assert.equal(reparsed.title,'[ ] Buy milk');
});
test('dedupeEventsByUid collapses duplicate local files sharing an iCloud UID case-insensitively and preserves taskDone copy',()=>{
 const a={id:'dev-a',title:'[ ] Shared',date:'2026-12-11',start:'10:00',end:'11:00',allDay:false,calendar:'home',location:'',notes:'',icsUid:'APPLE-UID-9'};
 const b={id:'dev-b',title:'[ ] Shared',date:'2026-12-11',start:'10:00',end:'11:00',allDay:false,calendar:'home',location:'',notes:'',icsUid:'apple-uid-9',taskDone:true};
 assert.equal(normalizedEventUid(a),normalizedEventUid(b));
 const {unique,duplicates}=dedupeEventsByUid([a,b]);
 assert.equal(unique.length,1);
 assert.equal(unique[0].id,'dev-b');
 assert.equal(unique[0].taskDone,true);
 assert.equal(duplicates.length,1);
 assert.equal(duplicates[0].id,'dev-a');
});
test('iCloudCalendarKey normalizes %40 vs @ percent-encoding across Apple shards',()=>{
 const pushed='https://p42-caldav.icloud.com/123/calendars/home/abc-123%40sunrise.local.ics';
 const pulled='https://p71-caldav.icloud.com:443/123/calendars/home/abc-123@sunrise.local.ics';
 assert.equal(iCloudCalendarKey(pushed),iCloudCalendarKey(pulled));
 assert.equal(iCloudCalendarKey(pushed),'/123/calendars/home/abc-123@sunrise.local.ics');
});
test('pendingPushMap round-trips durable pending pushes and ignores malformed entries',()=>{
 const ext=withPendingPushMap({other:1},{a:{op:'upsert',updated:'2026-12-12T00:00:00.000Z'},b:{op:'delete',updated:'2026-12-12T00:01:00.000Z'}});
 const parsed=pendingPushMap({...ext,icloudPendingPushes:{...(ext.icloudPendingPushes as Record<string,unknown>),bad:{op:'nope'}}});
 assert.deepEqual(parsed,{a:{op:'upsert',updated:'2026-12-12T00:00:00.000Z'},b:{op:'delete',updated:'2026-12-12T00:01:00.000Z'}});
});
test('shouldProbeMissingLocalEvent protects local events from false deletion on encoding mismatch, UID match, pending push, grace window, or unsynced calendar',()=>{
 const calKey=iCloudCalendarKey('https://p42-caldav.icloud.com/123/calendars/home/');
 const syncedKeys=new Set([calKey]);
 const local={id:'evt-1',icsUid:'evt-1@sunrise.local'};
 const oldTime='2026-12-12T00:00:00.000Z';
 const now=Date.parse('2026-12-12T00:05:00.000Z');
 // 1. %40 in map vs @ in seenHrefs -> MUST NOT delete
 assert.equal(shouldProbeMissingLocalEvent({
  entryHref:'https://p42-caldav.icloud.com/123/calendars/home/evt-1%40sunrise.local.ics',
  entryUpdated:oldTime,local,
  seenHrefs:new Set([iCloudCalendarKey('https://p71-caldav.icloud.com/123/calendars/home/evt-1@sunrise.local.ics')]),
  seenUids:new Set(),syncedKeys,pending:{},now
 }),false);
 // 2. Different href on Apple, but UID was seen -> MUST NOT delete
 assert.equal(shouldProbeMissingLocalEvent({
  entryHref:'https://p42-caldav.icloud.com/123/calendars/home/old-name.ics',
  entryUpdated:oldTime,local,
  seenHrefs:new Set([iCloudCalendarKey('https://p42-caldav.icloud.com/123/calendars/home/server-assigned.ics')]),
  seenUids:new Set(['evt-1@sunrise.local']),syncedKeys,pending:{},now
 }),false);
 // 3. Pending local push -> MUST NOT delete
 assert.equal(shouldProbeMissingLocalEvent({
  entryHref:'https://p42-caldav.icloud.com/123/calendars/home/evt-1@sunrise.local.ics',
  entryUpdated:oldTime,local,
  seenHrefs:new Set(),seenUids:new Set(),syncedKeys,
  pending:{'evt-1':{op:'upsert',updated:oldTime}},now
 }),false);
 // 4. Within 60s grace window -> MUST NOT delete
 assert.equal(shouldProbeMissingLocalEvent({
  entryHref:'https://p42-caldav.icloud.com/123/calendars/home/evt-1@sunrise.local.ics',
  entryUpdated:'2026-12-12T00:04:30.000Z',local,
  seenHrefs:new Set(),seenUids:new Set(),syncedKeys,pending:{},now
 }),false);
 // 5. Calendar not synced this run -> MUST NOT delete
 assert.equal(shouldProbeMissingLocalEvent({
  entryHref:'https://p42-caldav.icloud.com/123/calendars/other/evt-1@sunrise.local.ics',
  entryUpdated:oldTime,local,
  seenHrefs:new Set(),seenUids:new Set(),syncedKeys,pending:{},now
 }),false);
 // 6. Absent from both seenHrefs and seenUids, no pending push, past grace window -> eligible for direct 404 probe
 assert.equal(shouldProbeMissingLocalEvent({
  entryHref:'https://p42-caldav.icloud.com/123/calendars/home/evt-1@sunrise.local.ics',
  entryUpdated:oldTime,local,
  seenHrefs:new Set(),seenUids:new Set(),syncedKeys,pending:{},now
 }),true);
});
test('iCloud two-way sync defaults to pull-only for new accounts and sync log formats human-readable entries',()=>{
 assert.equal(isICloudTwoWayEnabled(undefined),false);
 assert.equal(isICloudTwoWayEnabled({appleId:'a@b.com'}),false);
 assert.equal(isICloudTwoWayEnabled({appleId:'a@b.com',twoWay:false}),false);
 assert.equal(isICloudTwoWayEnabled({appleId:'a@b.com',twoWay:true}),true);
 let ext:Record<string,unknown>|undefined={};
 ext=appendSyncLog(ext,{time:'2026-12-12T00:00:00.000Z',added:['Dentist'],updated:['Standup'],deleted:['Old'],pushed:['Lunch']},2);
 ext=appendSyncLog(ext,{time:'2026-12-12T00:05:00.000Z',added:[],updated:[],deleted:[],pushed:[]},2);
 ext=appendSyncLog(ext,{time:'2026-12-12T00:10:00.000Z',added:['New'],updated:[],deleted:[],pushed:[]},2);
 const list=syncLogEntries(ext);
 assert.equal(list.length,2);
 assert.equal(formatSyncLogEntry(list[0]),'2026-12-12 00:10:00Z — +1 added (New)');
 assert.equal(formatSyncLogEntry(list[1]),'2026-12-12 00:05:00Z — No changes');
});
