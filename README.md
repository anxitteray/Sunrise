# Sunrise for Obsidian

A local-first Calendar, Tasks, Notes, and Focus plugin for Obsidian inspired by Rise Calendar, with optional Apple iCloud CalDAV sync. Independent, unofficial, and not affiliated with the former Rise service.

## Features

- **Calendar**: 3 Days, Day, Week (desktop), Month, and Agenda views with multi-day bars, drag-and-drop scheduling, and optional Apple iCloud CalDAV sync.
- **Tasks**: `[ ] ` checkbox tasks in custom lists or Apple calendars, full-page Kanban board on desktop, and full-screen Tasks page on mobile.
- **Notes & Focus**: Quick Markdown notes with preview mode, cover images, and an optional Focus timer.
- **Local-first Markdown**: Events, tasks, and notes are stored as plain `.md` files in your vault (`Sunrise/Events/`, `Sunrise/Tasks/`, `Sunrise/Notes/`).

## Install & Update with BRAT

1. Install and enable **BRAT** from Obsidian Community Plugins (on Mac and iPhone).
2. Open **Settings → BRAT → Add Beta plugin**, enter `anxitteray/Sunrise`, choose **Latest**, and click **Add Plugin**.
3. Enable **Sunrise** in **Settings → Community plugins**.

Future updates install automatically via **BRAT → Check for updates**.

## Support

If you find Sunrise useful, you can support development here: [Support via Stripe](https://buy.stripe.com/6oU6oJfbydTheSP6ywdby00).

## Documentation

- [DATA-FORMAT.md](DATA-FORMAT.md) — Vault folder layout and Markdown frontmatter format
- [AGENT-SCHEMA.md](AGENT-SCHEMA.md) — Schema reference for external agents and automation
- [AGENT-SKILL.md](AGENT-SKILL.md) — Agent integration guide
- [PALETTE.md](PALETTE.md) — Colour palette and contrast values
- [UI-RULES.md](UI-RULES.md) — UI conventions

## Development

Requires Node.js 22+:

```sh
npm ci
npm test
npm run build
```

## License

MIT ([LICENSE](LICENSE)). Bundled fonts and ICAL.js attributions are listed in [NOTICE.txt](NOTICE.txt).
