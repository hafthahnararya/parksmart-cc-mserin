// One place for the MQTT settings and the reading format, shared by
// sensor.js (publisher), subscriber.js (terminal view), server.js (web dashboard) and processor.js (chain relay).
//
// Topics (all under BASE_TOPIC):
//   <base>/<lotId>/<zoneId>/<slotId>  one reading per slot { lotId, zoneId, slotId, occupied, distanceCm, batteryPct, timestamp }
//   <base>/<lotId>/summary             lot totals          { lotId, totalSlots, occupiedCount, availableCount, zones: [...], timestamp }
// Lots, floors and sections are defined in src/lotLayout.js.
const BROKER_URL = process.env.BROKER_URL || process.env.BROKER || "mqtt://broker.hivemq.com";
const BASE_TOPIC = process.env.BASE_TOPIC || "parksmart/ata2026"; // change to something unique to your team

const SUBSCRIBE_TOPIC = `${BASE_TOPIC}/#`;
const ID_RE = /^[A-Za-z0-9_-]{1,20}$/;

const slotTopic = (lotId, zoneId, slotId) => `${BASE_TOPIC}/${lotId}/${zoneId}/${slotId}`;
const summaryTopic = (lotId) => `${BASE_TOPIC}/${lotId}/summary`;

// Split a topic into { kind: "slot", lotId, zoneId, slotId } | { kind: "summary", lotId } | null
function parseTopic(topic) {
  if (typeof topic !== "string" || !topic.startsWith(BASE_TOPIC + "/")) return null;
  const parts = topic.slice(BASE_TOPIC.length + 1).split("/");
  if (!parts.every((p) => ID_RE.test(p))) return null;
  if (parts.length === 2 && parts[1] === "summary") return { kind: "summary", lotId: parts[0] };
  if (parts.length === 3) return { kind: "slot", lotId: parts[0], zoneId: parts[1], slotId: parts[2] };
  return null;
}

// The public broker lets anyone publish, so every consumer validates the same way.
// The topic decides where the reading belongs; the payload only carries the measurement.
// Returns a clean reading (status "free"/"taken" derived from occupied, key "<lotId>/<slotId>") or null.
function normalizeReading(raw, where) {
  if (!raw || typeof raw !== "object" || !where || where.kind !== "slot") return null;
  if (raw.slotId !== undefined && raw.slotId !== where.slotId) return null;
  let occupied;
  if (typeof raw.occupied === "boolean") occupied = raw.occupied;
  else if (raw.status === "taken" || raw.status === "free") occupied = raw.status === "taken";
  else return null;
  const dist = Number(raw.distanceCm);
  const batt = Number(raw.batteryPct);
  return {
    key: `${where.lotId}/${where.slotId}`,
    lotId: where.lotId,
    zoneId: where.zoneId,
    slotId: where.slotId,
    occupied,
    status: occupied ? "taken" : "free",
    distanceCm: Number.isFinite(dist) ? dist : null,
    batteryPct: Number.isFinite(batt) ? batt : null,
    timestamp: typeof raw.timestamp === "string" ? raw.timestamp : new Date().toISOString(),
  };
}

function normalizeSummary(raw, where) {
  if (!raw || typeof raw !== "object" || !where || where.kind !== "summary") return null;
  const total = Number(raw.totalSlots), occ = Number(raw.occupiedCount), avail = Number(raw.availableCount);
  if (![total, occ, avail].every(Number.isInteger)) return null;
  const zones = Array.isArray(raw.zones)
    ? raw.zones.filter((z) => z && ID_RE.test(String(z.zoneId)) && Number.isInteger(z.totalSlots) && Number.isInteger(z.occupiedCount))
        .map((z) => ({ zoneId: String(z.zoneId), totalSlots: z.totalSlots, occupiedCount: z.occupiedCount, availableCount: z.totalSlots - z.occupiedCount }))
    : [];
  return {
    lotId: where.lotId, totalSlots: total, occupiedCount: occ, availableCount: avail, zones,
    timestamp: typeof raw.timestamp === "string" ? raw.timestamp : new Date().toISOString(),
  };
}

module.exports = { BROKER_URL, BASE_TOPIC, SUBSCRIBE_TOPIC, slotTopic, summaryTopic, parseTopic, normalizeReading, normalizeSummary };
