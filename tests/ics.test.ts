import { test } from 'node:test';
import assert from 'node:assert/strict';
import ICAL from 'ical.js';
import { parseIcs, exportIcs, patchIcs, eventUid } from '../src/ics';
import { CalendarEvent, calendarFolderName } from '../src/model';
import { selectedTimeRange } from '../src/gestures';
const event=(extra:Partial<CalendarEvent>={}):CalendarEvent=>({id:'local-unique',title:'[x] 茶, notes; \\ test',date:'2026-11-27',start:'09:15',end:'10:45',allDay:false,calendar:'my-custom-calendar',location:'Home, desk',notes:'[[Project]] #tag\n    code  \n\nMore text; é'.repeat(12),...extra});

test('ICS preserves Unicode, escaped Markdown, completed tasks, local times and stable UID',()=>{
 const original=event();const text=exportIcs([original]);assert.ok(text.includes('BEGIN:VCALENDAR'));assert.ok(text.includes('\r\n '));
 const preview=parseIcs(text,'destination');assert.deepEqual(preview.warnings,[]);assert.equal(preview.events.length,1);const result=preview.events[0];
 for(const key of ['title','date','start','end','allDay','location','notes'] as const)assert.equal(result[key],original[key]);assert.equal(result.calendar,'destination');assert.equal(result.icsUid,eventUid(original));
 assert.equal(eventUid(parseIcs(exportIcs([result]),'again').events[0]),eventUid(original));
});
test('all-day ICS uses exclusive next-day end over year boundaries',()=>{
 const text=exportIcs([event({allDay:true,date:'2026-12-31'})]);assert.match(text,/DTSTART;VALUE=DATE:20261231/);assert.match(text,/DTEND;VALUE=DATE:20270101/);const result=parseIcs(text,'cal');assert.equal(result.events[0].date,'2026-12-31');assert.equal(result.events[0].allDay,true);assert.equal(result.warnings.length,0);
});
const wrap=(body:string)=>'BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'+body+'\r\nEND:VCALENDAR\r\n';
const entry=(extra:string,uid='one')=>'BEGIN:VEVENT\r\nUID:'+uid+'\r\nSUMMARY:Fixture\r\nDTSTART:20261127T090000\r\nDTEND:20261127T100000\r\n'+extra+'\r\nEND:VEVENT';
test('unsupported recurrence, missing zones and malformed ranges are reported without writes',()=>{
 const input=wrap([entry('RRULE:FREQ=DAILY','repeat'),entry('','unknown').replace('DTSTART:','DTSTART;TZID=Unknown/Nowhere:'),entry('','backward').replace('T100000','T080000')].join('\r\n'));
 const result=parseIcs(input,'cal');assert.equal(result.events.length,0);assert.equal(result.warnings.length,3);assert.match(result.warnings.join('\n'),/recurring/);assert.match(result.warnings.join('\n'),/VTIMEZONE/);
});
test('floating ICS retains wall-clock times; UTC inputs are converted to local time',()=>{
 const floating=parseIcs(wrap(entry('')),'cal').events[0];assert.equal(floating.start,'09:00');
 const utc=parseIcs(wrap(entry('').replace('T090000','T090000Z').replace('T100000','T100000Z')),'cal').events[0];const date=new Date('2026-11-27T09:00:00Z');assert.equal(utc.start,String(date.getHours()).padStart(2,'0')+':00');
});
test('embedded Google-style VTIMEZONE is respected and missing definitions never silently float',()=>{
 const zone='BEGIN:VTIMEZONE\r\nTZID:Asia/Hong_Kong\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0800\r\nTZOFFSETTO:+0800\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n';
 const result=parseIcs(wrap(zone+entry('').replace('DTSTART:2026','DTSTART;TZID=Asia/Hong_Kong:2026').replace('DTEND:2026','DTEND;TZID=Asia/Hong_Kong:2026')),'cal');assert.equal(result.warnings.length,0);const date=new Date('2026-11-27T01:00:00Z');assert.equal(result.events[0].start,String(date.getHours()).padStart(2,'0')+':00');assert.equal(ICAL.TimezoneService.has('Asia/Hong_Kong'),false);
});
test('duplicate external UIDs are detected on import and export',()=>{
 const result=parseIcs(wrap(entry('')+'\r\n'+entry('')),'cal');assert.equal(result.events.length,1);assert.match(result.warnings[0],/duplicate UID/);assert.throws(()=>exportIcs([event(),event({title:'Different'})]),/Duplicate event UID/);
});
test('calendar folder names cannot escape root or break common desktop filesystems',()=>{
 assert.equal(calendarFolderName(' 私人/工作 : notes '),'私人 工作 notes');assert.equal(calendarFolderName('CON'),'_CON');assert.equal(calendarFolderName('../Work/..'),'Work');assert.throws(()=>calendarFolderName(' ../ '));assert.equal(calendarFolderName('Personal'),'Personal');
});
test('range selection handles upward/downward drags, quarter-hour snaps and last-hour clipping',()=>{
 assert.deepEqual(selectedTimeRange(9*60,10*60),{start:540,end:600});assert.deepEqual(selectedTimeRange(600,540),{start:540,end:600});assert.deepEqual(selectedTimeRange(541,541),{start:540,end:555});assert.deepEqual(selectedTimeRange(1439,1445),{start:1425,end:1439});
});
test('ICS pulls Apple VALARM reminders (relative and absolute) and ignores ACTION:NONE',()=>{
 const relative=wrap(entry('BEGIN:VALARM\r\nACTION:NONE\r\nTRIGGER:-PT5M\r\nEND:VALARM\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nDESCRIPTION:Alert\r\nEND:VALARM','rel-alarm'));
 const r1=parseIcs(relative,'cal');assert.deepEqual(r1.warnings,[]);assert.equal(r1.events.length,1);
 assert.equal(r1.events[0].remind,true);assert.equal(r1.events[0].remindMode,'start');assert.equal(r1.events[0].remindBefore,15);assert.ok(r1.events[0].remindAt);
 const exported=exportIcs([event({remind:true,remindMode:'start',remindBefore:30,remindAt:new Date('2026-11-27T08:45:00').toISOString()})]);
 const r2=parseIcs(exported,'cal');assert.deepEqual(r2.warnings,[]);assert.equal(r2.events[0].remind,true);assert.equal(r2.events[0].remindMode,'start');assert.equal(r2.events[0].remindBefore,30);
 const allDayAlarm=wrap('BEGIN:VEVENT\r\nUID:ad-alarm\r\nSUMMARY:Birthday\r\nDTSTART;VALUE=DATE:20261208\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15H\r\nEND:VALARM\r\nEND:VEVENT');
 const r3=parseIcs(allDayAlarm,'cal');assert.deepEqual(r3.warnings,[]);assert.equal(r3.events[0].allDay,true);assert.equal(r3.events[0].remind,true);assert.equal(r3.events[0].remindMode,'custom');assert.ok(r3.events[0].remindAt);
});
test('ICS handles missing DTEND, non-zero seconds, and IANA TZID without VTIMEZONE',()=>{
 const noEndTimed=wrap('BEGIN:VEVENT\r\nUID:no-end-timed\r\nSUMMARY:Quick ping\r\nDTSTART:20261208T091530\r\nEND:VEVENT');
 const r1=parseIcs(noEndTimed,'cal');assert.deepEqual(r1.warnings,[]);assert.equal(r1.events.length,1);assert.equal(r1.events[0].start,'09:15');assert.equal(r1.events[0].end,'09:45');
 const noEndAllDay=wrap('BEGIN:VEVENT\r\nUID:no-end-allday\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20261208\r\nEND:VEVENT');
 const r2=parseIcs(noEndAllDay,'cal');assert.deepEqual(r2.warnings,[]);assert.equal(r2.events[0].allDay,true);assert.equal(r2.events[0].date,'2026-12-08');assert.equal(r2.events[0].endDate,undefined);
 const withSeconds=wrap('BEGIN:VEVENT\r\nUID:sec\r\nSUMMARY:Seconds\r\nDTSTART:20261208T101545\r\nDTEND:20261208T113020\r\nEND:VEVENT');
 const r3=parseIcs(withSeconds,'cal');assert.deepEqual(r3.warnings,[]);assert.equal(r3.events[0].start,'10:15');assert.equal(r3.events[0].end,'11:30');
 const noVtz=wrap('BEGIN:VEVENT\r\nUID:iana-no-vtz\r\nSUMMARY:HK Meeting\r\nDTSTART;TZID=Asia/Hong_Kong:20261127T090000\r\nDTEND;TZID=Asia/Hong_Kong:20261127T100000\r\nEND:VEVENT');
 const r4=parseIcs(noVtz,'cal');assert.deepEqual(r4.warnings,[]);const expected=new Date('2026-11-27T01:00:00Z');
 assert.equal(r4.events[0].start,String(expected.getHours()).padStart(2,'0')+':00');
});
test('ICS round-trips URL two-way and patchIcs preserves unknown Apple properties',()=>{
 const appleOriginal=[
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Apple Inc.//iCloud Calendar//EN',
  'BEGIN:VEVENT',
  'UID:shared-apple-1',
  'SUMMARY:Old Title',
  'DTSTART:20261127T090000Z',
  'DTEND:20261127T100000Z',
  'LOCATION:Central, Hong Kong',
  'URL;VALUE=URI:https://meet.example.com/old',
  'DESCRIPTION:Original notes',
  'ORGANIZER;CN=Alice:mailto:alice@example.com',
  'ATTENDEE;CN=Bob;PARTSTAT=ACCEPTED:mailto:bob@example.com',
  'ATTACH;FILENAME=agenda.pdf;FMTTYPE=application/pdf:https://icloud.example.com/agenda.pdf',
  'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Central:geo:22.2819,114.1588',
  'X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT25M',
  'X-APPLE-TRAVEL-START;ROUTING=DRIVING;VALUE=URI:geo:22.3027,114.1772',
  'X-CUSTOM-SHARED:keep-me',
  'BEGIN:VALARM',
  'ACTION:NONE',
  'TRIGGER;VALUE=DATE-TIME:19760401T005545Z',
  'END:VALARM',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'TRIGGER:-PT10M',
  'DESCRIPTION:Old alert',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR'
 ].join('\r\n');
 const parsed=parseIcs(appleOriginal,'apple-agenda');
 assert.deepEqual(parsed.warnings,[]);
 assert.equal(parsed.events[0].url,'https://meet.example.com/old');

 const edited:CalendarEvent={
  ...parsed.events[0],
  title:'Updated Title',
  location:'Admiralty',
  url:'https://meet.example.com/new-room',
  notes:'Updated notes from Sunrise',
  remind:true,
  remindMode:'start',
  remindBefore:30,
  remindAt:new Date('2026-11-27T08:30:00Z').toISOString()
 };
 const patched=patchIcs(appleOriginal,edited);
 const unfolded=patched.replace(/\r\n[ \t]/g,'');
 // Sunrise-owned fields updated
 assert.match(unfolded,/SUMMARY:Updated Title/);
 assert.match(unfolded,/LOCATION:Admiralty/);
 assert.match(unfolded,/URL:https:\/\/meet\.example\.com\/new-room/);
 assert.match(unfolded,/DESCRIPTION:Updated notes from Sunrise/);
 // Apple/shared unknown properties preserved verbatim (RFC 5545 folded lines unfolded for check)
 assert.match(unfolded,/ORGANIZER;CN=Alice:mailto:alice@example\.com/);
 assert.match(unfolded,/ATTENDEE;CN=Bob;PARTSTAT=ACCEPTED:mailto:bob@example\.com/);
 assert.match(unfolded,/ATTACH;FILENAME=agenda\.pdf;FMTTYPE=application\/pdf:https:\/\/icloud\.example\.com\/agenda\.pdf/);
 assert.match(unfolded,/X-APPLE-STRUCTURED-LOCATION;[^:]+:geo:22\.2819,114\.1588/);
 assert.match(unfolded,/X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT25M/);
 assert.match(unfolded,/X-APPLE-TRAVEL-START;ROUTING=DRIVING;VALUE=URI:geo:22\.3027,114\.1772/);
 assert.match(unfolded,/X-CUSTOM-SHARED:keep-me/);
 assert.match(unfolded,/ACTION:NONE/);
 // Re-parsing confirms updated URL + new alert
 const reparsed=parseIcs(patched,'apple-agenda');
 assert.deepEqual(reparsed.warnings,[]);
 assert.equal(reparsed.events[0].title,'Updated Title');
 assert.equal(reparsed.events[0].url,'https://meet.example.com/new-room');
 assert.equal(reparsed.events[0].location,'Admiralty');
});

test('exportIcs emits relative TRIGGER:PT0S for at-start Focus alerts',()=>{
 const focusEvent:CalendarEvent={
  id:'focus-5m',
  title:'Focus done (5m)',
  date:'2026-12-09',
  start:'10:55',
  end:'11:00',
  allDay:false,
  calendar:'focus',
  location:'',
  notes:'Created by Sunrise Focus timer.',
  remind:true,
  remindMode:'start',
  remindAt:'2026-12-09T10:55:00+08:00',
  remindTimezone:'Asia/Hong_Kong',
  remindBefore:0
 };
 const ics=exportIcs([focusEvent],'Focus');
 assert.match(ics,/BEGIN:VALARM/);
 assert.match(ics,/TRIGGER:PT0S/);
 assert.match(ics,/ACTION:DISPLAY/);
 const parsed=parseIcs(ics,'focus');
 assert.equal(parsed.events[0].remind,true);
 assert.equal(parsed.events[0].remindMode,'start');
 assert.equal(parsed.events[0].remindBefore,0);
});
