// One-command demo: starts the whole simulation in a single terminal.
//   npm run demo
//
// Order: compile -> local MQTT broker -> Hardhat node -> deploy -> processor -> sensor -> dashboard.
// Every process keeps its own colored prefix in the output, so the data flow stays visible.
// Ctrl+C stops everything. The separate scripts (npm run node, npm run sensor, ...) still work as before.
//
// Options (environment variables):
//   DEMO_BROKER=public   use the public HiveMQ broker instead of the local one
//   PORT=3001            dashboard port (default 3000)
//   MQTT_PORT=1884       local broker port (default 1883)
//   HARDHAT_PORT=8546    Hardhat node port (default 8545)
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const HARDHAT_PORT = Number(process.env.HARDHAT_PORT || 8545);
const MQTT_PORT = Number(process.env.MQTT_PORT || 1883);
const DASHBOARD_PORT = Number(process.env.PORT || 3000);
const LOCAL_BROKER = process.env.DEMO_BROKER !== "public";

const COLORS = { demo: 37, compile: 90, broker: 35, hardhat: 33, deploy: 32, processor: 36, sensor: 34, dashboard: 92 };
const children = [];
let stopping = false;

function log(name, text) {
  const tag = `\x1b[${COLORS[name] || 37}m${name.padEnd(9)}|\x1b[0m `;
  for (const line of String(text).split(/\r?\n/)) if (line.trim()) console.log(tag + line);
}

function fail(message, hints = []) {
  log("demo", `\x1b[31m${message}\x1b[0m`);
  for (const h of hints) log("demo", "  - " + h);
  stopAll(1);
}

// Hardhat's own CLI, run with this Node (no shell, works the same on Windows, macOS and Linux)
function hardhatCli() {
  try {
    return require.resolve("hardhat/internal/cli/cli.js", { paths: [ROOT] });
  } catch {
    return null;
  }
}

function start(name, args, env = {}, keep = null) {
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env } });
  // keep: optional filter for a noisy process; errors on stderr are always shown
  const out = (d) => { if (!keep) return log(name, d); for (const l of String(d).split(/\r?\n/)) if (keep(l)) log(name, l); };
  child.stdout.on("data", out);
  child.stderr.on("data", (d) => log(name, d));
  child.on("exit", (code) => {
    if (!stopping) fail(`${name} stopped (exit code ${code}). Scroll up for its error.`);
  });
  children.push(child);
  return child;
}

function runOnce(name, args, env = {}) {
  log("demo", `${name}...`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, encoding: "utf8" });
  log(name, (r.stdout || "") + (r.stderr || ""));
  return r.status === 0;
}

function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1");
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(false));
  });
}

async function waitForPort(port, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await portInUse(port)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) {
    if (c.exitCode !== null) continue;
    // taskkill /T also stops any process the child started (Hardhat can start one)
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
    else c.kill("SIGTERM");
  }
  process.exit(code);
}
process.on("SIGINT", () => { log("demo", "stopping..."); stopAll(0); });
process.on("SIGTERM", () => stopAll(0));

async function main() {
  const cli = hardhatCli();
  if (!fs.existsSync(path.join(ROOT, "node_modules")) || !cli) {
    return fail("Dependencies are not installed.", ["Run: npm install   (then npm run demo again)"]);
  }

  // A second copy of a service cannot start on a port that is taken, so check first
  const ports = [[HARDHAT_PORT, "Hardhat node", "HARDHAT_PORT"], [DASHBOARD_PORT, "dashboard", "PORT"]];
  if (LOCAL_BROKER) ports.push([MQTT_PORT, "MQTT broker", "MQTT_PORT"]);
  for (const [port, what, envName] of ports) {
    if (await portInUse(port)) {
      return fail(`Port ${port} (${what}) is already in use.`, [
        "Is ParkSmart already running in another terminal? Stop it first (Ctrl+C there).",
        `Or pick another port, e.g. PowerShell: $env:${envName}="${port + 1}"; npm run demo`,
      ]);
    }
  }

  if (!runOnce("compile", [cli, "compile"])) return fail("Compiling the contract failed.");

  const rpcUrl = `http://127.0.0.1:${HARDHAT_PORT}`;
  const env = { HARDHAT_PORT: String(HARDHAT_PORT), PORT: String(DASHBOARD_PORT) };
  if (LOCAL_BROKER) {
    env.MQTT_PORT = String(MQTT_PORT);
    env.BROKER_URL = `mqtt://localhost:${MQTT_PORT}`;
    start("broker", ["broker.js"], env);
    if (!(await waitForPort(MQTT_PORT, 15000))) return fail("The local MQTT broker did not start.");
  } else {
    log("demo", "using the public HiveMQ broker (DEMO_BROKER=public)");
  }

  log("demo", `starting the Hardhat node on ${rpcUrl}...`);
  // The node prints every RPC call and its 20 test accounts; show only its start line and errors
  start("hardhat", [cli, "node", "--port", String(HARDHAT_PORT)], env, (l) => /Started|error/i.test(l));
  if (!(await waitForPort(HARDHAT_PORT, 60000))) {
    return fail("The Hardhat node did not start.", [
      'If the error above says "Cannot find native binding": delete node_modules and package-lock.json, then npm install.',
      "On Windows, Smart App Control can block Hardhat's native file; see Troubleshooting in README.md.",
    ]);
  }

  if (!runOnce("deploy", [cli, "run", "scripts/deploy.js", "--network", "localhost"], env)) {
    return fail("Deploying the contract failed.");
  }

  start("processor", ["processor.js"], env);
  start("sensor", ["sensor.js"], env);
  start("dashboard", ["server.js"], env);
  if (await waitForPort(DASHBOARD_PORT, 15000)) {
    log("demo", `\x1b[1mReady. Open http://localhost:${DASHBOARD_PORT} in your browser. Ctrl+C stops everything.\x1b[0m`);
    log("demo", "Tamper demo (in a second terminal): npm run tamper, then npm run verify");
  }
}

main().catch((e) => fail(e.message || String(e)));
