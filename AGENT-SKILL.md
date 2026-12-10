---
name: sunrise-external-reminders
description: Read Sunrise Markdown reminder markers and reconcile an external reminder service without duplicate or stale reminders.
---

# External reminder agent

Use only when the vault owner has separately authorized the destination service. Sunrise has no account integration, timer, credentials or external network synchronization. The owner may arrange an external scan every 5–15 minutes; this document does not create one.

1. Read `AGENT-SCHEMA.md` and `DATA-FORMAT.md`. Discover the configured Sunrise root (default `Sunrise`; upgraded vaults can retain `Rise Calendar`). Scan only recognized `rise-event` and `sunrise-task` files in that root, not arbitrary Markdown containing dates.
2. Use a durable local registry keyed by **vault identity + stable record `id`** and the destination provider. A title, filename, path or date is not identity. Keep last-seen IDs so a deleted/moved-out record can cancel its external reminder.
3. An active record requires `remind: true`, a valid offset-bearing `remind_at`, and a non-completed, non-archived task (or ordinary event). Read the absolute timestamp directly. `remind_before` is minutes; `remind_time` is the per-item all-day time, not the reminder instant. Respect the IANA `remind_timezone` when recomputing a changed follow-start schedule.
4. Upsert by registry key / existing `reminder_id`; update title, date/time and Notes text when changed. Keep an idempotency key if the provider supports it. Never create a fresh reminder on every poll. Recover by stable key after a crash before saving the external ID.
5. On `remind: false`, task completion/archive, or disappearance, cancel the existing external reminder. Retain the mapping until cancellation succeeds; retry failures. Restoring an eligible task updates or recreates exactly one reminder under the same stable key.
6. Record `reminder_id`, optionally `reminder_provider` and `reminder_synced_at`, by an atomic metadata-only merge. Do not rewrite unrelated YAML, body bytes, links, tags or IDs. Sunrise preserves these unknown agent-owned fields. Concurrent same-field edits require rereading rather than overwriting a draft.
7. If you directly edit an automatic item date/start/time zone/lead minutes/all-day state, update `remind_at` in the same transaction. All-day = start date + `remind_time`; timed = start minus elapsed `remind_before` minutes. Use a proper IANA-zone library, reject DST gaps, choose the earlier repeated occurrence. `custom` keeps its absolute instant unless the user explicitly changes it.
8. Do not invent a time for malformed/floating metadata. Report it for correction. Do not flood the owner with old reminders after downtime; reconcile existing reminders and apply the owner's missed-reminder policy. Polling cannot guarantee exact delivery time; that is the destination provider's responsibility.

The one-tap Task share action is separate: it shares title/date/Notes via the system sheet where supported; some mobile hosts fall back to a plain-text file, desktop hosts without native sharing copy text. Apple Reminders may still need manual date entry. No iOS Shortcut is installed.
