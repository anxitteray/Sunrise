# Local agent contract

## Optional workspace data (0.9)

See [DATA-FORMAT.md](DATA-FORMAT.md) for the complete current Tasks/Notes contract. Tasks use `type: sunrise-task`, a stable `list` ID and boolean `completed`, with optional dates; they are NOT calendar items. Files live under `<root>/Tasks/<list>/`. Native titles have no checkbox prefix; old checkbox event titles remain readable and migrate once. No subtasks or internal notification scheduler. Both types support external-agent reminder metadata below.

## Reminder markers (0.10)

The bell writes ordinary properties; **Sunrise sends no notifications and runs no sync job**. Read [AGENT-SKILL.md](AGENT-SKILL.md) for an idempotent external-agent polling recipe.

```yaml
remind: true
remind_mode: "start"
remind_at: "2026-12-01T09:45:00+08:00"
remind_timezone: "Asia/Hong_Kong"
remind_before: 15
remind_time: "09:00"
reminder_id: "external-provider-id"
```

- `remind` is boolean. Only `true` + a valid absolute, offset-bearing `remind_at` is actionable. Read `remind_at`, not the file's modified time, filename or a guessed local date.
- `remind_mode: start` follows the start date. Timed items use start minus `remind_before` **integer minutes**, 0–10080. All-day items use `remind_time` on the inclusive start date, ignoring lead minutes. New markers default to the configured all-day time (initially 09:00) and configured IANA zone (initially the device zone); each record snapshots these settings.
- `remind_mode: custom` preserves the chosen absolute `remind_at` independently of the item date. This permits a reminder on an undated task **without adding it to Calendar**.
- `remind_timezone` is an IANA name, not a floating offset. Sunrise calculates that date's DST offset. A nonexistent wall time is rejected; a repeated fall-back hour uses its earlier occurrence. Lead minutes are elapsed time across DST boundaries.
- Sunrise recomputes follow-start timestamps on saves, including dragging/date/time/all-day changes. **Agents directly editing start/date/zone/lead time must recompute `remind_at` in the same write**; do not leave it stale. Custom timestamps stay absolute unless explicitly changed.
- Turning the bell off writes `remind: false` and removes `remind_at`. `reminder_id` is agent-owned and retained for cancellation. Completion/archive/deletion also require external cancellation; never remove user files to cancel a reminder.
- Preserve provider IDs, all unknown YAML, stable record IDs, links and Markdown body bytes. A local provider registry keyed by vault + record ID handles disappeared/deleted files and prevents duplicates even if an external ID write was interrupted.

Notes tags remain native Obsidian inline/frontmatter tags; Sunrise uses its metadata cache for `#tag` / `#tag/child` search, scoped to configured Notes sources only. `#work` matches `#work/meeting`, not `#workshop`. Plain words and tags may be combined. Sunrise does not assign a classification hashtag to Events or Tasks.

New Notes live under `<root>/Notes/`; selected extra folders and Clippings include ordinary Markdown without metadata, moves or copies. Adopted notes stay in place. Sunrise-owned metadata is namespaced `sunrise_*`; preserve ordinary `type`, `title`, tags, all unknown YAML and exact body bytes for metadata-only changes. Pin/archive/remove/delete, sources and image embeds are documented in DATA-FORMAT.md. Same-field concurrent edits refuse overwrite.

## Calendar event data

An agent can read and write ordinary Markdown files in the configured event folder (`Sunrise` for new installs; an upgraded vault may still use `Rise Calendar`). No Obsidian API, Google account, token, database, or service is required. The plugin watches valid event notes and refreshes the UI. External edits while Obsidian is closed are loaded on next open.

## One file, one event (single-day or multi-day)

```yaml
---
type: rise-event
id: "c26a74ca-d2a3-45af-a123-c79cd922de16"
title: "[ ] Finish the proposal"
date: "2026-11-27"
start: "09:00"
end: "10:00"
allDay: false
calendar: personal
location: "Home"
---

Optional **Markdown** notes. This body is shown in the inspector.
```

- Generate a unique `id` (UUID recommended), and a unique `.md` filename. New UI notes use `YYYY-MM-DD Event Title UUID.md` (task prefix removed and filesystem-unsafe characters sanitized, with a UTF-8 length limit). Existing paths are not renamed on title/date edits; any filename inside the folder, including nested subfolders, is accepted.
- `type` must be `rise-event`, `title` nonempty and `date` a valid quoted `YYYY-MM-DD` start date. Optional quoted `endDate` defaults to `date`, preserving old notes. It must be on or after `date`. Timed `start`/`end` are valid quoted local `HH:mm`, and the combined end date/time must follow the combined start date/time. An overnight event needs an explicit next/later `endDate`.
- For `allDay: true`, `date` and `endDate` are both **inclusive**: Dec 31 through Jan 2 means `date: "2026-12-31"`, `endDate: "2027-01-02"`. For timed ranges, `endDate` is the exact local end day; midnight `end: "00:00"` belongs to that end date and produces no event segment on that day. ICS export converts inclusive all-day ends to an exclusive next day.
- Example overnight bounds: `date: "2026-12-31"`, `start: "23:00"`, `endDate: "2027-01-01"`, `end: "01:00"`, `allDay: false`. A range remains **one file**; repeated visual cards across dates are projections, not separate records. Do not duplicate the note for each day.
- **Always quote task titles in YAML** (unquoted `[ ] Buy milk` is invalid YAML). Start `title` with `[ ] ` for an open task or `[x] ` for a completed one; otherwise it is an event. The original `[] ` shorthand also works.
- `allDay: true` puts it in the all-day strip. Keep start/end fields valid even when not used.
- `calendar` is a stable nonempty string ID. Defaults are `personal`, `work`, `focus`, `life`; custom calendars normally use UUIDs. Read `calendars: [{id,name,color,folder}]` in data.json to map IDs to display names/folders. Unknown IDs discovered in notes become visible calendars, not a silent fallback.
- `location` is optional plain text; the Markdown body is optional. Unknown YAML keys are retained when the plugin saves.
- Write complete valid files atomically when possible. Preserve `id` when updating. The title and date need not match the filename.
- Read the current file immediately before changing it; avoid concurrent writes with the UI or another device. The UI merges different-field edits against the latest note atomically. Conflicting edits to one field are rejected with the draft kept. External agents must still use their own read/check/write protocol. All dates/times are local to the user's device, not UTC instants.
- This plugin does not perform outgoing Google Calendar copying or run a scheduler. If the owner asks for that, it belongs in a separately configured agent routine; do not assume permission to connect external accounts.

The schema is intentionally small so another agent can manage a personal calendar without imitating meeting software.

## Settings, compatibility and validation

- Read `<vault.configDir>/plugins/sunrise/data.json` for `folder`, `monday` and appearance settings. The standard config directory is `.obsidian`, but users can change it. If there is no settings file, the new-install default is `Sunrise/`. On first run Sunrise can import legacy `plugins/rise-calendar/data.json` and keep `Rise Calendar/` unchanged.
- The plugin id/folder is now `sunrise`; the durable event marker deliberately stays **`type: rise-event`** so old notes and agents remain compatible.
- Scan `*.md` **recursively**. Use frontmatter `date`, not its filename prefix, as the schedule date. Rescheduling does not rename notes. New events go in `<root>/Events/<calendar.folder>/`; old root-level notes remain valid. Changing calendar, renaming a calendar folder or explicitly organizing notes uses Obsidian's file manager and moves paths and updates native links independently of the auto-update setting, without changing that setting. Identify events by unique IDs, not paths. Removing a calendar reassigns/moves its notes, never deletes them.
- Generate unique IDs. A missing ID falls back to the vault-relative path and is persisted as that ID on a UI save. Duplicate IDs do not redirect UI dragging (which uses the note path), but exporters must detect duplicates and resolve them rather than conflating events.
- New writes quote string fields for YAML 1.1/PyYAML and YAML 1.2 compatibility. Timed events require exact quoted `HH:mm`, `00:00`–`23:59`, with combined end date/time after start. Display-only daily segments may end at 24:00, but persisted fields may not. Invalid or numeric times/dates are **rejected**, not replaced with defaults. The view offers an invalid-notes notice. All-day items may omit times; their UI defaults are not an export duration.
- Metadata-only saves reuse the original body bytes, including indentation, blank lines, trailing whitespace and CRLF. Unknown YAML *values* survive, but YAML comments, key order and quote style may be reserialized. Notes edited in the UI are plain text; their line endings may follow the webview.

## Optional external Google Calendar routine conventions

These are suggestions for an agent the owner separately authorizes, **not a plugin integration**:

- Configure an explicit IANA zone such as `Asia/Hong_Kong` in the routine; the vault has no timezone field. Ask which zone to use rather than deriving one from a machine running the routine. Convert local wall-clock fields using that zone and its DST rules before forming RFC3339 or Google Calendar payloads.
- Keep optional metadata such as `gcal_event_id`, `gcal_calendar_id`, `gcal_synced_hash` and an ISO UTC `gcal_synced_at` in frontmatter. They are preserved by UI saves. Re-read before updating and use a content hash to avoid clobbering a concurrent change.
- Decide explicitly whether completed `[x]` tasks stay in Google Calendar, are skipped, or are removed; default to keeping existing exports unless the owner chose deletion. Completion comes from the title prefix, not a separate boolean.
- All-day exports use Google Calendar's exclusive end date (`endDate` or `date`, plus one calendar day); timed exports use the configured zone and both date/time bounds. Identify records by unique ID plus vault identity, not title/date/filename. Never infer deletion permission just because a file is absent from a partial scan.

## Notes, graph and optional ICS UID

- Notes are the ordinary Markdown body, not a YAML field. Keep `[[wikilinks]]`, Markdown links, hashtags, code indentation and whitespace intact. Obsidian indexes links/tags for backlinks and graph relationships normally; Sunrise's editor shows plain Markdown text.
- Optional quoted `icsUid` preserves the original external iCalendar UID. Keep it unchanged when editing imported events. UI-created events use `id + '@sunrise.local'` on ICS export. Duplicating an event must clear `icsUid` and assign a fresh `id`, or it would collide with the original export identity.
- ICS import is create-only: supported VEVENTs become new Markdown notes, repeated UIDs anywhere in the configured root are skipped, not updated. It is not two-way synchronization or deletion tracking. The external agent owns any separately authorized reconciliation policy, including a 15-minute schedule.
- Manual ICS supports single-day, overnight and multi-day timed/all-day entries. Recurrence, overrides, cancelled entries, missing UID/bounds, unknown timezone definitions and VTODO are skipped/reported. Size limits are 10 MB and 10,000 VEVENTs. Review the import report; a Google export with recurring series is not completely imported.
- Dragging an existing vault Markdown note into a date/time creates a **new draft** with its basename as title and a normal Obsidian-generated Markdown link in its body. Saving creates a separate event note; it never turns the source note into an event or changes its body. Multiple-note/cross-vault/remote-URL drops are not supported.
- UTC or embedded VTIMEZONE imports become local-device wall clocks; floating entries retain their wall time. Export converts timed wall clocks using the device timezone to UTC instants, and emits all-day exclusive next-day ends. Nonexistent local DST times are refused. Unknown Markdown timezone fields are preserved but not interpreted; configure a separate agent's IANA zone explicitly.
