// Simulates HC-SR04 sensors for Lot A (10 slots). Publishes a reading every few seconds.
const mqtt = require("mqtt");

const BROKER_URL = process.env.BROKER_URL || "mqtt://broker.hivemq.com";
const TOPIC = process.env.TOPIC || "parksmart/lot-a/slots";
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 3000);

const slots = Array.from({ length: 10 }, (_, i) => ({ id: "A-" + String(i + 1).padStart(2, "0"), status: "free" }));
const rand = (a, b) => Math.floor(a + Math.random() * (b - a));
const client = mqtt.connect(BROKER_URL);

client.on("connect", () => {
  console.log("Sensor simulator publishing to", TOPIC);
  setInterval(() => {
    const s = slots[rand(0, slots.length)];
    s.status = s.status === "free" ? "taken" : "free";
    const reading = {
      slotId: s.id,
      status: s.status,
      distanceCm: s.status === "taken" ? rand(55, 95) : rand(170, 230), // ceiling sensor: car present = shorter distance
      timestamp: new Date().toISOString(),
    };
    client.publish(TOPIC, JSON.stringify(reading));
    console.log("published", reading);
  }, INTERVAL_MS);
});
client.on("error", (err) => console.error("MQTT error:", err.message));
