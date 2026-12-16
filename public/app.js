// ParkSmart dashboard (plain JS, no framework, no external CDN). Design rules: docs/DESIGN.md
(function () {
  "use strict";

  const SCAN_LAST = 50;       // newest on-chain records to load
  const REFRESH_MS = 3000;
  const LIVE_MS = 10000;      // a reading older than this means "stale"
  const VERIFY_EVERY = 3;     // run /verify every N refreshes
  const FEED_ITEMS = 8;
  const THRESHOLD_CM = 120;   // ceiling sensor: closer than this = car present (sensorSim: taken 55-95, free 170-230)
  const SVG_NS = "http://www.w3.org/2000/svg";

  let provider = null;
  let contract = null;
  let currentAddress = null;
  let busy = false;
  let tick = 0;
  let lastCount = -1;
  const cache = new Map();      // chain index -> { slotId, hash, ts }  (records never change)
  let verify = new Map();       // chain index -> { ok, status, distanceCm }
  const health = { server: null, mqtt: null, fresh: null, chain: null };   // null = not checked yet
  let receivedAt = null;        // ms epoch when the server received the latest reading
  let history = [];
  const prevStatus = new Map(); // slotId -> last rendered status (for the change highlight)
  let hoverKey = null;          // chart point under the pointer, kept across re-renders

  const filters = { slot: "", status: "", integrity: "", q: "", rows: 10 };

  // ---------------- helpers ----------------
  const $ = (id) => document.getElementById(id);
  const setText = (id, v) => { const e = $(id); if (e) e.textContent = String(v); };

  function mk(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined && text !== null) e.textContent = String(text);   // textContent: never innerHTML
    if (cls) e.className = cls;
    return e;
  }
  function svg(tag, attrs) {
    const e = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k]));
    return e;
  }
  function icon(name) {
    const s = svg("svg", { class: "i", "aria-hidden": "true" });
    s.appendChild(svg("use", { href: "#i-" + name }));
    return s;
  }
  function showMsg(id, msg) { const e = $(id); e.style.display = "block"; e.textContent = msg; }
  function clearMsg(id) { const e = $(id); e.style.display = "none"; e.textContent = ""; }
  function shortHash(h) { return typeof h === "string" && h.length > 20 ? h.slice(0, 8) + "…" + h.slice(-6) : (h || "-"); }
  function fmtTime(v) { const d = new Date(v); return isNaN(d) ? "-" : d.toLocaleTimeString(); }
  function fmtDate(v) { const d = new Date(v); return isNaN(d) ? "-" : d.toLocaleString(); }
  function ago(ms) {
    if (!Number.isFinite(ms)) return "-";
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 5) return "just now";
    if (s < 60) return s + "s ago";
    const m = Math.floor(s / 60);
    if (m < 60) return m + "m ago";
    const h = Math.floor(m / 60);
    return h < 24 ? h + "h ago" : Math.floor(h / 24) + "d ago";
  }
  // Compact form for tight spaces (slot tiles): "now", "39s", "4m", "2h".
  function agoShort(ms) {
    if (!Number.isFinite(ms)) return "-";
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 5) return "now";
    if (s < 60) return s + "s";
    const m = Math.floor(s / 60);
    if (m < 60) return m + "m";
    const h = Math.floor(m / 60);
    return h < 24 ? h + "h" : Math.floor(h / 24) + "d";
  }
  // Elements with data-ts get their relative time re-written every second.
  function timeEl(tag, ts, cls) {
    const e = mk(tag, ago(Date.now() - ts), cls);
    e.dataset.ts = String(ts);
    e.title = fmtDate(ts);
    if (tag === "time") e.dateTime = new Date(ts).toISOString();
    return e;
  }
  function statusLabel(s) { return s === "free" ? "Free" : s === "taken" ? "Taken" : "Unknown"; }

  async function getJson(url) {
    const r = await fetch(url, { cache: "no-store" });
    let body = null;
    try { body = await r.json(); } catch (_) { /* not JSON */ }
    if (!r.ok) throw new Error((body && (body.detail || body.error)) || url + " returned HTTP " + r.status);
    return body;
  }

  function copyText(text, btn) {
    const label = btn.querySelector("span");
    const done = () => { const old = label.textContent; label.textContent = "Copied"; setTimeout(() => { label.textContent = old; }, 1200); };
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

  // ---------------- status: freshness pill + sidebar ----------------
  function renderFreshness() {
    const pill = $("fresh"), dot = $("liveDot");
    if (health.server === false) {
      pill.className = "fresh down"; dot.className = "dot off"; setText("liveText", "Server unreachable");
    } else if (receivedAt === null) {
      pill.className = "fresh"; dot.className = "dot"; setText("liveText", health.server ? "No sensor data yet" : "Connecting…");
    } else {
      const age = Date.now() - receivedAt;
      health.fresh = age < LIVE_MS;
      if (health.fresh) { pill.className = "fresh ok"; dot.className = "dot on"; setText("liveText", "Live · updated " + ago(age)); }
      else { pill.className = "fresh warn"; dot.className = "dot warn"; setText("liveText", "No data for " + ago(age).replace(" ago", "")); }
    }
  }

  // Sidebar status reflects the real server, MQTT, sensor and chain state (never hardcoded).
  let lastSystemText = "";
  function renderSystem() {
    const box = $("system"), dot = $("sysDot");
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
    const detail = problems.length ? problems.join(", ") : "Hardhat · MQTT";
    // only touch the live region when something changed, so screen readers are not spammed
    if (text + detail === lastSystemText) return;
    lastSystemText = text + detail;
    box.className = "system" + (state ? " " + state : "");
    dot.className = "dot" + (state === "ok" ? " on" : state === "warn" ? " warn" : state === "down" ? " off" : "");
    setText("sysText", text);
    setText("sysDetail", detail);
    box.title = detail;
  }

  // ---------------- sensor side (MQTT via server) ----------------
  function renderKpis(slots, latest) {
    const total = slots.length;
    const free = slots.filter((s) => s.status === "free").length;
    const taken = total - free;
    setText("freeN", total ? free : "–");
    setText("totalN", total || "–");
    setText("takenN", total ? taken : "–");
    $("occFree").style.flexGrow = String(free);
    $("occTaken").style.flexGrow = String(taken);
    setText("occText", total ? Math.round((free / total) * 100) + "% available · " + Math.round((taken / total) * 100) + "% occupied" : "Waiting for sensors…");
    setText("takenText", total ? taken + " of " + total + " slots occupied" : " ");

    const lastText = $("lastText");
    lastText.textContent = "";
    if (latest) {
      setText("lastSlot", latest.slotId);
      lastText.appendChild(document.createTextNode(statusLabel(latest.status) + (latest.distanceCm === null ? "" : " · " + latest.distanceCm + " cm") + " · "));
      lastText.appendChild(timeEl("span", Date.parse(latest.timestamp) || receivedAt));
    } else {
      setText("lastSlot", "–");
      lastText.textContent = "No reading yet";
    }
  }

  function renderSlots(list) {
    const box = $("slots");
    if (!list.length) {
      if (!box.firstChild) box.appendChild(mk("p", "No sensor has reported yet. Is `npm run sim` running?", "empty"));
      return;
    }
    const empty = box.querySelector(".empty"); if (empty) empty.remove();
    list.forEach((s) => {
      let el = box.querySelector('[data-slot="' + CSS.escape(s.slotId) + '"]');
      if (!el) {
        el = mk("button", null, "slot");
        el.type = "button";
        el.dataset.slot = s.slotId;
        el.appendChild(mk("span", s.slotId, "sid"));
        el.appendChild(mk("span", null, "st"));
        const meta = mk("span", null, "meta");
        const dist = mk("span", null, "dist"); dist.title = "Distance measured by the slot sensor";
        dist.append(icon("sensor"), mk("b"));
        const when = mk("span", null, "when");
        when.append(icon("clock"), mk("b"));
        meta.append(dist, when);
        el.appendChild(meta);
        el.addEventListener("click", () => setFilter({ slot: filters.slot === s.slotId ? "" : s.slotId }));
        box.appendChild(el);
      }
      const before = prevStatus.get(s.slotId);
      if (before !== s.status) {
        el.className = "slot " + s.status;
        const st = el.querySelector(".st");
        st.textContent = "";
        st.appendChild(icon(s.status === "free" ? "check" : "car"));
        st.appendChild(document.createTextNode(statusLabel(s.status)));
        if (before !== undefined) {               // highlight changes, not the first paint
          el.classList.add("changed");
          setTimeout(() => el.classList.remove("changed"), 1600);
        }
        prevStatus.set(s.slotId, s.status);
      }
      const ts = Date.parse(s.timestamp);
      const distEl = el.querySelector(".dist");
      distEl.hidden = s.distanceCm === null;
      distEl.querySelector("b").textContent = s.distanceCm === null ? "" : s.distanceCm + " cm";
      const whenEl = el.querySelector(".when");
      const whenB = whenEl.querySelector("b");
      whenB.textContent = agoShort(Date.now() - ts);
      whenB.dataset.ts = String(ts);
      whenB.dataset.fmt = "short";
      whenEl.title = "Last reading " + fmtDate(ts);
      el.setAttribute("aria-pressed", filters.slot === s.slotId ? "true" : "false");
      el.setAttribute("aria-label", s.slotId + ", " + statusLabel(s.status) + (filters.slot === s.slotId ? ", filtering records" : ", select to filter records"));
    });
    // keep tiles in slot order (sensors report in random order); only move nodes when needed so focus is kept
    const want = list.map((s) => s.slotId);
    const have = Array.from(box.children).map((el) => el.dataset.slot);
    if (want.join("|") !== have.join("|")) {
      want.forEach((id) => box.appendChild(box.querySelector('[data-slot="' + CSS.escape(id) + '"]')));
    }
  }

  function renderFeed(hist) {
    const ul = $("feed");
    ul.textContent = "";
    const items = hist.slice(-FEED_ITEMS).reverse();
    if (!items.length) { ul.appendChild(mk("li", "Waiting for the first reading…", "empty")); return; }
    items.forEach((r) => {
      const li = document.createElement("li");
      const ic = mk("span", null, "ic " + r.status);
      ic.appendChild(icon(r.status === "free" ? "check" : "car"));
      const txt = document.createElement("span");
      txt.appendChild(mk("b", r.slotId));
      txt.appendChild(document.createTextNode(r.status === "free" ? " is now free" : " is now taken"));
      txt.appendChild(mk("span", (r.distanceCm === null ? "no distance" : r.distanceCm + " cm") + " · " + fmtTime(r.timestamp), "meta"));
      li.appendChild(ic); li.appendChild(txt); li.appendChild(timeEl("time", Date.parse(r.timestamp)));
      ul.appendChild(li);
    });
  }

  // Scatter of the last readings over time (no connecting line: consecutive readings come from different slots).
  function drawChart() {
    const host = $("chart"), wrap = $("chartWrap"), tip = $("tooltip");
    const w = wrap.clientWidth, h = wrap.clientHeight;
    host.textContent = "";
    if (!w || !h) return;
    host.setAttribute("viewBox", "0 0 " + w + " " + h);

    const pts = history.filter((p) => typeof p.distanceCm === "number" && !isNaN(Date.parse(p.timestamp)));
    const padL = 40, padR = 12, padT = 12, padB = 26;
    const maxV = Math.max(250, ...pts.map((p) => p.distanceCm + 10));   // fixed domain: no rescaling jitter
    const y = (v) => padT + ((maxV - v) * (h - padT - padB)) / maxV;

    [0, 50, 100, 150, 200, 250].filter((v) => v <= maxV).forEach((v) => {
      host.appendChild(svg("line", { class: v === 0 ? "baseline" : "gridline", x1: padL, x2: w - padR, y1: y(v), y2: y(v) }));
      const t = svg("text", { class: "axis-label", x: padL - 8, y: y(v) + 4, "text-anchor": "end" });
      t.textContent = String(v);
      host.appendChild(t);
    });

    if (pts.length < 2) {
      const t = svg("text", { class: "axis-label", x: w / 2, y: h / 2, "text-anchor": "middle" });
      t.textContent = "Waiting for at least 2 readings…";
      host.appendChild(t);
      return;
    }

    const t0 = Date.parse(pts[0].timestamp), t1 = Date.parse(pts[pts.length - 1].timestamp);
    const span = Math.max(1, t1 - t0);
    const x = (ts) => padL + 8 + ((ts - t0) * (w - padL - padR - 16)) / span;

    [t0, t0 + span / 2, t1].forEach((ts, i) => {
      const t = svg("text", { class: "axis-label", x: x(ts), y: h - 6, "text-anchor": i === 0 ? "start" : i === 2 ? "end" : "middle" });
      t.textContent = fmtTime(ts);
      host.appendChild(t);
    });

    host.appendChild(svg("line", { class: "threshold", x1: padL, x2: w - padR, y1: y(THRESHOLD_CM), y2: y(THRESHOLD_CM) }));
    const tl = svg("text", { class: "threshold-label", x: w - padR, y: y(THRESHOLD_CM) - 6, "text-anchor": "end" });
    tl.textContent = THRESHOLD_CM + " cm: car detected below";
    host.appendChild(tl);

    const show = (p, cx, cy, mark) => {
      tip.textContent = "";
      tip.appendChild(mk("strong", p.distanceCm + " cm"));
      tip.appendChild(document.createTextNode(p.slotId + " · " + statusLabel(p.status) + " · " + fmtTime(p.timestamp)));
      tip.style.left = Math.min(Math.max(cx, 70), w - 70) + "px";
      tip.style.top = cy + "px";
      tip.classList.add("show");
      host.querySelectorAll(".pt.hot").forEach((e) => e.classList.remove("hot"));
      mark.classList.add("hot");
    };
    const hide = () => { tip.classList.remove("show"); host.querySelectorAll(".pt.hot").forEach((e) => e.classList.remove("hot")); };

    let hoverFound = false;
    pts.forEach((p) => {
      const cx = x(Date.parse(p.timestamp)), cy = y(p.distanceCm);
      const dim = filters.slot && p.slotId !== filters.slot;
      // free = circle, taken = square: shape is a second channel besides color
      const mark = p.status === "taken"
        ? svg("rect", { class: "pt taken" + (dim ? " dim" : ""), x: cx - 5, y: cy - 5, width: 10, height: 10, rx: 2 })
        : svg("circle", { class: "pt free" + (dim ? " dim" : ""), cx, cy, r: 5.5 });
      const key = p.slotId + "|" + p.timestamp;
      const hit = svg("circle", { class: "hit", cx, cy, r: 12, tabindex: "0", role: "img",
        "aria-label": p.slotId + " " + statusLabel(p.status) + ", " + p.distanceCm + " centimetres at " + fmtTime(p.timestamp) });
      hit.addEventListener("pointerenter", () => { hoverKey = key; show(p, cx, cy, mark); });
      hit.addEventListener("focus", () => { hoverKey = key; show(p, cx, cy, mark); });
      hit.addEventListener("pointerleave", () => { hoverKey = null; hide(); });
      hit.addEventListener("blur", () => { hoverKey = null; hide(); });
      host.appendChild(mark);
      host.appendChild(hit);
      if (hoverKey === key) { hoverFound = true; show(p, cx, cy, mark); }
    });
    if (!hoverFound) tip.classList.remove("show");
  }

  async function refreshSensors() {
    try {
      const d = await getJson("/latest-sensor");
      health.server = true;
      health.mqtt = !!d.mqttConnected;
      receivedAt = typeof d.ageMs === "number" ? Date.now() - d.ageMs : null;
      setText("mqttState", d.mqttConnected ? "connected" : "disconnected");
      renderKpis(d.slots || [], d.latest);
      renderSlots(d.slots || []);
      const h = await getJson("/sensor-history");
      history = h.history || [];
      renderFeed(history);
      drawChart();
      clearMsg("sensorError");
    } catch (e) {
      health.server = false;
      showMsg("sensorError", "Cannot reach the dashboard server: " + e.message);
    }
    renderFreshness();
  }

  // ---------------- chain side ----------------
  async function ensureContract() {
    const info = await getJson("/contract-ui.json");           // re-read: picks up a fresh deploy automatically
    if (!window.ethers) throw new Error("ethers failed to load (/ethers.js). Run: npm i  then restart the server.");
    if (!contract || info.address !== currentAddress) {
      provider = new window.ethers.providers.JsonRpcProvider("/rpc", { name: "hardhat", chainId: 31337 });
      contract = new window.ethers.Contract(info.address, info.abi, provider);
      currentAddress = info.address;
      cache.clear(); verify = new Map(); lastCount = -1;
      setText("contractAddr", info.address);
    }
  }

  async function refreshIntegrity() {
    try {
      const v = await getJson("/verify");
      verify = new Map(v.results.map((x) => [x.index, { ok: x.ok, status: x.status || null, distanceCm: x.distanceCm }]));
      const bad = v.total - v.verified;
      const el = $("integrity");
      el.textContent = v.verified + " / " + v.total;
      el.className = "value " + (bad ? "bad" : "ok");
      setText("integrityText", bad ? bad + " tampered record" + (bad > 1 ? "s" : "") + " found" : "All checked match the chain · newest " + v.total);
    } catch (_) {
      $("integrity").textContent = "–"; $("integrity").className = "value";
      setText("integrityText", "Integrity check unavailable");
    }
  }

  async function refreshChain() {
    try {
      await ensureContract();
      const block = await provider.getBlockNumber();
      setText("block", block.toLocaleString());

      if ((await provider.getCode(currentAddress)) === "0x") {
        health.chain = false;
        setText("count", "–");
        showMsg("chainError", "No contract found at " + currentAddress + ". Hardhat was probably restarted: run `npm run deploy` again.");
        renderRecords(0);
        return;
      }

      health.chain = true;
      const count = (await contract.getCount()).toNumber();
      setText("count", count.toLocaleString());

      if (count < lastCount) { cache.clear(); verify = new Map(); }   // chain was reset
      const first = Math.max(0, count - SCAN_LAST);
      const missing = [];
      for (let i = first; i < count; i++) if (!cache.has(i)) missing.push(i);
      const got = await Promise.all(missing.map((i) => contract.getRecord(i)));
      got.forEach((rec, k) => cache.set(missing[k], { slotId: rec[0], hash: rec[1], ts: rec[2].toNumber() }));

      const countChanged = count !== lastCount;
      lastCount = count;
      if (tick % VERIFY_EVERY === 0 || countChanged) await refreshIntegrity();

      fillSlotFilter(count);
      renderRecords(count);
      clearMsg("chainError");
    } catch (err) {
      health.chain = false;
      console.error("Chain refresh error:", err);
      showMsg("chainError", "Cannot read the local blockchain: " + (err && err.message ? err.message : err) +
        ". Make sure `npm run node` is running and you ran `npm run deploy`.");
    }
  }

  // ---------------- records: filters ----------------
  function loadedRows(count) {
    const rows = [];
    for (let i = count - 1; i >= Math.max(0, count - SCAN_LAST); i--) {
      const r = cache.get(i);
      if (r) rows.push({ i, r, v: verify.get(i) });
    }
    return rows;
  }

  function matches(row, ignore) {
    if (filters.slot && ignore !== "slot" && row.r.slotId !== filters.slot) return false;
    if (filters.status && (!row.v || row.v.status !== filters.status)) return false;
    if (filters.integrity === "ok" && !(row.v && row.v.ok === true)) return false;
    if (filters.integrity === "bad" && !(row.v && row.v.ok === false)) return false;
    if (filters.q && !row.r.hash.toLowerCase().includes(filters.q)) return false;
    return true;
  }

  function fillSlotFilter(count) {
    const sel = $("filter");
    const counts = new Map();
    loadedRows(count).filter((row) => matches(row, "slot")).forEach((row) => counts.set(row.r.slotId, (counts.get(row.r.slotId) || 0) + 1));
    const ids = Array.from(new Set(Array.from(cache.values()).map((r) => r.slotId).concat(filters.slot ? [filters.slot] : []))).sort();
    const wanted = ids.map((id) => id + " (" + (counts.get(id) || 0) + ")");
    const have = Array.from(sel.options).slice(1).map((o) => o.textContent);
    if (wanted.join("|") !== have.join("|")) {
      while (sel.options.length > 1) sel.remove(1);
      ids.forEach((id, k) => { const o = document.createElement("option"); o.value = id; o.textContent = wanted[k]; sel.appendChild(o); });
    }
    sel.value = filters.slot;
  }

  function renderRecords(count) {
    const tbody = $("records");
    tbody.textContent = "";
    const all = loadedRows(count);
    const matching = all.filter((row) => matches(row));
    const rows = matching.slice(0, filters.rows);
    setText("shownN", rows.length);
    setText("matchN", matching.length);

    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = mk("td", count === 0 ? "No on-chain records yet." : "No records match these filters.", "empty-row");
      td.colSpan = 6;
      if (count > 0 && hasFilters()) {
        td.appendChild(document.createTextNode(" "));
        const b = mk("button", "Clear filters", "btn link"); b.type = "button";
        b.addEventListener("click", clearFilters);
        td.appendChild(b);
      }
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }
    rows.forEach(({ i, r, v }) => {
      const tr = document.createElement("tr");
      if (v && v.ok === false) tr.className = "tampered";
      tr.appendChild(mk("td", i, "r num"));

      const tdSlot = document.createElement("td"); tdSlot.appendChild(mk("span", r.slotId, "chip")); tr.appendChild(tdSlot);

      const tdSt = document.createElement("td");
      if (v && v.status) {
        const t = mk("span", null, "tag " + v.status);
        t.appendChild(icon(v.status === "free" ? "check" : "car"));
        t.appendChild(document.createTextNode(statusLabel(v.status) + (Number.isFinite(v.distanceCm) ? " · " + v.distanceCm + " cm" : "")));
        tdSt.appendChild(t);
      } else tdSt.appendChild(mk("span", "–", "tag muted"));
      tr.appendChild(tdSt);

      const tdHash = document.createElement("td");
      const wrap = mk("span", null, "hashcell");
      const hs = mk("span", shortHash(r.hash), "mono"); hs.title = r.hash;
      const btn = mk("button", null, "btn icon"); btn.type = "button";
      btn.setAttribute("aria-label", "Copy full hash of record " + i);
      btn.appendChild(icon("copy")); btn.appendChild(mk("span", "Copy"));
      btn.addEventListener("click", () => copyText(r.hash, btn));
      wrap.appendChild(hs); wrap.appendChild(btn); tdHash.appendChild(wrap);
      tr.appendChild(tdHash);

      const tdTime = document.createElement("td");
      tdTime.appendChild(timeEl("time", r.ts * 1000, "num"));
      tr.appendChild(tdTime);

      const tdInt = document.createElement("td");
      if (!v) tdInt.appendChild(mk("span", "Not checked", "tag muted"));
      else {
        const t = mk("span", null, "tag " + (v.ok ? "ok" : "bad"));
        t.appendChild(icon(v.ok ? "shield" : "alert"));
        t.appendChild(document.createTextNode(v.ok ? "Verified" : "Tampered"));
        tdInt.appendChild(t);
      }
      tr.appendChild(tdInt);
      tbody.appendChild(tr);
    });
  }

  function hasFilters() { return !!(filters.slot || filters.status || filters.integrity || filters.q); }

  function syncFilterUi() {
    $("filter").value = filters.slot;
    [["fStatus", filters.status], ["fIntegrity", filters.integrity]].forEach(([id, val]) => {
      $(id).querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === val ? "true" : "false"));
    });
    if ($("fSearch").value.trim().toLowerCase() !== filters.q) $("fSearch").value = filters.q;
    $("fRows").value = String(filters.rows);
    $("clearBtn").hidden = !hasFilters();
    document.querySelectorAll(".slot").forEach((el) => {
      const on = el.dataset.slot === filters.slot;
      el.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function writeUrl() {
    const p = new URLSearchParams();
    if (filters.slot) p.set("slot", filters.slot);
    if (filters.status) p.set("status", filters.status);
    if (filters.integrity) p.set("integrity", filters.integrity);
    if (filters.q) p.set("q", filters.q);
    if (filters.rows !== 10) p.set("rows", String(filters.rows));
    const qs = p.toString();
    history_replace(location.pathname + (qs ? "?" + qs : "") + location.hash);
  }
  function history_replace(url) { try { window.history.replaceState(null, "", url); } catch (_) { /* ignore */ } }

  function readUrl() {
    const p = new URLSearchParams(location.search);
    const slot = p.get("slot") || "";
    filters.slot = /^[A-Za-z0-9_-]{0,20}$/.test(slot) ? slot : "";
    filters.status = ["free", "taken"].includes(p.get("status")) ? p.get("status") : "";
    filters.integrity = ["ok", "bad"].includes(p.get("integrity")) ? p.get("integrity") : "";
    filters.q = (p.get("q") || "").toLowerCase().replace(/[^0-9a-fx]/g, "").slice(0, 64);
    filters.rows = [10, 25, 50].includes(Number(p.get("rows"))) ? Number(p.get("rows")) : 10;
  }

  function setFilter(patch) {
    Object.assign(filters, patch);
    syncFilterUi();
    writeUrl();
    const count = lastCount < 0 ? 0 : lastCount;
    fillSlotFilter(count);
    renderRecords(count);
    drawChart();
  }
  function clearFilters() { setFilter({ slot: "", status: "", integrity: "", q: "" }); }

  function setupFilters() {
    $("filter").addEventListener("change", (e) => setFilter({ slot: e.target.value }));
    ["fStatus", "fIntegrity"].forEach((id) => {
      $(id).addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return;
        setFilter(id === "fStatus" ? { status: b.dataset.v } : { integrity: b.dataset.v });
      });
    });
    let t = null;
    $("fSearch").addEventListener("input", (e) => {
      clearTimeout(t);
      t = setTimeout(() => setFilter({ q: e.target.value.trim().toLowerCase().replace(/[^0-9a-fx]/g, "") }), 150);
    });
    $("fRows").addEventListener("change", (e) => setFilter({ rows: Number(e.target.value) || 10 }));
    $("clearBtn").addEventListener("click", clearFilters);
  }

  // ---------------- theme ----------------
  function setupTheme() {
    const btn = $("themeBtn");
    const order = ["auto", "light", "dark"];
    const iconFor = { auto: "auto", light: "sun", dark: "moon" };
    const get = () => { try { return localStorage.getItem("ps-theme") || "auto"; } catch (_) { return "auto"; } };
    const apply = (mode) => {
      if (mode === "auto") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = mode;
      try { localStorage.setItem("ps-theme", mode); } catch (_) { /* ignore */ }
      const name = mode[0].toUpperCase() + mode.slice(1);
      btn.textContent = "";
      btn.appendChild(icon(iconFor[mode]));
      btn.appendChild(mk("span", "Theme: " + name));
      btn.setAttribute("aria-label", "Color theme: " + name + ". Select to change.");
      drawChart();
    };
    btn.addEventListener("click", () => apply(order[(order.indexOf(get()) + 1) % order.length]));
    apply(get());
  }

  // ---------------- nav: highlight the section in view ----------------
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
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) { mark(sections[sections.length - 1].id); return; }
      const best = sections.find((s) => (visible.get(s.id) || 0) > 0.25) || sections.find((s) => (visible.get(s.id) || 0) > 0);
      if (best) mark(best.id);
    }, { threshold: [0, 0.25, 0.5, 1] });
    sections.forEach((s) => io.observe(s));
  }

  // ---------------- loop ----------------
  async function refresh() {
    if (busy) return;               // never overlap two refreshes
    busy = true;
    try {
      await Promise.all([refreshSensors(), refreshChain()]);
      tick++;
    } finally { busy = false; renderSystem(); }
  }

  // Every second: relative times and freshness, without refetching.
  function tickClock() {
    const now = Date.now();
    document.querySelectorAll("[data-ts]").forEach((e) => {
      const ts = Number(e.dataset.ts);
      if (Number.isFinite(ts)) e.textContent = e.dataset.fmt === "short" ? agoShort(now - ts) : (e.dataset.prefix || "") + ago(now - ts);
    });
    renderFreshness();
    renderSystem();
  }

  readUrl();
  setupFilters();
  syncFilterUi();
  setupTheme();
  setupNav();
  setText("scanN", SCAN_LAST);
  let rt = null;
  window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(drawChart, 100); });
  refresh();
  setInterval(refresh, REFRESH_MS);
  setInterval(tickClock, 1000);
})();
