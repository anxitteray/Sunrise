# Sunrise 0.10 Markdown data

Events and Tasks can carry optional `remind`, `remind_at` (absolute timestamp with offset), `remind_timezone` (IANA), `remind_mode`, `remind_before` (integer minutes), and `remind_time` (all-day local HH:mm). These are markers for an external agent, not in-app notifications. Read [AGENT-SCHEMA.md](AGENT-SCHEMA.md#reminder-markers-010) and [AGENT-SKILL.md](AGENT-SKILL.md) before synchronizing them. Provider-owned `reminder_id` and other unknown metadata are preserved.

Notes preserve native inline/frontmatter tags. Search combines plain words with exact or nested tags and stays inside configured Notes sources; it does not widen to the whole vault. Existing notes open in Preview; Edit Markdown explicitly enters editing mode.

All files are ordinary vault Markdown; no database, hashtags or cloud service is required. The default root is `Sunrise` (configurable). Update all devices before editing new native task records. Keep IDs stable and quote dates/times so YAML 1.1 tools do not coerce them.

## Events

New files: `Sunrise/Events/<calendar>/YYYY-MM-DD Title id.md`. Existing basenames stay stable. Events still use `type: rise-event`, with `id`, `title`, quoted `date`, `start`, `end`, boolean `allDay`, `calendar` (stable ID), and optional `endDate`, `location`, `icsUid`. All-day end dates are inclusive; timed end bounds are exact. Markdown below frontmatter is the body. Unrecognized YAML is preserved semantically during saves; YAML formatting/comments may normalize.

## Tasks

New files: `Sunrise/Tasks/<list>/YYYY-MM-DD Title id.md`. Tasks belong to a list ID, never a calendar. Their on-disk title contains no checkbox prefix:

```yaml
---
type: "sunrise-task"
id: "3db1e6f9-347e-4e4f-9d9c-8d506a227b6a"
title: "與 John 會議準備"
list: "default"
completed: false
starred: false
archived: false
created: "2026-11-30T01:30:00.000Z"
order: 0
date: "2026-12-01"
start: "09:00"
end: "10:00"
allDay: true
---

Ordinary Markdown, [[links]], images and existing #tags remain yours.
```

For an **undated** task, omit `date`, `start`, `end`, `allDay` and `endDate`; Sunrise renders it only in Tasks. Dated tasks may also use `endDate`, `location` and `icsUid`. Archive hides a task from Calendar. Today includes active overdue tasks; completed and archived tasks have their own smart views. `order` controls relative order within a list. Smart filter names do not create lists.

Lists and their drag order are in the plugin’s `data.json` as `taskLists: [{id,name,folder}]`. Use an existing stable list ID; unknown IDs in task files are discovered as new lists. File metadata is authoritative; externally changing a `list`/`calendar` does not by itself move a file. Sunrise list/calendar edits move it through FileManager; a task date change does not. New undated filenames use their creation day.

Legacy `rise-event` titles starting `[ ]`, `[]` or `[x]` stay readable and migrate to native task records once. Existing IDs, completion, dates and body are retained. `sunrise_legacy_calendar` records the previous calendar for migrated tasks; it is not current task ownership.

## Notes

New files: `Sunrise/Notes/YYYY-MM-DD Title id.md`. A regular Markdown note in a configured folder requires **no Sunrise frontmatter** to appear. Subfolders are included; the Clippings toggle is only a folder source, not an account integration. Simply write an agent’s summaries to such a folder and let Obsidian index them.

Sunrise management fields are namespaced: `sunrise_note` (boolean), `sunrise_id`, `sunrise_title`, `sunrise_pinned`, `sunrise_archived`, `sunrise_added` (ISO instant), and `sunrise_source` (`created`, `manual`, `folder`). Ordinary `type`, `title`, tags and other YAML are not taken over. Folder-only discovery performs no writes. Pin/archive/edit adds only Sunrise’s metadata while preserving unrelated fields and untouched body bytes.

Cards sort pinned first, then `sunrise_added` newest-first, falling back to vault creation time; modification time does not promote an old note. Removing a folder source hides its automatically sourced notes, even if pinned. A manually adopted note remains available. Notes are not copied to Sunrise folders just because they are watched/adopted.

**Remove from Notes** retains the file and writes `sunrise_note: false` plus `sunrise_hidden: true`, so watched folders cannot immediately reinclude it. Explicit adoption restores it and preserves an existing Sunrise ID. **Delete file** goes through Obsidian FileManager’s configured trash after separate confirmation. Stale deletion snapshots are refused.

## Images and conflicts

Cards use the first resolvable `![](url)` / local Markdown image / `![[image]]` in the body; fenced/inline code and comments are ignored. HTTP(S) images remain remote, not auto-downloaded. Local images resolve relative to the original note. Added image files go into `Sunrise/Notes/Attachments/` and are inserted using Obsidian’s chosen link format; cancellation does not automatically trash uploaded files.

Sunrise atomically merges fields against the exact loaded source. Unrelated external edits merge; conflicting edits to the same field retain the draft and refuse an overwrite. Use Obsidian’s normal file APIs or atomic filesystem writes, preserve IDs/body/frontmatter, and let the vault index update. Sunrise-owned moves use the native queued FileManager resolver with link updates forced only for that operation: incoming/outgoing links and embeds update even when automatic updates are off. The live manager and saved preference remain unchanged. External agents doing their own renames must likewise preserve links; a plain filesystem move does not automatically rewrite them.
