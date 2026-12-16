// ParkSmart dashboard (plain JS, no framework, no external CDN).
// Sensor side: polls the server's MQTT subscriber cache. Chain side: reads the contract through the read-only /rpc proxy.
// Scope: "All lots" overview, or one lot with its floors / sections (remembered in the URL hash, e.g. #anggrek).
(function () {
  "use strict";

  const MAX_ROWS = 8;       // rows shown in the records table
  const SCAN_LAST = 100;    // newest on-chain records to load
  const REFRESH_MS = 3000;
  const LIVE_MS = 15000;    // "live" if the last MQTT reading is newer than this
  const VERIFY_EVERY = 3;   // run /verify every N refreshes
  const FEED_MAX = 40;
  const CHART_POINTS = 40;

  let provider = null, contract = null, currentAddress = null;
  let busy = false, tick = 0, lastCount = -1;
  const cache = new Map();      // chain index -> { slotId, hash, ts }  (slotId is the key "<lotId>/<slotId>")
  let integrity = new Map();    // chain index -> true/false
  let receipts = new Map();     // chain index -> { txHash, block } (from the processor's off-chain copy)
  let lastSensor = null;        // last /latest-sensor payload
  let lastHistory = [];
  const samples = [];           // { t, lots: { lotId: [taken, total] } } one per refresh, for the busy-over-time chart
  const SAMPLES_MAX = 240;      // 240 x 3 s = 12 minutes

  // scope
  // a hash that names a page section (#recordsCard) is a scroll target, not a lot
  const lotFromHash = () => { const h = decodeURIComponent(location.hash.slice(1)); return h && document.getElementById(h) ? null : h; };
  let selLot = lotFromHash() || "";                               // "" = all lots
  let selZone = "";                                               // "" = all floors of the lot

  // activity feed state
  const feed = [];
  const prevStatus = {};        // key -> "free" | "taken" (as seen by the browser)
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
  const byNum = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const lotOfKey = (key) => String(key).split("/")[0];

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

  // ---------------- model: lots -> zones -> slots ----------------
  // Combines the layout (names) with what MQTT actually delivered; lots/zones only seen on MQTT are added too.
  function buildModel(d) {
    const lots = new Map();
    (d.layout || []).forEach((l) => lots.set(l.lotId, {
      lotId: l.lotId, name: l.name, type: l.type,
      zones: new Map(l.zones.map((z) => [z.zoneId, { zoneId: z.zoneId, name: z.name, slots: [] }])),
    }));
    (d.slots || []).forEach((s) => {
      if (!lots.has(s.lotId)) lots.set(s.lotId, { lotId: s.lotId, name: s.lotId, type: "", zones: new Map() });
      const lot = lots.get(s.lotId);
      if (!lot.zones.has(s.zoneId)) lot.zones.set(s.zoneId, { zoneId: s.zoneId, name: s.zoneId, slots: [] });
      lot.zones.get(s.zoneId).slots.push(s);
    });
    const out = [];
    lots.forEach((lot) => {
      const zones = Array.from(lot.zones.values()).filter((z) => z.slots.length);
      zones.forEach((z) => {
        z.slots.sort((a, b) => byNum(a.slotId, b.slotId));
        z.total = z.slots.length; z.taken = z.slots.filter((s) => s.occupied).length; z.free = z.total - z.taken;
      });
      const total = zones.reduce((n, z) => n + z.total, 0);
      const taken = zones.reduce((n, z) => n + z.taken, 0);
      out.push({ lotId: lot.lotId, name: lot.name, type: lot.type, zones, total, taken, free: total - taken });
    });
    return out.filter((l) => l.total);
  }

  const inScope = (lotId) => !selLot || lotId === selLot;
  let lotNames = {};            // lotId -> display name
  function scopeName(model) {
    if (!selLot) return "All lots";
    const l = model.find((x) => x.lotId === selLot);
    return l ? l.name : selLot;
  }

  function selectLot(lotId) {
    selLot = lotId; selZone = "";
    history.replaceState(null, "", lotId ? "#" + encodeURIComponent(lotId) : location.pathname);
    rerender();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------------- activity feed ----------------
  function pushEvent(kind, lotId, title, sub, time) {
    feed.unshift({ kind, lotId, title, sub, time: time || new Date().toISOString() });
    feed.length = Math.min(feed.length, FEED_MAX);
  }
  function renderFeed(model) {
    const ul = $("feed");
    ul.textContent = "";
    setText("feedScope", scopeName(model));
    const items = feed.filter((ev) => !ev.lotId || inScope(ev.lotId)).slice(0, 20);
    if (!items.length) {
      const li = mk("li", "Waiting for the first slot change…", "empty"); li.style.display = "block";
      ul.appendChild(li); return;
    }
    items.forEach((ev) => {
      const li = mk("li", null, ev.kind);
      li.appendChild(mk("span", null, "dot"));
      const body = mk("div");
      body.appendChild(mk("b", ev.title));
      body.appendChild(mk("small", !selLot && ev.lotId ? (lotNames[ev.lotId] || ev.lotId) + " · " + ev.sub : ev.sub));
      li.appendChild(body);
      li.appendChild(mk("time", fmtTime(ev.time)));
      ul.appendChild(li);
    });
  }

  // Turn new MQTT readings into "B1-03 → Taken" events (first reading of a slot only sets its baseline).
  function trackChanges(hist, zoneNames) {
    (hist || []).forEach((r) => {
      const id = r.key + "|" + r.timestamp;
      if (seenReadings.has(id)) return;
      seenReadings.add(id);
      const before = prevStatus[r.key];
      prevStatus[r.key] = r.status;
      if (before && before !== r.status) {
        pushEvent(r.status, r.lotId, r.status === "taken" ? "A car parked at " + r.slotId : r.slotId + " is free again",
          zoneNames[r.lotId + "/" + r.zoneId] || r.zoneId, r.timestamp);
      }
    });
    if (seenReadings.size > 2000) seenReadings.clear(); // history holds 150, so old ids are never needed
  }

  // ---------------- navigation ----------------
  function renderNav(model) {
    const entries = [{ lotId: "", name: "All lots", free: model.reduce((n, l) => n + l.free, 0), total: model.reduce((n, l) => n + l.total, 0) }].concat(model);

    const nav = $("lotNav");
    Array.from(nav.querySelectorAll("a")).forEach((a) => a.remove());
    entries.forEach((l) => {
      const a = mk("a", null, l.lotId === selLot ? "on" : "");
      a.href = l.lotId ? "#" + encodeURIComponent(l.lotId) : "#";
      a.appendChild(mk("span", l.name));
      a.appendChild(mk("span", l.free + " free", "badge"));
      a.dataset.lot = l.lotId;
      nav.appendChild(a);
    });

    const tabs = $("lotTabs");
    tabs.textContent = "";
    entries.forEach((l) => {
      const b = mk("button", l.name, "tab" + (l.lotId === selLot ? " on" : ""));
      b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(l.lotId === selLot));
      b.appendChild(mk("small", l.free + "/" + l.total));
      b.dataset.lot = l.lotId;
      tabs.appendChild(b);
    });
  }

  // ---------------- sensor side (MQTT via server) ----------------
  function tamperedKeys() {
    const s = new Set();
    integrity.forEach((ok, i) => { if (!ok && cache.has(i)) s.add(cache.get(i).slotId); });
    return s;
  }

  function renderHeader(d, model) {
    const lot = model.find((l) => l.lotId === selLot);
    setText("lotTitle", lot ? lot.name + (lot.type ? " · " + lot.type.toLowerCase() : "") + " · " + lot.zones.length + " floors / sections"
      : model.length + " parking locations, updated live");
    setText("sideLot", lot ? lot.name : "Parking network");
    setText("topic", d.topic || "-");
    setText("latestUpdatedAt", d.updatedAt ? fmtTime(d.updatedAt) : "-");
    setText("mqttState", d.mqttConnected ? "connected" : "disconnected");

    const pill = $("livePill");
    if (!d.mqttConnected) { pill.className = "pill down"; setText("liveText", "Can't reach the sensors"); }
    else if (d.ageMs === null || d.ageMs === undefined) { pill.className = "pill"; setText("liveText", "Waiting for sensors…"); }
    else if (d.ageMs < LIVE_MS) { pill.className = "pill live"; setText("liveText", "Live · sensors reporting"); }
    else { pill.className = "pill warn"; setText("liveText", "No sensor news for " + Math.round(d.ageMs / 1000) + "s"); }
  }

  function renderKpis(model) {
    const lots = model.filter((l) => inScope(l.lotId));
    const total = lots.reduce((n, l) => n + l.total, 0);
    const taken = lots.reduce((n, l) => n + l.taken, 0);
    const free = total - taken;
    const zones = lots.reduce((n, l) => n + l.zones.length, 0);
    setText("totalN", total || "-");
    setText("totalSub", total ? (selLot ? "on " + zones + " floors / sections" : "in " + lots.length + " locations") : "waiting for sensors");
    setText("freeN", total ? free : "-");
    setText("freeSub", total ? pct(free, total) + "% of spots are free" : "-");
    setText("takenN", total ? taken : "-");
    setText("takenSub", total ? pct(taken, total) + "% full" : "-");
  }

  function occBar(taken, total) {
    const o = mk("div", null, "occ"); o.title = pct(taken, total) + "% occupied";
    const f = mk("div"); f.style.width = pct(taken, total) + "%"; o.appendChild(f);
    return o;
  }

  function slotCard(s, alerts) {
    const alert = alerts.has(s.key);
    const el = mk("div", null, "slot " + (alert ? "alert" : s.status));
    el.appendChild(mk("div", s.slotId, "id"));
    el.appendChild(mk("div", alert ? "Record changed" : s.status === "taken" ? "Car parked" : "Free", "st"));
    const low = typeof s.batteryPct === "number" && s.batteryPct < 20;
    if (low) el.appendChild(mk("div", "Sensor battery low", "meta"));
    el.title = "Spot " + s.slotId + (alert ? " — one of its saved records was edited after saving" : "") +
      "\nSensor distance: " + (s.distanceCm === null ? "-" : s.distanceCm + " cm") +
      (typeof s.batteryPct === "number" ? " · battery " + Math.round(s.batteryPct) + "%" : "") + "\nLast update: " + fmtTime(s.timestamp);
    return el;
  }

  // All lots: one card per lot with a bar per floor / section. One lot: every floor with its slot grid.
  function renderSlots(model) {
    const box = $("slots");
    const chips = $("zoneChips");
    box.textContent = ""; chips.textContent = "";
    if (!model.length) {
      const e = mk("div", null, "empty");
      e.append("No sensor message yet… (is ", mk("span", "npm run sensor", "mono"), " running?)");
      box.appendChild(e); return;
    }
    const alerts = tamperedKeys();

    if (!selLot) {
      setText("slotsTitle", "Where can I park?");
      setText("slotsSub", "Free spots per location and floor. Pick one to see every spot.");
      const grid = mk("div", null, "lots");
      model.forEach((l) => {
        const c = mk("button", null, "lot"); c.type = "button";
        const lt = mk("div", null, "lt"); lt.append(mk("b", l.name), mk("span", l.type || l.lotId)); c.appendChild(lt);
        const big = mk("div", l.free, "big"); big.appendChild(mk("small", " free of " + l.total)); c.appendChild(big);
        c.appendChild(occBar(l.taken, l.total));
        l.zones.forEach((z) => {
          const r = mk("div", null, "zr");
          r.append(mk("span", z.name), occBar(z.taken, z.total), mk("em", z.free + " free"));
          c.appendChild(r);
        });
        const bad = l.zones.reduce((n, z) => n + z.slots.filter((s) => alerts.has(s.key)).length, 0);
        c.appendChild(mk("div", bad ? bad + " spot(s) with a changed record · see spots →" : "See every spot →", "go"));
        c.dataset.lot = l.lotId;
        grid.appendChild(c);
      });
      box.appendChild(grid);
      return;
    }

    const lot = model.find((l) => l.lotId === selLot);
    if (!lot) { box.appendChild(mk("div", "No sensor messages from this location yet.", "empty")); return; }
    setText("slotsTitle", "Where can I park in " + lot.name + "?");
    setText("slotsSub", "Each box is one parking spot, grouped by floor.");
    if (selZone && !lot.zones.some((z) => z.zoneId === selZone)) selZone = "";
    [{ zoneId: "", name: "All floors" }].concat(lot.zones).forEach((z) => {
      const b = mk("button", z.zoneId ? z.zoneId : z.name, "chip" + (z.zoneId === selZone ? " on" : ""));
      b.type = "button"; b.title = z.name; b.dataset.zone = z.zoneId;
      chips.appendChild(b);
    });
    lot.zones.filter((z) => !selZone || z.zoneId === selZone).forEach((z) => {
      const sec = mk("div", null, "zone");
      const h = mk("div", null, "zone-h");
      h.append(mk("span", z.zoneId, "code"), mk("b", z.name), occBar(z.taken, z.total));
      const fr = mk("span", null, "free"); fr.append(mk("strong", z.free), " free / " + z.total); h.appendChild(fr);
      sec.appendChild(h);
      const grid = mk("div", null, "slots compact");
      z.slots.forEach((s) => grid.appendChild(slotCard(s, alerts)));
      sec.appendChild(grid);
      box.appendChild(sec);
    });
  }

  function renderLatest(hist, zoneNames) {
    const box = $("latestSensor");
    box.textContent = "";
    const r = hist.filter((x) => inScope(x.lotId)).slice(-1)[0];
    if (!r) { box.className = "empty"; box.textContent = "Waiting for the first sensor message…"; setText("latestTime", "-"); return; }
    box.className = "";
    const where = (zoneNames[r.lotId + "/" + r.zoneId] || r.zoneId) + ", " + (lotNames[r.lotId] || r.lotId);
    const p = mk("p", null, "sentence");
    p.append("The sensor in spot ", mk("b", r.slotId), " (" + where + ") measured ",
      mk("b", r.distanceCm === null ? "an unknown distance" : r.distanceCm + " cm"), " to the nearest object, so ",
      mk("b", r.status === "taken" ? "a car is parked there." : "the spot is empty."));
    box.appendChild(p);
    const t = mk("table", null, "kv");
    const row = (label, text) => { const tr = document.createElement("tr"); tr.append(mk("td", label, "muted"), mk("td", text)); t.appendChild(tr); };
    row("Why the distance?", "The sensor looks down from the ceiling: a car roof is close, an empty floor is far.");
    row("Sensor battery", typeof r.batteryPct === "number" ? Math.round(r.batteryPct) + "%" : "-");
    row("Reported at", fmtDate(r.timestamp));
    box.appendChild(t);
    setText("latestTime", fmtTime(r.timestamp));
  }

  function recordSample(model) {
    const lots = {};
    model.forEach((l) => { lots[l.lotId] = [l.taken, l.total]; });
    samples.push({ t: Date.now(), lots });
    while (samples.length > SAMPLES_MAX) samples.shift();
  }

  function busyShare(sample) {
    let taken = 0, total = 0;
    Object.keys(sample.lots).forEach((id) => { if (inScope(id)) { taken += sample.lots[id][0]; total += sample.lots[id][1]; } });
    return total ? (taken / total) * 100 : null;
  }

  // ---------- light / dark theme button (the starting theme is set in index.html <head>) ----------
  const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
  const MOON = '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>';
  function showTheme() {
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    // the button names the theme it switches to
    $("themeIcon").innerHTML = dark ? SUN : MOON;
    $("themeText").textContent = dark ? "Light theme" : "Dark theme";
    $("themeBtn").setAttribute("aria-pressed", String(dark));
  }
  $("themeBtn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("parksmart-theme", next); } catch (e) { /* private mode: not remembered */ }
    showTheme();
    drawChart(); // the chart reads its colors from the theme
  });
  showTheme();

  function drawChart() {
    const c = $("chart");
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const css = getComputedStyle(document.documentElement);
    const v = (name, fallback) => (css.getPropertyValue(name) || "").trim() || fallback;
    const C = { grid: v("--grid", "#e8e4dc"), text: v("--text-3", "#5f6268"), line: v("--chart-line", "#0b4fa3"), fill: v("--chart-fill", "rgba(11,79,163,.1)") };
    ctx.font = "12px Barlow, Segoe UI, system-ui, Arial";

    const pts = samples.map((sm) => ({ t: sm.t, v: busyShare(sm) })).filter((p) => p.v !== null);
    setText("busyNow", pts.length ? Math.round(pts[pts.length - 1].v) + "% full" : "-");
    if (pts.length < 2) { ctx.fillStyle = C.text; ctx.fillText("Collecting the first few seconds of data…", 10, 20); return; }

    const padL = 38, padR = 10, padT = 10, padB = 22;
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const x = (t) => padL + ((t - t0) * (w - padL - padR)) / Math.max(1, t1 - t0);
    const y = (v) => padT + ((100 - v) * (h - padT - padB)) / 100;

    ctx.strokeStyle = C.grid; ctx.fillStyle = C.text; ctx.lineWidth = 1;
    [0, 50, 100].forEach((v) => {
      ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(w - padR, y(v)); ctx.stroke();
      ctx.fillText(v + "%", 2, y(v) + 4);
    });
    ctx.fillText(fmtTime(t0).slice(0, 5), padL, h - 6);
    const nowLabel = "now"; ctx.fillText(nowLabel, w - padR - ctx.measureText(nowLabel).width, h - 6);

    ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(x(p.t), y(p.v)); else ctx.lineTo(x(p.t), y(p.v)); });
    ctx.lineTo(x(t1), y(0)); ctx.lineTo(x(t0), y(0)); ctx.closePath();
    ctx.fillStyle = C.fill; ctx.fill();
    ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(x(p.t), y(p.v)); else ctx.lineTo(x(p.t), y(p.v)); });
    ctx.stroke();
    const last = pts[pts.length - 1];
    ctx.fillStyle = C.line; ctx.beginPath(); ctx.arc(x(last.t), y(last.v), 4, 0, Math.PI * 2); ctx.fill();
  }

  function zoneNameMap(d) {
    const m = {};
    (d.layout || []).forEach((l) => l.zones.forEach((z) => { m[l.lotId + "/" + z.zoneId] = z.name; }));
    return m;
  }

  // Redraw everything from the cached data (used after a lot / floor switch too).
  function rerender() {
    if (!lastSensor) return;
    const model = buildModel(lastSensor);
    const zn = zoneNameMap(lastSensor);
    lotNames = {}; model.forEach((l) => { lotNames[l.lotId] = l.name; });
    renderNav(model); renderHeader(lastSensor, model); renderKpis(model); renderSlots(model);
    renderLatest(lastHistory, zn); drawChart(); renderFeed(model);
    fillFilter(); renderRecords(lastCount < 0 ? 0 : lastCount);
  }

  async function refreshSensors() {
    try {
      const d = await getJson("/latest-sensor");
      const h = await getJson("/sensor-history");
      lastSensor = d; lastHistory = h.history || [];
      trackChanges(lastHistory, zoneNameMap(d));
      show("sensorError", false);
    } catch (e) {
      $("sensorError").textContent = "This page lost contact with the ParkSmart server. It will keep retrying. (" + e.message + ")";
      show("sensorError", true);
      $("livePill").className = "pill down"; setText("liveText", "Server not reachable");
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
      cache.clear(); integrity = new Map(); receipts = new Map(); flagged.clear(); lastCount = -1;
      setText("contractAddr", info.address);
    }
  }

  function fillFilter() {
    const sel = $("filter");
    const keep = sel.value;
    const ids = Array.from(new Set(Array.from(cache.values()).map((r) => r.slotId).filter((k) => inScope(lotOfKey(k))))).sort(byNum);
    const have = Array.from(sel.options).slice(1).map((o) => o.value);
    if (ids.join("|") === have.join("|")) return;
    while (sel.options.length > 1) sel.remove(1);
    ids.forEach((id) => { const o = document.createElement("option"); o.value = id; o.textContent = selLot ? id.slice(selLot.length + 1) : id; sel.appendChild(o); });
    sel.value = ids.indexOf(keep) >= 0 ? keep : "";
  }

  function renderRecords(count, message) {
    const tbody = $("records");
    tbody.textContent = "";
    const filter = $("filter").value;
    const rows = [];
    for (let i = count - 1; i >= Math.max(0, count - SCAN_LAST); i--) {
      const r = cache.get(i);
      if (r && inScope(lotOfKey(r.slotId)) && (!filter || r.slotId === filter)) rows.push({ i, r });
      if (rows.length >= MAX_ROWS) break;
    }
    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = mk("td", message || (count === 0 ? "Nothing saved yet. Records appear when a car arrives or leaves." : "Nothing saved for this location yet."), "empty");
      td.colSpan = 6; tr.appendChild(td); tbody.appendChild(tr);
      return;
    }
    rows.forEach(({ i, r }) => {
      const tr = document.createElement("tr");
      tr.appendChild(mk("td", i, "muted"));
      const tdSpot = mk("td", r.slotId.split("/").slice(1).join("/"), "slotc");
      if (!selLot) tdSpot.appendChild(mk("small", lotNames[lotOfKey(r.slotId)] || lotOfKey(r.slotId)));
      tr.appendChild(tdSpot);
      tr.appendChild(mk("td", fmtTime(r.ts * 1000)));
      const tdHash = document.createElement("td");
      const hs = mk("span", shortHash(r.hash), "mono"); hs.title = r.hash;
      const btn = mk("button", "Copy", "copy"); btn.type = "button";
      btn.addEventListener("click", () => copyText(r.hash, btn));
      tdHash.append(hs, " ", btn);
      tr.appendChild(tdHash);
      const rc = receipts.get(i);
      const tdTx = document.createElement("td");
      if (rc) {
        const tx = mk("span", "Block " + (rc.block === null ? "?" : rc.block) + " · " + shortHash(rc.txHash), "mono");
        tx.title = "Transaction " + rc.txHash;
        const b2 = mk("button", "Copy", "copy"); b2.type = "button";
        b2.addEventListener("click", () => copyText(rc.txHash, b2));
        tdTx.append(tx, " ", b2);
      } else tdTx.appendChild(mk("span", "-", "muted"));
      tr.appendChild(tdTx);
      const v = integrity.get(i);
      const tdS = document.createElement("td");
      tdS.appendChild(mk("span", v === undefined ? "Checking…" : v ? "Untouched" : "Changed!", "tag " + (v === undefined ? "wait" : v ? "ok" : "bad")));
      tr.appendChild(tdS);
      tbody.appendChild(tr);
    });
  }

  function renderIntegrity(v) {
    if (!v) {
      ["integPct", "integOk", "integBad", "integTotal", "verifiedN"].forEach((id) => setText(id, "-"));
      setText("verifiedSub", "log not running yet");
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
    setText("verifiedSub", bad ? bad + " record(s) were edited after saving" : v.total ? "nothing has been edited" : "nothing saved yet");
    $("verifiedSub").className = bad ? "bad" : "";
    show("tamperPill", bad > 0);
    setText("tamperText", bad + " record" + (bad === 1 ? " was" : "s were") + " changed");
  }

  async function refreshIntegrity() {
    try {
      const v = await getJson("/verify");
      integrity = new Map(v.results.map((x) => [x.index, x.ok]));
      receipts = new Map(v.results.filter((x) => x.txHash).map((x) => [x.index, { txHash: x.txHash, block: x.block }]));
      v.results.forEach((x) => {
        if (!x.ok && !flagged.has(x.index)) {
          flagged.add(x.index);
          const key = cache.has(x.index) ? cache.get(x.index).slotId : "";
          pushEvent("tamper", key ? lotOfKey(key) : "", "Warning: a saved record for " + (key ? key.split("/")[1] : "a spot") + " was edited",
            "Record #" + x.index + " no longer matches its fingerprint");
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
    lastCount = -1;
  }

  async function refreshChain() {
    try {
      await ensureContract();
      const block = await provider.getBlockNumber();
      setText("block", block);

      if ((await provider.getCode(currentAddress)) === "0x") {
        chainDown("The tamper-proof log was restarted and needs to be set up again. (Developers: run npm run deploy.)");
        return;
      }

      const count = (await contract.getCount()).toNumber();
      setText("count", count);

      if (count < lastCount) { cache.clear(); integrity = new Map(); receipts = new Map(); flagged.clear(); }   // chain was reset
      const first = Math.max(0, count - SCAN_LAST);
      const missing = [];
      for (let i = first; i < count; i++) if (!cache.has(i)) missing.push(i);
      const got = await Promise.all(missing.map((i) => contract.getRecord(i)));
      const announce = lastCount >= 0;
      got.forEach((rec, k) => {
        const row = { slotId: rec[0], hash: rec[1], ts: rec[2].toNumber() };
        cache.set(missing[k], row);
        if (announce) pushEvent("chain", lotOfKey(row.slotId), "Saved " + row.slotId.split("/").slice(1).join("/") + " to the tamper-proof log",
          "record #" + missing[k], row.ts * 1000);
      });

      const countChanged = count !== lastCount;
      lastCount = count;
      if (tick % VERIFY_EVERY === 0 || countChanged) await refreshIntegrity();
      show("chainError", false); show("chainPill", false);
    } catch (err) {
      const m = String(err && err.message ? err.message : err);
      const offline = /status=502|ECONNREFUSED|timeout talking to Hardhat/.test(m);
      if (!offline) console.error("Chain refresh error:", err); // an offline chain is shown in the UI, no need to flood the console
      chainDown(offline
        ? "The tamper-proof log is not running on this computer, so no records can be shown yet. (Developers: run npm run node, npm run deploy and npm run processor.)"
        : "The tamper-proof log could not be read: " + m.slice(0, 200));
    }
  }

  async function refresh() {
    if (busy) return;               // never overlap two refreshes
    busy = true;
    try {
      await Promise.all([refreshSensors(), refreshChain()]);
      if (lastSensor) recordSample(buildModel(lastSensor));
      rerender();
      if (lastCount < 0) renderRecords(0, "The log is offline, so there is nothing to show yet.");
      tick++;
    } finally { busy = false; }
  }

  // These controls are rebuilt on every refresh, so a normal click can be lost when the element is replaced
  // between mouse-down and mouse-up. Select on pointer-down instead (and on click for keyboard users).
  function onPick(container, attr, pick) {
    const handle = (e) => {
      const el = e.target.closest("[data-" + attr + "]");
      if (!el || !container.contains(el)) return;
      e.preventDefault();
      pick(el.dataset[attr]);
    };
    container.addEventListener("pointerdown", (e) => { if (e.button === 0) handle(e); });
    container.addEventListener("click", (e) => { if (e.detail === 0) handle(e); else if (e.target.closest("a")) e.preventDefault(); });
  }
  onPick($("lotTabs"), "lot", selectLot);
  onPick($("lotNav"), "lot", selectLot);
  onPick($("slots"), "lot", selectLot);
  onPick($("zoneChips"), "zone", (z) => { selZone = z; rerender(); });

  window.addEventListener("hashchange", () => {
    const want = lotFromHash();
    if (want !== null && want !== selLot) { selLot = want; selZone = ""; rerender(); }
  });
  setText("shownN", MAX_ROWS);
  $("filter").addEventListener("change", () => renderRecords(lastCount < 0 ? 0 : lastCount));
  refresh();
  setInterval(refresh, REFRESH_MS);
})();
