// Relay service: MQTT reading -> validate -> SHA-256 -> off-chain store + on-chain hash
const mqtt = require("mqtt");
const { getParkingContract } = require("./src/contractClient");
const { canonical, sha256 } = require("./src/hash");
const store = require("./src/store");

const BROKER_URL = process.env.BROKER_URL || "mqtt://broker.hivemq.com";
const TOPIC = process.env.TOPIC || "parksmart/lot-a/slots"; // change to something unique to your team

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
  client.subscribe(TOPIC, (err) => (err ? console.error("Subscribe error:", err.message) : console.log("Listening on", TOPIC)));
});

client.on("message", (_topic, message) => {
  try {
    const data = JSON.parse(message.toString());
    if (!data.slotId || !["free", "taken"].includes(data.status)) throw new Error("invalid reading");
    const record = {
      slotId: data.slotId,
      status: data.status,
      distanceCm: Number(data.distanceCm),
      timestamp: data.timestamp || new Date().toISOString(),
    };
    const hash = sha256(canonical(record));
    enqueueTx(() => storeOnChain(record, hash));
  } catch (err) {
    console.error("Rejected message:", err.message, "|", message.toString());
  }
});

client.on("error", (err) => console.error("MQTT error:", err.message));
client.on("reconnect", () => console.log("Reconnecting to broker..."));
