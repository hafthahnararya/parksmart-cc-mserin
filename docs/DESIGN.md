# ParkSmart dashboard: design spec

Written from the research brief in [`ui-research-prompt.md`](ui-research-prompt.md). Applies to
`public/index.html` (tokens and components) and `public/app.js` (behaviour).

## 1. Who it is for, and what they need first

| Viewer | Question | Answered by |
|---|---|---|
| Driver / demo audience | "Where can I park right now?" | Location tabs, the "Free right now" counter, the lot cards and the slot grid |
| Operator | "Is everything running, is data fresh?" | Live pill, "What just happened" feed, technical details |
| Reviewer | "Prove records are tamper-evident." | "Records untouched" KPI, tamper-proof log with blockchain receipts, change check |

Written for someone without a tech background: a short "How to read this page" sits at the top, and
technical detail (MQTT topic, contract address, blocks) is folded into "Technical details" at the bottom.

## 2. Layout

1. **Header**: title, live / log-offline / tamper pills, then the "How to read this page" steps.
2. **Location tabs**: All lots, or one campus (BINUS Anggrek, Bekasi, Alam Sutera). The choice is kept in
   the URL hash (`#anggrek`) and mirrored in the sidebar.
3. **KPI row**: parking spots, free right now (hero counter), cars parked, records untouched.
4. **Where can I park?** (2/3) + **What just happened** (1/3). All lots: one card per campus with a bar per
   floor. One campus: every floor with its slot grid, and floor chips (B1, B2, …) to narrow it.
5. **How busy is it?** (occupancy over time) + **Latest sensor message** in plain language.
6. **Tamper-proof log** (fingerprint + blockchain receipt per record) + **Has anything been changed?** donut.

Phone width: KPIs go 2×2, cards stack, the sidebar hides and the tabs carry navigation.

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
gray, because free space is what a driver looks for. Each tile shows the slot ID in condensed type and
its status as a word ("Free", "Car parked", "Record changed"); sensor distance, battery and time are in
the tile's tooltip, and a low battery adds a short warning line. A slot whose saved record was edited
turns red (tint plus red bay line), the only red on the page besides the tamper pill.

### Contrast audit (WCAG 2.2 AA, Stark-style)

Checked every text/background pair (≥ 4.5:1) and graphic mark (≥ 3:1) in both modes.

- Fixed: tertiary text on the page background was 4.43:1; now 5.23:1.
- Slot tiles: 4.66–15.8:1 for all text in both modes.
- Chart: taken points are yellow with a `#a77d00` ring (3.77:1) because yellow alone is 1.56:1 on white.
- Known exception: the yellow bay line on a taken tile is 1.62:1. It is decorative; the label and
  icon carry the meaning.

## 6. Live data rules

- **Freshness is always visible.** The live pill says "Live · sensors reporting" only while readings are
  newer than 15 s; after that it turns amber ("No sensor news for 42s"), and red when the broker or server
  is unreachable. A separate pill appears when the blockchain log is offline.
- **Refresh every 3 s** without overlapping requests; the change check (`/verify`) runs every third refresh
  and whenever a new record lands.
- **Changes become sentences.** The feed turns readings into events ("A car parked at B1-07", "Saved B1-07 to
  the tamper-proof log", "Warning: a saved record for B1-07 was edited"), scoped to the selected campus.

## 7. Tamper-proof log

- Newest 8 records for the selected scope, filterable by spot.
- Each row: record number, spot (with campus when showing all lots), time saved, the SHA-256 fingerprint
  (shortened, full value on hover, Copy) and the **blockchain receipt**: block number and transaction hash.
- "Check" is Untouched / Changed! / Checking…, always as words.

## 8. Change check

A donut shows the share of saved records whose recomputed hash still matches the chain, with counts of
untouched and changed records. The note under it is deliberate: this proves a record was not edited
after saving; it cannot prove the sensor read the spot correctly.

## 9. Chart rules

- **How busy is it?**: the share of spots with a car over the time the page has been open, for the selected
  scope, as a line with a light fill. 0 / 50 / 100% gridlines; the current value is shown in the card header.
- Colors come from the CSS tokens (`--chart-line`, `--grid`), so the chart follows light and dark mode.

## 10. Accessibility checklist

Visible focus rings on every control; tabs, chips and lot cards are buttons and work by keyboard;
touch targets ≥ 28px; `prefers-reduced-motion` and `prefers-color-scheme` respected (dark mode follows
the system); text contrast ≥ 4.5:1; status never by color alone.
