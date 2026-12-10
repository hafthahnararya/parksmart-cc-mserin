// One place for the MQTT settings and the reading format, shared by
// sensor.js (publisher), subscriber.js (terminal view), server.js (web dashboard) and processor.js (chain relay).
//
// Topics (all under BASE_TOPIC/LOT_ID):
//   <base>/<lot>/<slotId>   one reading per slot  { lotId, slotId, occupied, distanceCm, batteryPct, timestamp }
//   <base>/<lot>/summary    lot totals             { lotId, totalSlots, occupiedCount, availableCount, timestamp }
const BROKER_URL = process.env.BROKER_URL || process.env.BROKER || "mqtt://broker.hivemq.com";
const BASE_TOPIC = process.env.BASE_TOPIC || "parksmart/ata2026"; // change to something unique to your team
const LOT_ID = process.env.LOT_ID || "lot-A";

const LOT_TOPIC = `${BASE_TOPIC}/${LOT_ID}`;
const SUBSCRIBE_TOPIC = `${LOT_TOPIC}/#`;
const isSummaryTopic = (topic) => topic === `${LOT_TOPIC}/summary`;

const SLOT_ID_RE = /^[A-Za-z0-9_-]{1,20}$/;

// The public broker lets anyone publish, so every consumer validates the same way.
// Returns a clean reading (with status "free"/"taken" derived from occupied) or null.
function normalizeReading(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.slotId !== "string" || !SLOT_ID_RE.test(raw.slotId)) return null;
  let occupied;
  if (typeof raw.occupied === "boolean") occupied = raw.occupied;
  else if (raw.status === "taken" || raw.status === "free") occupied = raw.status === "taken";
  else return null;
  const dist = Number(raw.distanceCm);
  const batt = Number(raw.batteryPct);
  return {
    lotId: typeof raw.lotId === "string" ? raw.lotId : LOT_ID,
    slotId: raw.slotId,
    occupied,
    status: occupied ? "taken" : "free",
    distanceCm: Number.isFinite(dist) ? dist : null,
    batteryPct: Number.isFinite(batt) ? batt : null,
    timestamp: typeof raw.timestamp === "string" ? raw.timestamp : new Date().toISOString(),
  };
}

function normalizeSummary(raw) {
  if (!raw || typeof raw !== "object") return null;
  const total = Number(raw.totalSlots), occ = Number(raw.occupiedCount), avail = Number(raw.availableCount);
  if (![total, occ, avail].every(Number.isInteger)) return null;
  return {
    lotId: typeof raw.lotId === "string" ? raw.lotId : LOT_ID,
    totalSlots: total, occupiedCount: occ, availableCount: avail,
    timestamp: typeof raw.timestamp === "string" ? raw.timestamp : new Date().toISOString(),
  };
}

module.exports = { BROKER_URL, BASE_TOPIC, LOT_ID, LOT_TOPIC, SUBSCRIBE_TOPIC, isSummaryTopic, normalizeReading, normalizeSummary };
