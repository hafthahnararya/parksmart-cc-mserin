// Relay service: MQTT reading -> validate -> SHA-256 -> off-chain store + on-chain hash
const mqtt = require("mqtt");
const { getParkingContract } = require("./src/contractClient");
const { canonical, sha256 } = require("./src/hash");
const store = require("./src/store");
const { BROKER_URL, SUBSCRIBE_TOPIC, parseTopic, normalizeReading } = require("./src/mqttConfig");

// Only store a reading when a slot's status changes (car arrives / leaves).
// Every reading would be 6 transactions every 5 s, mostly repeats. Set STORE_ALL=1 to store all of them.
const STORE_ALL = process.env.STORE_ALL === "1";
const lastStatus = {}; // "<lotId>/<slotId>" -> "free" | "taken"

const client = mqtt.connect(BROKER_URL, { connectTimeout: 10_000, reconnectPeriod: 2_000 });

// Serialize transactions to avoid nonce conflicts
let txQueue = Promise.resolve();
const enqueueTx = (fn) => {
  txQueue = txQueue.then(fn).catch((err) => console.error("storeData tx failed:", err.message || err));
  return txQueue;
};

async function storeOnChain(record, hash) {
  const { contract } = getParkingContract();
  const tx = await contract.storeData(record.slotId, hash); // 2 args only
  const receipt = await tx.wait(1);
  const index = (await contract.getCount()).toNumber() - 1;

  const rows = store.load();
  rows.push({ index, record, hash, txHash: tx.hash, block: receipt.blockNumber });
  store.save(rows);
  console.log(`stored #${index} ${record.slotId} ${record.status} tx=${tx.hash.slice(0, 12)}... block=${receipt.blockNumber}`);
}

client.on("connect", () => {
  console.log("Relay connected to", BROKER_URL);
  client.subscribe(SUBSCRIBE_TOPIC, (err) =>
    err ? console.error("Subscribe error:", err.message) : console.log("Listening on", SUBSCRIBE_TOPIC));
});

client.on("message", (topic, message) => {
  const where = parseTopic(topic);
  if (!where || where.kind !== "slot") return; // only per-slot readings go on-chain
  try {
    const reading = normalizeReading(JSON.parse(message.toString()), where);
    if (!reading) throw new Error("invalid reading");
    if (!STORE_ALL && lastStatus[reading.key] === reading.status) return;
    lastStatus[reading.key] = reading.status;
    // slotId on-chain is the global key "<lotId>/<slotId>", e.g. "anggrek/B1-07"
    const record = {
      slotId: reading.key,
      status: reading.status,
      distanceCm: reading.distanceCm,
      timestamp: reading.timestamp,
    };
    const hash = sha256(canonical(record));
    enqueueTx(() => storeOnChain(record, hash));
  } catch (err) {
    console.error("Rejected message:", err.message, "|", message.toString());
  }
});

client.on("error", (err) => console.error("MQTT error:", err.message));
client.on("reconnect", () => console.log("Reconnecting to broker..."));
