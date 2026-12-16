// ParkSmart dashboard (plain JS, no framework, no external CDN).
(function () {
  "use strict";

  const MAX_ROWS = 10;      // rows shown in the table
  const SCAN_LAST = 50;     // newest on-chain records to load
  const REFRESH_MS = 3000;
  const LIVE_MS = 10000;    // green dot if last MQTT reading is newer than this
  const VERIFY_EVERY = 3;   // run /verify every N refreshes

  let provider = null;
  let contract = null;
  let currentAddress = null;
  let busy = false;
  let tick = 0;
  let lastCount = -1;
  const cache = new Map();      // chain index -> { slotId, hash, ts }  (records never change)
  let integrity = new Map();    // chain index -> true/false
  const health = { server: null, mqtt: null, fresh: null, chain: null };   // null = not checked yet

  const $ = (id) => document.getElementById(id);
  const setText = (id, v) => { const e = $(id); if (e) e.textContent = String(v); };

  function mk(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined && text !== null) e.textContent = String(text);   // textContent: never innerHTML
    if (cls) e.className = cls;
    return e;
  }
  function showMsg(id, msg) { const e = $(id); e.style.display = "block"; e.textContent = msg; }
  function clearMsg(id) { const e = $(id); e.style.display = "none"; e.textContent = ""; }
  function shortHash(h) { return typeof h === "string" && h.length > 20 ? h.slice(0, 10) + "..." + h.slice(-8) : (h || "-"); }
  function fmtDate(v) { const d = new Date(v); return isNaN(d) ? "-" : d.toLocaleString(); }

  async function getJson(url) {
    const r = await fetch(url, { cache: "no-store" });
    let body = null;
    try { body = await r.json(); } catch (_) { /* not JSON */ }
    if (!r.ok) throw new Error((body && (body.detail || body.error)) || url + " returned HTTP " + r.status);
    return body;
  }

  function copyText(text, btn) {
    const done = () => { const old = btn.textContent; btn.textContent = "Copied!"; setTimeout(() => { btn.textContent = old; }, 1200); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); done(); } catch (_) { /* ignore */ }
    document.body.removeChild(ta);
  }

  // ---------------- sensor side (MQTT via server) ----------------
  function renderLatest(d) {
    const box = $("latestSensor");
    box.textContent = "";
    if (!d.latest) {
      box.appendChild(mk("i", "No sensor message yet... (is `npm run sim` running?)"));
      setText("latestUpdatedAt", "-");
    } else {
      const r = d.latest;
      const line = (label, node) => { const div = document.createElement("div"); div.appendChild(mk("b", label + " ")); div.appendChild(node); box.appendChild(div); };
      line("Slot:", mk("span", r.slotId, "pill"));
      line("Status:", mk("span", r.status, "pill " + r.status));
      line("Distance:", document.createTextNode(r.distanceCm === null ? "-" : r.distanceCm + " cm"));
      line("Reading time:", document.createTextNode(fmtDate(r.timestamp)));
      setText("latestUpdatedAt", fmtDate(d.updatedAt));
    }
    setText("mqttState", d.mqttConnected ? "connected" : "disconnected");
  }

  function renderLive(d) {
    const dot = $("liveDot");
    if (d.ageMs === null || d.ageMs === undefined) {
      dot.className = "dot"; setText("liveText", "no sensor data yet");
    } else if (d.ageMs < LIVE_MS) {
      dot.className = "dot on"; setText("liveText", "live");
    } else {
      dot.className = "dot off"; setText("liveText", "no data for " + Math.round(d.ageMs / 1000) + "s");
    }
  }

  // Sidebar status: reflects the real server, MQTT, sensor and chain state (never hardcoded).
  function renderSystem() {
    const box = $("system"), dot = $("sysDot");
    if (!box) return;
    const problems = [];
    if (health.server === false) problems.push("dashboard server unreachable");
    else {
      if (health.chain === false) problems.push("blockchain offline");
      if (health.mqtt === false) problems.push("MQTT disconnected");
      else if (health.fresh === false) problems.push("no recent sensor data");
    }
    let state, text;
    if (health.server === null || health.chain === null) { state = ""; text = "Checking…"; }
    else if (!problems.length) { state = "ok"; text = "System online"; }
    else if (health.server === false || (health.chain === false && health.mqtt === false)) { state = "down"; text = "System offline"; }
    else { state = "warn"; text = "Partly online"; }
    box.className = "system" + (state ? " " + state : "");
    dot.className = "dot" + (state === "ok" ? " on" : state === "warn" ? " warn" : state === "down" ? " off" : "");
    setText("sysText", text);
    setText("sysDetail", problems.length ? problems.join(", ") : "Hardhat · MQTT");
    box.title = problems.length ? problems.join(", ") : "Hardhat and MQTT connected";
  }

  function renderSlots(list) {
    const box = $("slots");
    box.textContent = "";
    let free = 0, taken = 0;
    (list || []).forEach((s) => {
      if (s.status === "free") free++; else taken++;
      const el = mk("div", s.slotId, "slot " + s.status);
      el.appendChild(mk("small", s.status));
      box.appendChild(el);
    });
    setText("freeN", free); setText("takenN", taken);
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
    const css = getComputedStyle(document.documentElement);
    const color = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const C = {
      free: color("--chart-free", "#16a34a"), taken: color("--chart-taken", "#dc2626"),
      line: color("--chart-line", "#8a978e"), grid: color("--chart-grid", "#e6ebe6"), text: color("--muted", "#56655b"),
    };
    ctx.font = "12px Inter, system-ui, Arial";

    const pts = (history || []).filter((p) => typeof p.distanceCm === "number");
    if (pts.length < 2) {
      ctx.fillStyle = C.text; ctx.fillText("Waiting for at least 2 readings...", 10, 20);
      return;
    }
    const vals = pts.map((p) => p.distanceCm);
    let min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (min === max) { min -= 1; max += 1; }
    const padL = 36, padR = 8, padT = 10, padB = 16;
    const x = (i) => padL + (i * (w - padL - padR)) / (pts.length - 1);
    const y = (v) => padT + ((max - v) * (h - padT - padB)) / (max - min);

    ctx.strokeStyle = C.grid; ctx.fillStyle = C.text; ctx.lineWidth = 1;
    [min, (min + max) / 2, max].forEach((v) => {
      ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(w - padR, y(v)); ctx.stroke();
      ctx.fillText(String(Math.round(v)), 2, y(v) + 4);
    });
    ctx.strokeStyle = C.line; ctx.lineWidth = 1.5; ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(x(i), y(p.distanceCm)); else ctx.lineTo(x(i), y(p.distanceCm)); });
    ctx.stroke();
    pts.forEach((p, i) => {
      ctx.fillStyle = p.status === "taken" ? C.taken : C.free;
      ctx.beginPath(); ctx.arc(x(i), y(p.distanceCm), 3.5, 0, Math.PI * 2); ctx.fill();
    });
  }

  async function refreshSensors() {
    try {
      const d = await getJson("/latest-sensor");
      health.server = true;
      health.mqtt = !!d.mqttConnected;
      health.fresh = typeof d.ageMs === "number" && d.ageMs < LIVE_MS;
      renderLatest(d); renderLive(d); renderSlots(d.slots);
      const h = await getJson("/sensor-history");
      drawChart(h.history);
      clearMsg("sensorError");
    } catch (e) {
      health.server = false;
      showMsg("sensorError", "Cannot reach the dashboard server: " + e.message);
      $("liveDot").className = "dot off"; setText("liveText", "server unreachable");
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
      cache.clear(); integrity = new Map(); lastCount = -1;
      setText("contractAddr", info.address);
    }
  }

  function fillFilter() {
    const sel = $("filter");
    const keep = sel.value;
    const ids = Array.from(new Set(Array.from(cache.values()).map((r) => r.slotId))).sort();
    const have = Array.from(sel.options).slice(1).map((o) => o.value);
    if (ids.join("|") === have.join("|")) return;
    while (sel.options.length > 1) sel.remove(1);
    ids.forEach((id) => { const o = document.createElement("option"); o.value = id; o.textContent = id; sel.appendChild(o); });
    sel.value = ids.indexOf(keep) >= 0 ? keep : "";
  }

  function renderRecords(count) {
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
      const td = mk("td", count === 0 ? "No on-chain records yet." : "No records for this filter.", "muted");
      td.colSpan = 5; tr.appendChild(td); tbody.appendChild(tr);
      return;
    }
    rows.forEach(({ i, r }) => {
      const tr = document.createElement("tr");
      tr.appendChild(mk("td", i));
      const tdSlot = document.createElement("td"); tdSlot.appendChild(mk("span", r.slotId, "pill")); tr.appendChild(tdSlot);

      const tdHash = document.createElement("td");
      const hs = mk("span", shortHash(r.hash), "hash"); hs.title = r.hash;
      const btn = mk("button", "Copy"); btn.type = "button";
      btn.addEventListener("click", () => copyText(r.hash, btn));
      tdHash.appendChild(hs); tdHash.appendChild(document.createTextNode(" ")); tdHash.appendChild(btn);
      tr.appendChild(tdHash);

      tr.appendChild(mk("td", fmtDate(r.ts * 1000)));

      const v = integrity.get(i);
      tr.appendChild(mk("td", v === undefined ? "-" : v ? "✔ match" : "⚠ TAMPERED", v === undefined ? "muted" : v ? "ok" : "bad"));
      tbody.appendChild(tr);
    });
  }

  async function refreshIntegrity() {
    try {
      const v = await getJson("/verify");
      integrity = new Map(v.results.map((x) => [x.index, x.ok]));
      const el = $("integrity");
      el.textContent = v.verified + "/" + v.total + " OK";
      el.className = v.verified === v.total ? "ok" : "bad";
    } catch (_) {
      $("integrity").textContent = "-"; $("integrity").className = "muted";
    }
  }

  async function refreshChain() {
    try {
      await ensureContract();
      const block = await provider.getBlockNumber();
      setText("block", block);

      if ((await provider.getCode(currentAddress)) === "0x") {
        setText("count", "-");
        showMsg("chainError", "No contract found at " + currentAddress + ". Hardhat was probably restarted: run `npm run deploy` again.");
        renderRecords(0);
        return;
      }

      health.chain = true;
      const count = (await contract.getCount()).toNumber();
      setText("count", count);

      if (count < lastCount) { cache.clear(); integrity = new Map(); }   // chain was reset
      const first = Math.max(0, count - SCAN_LAST);
      const missing = [];
      for (let i = first; i < count; i++) if (!cache.has(i)) missing.push(i);
      const got = await Promise.all(missing.map((i) => contract.getRecord(i)));
      got.forEach((rec, k) => cache.set(missing[k], { slotId: rec[0], hash: rec[1], ts: rec[2].toNumber() }));

      const countChanged = count !== lastCount;
      lastCount = count;
      if (tick % VERIFY_EVERY === 0 || countChanged) await refreshIntegrity();

      fillFilter();
      renderRecords(count);
      clearMsg("chainError");
    } catch (err) {
      health.chain = false;
      console.error("Chain refresh error:", err);
      showMsg("chainError", "Cannot read the local blockchain: " + (err && err.message ? err.message : err) +
        " — make sure `npm run node` is running and you ran `npm run deploy`.");
    }
  }

  async function refresh() {
    if (busy) return;               // never overlap two refreshes
    busy = true;
    try {
      await Promise.all([refreshSensors(), refreshChain()]);
      tick++;
    } finally { busy = false; renderSystem(); }
  }

  // Sidebar links: highlight the section currently in view.
  function setupNav() {
    const links = Array.from(document.querySelectorAll(".nav a[href^='#']"));
    const sections = links.map((a) => document.getElementById(a.getAttribute("href").slice(1))).filter(Boolean);
    const mark = (id) => links.forEach((a) => {
      if (a.getAttribute("href") === "#" + id) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    });
    links.forEach((a) => a.addEventListener("click", () => mark(a.getAttribute("href").slice(1))));
    if (!("IntersectionObserver" in window) || !sections.length) return;
    const visible = new Map();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => visible.set(e.target.id, e.isIntersecting ? e.intersectionRatio : 0));
      // at the bottom of the page the last section wins even if it is short
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) { mark(sections[sections.length - 1].id); return; }
      const best = sections.find((s) => (visible.get(s.id) || 0) > 0.25) || sections.find((s) => (visible.get(s.id) || 0) > 0);
      if (best) mark(best.id);
    }, { threshold: [0, 0.25, 0.5, 1] });
    sections.forEach((s) => io.observe(s));
  }

  setupNav();
  window.addEventListener("resize", () => getJson("/sensor-history").then((h) => drawChart(h.history)).catch(() => {}));
  setText("shownN", MAX_ROWS);
  $("filter").addEventListener("change", () => renderRecords(lastCount < 0 ? 0 : lastCount));
  refresh();
  setInterval(refresh, REFRESH_MS);
})();