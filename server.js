// ParkSmart dashboard server (CommonJS, local only).
//  - serves public/ (the UI) and the ethers v5 browser build
//  - /contract-ui.json : address + ABI for the UI
//  - /rpc              : READ-ONLY proxy to the local Hardhat node (avoids browser CORS issues)
//  - /latest-sensor, /sensor-history : cache of the MQTT readings (same topic as subscriber.js)
//  - /verify           : recompute SHA-256 of data/records.json and compare with the chain
const express = require("express");
const path = require("path");
const http = require("http");
const fs = require("fs");
const mqtt = require("mqtt");
const { canonical, sha256 } = require("./src/hash");
const store = require("./src/store");

const PORT = Number(process.env.PORT || 3000);
const { BROKER_URL, SUBSCRIBE_TOPIC, parseTopic, normalizeReading, normalizeSummary } = require("./src/mqttConfig");
const { publicLayout } = require("./src/lotLayout");
const CONFIG_PATH = path.join(__dirname, "config", "contractInfo.json");
const ETHERS_UMD = path.join(__dirname, "node_modules", "ethers", "dist", "ethers.umd.min.js");

// The dashboard only needs to READ the chain. Anything else (e.g. eth_sendTransaction) is refused,
// because the Hardhat node has unlocked accounts.
const ALLOWED_RPC = new Set([
  "eth_chainId", "net_version", "eth_blockNumber", "eth_call",
  "eth_getCode", "eth_getBlockByNumber", "eth_getBalance", "eth_getLogs",
]);

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function readConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
}

// ---------- ethers v5 UMD build for the browser ----------
app.get("/ethers.js", (req, res) => {
  if (!fs.existsSync(ETHERS_UMD)) {
    return res.status(404).type("text/plain").send("ethers v5 is not installed. Run: npm i");
  }
  res.sendFile(ETHERS_UMD);
});

// ---------- contract address + ABI for the UI ----------
app.get("/contract-ui.json", (req, res) => {
  try {
    const cfg = readConfig();
    const abiFile = path.resolve(__dirname, cfg.abiPath || "");
    if (!abiFile.startsWith(__dirname + path.sep)) throw new Error("abiPath must be inside the project");
    if (!fs.existsSync(abiFile)) throw new Error("ABI file not found (" + cfg.abiPath + "). Run: npm run compile");
    const artifact = JSON.parse(fs.readFileSync(abiFile, "utf8"));
    if (!cfg.address) throw new Error("No contract address in config/contractInfo.json. Run: npm run deploy");
    res.json({ address: cfg.address, abi: artifact.abi });
  } catch (e) {
    res.status(500).json({ error: "Failed to read contract config/ABI", detail: e.message });
  }
});

// ---------- read-only RPC proxy ----------
app.post("/rpc", (req, res) => {
  const calls = Array.isArray(req.body) ? req.body : [req.body];
  const bad = calls.find((c) => !c || !ALLOWED_RPC.has(c.method));
  if (bad !== undefined) {
    return res.status(403).json({ error: "RPC method not allowed (read-only dashboard)", method: bad && bad.method });
  }

  let target;
  try {
    const u = new URL(readConfig().networkUrl || "http://127.0.0.1:8545");
    target = { hostname: u.hostname, port: Number(u.port || 80), path: u.pathname || "/" };
  } catch (e) {
    target = { hostname: "127.0.0.1", port: 8545, path: "/" };
  }

  const data = JSON.stringify(req.body);
  const proxyReq = http.request(
    { ...target, method: "POST", timeout: 5000,
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } },
    (proxyRes) => {
      const chunks = [];
      proxyRes.on("data", (c) => chunks.push(c));
      proxyRes.on("end", () => {
        res.status(proxyRes.statusCode || 502).type("application/json").send(Buffer.concat(chunks));
      });
    }
  );
  proxyReq.on("timeout", () => proxyReq.destroy(new Error("timeout talking to Hardhat")));
  proxyReq.on("error", (err) => {
    if (res.headersSent) return;
    res.status(502).json({ error: "RPC proxy failed (is `npm run node` running?)", detail: err.message });
  });
  proxyReq.write(data);
  proxyReq.end();
});

// ---------- MQTT cache (in memory) ----------
// The server is an MQTT subscriber on the same topic as subscriber.js, so the web UI shows the same data.
const MAX_SLOTS = 2000;    // the public broker lets anyone publish: cap what we keep
const slots = new Map();   // "<lotId>/<slotId>" -> latest reading
const summaries = {};      // lotId -> latest <lotId>/summary message
const history = [];        // last readings (all lots)
const HISTORY_MAX = 150;
let latest = null;
let latestAt = null;       // ms since epoch
let mqttConnected = false;

function acceptReading(reading) {
  if (!slots.has(reading.key) && slots.size >= MAX_SLOTS) return;
  latest = reading;
  latestAt = Date.now();
  slots.set(reading.key, reading);
  history.push(reading);
  while (history.length > HISTORY_MAX) history.shift();
}

const mqttClient = mqtt.connect(BROKER_URL, { connectTimeout: 10_000, reconnectPeriod: 2_000 });
mqttClient.on("connect", () => {
  mqttConnected = true;
  console.log("Server connected to MQTT:", BROKER_URL);
  mqttClient.subscribe(SUBSCRIBE_TOPIC, (err) =>
    err ? console.error("Server MQTT subscribe error:", err.message) : console.log("Server listening on", SUBSCRIBE_TOPIC)
  );
});
mqttClient.on("message", (topic, message) => {
  const where = parseTopic(topic);
  if (!where) return;
  let data;
  try { data = JSON.parse(message.toString()); } catch (_) { return; } // ignore invalid payloads
  if (where.kind === "summary") {
    const s = normalizeSummary(data, where);
    if (s && (summaries[s.lotId] || Object.keys(summaries).length < 50)) summaries[s.lotId] = s;
  } else {
    const r = normalizeReading(data, where);
    if (r) acceptReading(r);
  }
});
mqttClient.on("close", () => { mqttConnected = false; });
mqttClient.on("reconnect", () => console.log("Server reconnecting MQTT..."));
mqttClient.on("error", (err) => console.error("Server MQTT error:", err.message));

app.get("/latest-sensor", (req, res) => {
  res.json({
    topic: SUBSCRIBE_TOPIC,
    layout: publicLayout(),   // lot / floor names; lots seen on MQTT but not in the layout still appear
    latest,
    summaries,
    updatedAt: latestAt ? new Date(latestAt).toISOString() : null,
    ageMs: latestAt ? Date.now() - latestAt : null,
    mqttConnected,
    slots: Array.from(slots.values()).sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true })),
  });
});

app.get("/sensor-history", (req, res) => res.json({ history }));

// ---------- integrity check: off-chain record vs on-chain hash ----------
app.get("/verify", async (req, res) => {
  try {
    const { getParkingContract } = require("./src/contractClient");
    const { contract, provider } = getParkingContract();
    if ((await provider.getCode(contract.address)) === "0x") {
      return res.status(409).json({ error: "No contract at " + contract.address + " (redeploy after restarting the node)" });
    }
    const rows = store.load().slice(-100);
    const results = [];
    for (const row of rows) {
      let ok = false;
      try {
        const onChain = (await contract.getRecord(row.index))[1];
        ok = sha256(canonical(row.record)) === onChain;
      } catch (_) { ok = false; }
      // txHash/block: the transaction that stored this hash; status/distance: from the off-chain record (only the hash is on-chain)
      const rec = row.record || {};
      results.push({ index: row.index, ok,
        txHash: typeof row.txHash === "string" ? row.txHash : null, block: Number.isInteger(row.block) ? row.block : null,
        status: rec.status === "free" || rec.status === "taken" ? rec.status : (typeof rec.occupied === "boolean" ? (rec.occupied ? "taken" : "free") : null),
        distanceCm: Number.isFinite(rec.distanceCm) ? rec.distanceCm : null });
    }
    res.json({ results, verified: results.filter((r) => r.ok).length, total: results.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Bad JSON bodies etc. -> JSON error instead of an HTML stack trace
app.use((err, req, res, next) => {
  res.status(err.status || 500).json({ error: err.message || "Server error" });
});

process.on("unhandledRejection", (e) => console.error("Unhandled rejection:", e && e.message ? e.message : e));

// Bind to localhost only: the dashboard is not meant to be reachable from the network.
const server = app.listen(PORT, "127.0.0.1", () => {
  console.log(`Dashboard running at http://localhost:${PORT}`);
});
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") console.error(`Port ${PORT} is already in use. Stop the other server or run: PORT=3001 node server.js`);
  else console.error("Server error:", err.message);
  process.exit(1);
});