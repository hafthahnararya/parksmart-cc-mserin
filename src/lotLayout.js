// The simulated parking network: several lots, each split into floors or street sections.
// Slot ids are "<zoneId>-<nn>" (e.g. "B1-07"), unique inside a lot; the global key is "<lotId>/<slotId>".
// `busy` is the typical share of slots taken, so each lot looks different on the dashboard.
const LOTS = [
  {
    lotId: "lot-A", name: "BINUS Anggrek", type: "Basement building",
    zones: [
      { zoneId: "B1", name: "Basement 1", slots: 16, busy: 0.85 },
      { zoneId: "B2", name: "Basement 2", slots: 16, busy: 0.6 },
      { zoneId: "B3", name: "Basement 3", slots: 12, busy: 0.3 },
    ],
  },
  {
    lotId: "lot-B", name: "Mall Taman Anggrek", type: "Multi-storey",
    zones: [
      { zoneId: "P1", name: "Level P1", slots: 14, busy: 0.7 },
      { zoneId: "P2", name: "Level P2", slots: 14, busy: 0.5 },
      { zoneId: "RT", name: "Rooftop", slots: 10, busy: 0.2 },
    ],
  },
  {
    lotId: "lot-C", name: "Jl. Kebon Jeruk Raya", type: "On-street",
    zones: [
      { zoneId: "N", name: "North section", slots: 10, busy: 0.75 },
      { zoneId: "S", name: "South section", slots: 10, busy: 0.55 },
    ],
  },
];

const slotIdFor = (zoneId, n) => `${zoneId}-${String(n).padStart(2, "0")}`;

// lotId -> { lotId, name, type, zones: [{ zoneId, name, slots }] } (no simulation fields)
function publicLayout() {
  return LOTS.map((l) => ({
    lotId: l.lotId, name: l.name, type: l.type,
    zones: l.zones.map((z) => ({ zoneId: z.zoneId, name: z.name, slots: z.slots })),
  }));
}

module.exports = { LOTS, slotIdFor, publicLayout };
