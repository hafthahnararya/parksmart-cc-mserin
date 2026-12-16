# ParkSmart dashboard: design spec

Written from the research brief in [`ui-research-prompt.md`](ui-research-prompt.md). Applies to
`public/index.html` (tokens and components) and `public/app.js` (behaviour).

## 1. Who it is for, and what they need first

| Viewer | Question | Answered by |
|---|---|---|
| Driver / demo audience | "Where can I park right now?" | KPI row (free now) and the slot map |
| Operator | "Is everything running, is data fresh?" | Freshness pill, sidebar system status, live feed |
| Reviewer | "Prove records are tamper-evident." | Integrity KPI, blockchain card, records table and filters |

The 5-second test: free slots and data freshness must be readable without scrolling. Technical
detail (hashes, contract address, block numbers) moves lower and to the side (progressive disclosure).

## 2. Layout

1. **KPI row**: Free now (hero), Taken now, Last reading (with age), Records verified.
2. **Slot map** (2/3) + **Live feed** (1/3): the feed is a plain-text list of the latest readings, which
   also serves as the text alternative for the chart.
3. **Distance readings chart** (2/3) + **Blockchain card** (1/3).
4. **Stored records**: full width, with its filter bar directly above the table.

Phone width: KPIs go 2×2, every card stacks, the sidebar becomes a sticky top bar.

## 3. Tokens

All values are CSS custom properties on `:root`. Dark mode is **its own set of steps**, not an
automatic inversion. It follows `prefers-color-scheme`, and a sidebar toggle (Auto / Light / Dark,
saved in `localStorage`) overrides it in both directions through `data-theme` on `<html>`.

- **Spacing**: 4px base (`--s-1` 4 … `--s-8` 32). Card padding 20, grid gap 16.
- **Type**: system UI stack with Inter when available. Scale 12 / 13 / 14 (body) / 16 / 20 / 28 (KPI) / 36 (hero).
  `tabular-nums` only where numbers align vertically (table, axis, KPI values).
- **Radius**: 6 (controls), 10 (cards), 999 (pills). **Elevation**: hairline borders, no heavy shadows.
- **Motion**: 150–200 ms; all transitions and the change-highlight turn off under `prefers-reduced-motion`.

### Color roles

Brand, semantic state and data colors are kept separate so none impersonates another.

| Role | Light | Dark | Notes |
|---|---|---|---|
| Brand / interactive | `#1b64be` | `#5b9cf0` | Blue: the international "P" parking-sign color. Used for nav, focus, links, buttons. |
| Free (mark) | `#16a34a` | `#1b9e4f` | Icon: check-in-P. Label "Free". |
| Taken (mark) | `#6359b8` | `#8a84c8` | Icon: car. Label "Taken". Deliberately **not red**. |
| Warning | `#b45309` | `#f5b545` | Stale data, partly online. |
| Critical | `#b42318` | `#f2706a` | Reserved for tampered records and offline. Never used for a normal state. |
| Page / surface | `#f5f7fa` / `#ffffff` | `#0e1116` / `#161a21` | |
| Text primary / secondary / tertiary | `#141a22` / `#475467` / `#667085` | `#e8ebf0` / `#aab2bf` / `#8b94a3` | All ≥ 4.5:1 on their surface. |

**Why taken is violet rather than red:** red/green is the pair most often confused under color-vision
deficiency, and on an operations dashboard red means "something is wrong". An occupied slot is
normal, not an error. Red stays free to mean *tampered* or *offline*.

**Validation** (dataviz `validate_palette.js`, free + taken as a 2-slot set):

- Light, surface `#ffffff`, `#16a34a,#6359b8`: ALL PASS. CVD ΔE 25.1 (deutan), normal-vision ΔE 31.0, both ≥ 3:1.
- Dark, surface `#161a21`, `#1b9e4f,#8a84c8`: ALL PASS. CVD ΔE 16.5 (deutan), normal-vision ΔE 24.3, both ≥ 3:1.

Color is never the only signal. Slots carry an icon and a text label, chart points differ in
shape (free = circle, taken = square), and integrity states carry ✓ / ⚠ with words.

## 4. Live data rules

- **Freshness is always visible.** The header pill shows "Live · updated 3s ago", taken from the
  reading's arrival time rather than the render time. After 10 s it turns amber ("No data for 42s"),
  and it turns red when the server is unreachable. Nothing says "live" unless it is.
- **Relative times tick every second**, with the absolute time in the `title`.
- **What changed is highlighted.** A slot whose status flips gets a brief ring, so the eye finds the
  change without scanning (disabled under reduced motion).
- **No layout shift.** Containers keep fixed sizes, and loading, empty and error states use the
  same box as the data.
- **Announce state, not ticks.** Only the system status is an `aria-live` region; counters and
  timers are not, so screen readers are not spammed every 3 s.

## 5. Filtering (records table)

- One filter row directly above the table: **Slot** (select, with counts), **Status** (All / Free / Taken),
  **Integrity** (All / Verified / Tampered), **Search** (hash prefix), **Rows** (10 / 25 / 50).
- Applied state is always visible: "Showing 4 of 50 · Clear filters". Clear resets everything in one click.
- **Cross-filtering**: clicking a slot tile filters the table to that slot, and the chart dims other slots.
  Clicking the tile again (or Clear) removes the filter.
- Filter state lives in the URL (`?slot=A-03&status=taken`), so a filtered view can be shared or reloaded.
- Filtering never repaints colors: a slot keeps its color whatever is filtered.
- Empty result: "No records match these filters", with a Clear button.

## 6. Table rules

- `#` is right-aligned with tabular numbers. The hash is monospace, shortened to `abcd1234…89ef`, with the
  full value in `title` and a Copy button.
- Time is shown relative ("12s ago") with the absolute time on hover.
- Status and integrity are each shown as icon + label. The header is sticky inside the scroll area.
- Status comes from the off-chain record (served by `/verify`). Only the hash is on-chain, which is
  what the integrity column checks.

## 7. Chart rules

- **Form**: a scatter of the last 20 readings over time. The old line connected readings from
  *different* slots, which implied a trend that does not exist, so it was dropped.
- A dashed **threshold line at 120 cm** labels the boundary between "car detected" (below) and
  "empty" (above), which explains why points cluster in two bands.
- Recessive gridlines, a 2px surface ring around each point, and a hover/focus tooltip that leads
  with the value: "68 cm · A-03 taken · 12:01:03".
- Legend above the plot. The live feed beside it is the text alternative.

## 8. Accessibility checklist

Visible focus rings on every control; all actions reachable by keyboard (slot tiles are buttons);
touch targets ≥ 32px; `prefers-reduced-motion` and `prefers-color-scheme` respected; text contrast
≥ 4.5:1; status never by color alone.
