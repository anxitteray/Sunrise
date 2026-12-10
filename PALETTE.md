# Sunrise calendar palette

The preserved Rise reference pack reconstructs **four** event families, not a complete official source export: sky blue, violet, mint and salmon. Their saved IDs (`blue`, `purple`, `green`, `salmon`) and light/dark values are unchanged.

Sunrise 0.4 adds seven Notion Calendar-inspired families with separate IDs so existing calendars keep their colour. Sources:

- [Notion's official calendar help](https://www.notion.com/help/manage-your-calendars-and-events) documents changing calendar colours, but does not publish a full hex token set.
- [Calendarcn's public Notion-inspired reconstruction](https://calendarcn.xyz/r/theme-notion.json) supplies the red/orange/yellow/green/blue/purple/gray families below. This is a third-party reconstruction, **not official Notion tokens**. We use its stronger foregrounds against pastel fills for readability.

| Name | Light fill / text / accent | Dark fill / text / accent |
| --- | --- | --- |
| Notion red | `#ffe1d4` / `#5c1a1a` / `#ee000e` | `#6c2920` / `#f0c4c4` / `#d85140` |
| Notion orange | `#ffe3c8` / `#5c2e14` / `#fe7132` | `#5f3524` / `#f0d4be` / `#e07040` |
| Notion yellow | `#fff0be` / `#5c4410` / `#f2b827` | `#4e3f1b` / `#f0e0a8` / `#d4a83a` |
| Notion green | `#deffe3` / `#1a4d26` / `#49ca81` | `#2d4935` / `#c4e8d0` / `#52b577` |
| Notion blue | `#e2f9ff` / `#1a3a5c` / `#32a5e5` | `#2f4656` / `#c4daf0` / `#4895c8` |
| Notion purple | `#feecff` / `#3d1f5c` / `#9950ff` | `#483a63` / `#dcc8f0` / `#8a5ad6` |
| Notion gray | `#f6f4f3` / `#3a3a3a` / `#b3b4b4` | `#424242` / `#d8d8d8` / `#a0a0a0` |

All 22 light/dark event text/fill pairs, including Rise's four families, meet WCAG 4.5:1 before the intentional completed-task opacity. Selection keeps the readable text/fill and adds an outline instead of reversing to white on a bright accent. Task checks inherit the event's readable text colour. Colour pickers always show names beside swatches, with a border and pressed state for selection. Calendar filters always keep calendar names visible, and tasks retain a checkmark/strike-through: meaning is never colour-only. The palette is not guaranteed distinct under every colour-vision deficiency; use names rather than relying on red/green alone.

The original Rise reference files remain unchanged in the separate design archive. Current implementation values are in `styles.css`, with stable IDs and visible names in `src/model.ts`.
