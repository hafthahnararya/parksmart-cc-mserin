# Research brief: ParkSmart dashboard UI/UX

Use this prompt to (re)run the design research behind the dashboard.

---

You are a senior product designer and data-visualization engineer. Research, then redesign,
the ParkSmart dashboard (`public/index.html` + `public/app.js`): a live view of a smart-parking
system where simulated ultrasonic sensors publish slot readings over MQTT, a relay hashes each
reading (SHA-256) and stores it on a local Hardhat chain, and the dashboard shows live slots,
recent readings, on-chain records and tamper checks.

Who uses it:
1. Operators / students demoing the system: "Is everything running? Is data flowing?"
2. A driver-like viewer: "Which slots are free right now?"
3. A reviewer / lecturer: "Prove the records are tamper-evident."

Research these topics and turn each into concrete, testable rules for this page:

1. **Design system foundations**: a small token set (color, type scale, spacing on a 4/8px grid,
   radius, elevation, motion) that one plain HTML/CSS file can carry. Light and dark mode chosen
   per mode, not auto-inverted.
2. **Color**: brand vs. semantic vs. data colors kept separate. Status colors (free / taken /
   warning / error) that pass WCAG 2.2 contrast and stay distinguishable under color-vision
   deficiency, and never color-only (icon + label). Validate the palette instead of eyeballing it.
3. **Information hierarchy for real-time operational dashboards**: what goes at the top (headline
   KPIs such as free slots and occupancy %), glanceability, the "5-second test", progressive
   disclosure of technical detail (hashes, contract address, blocks).
4. **Showing live data**: freshness/staleness indicators, "last updated", avoiding jitter and
   layout shift on refresh, highlighting what changed, honest empty, loading and error states.
5. **Data filtering UX**: filters in one row above the data they affect, visible applied state,
   one-click reset, counts per option, search, status filters (free/taken, match/tampered),
   keeping filter state in the URL, and never repainting colors when a filter changes.
6. **Tables for technical records**: column alignment (numbers right, monospace hashes),
   truncation with full value on hover/copy, relative + absolute time, sticky header, row density.
7. **Charts**: choosing the right form for a mixed stream of distance readings, thin marks,
   recessive axes, hover tooltips, a legend, and an accessible table alternative.
8. **Accessibility**: keyboard paths, focus rings, `aria-live` for status without spamming
   screen readers, `prefers-reduced-motion`, `prefers-color-scheme`, touch target sizes.
9. **Responsive layout**: what collapses first on phone-width screens.

Deliverables:
- A short design spec (`docs/DESIGN.md`): tokens, palette with validation results, component
  rules, and the reasoning behind each choice.
- The applied redesign in `public/index.html` and `public/app.js`, with no new dependencies,
  no CDN JavaScript, and every element ID the existing code relies on either kept or updated.
- Verified in a browser at desktop and phone widths, with live data, without data (stale), and with
  filters applied; no console errors.
