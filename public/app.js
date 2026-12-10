// ParkSmart dashboard (plain JS, no framework, no external CDN).
// Sensor side: polls the server's MQTT subscriber cache. Chain side: reads the contract through the read-only /rpc proxy.
(function () {
  "use strict";

  const MAX_ROWS = 8;       // rows shown in the records table
  const SCAN_LAST = 50;     // newest on-chain records to load
  const REFRESH_MS = 3000;
  const LIVE_MS = 10000;    // "live" if the last MQTT reading is newer than this
  const VERIFY_EVERY = 3;   // run /verify every N refreshes
  const FEED_MAX = 25;

  let provider = null, contract = null, currentAddress = null;
  let busy = false, tick = 0, lastCount = -1;
  const cache = new Map();      // chain index -> { slotId, hash, ts }  (records never change)
  let integrity = new Map();    // chain index -> true/false
  let lastSensor = null;        // last /latest-sensor payload

  // activity feed state
  const feed = [];
  const prevStatus = {};        // slotId -> "free" | "taken" (as seen by the browser)
  const seenReadings = new Set();
  const flagged = new Set();    // chain indexes already announced as tampered

  const $ = (id) => document.getElementById(id);
  const setText = (id, v) => { const e = $(id); if (e) e.textContent = String(v); };
  const show = (id, on) => $(id).classList.toggle("hidden", !on);

  function mk(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined && text !== null) e.textContent = String(text);   // textContent: never innerHTML
    if (cls) e.className = cls;
    return e;
  }
  function shortHash(h) { return typeof h === "string" && h.length > 20 ? h.slice(0, 8) + "…" + h.slice(-6) : (h || "-"); }
  function fmtTime(v) { const d = new Date(v); return isNaN(d) ? "-" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }); }
  function fmtDate(v) { const d = new Date(v); return isNaN(d) ? "-" : d.toLocaleString(); }
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

  async function getJson(url) {
    const r = await fetch(url, { cache: "no-store" });
    let body = null;
    try { body = await r.json(); } catch (_) { /* not JSON */ }
    if (!r.ok) throw new Error((body && (body.detail || body.error)) || url + " returned HTTP " + r.status);
    return body;
  }

  function copyText(text, btn) {
    const done = () => { const old = btn.textContent; btn.textContent = "Copied"; setTimeout(() => { btn.textContent = old; }, 1200); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); done(); } catch (_) { /* ignore */ }
    document.body.removeChild(ta);
  }

  // ---------------- activity feed ----------------
  function pushEvent(kind, title, sub, time) {
    feed.unshift({ kind, title, sub, time: time || new Date().toISOString() });
    feed.length = Math.min(feed.length, FEED_MAX);
  }
  function renderFeed() {
    const ul = $("feed");
    ul.textContent = "";
    if (!feed.length) {
      const li = mk("li", "Waiting for the first slot change…", "empty"); li.style.display = "block";
      ul.appendChild(li); return;
    }
    const icon = { free: "✓", taken: "●", chain: "⛓", tamper: "!" };
    feed.forEach((ev) => {
      const li = mk("li", null, ev.kind);
      li.appendChild(mk("span", icon[ev.kind] || "•", "dot"));
      const body = mk("div");
      body.appendChild(mk("b", ev.title));
      body.appendChild(mk("small", ev.sub));
      li.appendChild(body);
      li.appendChild(mk("time", fmtTime(ev.time)));
      ul.appendChild(li);
    });
  }

  // Turn new MQTT readings into "A3 → Taken" events (first reading of a slot only sets its baseline).
  function trackChanges(history) {
    (history || []).forEach((r) => {
      const key = r.slotId + "|" + r.timestamp;
      if (seenReadings.has(key)) return;
      seenReadings.add(key);
      const before = prevStatus[r.slotId];
      prevStatus[r.slotId] = r.status;
      if (before && before !== r.status) {
        pushEvent(r.status, r.slotId + " → " + (r.status === "taken" ? "Taken" : "Free"),
          (r.distanceCm === null ? "-" : r.distanceCm + " cm") + " · sensor reading", r.timestamp);
      }
    });
    if (seenReadings.size > 500) seenReadings.clear(); // history holds 30, so old keys are never needed
  }

  // ---------------- sensor side (MQTT via server) ----------------
  function tamperedSlots() {
    const s = new Set();
    integrity.forEach((ok, i) => { if (!ok && cache.has(i)) s.add(cache.get(i).slotId); });
    return s;
  }

  function renderHeader(d) {
    setText("lotTitle", d.lotId ? d.lotId.replace(/^lot-/i, "Lot ") : "Lot");
    setText("sideLot", (d.lotId ? d.lotId.replace(/^lot-/i, "Lot ") : "Lot") + " · BINUS");
    setText("topic", d.topic || "-");
    setText("latestUpdatedAt", d.updatedAt ? fmtTime(d.updatedAt) : "-");
    setText("mqttState", d.mqttConnected ? "connected" : "disconnected");
    $("mqttPill").className = "pill " + (d.mqttConnected ? "live" : "down");

    const pill = $("livePill");
    if (d.ageMs === null || d.ageMs === undefined) { pill.className = "pill"; setText("liveText", "No sensor data yet"); }
    else if (d.ageMs < LIVE_MS) { pill.className = "pill live"; setText("liveText", "Live data"); }
    else { pill.className = "pill warn"; setText("liveText", "No data for " + Math.round(d.ageMs / 1000) + "s"); }
  }

  function renderKpis(d) {
    const list = d.slots || [];
    // Prefer the lot's own summary message; fall back to counting the slots we have seen.
    const total = d.summary ? d.summary.totalSlots : list.length;
    const taken = d.summary ? d.summary.occupiedCount : list.filter((s) => s.occupied).length;
    const free = d.summary ? d.summary.availableCount : total - taken;
    setText("totalN", total || "-");
    setText("totalSub", total ? "Lot tracked by " + list.length + " sensors" : "waiting for sensors");
    setText("freeN", total ? free : "-");
    setText("freeSub", total ? pct(free, total) + "% of the lot free" : "-");
    setText("takenN", total ? taken : "-");
    setText("takenSub", total ? pct(taken, total) + "% occupancy" : "-");
    $("occBar").style.width = pct(taken, total) + "%";
  }

  function renderSlots(d) {
    const list = d.slots || [];
    const box = $("slots");
    box.textContent = "";
    if (!list.length) {
      const e = mk("div", null, "empty");
      e.append("No sensor message yet… (is ", mk("span", "npm run sensor", "mono"), " running?)");
      box.appendChild(e); return;
    }
    const alerts = tamperedSlots();
    list.forEach((s) => {
      const alert = alerts.has(s.slotId);
      const el = mk("div", null, "slot " + (alert ? "alert" : s.status));
      el.appendChild(mk("div", alert ? "ALERT" : s.status === "taken" ? "TAKEN" : "FREE", "st"));
      el.appendChild(mk("div", s.slotId, "id"));
      const meta = mk("div", null, "meta");
      meta.appendChild(mk("span", s.distanceCm === null ? "-" : s.distanceCm + " cm"));
      meta.appendChild(mk("span", s.batteryPct === null || s.batteryPct === undefined ? "" : "🔋 " + s.batteryPct + "%"));
      el.appendChild(meta);
      el.title = (alert ? "A stored record for this slot failed verification. " : "") + "Last reading: " + fmtDate(s.timestamp);
      box.appendChild(el);
    });
  }

  function renderLatest(d) {
    const box = $("latestSensor");
    box.textContent = "";
    if (!d.latest) { box.className = "empty"; box.textContent = "No sensor message yet…"; setText("latestTime", "-"); return; }
    box.className = "";
    const r = d.latest;
    const t = document.createElement("table");
    const row = (label, node) => {
      const tr = document.createElement("tr");
      tr.appendChild(mk("td", label, "muted"));
      const td = document.createElement("td"); td.appendChild(node); tr.appendChild(td);
      t.appendChild(tr);
    };
    row("Slot", mk("b", r.slotId));
    row("Status", mk("span", r.status === "taken" ? "Taken" : "Free", "tag " + r.status));
    row("Distance", document.createTextNode(r.distanceCm === null ? "-" : r.distanceCm + " cm"));
    row("Battery", document.createTextNode(r.batteryPct === null || r.batteryPct === undefined ? "-" : r.batteryPct + "%"));
    row("Reading time", document.createTextNode(fmtDate(r.timestamp)));
    box.appendChild(t);
    setText("latestTime", fmtTime(r.timestamp));
  }

  function drawChart(history) {
    const c = $("chart");
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = "11px Inter, Segoe UI, system-ui, Arial";

    const pts = (history || []).filter((p) => typeof p.distanceCm === "number");
    if (pts.length < 2) { ctx.fillStyle = "#6b7a78"; ctx.fillText("Waiting for at least 2 readings…", 10, 20); return; }
    const vals = pts.map((p) => p.distanceCm);
    let min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (min === max) { min -= 1; max += 1; }
    const padL = 34, padR = 8, padT = 10, padB = 12;
    const x = (i) => padL + (i * (w - padL - padR)) / (pts.length - 1);
    const y = (v) => padT + ((max - v) * (h - padT - padB)) / (max - min);

    ctx.strokeStyle = "#e3ebe9"; ctx.fillStyle = "#6b7a78"; ctx.lineWidth = 1;
    [min, (min + max) / 2, max].forEach((v) => {
      ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(w - padR, y(v)); ctx.stroke();
      ctx.fillText(String(Math.round(v)), 2, y(v) + 4);
    });
    // soft teal area under the line
    ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(x(i), y(p.distanceCm)); else ctx.lineTo(x(i), y(p.distanceCm)); });
    ctx.lineTo(x(pts.length - 1), h - padB); ctx.lineTo(x(0), h - padB); ctx.closePath();
    ctx.fillStyle = "rgba(18,165,148,.08)"; ctx.fill();
    ctx.strokeStyle = "#12a594"; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(x(i), y(p.distanceCm)); else ctx.lineTo(x(i), y(p.distanceCm)); });
    ctx.stroke();
    pts.forEach((p, i) => {
      ctx.fillStyle = p.status === "taken" ? "#c2313a" : "#18794e";
      ctx.beginPath(); ctx.arc(x(i), y(p.distanceCm), 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke();
    });
  }

  async function refreshSensors() {
    try {
      const d = await getJson("/latest-sensor");
      lastSensor = d;
      renderHeader(d); renderKpis(d); renderSlots(d); renderLatest(d);
      const h = await getJson("/sensor-history");
      trackChanges(h.history);
      drawChart(h.history);
      show("sensorError", false);
    } catch (e) {
      $("sensorError").textContent = "Cannot reach the dashboard server: " + e.message;
      show("sensorError", true);
      $("livePill").className = "pill down"; setText("liveText", "Server unreachable");
    }
  }

  // ---------------- chain side ----------------
  async function ensureContract() {
    const info = await getJson("/contract-ui.json");           // re-read: picks up a fresh deploy automatically
    if (!window.ethers) throw new Error("ethers failed to load (/ethers.js). Run: npm i  then restart the server.");
    if (!contract || info.address !== currentAddress) {
      provider = new window.ethers.providers.JsonRpcProvider("/rpc", { name: "hardhat", chainId: 31337 });
      contract = new window.ethers.Contract(info.address, info.abi, provider);
      currentAddress = info.address;
      cache.clear(); integrity = new Map(); flagged.clear(); lastCount = -1;
      setText("contractAddr", info.address);
    }
  }

  function fillFilter() {
    const sel = $("filter");
    const keep = sel.value;
    const ids = Array.from(new Set(Array.from(cache.values()).map((r) => r.slotId)))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const have = Array.from(sel.options).slice(1).map((o) => o.value);
    if (ids.join("|") === have.join("|")) return;
    while (sel.options.length > 1) sel.remove(1);
    ids.forEach((id) => { const o = document.createElement("option"); o.value = id; o.textContent = id; sel.appendChild(o); });
    sel.value = ids.indexOf(keep) >= 0 ? keep : "";
  }

  function renderRecords(count, message) {
    const tbody = $("records");
    tbody.textContent = "";
    const filter = $("filter").value;
    const rows = [];
    for (let i = count - 1; i >= Math.max(0, count - SCAN_LAST); i--) {
      const r = cache.get(i);
      if (r && (!filter || r.slotId === filter)) rows.push({ i, r });
      if (rows.length >= MAX_ROWS) break;
    }
    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = mk("td", message || (count === 0 ? "No on-chain records yet." : "No records for this filter."), "empty");
      td.colSpan = 5; tr.appendChild(td); tbody.appendChild(tr);
      return;
    }
    rows.forEach(({ i, r }) => {
      const tr = document.createElement("tr");
      tr.appendChild(mk("td", i, "muted"));
      tr.appendChild(mk("td", r.slotId, "slotc"));
      tr.appendChild(mk("td", fmtTime(r.ts * 1000)));
      const tdHash = document.createElement("td");
      const hs = mk("span", shortHash(r.hash), "mono"); hs.title = r.hash;
      const btn = mk("button", "Copy", "copy"); btn.type = "button";
      btn.addEventListener("click", () => copyText(r.hash, btn));
      tdHash.append(hs, " ", btn);
      tr.appendChild(tdHash);
      const v = integrity.get(i);
      const tdS = document.createElement("td");
      tdS.appendChild(mk("span", v === undefined ? "Pending" : v ? "✓ Verified" : "⚠ Tamper alert", "tag " + (v === undefined ? "wait" : v ? "ok" : "bad")));
      tr.appendChild(tdS);
      tbody.appendChild(tr);
    });
  }

  function renderIntegrity(v) {
    if (!v) {
      ["integPct", "integOk", "integBad", "integTotal", "verifiedN"].forEach((id) => setText(id, "-"));
      setText("verifiedSub", "waiting for chain");
      $("verifiedSub").className = "";
      $("donut").style.setProperty("--p", 0);
      show("tamperPill", false);
      return;
    }
    const bad = v.total - v.verified;
    const p = v.total ? Math.round((v.verified / v.total) * 1000) / 10 : 0;
    setText("integPct", v.total ? p + "%" : "-");
    setText("integOk", v.verified); setText("integBad", bad); setText("integTotal", v.total);
    $("donut").style.setProperty("--p", v.total ? p : 0);
    setText("verifiedN", v.verified + "/" + v.total);
    setText("verifiedSub", bad ? bad + " mismatch flagged" : v.total ? "all records match" : "no records yet");
    $("verifiedSub").className = bad ? "bad" : "";
    show("tamperPill", bad > 0);
    setText("tamperText", bad + " tamper alert" + (bad === 1 ? "" : "s"));
  }

  async function refreshIntegrity() {
    try {
      const v = await getJson("/verify");
      integrity = new Map(v.results.map((x) => [x.index, x.ok]));
      v.results.forEach((x) => {
        if (!x.ok && !flagged.has(x.index)) {
          flagged.add(x.index);
          const slot = cache.has(x.index) ? cache.get(x.index).slotId : "record";
          pushEvent("tamper", "Tamper alert — " + slot, "Record #" + x.index + " no longer matches its on-chain hash");
        }
      });
      renderIntegrity(v);
    } catch (_) {
      renderIntegrity(null);
    }
  }

  function chainDown(message) {
    setText("block", "-"); setText("count", "-");
    $("chainError").textContent = message; show("chainError", true);
    show("chainPill", true); $("chainPill").className = "pill down";
    renderIntegrity(null);
    renderRecords(0, "Records appear here once the chain and processor are running.");
  }

  async function refreshChain() {
    try {
      await ensureContract();
      const block = await provider.getBlockNumber();
      setText("block", block);

      if ((await provider.getCode(currentAddress)) === "0x") {
        chainDown("No contract at this address. Hardhat was probably restarted: run `npm run deploy` again.");
        return;
      }

      const count = (await contract.getCount()).toNumber();
      setText("count", count);

      if (count < lastCount) { cache.clear(); integrity = new Map(); flagged.clear(); }   // chain was reset
      const first = Math.max(0, count - SCAN_LAST);
      const missing = [];
      for (let i = first; i < count; i++) if (!cache.has(i)) missing.push(i);
      const got = await Promise.all(missing.map((i) => contract.getRecord(i)));
      got.forEach((rec, k) => {
        const row = { slotId: rec[0], hash: rec[1], ts: rec[2].toNumber() };
        cache.set(missing[k], row);
        if (lastCount >= 0) pushEvent("chain", "Blockchain sync recorded", "#" + missing[k] + " · " + row.slotId + " · " + shortHash(row.hash), row.ts * 1000);
      });

      const countChanged = count !== lastCount;
      lastCount = count;
      if (tick % VERIFY_EVERY === 0 || countChanged) await refreshIntegrity();

      fillFilter();
      renderRecords(count);
      show("chainError", false); show("chainPill", false);
    } catch (err) {
      const m = String(err && err.message ? err.message : err);
      const offline = /status=502|ECONNREFUSED|timeout talking to Hardhat/.test(m);
      if (!offline) console.error("Chain refresh error:", err); // an offline chain is shown in the UI, no need to flood the console
      chainDown(offline
        ? "Local blockchain is not running. Start `npm run node`, then `npm run deploy` and `npm run processor`."
        : "Cannot read the local blockchain: " + m.slice(0, 200));
    }
  }

  async function refresh() {
    if (busy) return;               // never overlap two refreshes
    busy = true;
    try {
      await Promise.all([refreshSensors(), refreshChain()]);
      if (lastSensor) renderSlots(lastSensor); // re-colour slots once integrity is known
      renderFeed();
      tick++;
    } finally { busy = false; }
  }

  // highlight the sidebar link of the section in view
  const links = Array.from(document.querySelectorAll(".nav a"));
  links.forEach((a) => a.addEventListener("click", () => { links.forEach((l) => l.classList.remove("on")); a.classList.add("on"); }));

  setText("shownN", MAX_ROWS);
  $("filter").addEventListener("change", () => renderRecords(lastCount < 0 ? 0 : lastCount));
  refresh();
  setInterval(refresh, REFRESH_MS);
})();
