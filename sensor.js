// Simulated HC-SR04 ceiling sensors for one parking lot.
// Every INTERVAL_MS each slot publishes its reading, then the lot publishes a summary.
const mqtt = require("mqtt");
const { BROKER_URL, LOT_ID, LOT_TOPIC } = require("./src/mqttConfig");

const SLOT_COUNT = Number(process.env.SLOT_COUNT || 6);
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 5000);

const slots = Array.from({ length: SLOT_COUNT }, (_, i) => ({
  slotId: `A${i + 1}`,
  occupied: Math.random() < 0.5,
  batteryPct: 100,
}));

const rand = (min, max) => Math.round(min + Math.random() * (max - min));
const client = mqtt.connect(BROKER_URL);

client.on("connect", () => {
  console.log("Sensor connected to", BROKER_URL, "| publishing to", LOT_TOPIC + "/#");

  setInterval(() => {
    slots.forEach((slot) => {
      if (Math.random() < 0.15) slot.occupied = !slot.occupied; // 15% chance a car arrives or leaves
      slot.batteryPct = Math.max(0, +(slot.batteryPct - 0.05).toFixed(2));

      const data = {
        lotId: LOT_ID,
        slotId: slot.slotId,
        occupied: slot.occupied,
        distanceCm: slot.occupied ? rand(10, 60) : rand(150, 300), // car present = shorter distance
        batteryPct: slot.batteryPct,
        timestamp: new Date().toISOString(),
      };
      // retain: new subscribers instantly get the latest status of every slot
      client.publish(`${LOT_TOPIC}/${slot.slotId}`, JSON.stringify(data), { retain: true });
    });

    const occupiedCount = slots.filter((s) => s.occupied).length;
    const summary = {
      lotId: LOT_ID,
      totalSlots: SLOT_COUNT,
      occupiedCount,
      availableCount: SLOT_COUNT - occupiedCount,
      timestamp: new Date().toISOString(),
    };
    client.publish(`${LOT_TOPIC}/summary`, JSON.stringify(summary), { retain: true });
    console.log(`[${new Date().toLocaleTimeString()}] Sent ${SLOT_COUNT} slot updates | ${summary.availableCount} free of ${SLOT_COUNT}`);
  }, INTERVAL_MS);
});

client.on("error", (err) => console.error("MQTT error:", err.message));
