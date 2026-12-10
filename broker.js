// Local MQTT broker (Aedes), so the whole simulation can run offline on one laptop.
// Start it, then point every process at it:
//   npm run broker
//   PowerShell:  $env:BROKER_URL="mqtt://localhost:1883"   (bash: export BROKER_URL=mqtt://localhost:1883)
// Without BROKER_URL the processes use the public HiveMQ broker instead.
const net = require("net");
const aedes = require("aedes")();

const PORT = Number(process.env.MQTT_PORT || 1883);
const HOST = process.env.MQTT_HOST || "127.0.0.1"; // local only

aedes.on("client", (c) => console.log("client connected:", c ? c.id : "?"));
aedes.on("clientDisconnect", (c) => console.log("client disconnected:", c ? c.id : "?"));
aedes.on("subscribe", (subs, c) => console.log("subscribe:", subs.map((s) => s.topic).join(", "), "by", c ? c.id : "?"));

const server = net.createServer(aedes.handle);
server.listen(PORT, HOST, () => console.log(`Local MQTT broker on mqtt://${HOST === "127.0.0.1" ? "localhost" : HOST}:${PORT}`));
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") console.error(`Port ${PORT} is already in use (another broker running?). Set MQTT_PORT to use another port.`);
  else console.error("Broker error:", err.message);
  process.exit(1);
});
