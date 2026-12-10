// Simulated parking sensors for every lot, floor and section in src/lotLayout.js.
// Every INTERVAL_MS: slots whose status changed publish a reading, each lot publishes a summary,
// and every FULL_EVERY ticks all slots publish (a heartbeat, so battery and distance stay fresh).
const mqtt = require("mqtt");
const { BROKER_URL, BASE_TOPIC, slotTopic, summaryTopic } = require("./src/mqttConfig");
const { LOTS, slotIdFor } = require("./src/lotLayout");

const INTERVAL_MS = Number(process.env.INTERVAL_MS || 5000);
const CHANGE_RATE = Number(process.env.CHANGE_RATE || 0.1); // chance per slot per tick that a car arrives/leaves
const FULL_EVERY = 6;

const rand = (min, max) => Math.round(min + Math.random() * (max - min));

// Build the simulated state: lot -> zone -> slots
const sim = LOTS.map((lot) => ({
  lotId: lot.lotId,
  zones: lot.zones.map((z) => ({
    zoneId: z.zoneId,
    busy: z.busy,
    slots: Array.from({ length: z.slots }, (_, i) => ({
      slotId: slotIdFor(z.zoneId, i + 1),
      occupied: Math.random() < z.busy,
      batteryPct: rand(70, 100),
      changed: true,
    })),
  })),
}));

const client = mqtt.connect(BROKER_URL);
let tick = 0;

function publishSlot(lotId, zoneId, slot) {
  const data = {
    lotId, zoneId,
    slotId: slot.slotId,
    occupied: slot.occupied,
    distanceCm: slot.occupied ? rand(10, 60) : rand(150, 300), // ceiling sensor: car present = shorter distance
    batteryPct: slot.batteryPct,
    timestamp: new Date().toISOString(),
  };
  // retain: new subscribers instantly get the latest status of every slot
  client.publish(slotTopic(lotId, zoneId, slot.slotId), JSON.stringify(data), { retain: true });
}

client.on("connect", () => {
  const total = sim.reduce((n, l) => n + l.zones.reduce((m, z) => m + z.slots.length, 0), 0);
  console.log(`Sensors connected to ${BROKER_URL} | ${sim.length} lots, ${total} slots | ${BASE_TOPIC}/#`);

  const step = () => {
    const full = tick % FULL_EVERY === 0;
    let sent = 0;
    sim.forEach((lot) => {
      lot.zones.forEach((zone) => {
        zone.slots.forEach((slot) => {
          // drift toward the zone's typical occupancy, so busy floors stay busy
          const p = slot.occupied ? CHANGE_RATE * (1 - zone.busy) * 2 : CHANGE_RATE * zone.busy * 2;
          if (Math.random() < p) { slot.occupied = !slot.occupied; slot.changed = true; }
          slot.batteryPct = Math.max(0, +(slot.batteryPct - 0.01).toFixed(2));
          if (slot.changed || full) { publishSlot(lot.lotId, zone.zoneId, slot); slot.changed = false; sent++; }
        });
      });

      const zones = lot.zones.map((z) => {
        const occ = z.slots.filter((s) => s.occupied).length;
        return { zoneId: z.zoneId, totalSlots: z.slots.length, occupiedCount: occ, availableCount: z.slots.length - occ };
      });
      const totalSlots = zones.reduce((n, z) => n + z.totalSlots, 0);
      const occupiedCount = zones.reduce((n, z) => n + z.occupiedCount, 0);
      const summary = { lotId: lot.lotId, totalSlots, occupiedCount, availableCount: totalSlots - occupiedCount, zones, timestamp: new Date().toISOString() };
      client.publish(summaryTopic(lot.lotId), JSON.stringify(summary), { retain: true });
    });
    const line = sim.map((l) => {
      const t = l.zones.reduce((n, z) => n + z.slots.length, 0);
      const f = l.zones.reduce((n, z) => n + z.slots.filter((s) => !s.occupied).length, 0);
      return `${l.lotId} ${f}/${t} free`;
    }).join(" | ");
    console.log(`[${new Date().toLocaleTimeString()}] ${full ? "full refresh" : "changes"}: ${sent} readings | ${line}`);
    tick++;
  };

  step();
  setInterval(step, INTERVAL_MS);
});

client.on("error", (err) => console.error("MQTT error:", err.message));
