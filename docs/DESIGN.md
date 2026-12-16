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

## 3. Visual direction: wayfinding

The dashboard borrows from parking-garage signage (wayfinding), so it reads as a parking system and
not a generic admin panel. References: FAA AC 150/5360-12F (airport parking signing), the Rutgers
exterior wayfinding manual, and parking dashboards on Dribbble. Signature elements:

- **Sign panel**: the sidebar and the "Free now" counter are solid sign-blue panels, like the
  overhead sign and the free-spaces counter at a garage entrance. Only one saturated block sits in
  the content area, so it is the focal point.
- **Condensed signage type**: headings, labels and numbers use Barlow Condensed in upper case; body
  text uses Barlow; hashes use JetBrains Mono.
- **Hazard stripe**: a yellow and black stripe under the page title.
- **Painted bay line**: each slot tile carries its status color as a 5px stripe along the top.

## 4. Brand

Files in `public/brand/`: `logo.svg` (mark + wordmark), `logo-mark.svg` (icon), `logo-mark-inverse.svg`
(white panel, for blue backgrounds); `public/favicon.svg` is the icon.

The mark is a sign-blue rounded square with a white **P**. A yellow square sits in the counter of the
P: a hashed record "parked" on the chain, so one shape says parking, IoT and blockchain. The wordmark
is **PARK** (800) + **SMART** (500) in Barlow Condensed. Keep clear space of a quarter of the mark's
width around it; do not recolor the block or put the blue mark on a blue background (use the inverse).

## 5. Tokens

All values are CSS custom properties on `:root`. Dark mode is **its own set of steps** ("asphalt at
night, lit signs"), not an automatic inversion. It follows `prefers-color-scheme`, and a sidebar
toggle (Auto / Light / Dark, saved in `localStorage`) overrides it through `data-theme` on `<html>`.

- **Spacing**: 4px base (`--s-1` 4 … `--s-8` 32). Card padding 20, grid gap 16.
- **Type**: `--sign-font` Barlow Condensed (labels, headings, numbers), `--font` Barlow (body), `--mono`
  JetBrains Mono. Scale 12 / 13 / 14 (body) / 16 / 20 / 32 (KPI) / 56 (hero counter).
- **Radius**: 3 (controls), 5 (cards, tiles): signs are near-square. **Elevation**: hairline borders only.
- **Motion**: 150–200 ms; all transitions and the change highlight turn off under `prefers-reduced-motion`.

### Color roles

Brand, slot state and integrity colors are kept separate so none impersonates another.

| Role | Light | Dark | Notes |
|---|---|---|---|
| Sign / brand | `#0b4fa3` | `#1659b5` panel, `#5d9ae8` text | The "P" sign blue. Sidebar, hero counter, focus, links. |
| Free | tile `#eaf1fb`, line `#0b4fa3`, text `#0b4fa3` | tile `#16253a`, line `#5d9ae8`, text `#a9c9f3` | Icon: check. Label "Free". |
| Taken | tile `#f6f2e6`, line `#f2b705`, text `#45484e` | tile `#242219`, line `#f5c430`, text `#c9c6bd` | Icon: car. Label "Taken". Signal yellow, deliberately **not red**. |
| Verified / healthy | `#166b3a` on `#e5f4ea` | `#6fd496` on `#12291c` | Integrity and system status only, never slot state. |
| Warning | `#a85a04` | `#f5a545` | Stale data, partly online. |
| Critical | `#a81f17` | `#f2706a` | Tampered records and offline only. |
| Page / surface | `#efede8` / `#ffffff` (concrete) | `#111316` / `#1a1d21` (asphalt) | |
| Text primary / secondary / tertiary | `#15171a` / `#45484e` / `#5f6268` | `#eceae5` / `#b4b2ac` / `#8f8d88` | |

**Why blue and yellow:** blue is what "P" means on a road sign, and yellow is the road-marking color
for caution. The pair stays distinct under the common color-vision deficiencies (deutan, protan),
unlike red and green. Red stays free to mean *tampered* or *offline*.

### Slot tiles: calm by design

A first version filled every tile with solid blue or solid yellow. Their luminance is 0.08 against
0.62, so a mixed row of tiles flickered like a checkerboard: visual overload on the most-looked-at
part of the page. Tiles now use pale fills of near-equal luminance (0.87 free, 0.89 taken) and carry
the status color only in the top bay line. Free slots get colored status text and taken slots get
gray, because free space is what a driver looks for. Each tile: slot ID (26px condensed), status
(icon + word), then a divided footer with the sensor distance (left) and reading age (right,
compact "39s", full time on hover). Ten bays always lay out 5 × 2, or 2 × 5 in a narrow card, never
with an orphan row.

### Contrast audit (WCAG 2.2 AA, Stark-style)

Checked every text/background pair (≥ 4.5:1) and graphic mark (≥ 3:1) in both modes.

- Fixed: tertiary text on the page background was 4.43:1; now 5.23:1.
- Slot tiles: 4.66–15.8:1 for all text in both modes.
- Chart: taken points are yellow with a `#a77d00` ring (3.77:1) because yellow alone is 1.56:1 on white.
- Known exception: the yellow bay line on a taken tile is 1.62:1. It is decorative; the label and
  icon carry the meaning.

## 6. Live data rules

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

## 7. Filtering (records table)

- One filter row directly above the table: **Slot** (select, with counts), **Status** (All / Free / Taken),
  **Integrity** (All / Verified / Tampered), **Search** (hash prefix), **Rows** (10 / 25 / 50).
- Applied state is always visible: "Showing 4 of 50 · Clear filters". Clear resets everything in one click.
- **Cross-filtering**: clicking a slot tile filters the table to that slot, and the chart dims other slots.
  Clicking the tile again (or Clear) removes the filter.
- Filter state lives in the URL (`?slot=A-03&status=taken`), so a filtered view can be shared or reloaded.
- Filtering never repaints colors: a slot keeps its color whatever is filtered.
- Empty result: "No records match these filters", with a Clear button.

## 8. Table rules

- `#` is right-aligned with tabular numbers. The hash is monospace, shortened to `abcd1234…89ef`, with the
  full value in `title` and a Copy button.
- Time is shown relative ("12s ago") with the absolute time on hover.
- Status and integrity are each shown as icon + label. The header is sticky inside the scroll area.
- Status comes from the off-chain record (served by `/verify`). Only the hash is on-chain, which is
  what the integrity column checks.

## 9. Chart rules

- **Form**: a scatter of the last 20 readings over time. The old line connected readings from
  *different* slots, which implied a trend that does not exist, so it was dropped.
- A dashed **threshold line at 120 cm** labels the boundary between "car detected" (below) and
  "empty" (above), which explains why points cluster in two bands.
- Recessive gridlines, a 2px surface ring around each point, and a hover/focus tooltip that leads
  with the value: "68 cm · A-03 taken · 12:01:03".
- Legend above the plot. The live feed beside it is the text alternative.

## 10. Accessibility checklist

Visible focus rings on every control; all actions reachable by keyboard (slot tiles are buttons);
touch targets ≥ 32px; `prefers-reduced-motion` and `prefers-color-scheme` respected; text contrast
≥ 4.5:1; status never by color alone.
