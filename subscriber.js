// Terminal view of the lot: same topic and same data as the web dashboard (server.js).
const mqtt = require("mqtt");
const { BROKER_URL, LOT_ID, SUBSCRIBE_TOPIC, isSummaryTopic, normalizeReading, normalizeSummary } = require("./src/mqttConfig");

const slots = {};
let summary = null;
let timer = null;

const GREEN = "\x1b[32m", RED = "\x1b[31m", DIM = "\x1b[2m", BOLD = "\x1b[1m", RESET = "\x1b[0m";

function draw() {
  console.clear();
  console.log(`${BOLD}PARKSMART - ${LOT_ID}${RESET}`);
  console.log("-".repeat(44));
  console.log(`${"SLOT".padEnd(6)}${"STATUS".padEnd(14)}${"DISTANCE".padEnd(11)}BATTERY`);
  console.log("-".repeat(44));

  Object.keys(slots).sort().forEach((id) => {
    const s = slots[id];
    const color = s.occupied ? RED : GREEN;
    const label = (s.occupied ? "Occupied" : "Free").padEnd(12);
    const distance = `${s.distanceCm === null ? "-" : s.distanceCm} cm`.padEnd(11);
    const battery = s.batteryPct === null ? "-" : `${s.batteryPct}%`;
    console.log(`${id.padEnd(6)}${color}● ${label}${RESET}${distance}${battery}`);
  });

  console.log("-".repeat(44));
  if (summary) {
    const bar = "█".repeat(summary.occupiedCount) + "░".repeat(summary.availableCount);
    console.log(`${BOLD}Free: ${summary.availableCount} of ${summary.totalSlots}${RESET}   ${bar}`);
  }
  console.log(`${DIM}Last update: ${new Date().toLocaleTimeString()}${RESET}`);
}

const client = mqtt.connect(BROKER_URL);

client.on("connect", () => {
  console.log("Connected. Waiting for data on", SUBSCRIBE_TOPIC);
  client.subscribe(SUBSCRIBE_TOPIC);
});

client.on("message", (topic, message) => {
  let data;
  try { data = JSON.parse(message.toString()); } catch (_) { return; } // ignore non-JSON payloads
  if (isSummaryTopic(topic)) {
    summary = normalizeSummary(data) || summary;
  } else {
    const r = normalizeReading(data);
    if (r) slots[r.slotId] = r;
  }
  // redraw once after the burst of messages, so the screen doesn't flicker
  clearTimeout(timer);
  timer = setTimeout(draw, 300);
});

client.on("error", (err) => console.error("Error:", err.message));
