// Terminal view of every lot: same topic and same data as the web dashboard (server.js).
//   node subscriber.js            one line per floor/section of every lot
//   node subscriber.js anggrek    plus every slot of that lot
const mqtt = require("mqtt");
const { BROKER_URL, SUBSCRIBE_TOPIC, parseTopic, normalizeReading } = require("./src/mqttConfig");
const { publicLayout } = require("./src/lotLayout");

const DETAIL_LOT = process.argv[2] || null;
const layout = publicLayout();
const slots = {};       // "<lotId>/<slotId>" -> reading
let timer = null;

const GREEN = "\x1b[32m", RED = "\x1b[31m", DIM = "\x1b[2m", BOLD = "\x1b[1m", RESET = "\x1b[0m";

function bar(taken, total, width = 20) {
  const t = total ? Math.round((taken / total) * width) : 0;
  return RED + "█".repeat(t) + GREEN + "░".repeat(width - t) + RESET;
}

function draw() {
  console.clear();
  console.log(`${BOLD}PARKSMART - all lots${RESET}  ${DIM}${SUBSCRIBE_TOPIC}${RESET}`);
  const readings = Object.values(slots);
  const lotIds = Array.from(new Set(layout.map((l) => l.lotId).concat(readings.map((r) => r.lotId))));

  lotIds.forEach((lotId) => {
    const meta = layout.find((l) => l.lotId === lotId) || { name: lotId, zones: [] };
    const inLot = readings.filter((r) => r.lotId === lotId);
    if (!inLot.length) return;
    const free = inLot.filter((r) => !r.occupied).length;
    console.log("\n" + "-".repeat(56));
    console.log(`${BOLD}${lotId}  ${meta.name}${RESET}   ${GREEN}${free} free${RESET} of ${inLot.length}`);
    console.log("-".repeat(56));
    const zoneIds = Array.from(new Set(meta.zones.map((z) => z.zoneId).concat(inLot.map((r) => r.zoneId))));
    zoneIds.forEach((zoneId) => {
      const z = inLot.filter((r) => r.zoneId === zoneId);
      if (!z.length) return;
      const taken = z.filter((r) => r.occupied).length;
      const name = (meta.zones.find((m) => m.zoneId === zoneId) || { name: zoneId }).name;
      console.log(`${name.padEnd(16)}${bar(taken, z.length)}  ${String(z.length - taken).padStart(3)} free / ${z.length}`);
    });

    if (lotId === DETAIL_LOT) {
      console.log(`\n${"SLOT".padEnd(8)}${"STATUS".padEnd(14)}${"DISTANCE".padEnd(11)}BATTERY`);
      inLot.sort((a, b) => a.slotId.localeCompare(b.slotId, undefined, { numeric: true })).forEach((s) => {
        const color = s.occupied ? RED : GREEN;
        const label = (s.occupied ? "Occupied" : "Free").padEnd(12);
        const distance = `${s.distanceCm === null ? "-" : s.distanceCm} cm`.padEnd(11);
        console.log(`${s.slotId.padEnd(8)}${color}● ${label}${RESET}${distance}${s.batteryPct === null ? "-" : s.batteryPct + "%"}`);
      });
    }
  });
  console.log(`\n${DIM}Last update: ${new Date().toLocaleTimeString()}${DETAIL_LOT ? "" : "  ·  node subscriber.js anggrek  shows every slot of a lot"}${RESET}`);
}

const client = mqtt.connect(BROKER_URL);

client.on("connect", () => {
  console.log("Connected. Waiting for data on", SUBSCRIBE_TOPIC);
  client.subscribe(SUBSCRIBE_TOPIC);
});

client.on("message", (topic, message) => {
  const where = parseTopic(topic);
  if (!where) return;
  let data;
  try { data = JSON.parse(message.toString()); } catch (_) { return; } // ignore non-JSON payloads
  if (where.kind !== "slot") return; // this view counts the slots itself, so lot summaries are not needed
  const r = normalizeReading(data, where);
  if (r) slots[r.key] = r;
  // redraw once after the burst of messages, so the screen doesn't flicker
  clearTimeout(timer);
  timer = setTimeout(draw, 300);
});

client.on("error", (err) => console.error("Error:", err.message));
