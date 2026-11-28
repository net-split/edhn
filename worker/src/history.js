// Verlauf der letzten 24 Stunden für den Zeitraffer auf der Website.
//
// Ein Cron läuft jede Minute, liest ca. 50 s lang den OGN-APRS-Strom und speichert
// pro Flugzeug höchstens alle 5 s eine Position in D1 (eine Zeile pro Minute).
// Regeln der OGN: Privatsphäre wie beim Live-Endpunkt (Stealth/No-Track/DDB tracked=N
// fliegen raus, identified=N ohne Kennung), nichts älter als 24 h wird gespeichert
// oder ausgeliefert.

import { connect } from "cloudflare:sockets";
import { parseBeacon } from "./parse.js";

const DAY_S = 24 * 3600;
const SCHEMA = "CREATE TABLE IF NOT EXISTS minutes (ts INTEGER PRIMARY KEY, data TEXT NOT NULL)";
let schemaReady = false;

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.prepare(SCHEMA).run();
  schemaReady = true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/**
 * Liest den APRS-Strom sparsam: pro Absender wird höchstens alle sampleMs eine Zeile
 * vollständig ausgewertet. Das hält die CPU-Zeit klein (Free-Plan: 10 ms pro Cron-Lauf).
 */
export async function readAprsSampled(cfg, readMs, sampleMs) {
  const socket = connect({ hostname: cfg.APRS_HOST, port: +cfg.APRS_PORT });
  const writer = socket.writable.getWriter();
  const call = "EDHNH" + Math.floor(Math.random() * 9000 + 1000);
  const filter = `r/${cfg.CENTER_LAT}/${cfg.CENTER_LON}/${cfg.RADIUS_KM}`;
  await writer.write(new TextEncoder().encode(`user ${call} pass -1 vers edhn-live 1.1 filter ${filter}\r\n`));
  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + readMs;
  const lastParsed = new Map();
  const out = [];
  let buf = "";
  try {
    while (Date.now() < deadline) {
      const r = await Promise.race([reader.read(), sleep(deadline - Date.now()).then(() => ({ timeout: true }))]);
      if (r.timeout || r.done) break;
      buf += decoder.decode(r.value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        if (line.charCodeAt(0) === 35) continue; // "#"
        const gt = line.indexOf(">");
        if (gt < 3) continue;
        const sender = line.slice(0, gt);
        const now = Date.now();
        const last = lastParsed.get(sender);
        if (last !== undefined && now - last < sampleMs - 250) continue;
        if (line.indexOf(" id") < 0) continue;
        const b = parseBeacon(line.replace(/\r$/, ""), now);
        if (!b) continue;
        lastParsed.set(sender, now);
        out.push(b);
      }
    }
  } finally {
    try { reader.releaseLock(); } catch {}
    try { writer.releaseLock(); } catch {}
    try { await socket.close(); } catch {}
  }
  return out;
}

/**
 * Cron-Lauf: sammeln, filtern, als eine Zeile in D1 schreiben, Altes löschen.
 * deps: { lookupDdb, anonId, categoryFromType, clean } aus worker.js
 */
export async function collectMinute(scheduledTimeMs, cfg, env, deps) {
  const db = env.DB;
  if (!db) return { skipped: "no DB binding" };
  await ensureSchema(db);
  const readMs = +cfg.HISTORY_READ_MS;
  const sampleMs = +cfg.HISTORY_SAMPLE_S * 1000;
  const beacons = await readAprsSampled(cfg, readMs, sampleMs);

  // Pro Gerät die Meldungen sammeln, Stealth/No-Track verwerfen, je Zeitstempel nur eine
  const byDev = new Map();
  for (const b of beacons) {
    if (b.stealth || b.noTrack) continue;
    const k = `${b.addressType}:${b.address}`;
    let d = byDev.get(k);
    if (!d) byDev.set(k, (d = { beacon: b, fixes: [] }));
    const last = d.fixes[d.fixes.length - 1];
    if (last && b.ts - last.ts < sampleMs - 500) continue;
    d.fixes.push(b);
    if (b.ts >= d.beacon.ts) d.beacon = b;
  }

  const ddb = await deps.lookupDdb([...byDev.values()].map((d) => d.beacon), caches.default);
  const minuteS = Math.floor(scheduledTimeMs / 60000) * 60;
  const aircraft = [];
  for (const [key, d] of byDev) {
    const b = d.beacon;
    const entry = b.ddbType ? ddb.get(`${b.ddbType}${b.address}`) : null;
    if (entry && entry.tracked === "N") continue;
    const identified = entry && entry.identified !== "N";
    const type = b.aircraftType || (entry && entry.aircraft_type) || 0;
    const category = b.aircraftType ? b.category : deps.categoryFromType(type);
    if (category === "static") continue;
    const fixes = d.fixes
      .filter((f) => Math.abs(f.ts / 1000 - minuteS) < 300)
      .sort((x, y) => x.ts - y.ts)
      .map((f) => [Math.round(f.ts / 1000) - minuteS, Math.round(f.lat * 1e5), Math.round(f.lon * 1e5), f.altM]);
    if (!fixes.length) continue;
    aircraft.push({
      i: await deps.anonId(key, cfg.ID_SALT),
      c: category,
      r: identified ? deps.clean(entry.registration) : null,
      n: identified ? deps.clean(entry.cn) : null,
      m: identified ? deps.clean(entry.aircraft_model) : null,
      p: fixes,
    });
  }

  const cutoff = Math.floor(Date.now() / 1000) - DAY_S;
  const stmts = [db.prepare("DELETE FROM minutes WHERE ts < ?").bind(cutoff)];
  if (aircraft.length) {
    stmts.unshift(db.prepare("INSERT OR REPLACE INTO minutes (ts, data) VALUES (?, ?)").bind(minuteS, JSON.stringify({ t0: minuteS, a: aircraft })));
  }
  await db.batch(stmts);
  return { minute: minuteS, aircraft: aircraft.length, beacons: beacons.length };
}

/**
 * GET /history?minutes=1440&step=10
 * Antwort: { from, to, step, tracks: [{ id, category, reg, cn, model, pts: [[tRelS, lat, lon, altM], ...] }], source }
 */
export async function historyResponse(url, cfg, env) {
  const db = env.DB;
  if (!db) return { status: 404, body: { error: "Kein Verlauf konfiguriert" } };
  await ensureSchema(db);
  const minutes = Math.min(1440, Math.max(10, Math.round(+url.searchParams.get("minutes") || 240)));
  let step = Math.min(60, Math.max(5, Math.round(+url.searchParams.get("step") || 10)));
  const nowS = Math.floor(Date.now() / 1000);
  const fromS = Math.max(nowS - minutes * 60, nowS - DAY_S);
  const { results } = await db.prepare("SELECT ts, data FROM minutes WHERE ts >= ? ORDER BY ts").bind(fromS - 60).all();

  const tracks = new Map();
  let total = 0;
  for (const row of results || []) {
    let data;
    try { data = JSON.parse(row.data); } catch { continue; }
    for (const a of data.a || []) {
      let t = tracks.get(a.i);
      if (!t) tracks.set(a.i, (t = { id: a.i, category: a.c, reg: a.r ?? null, cn: a.n ?? null, model: a.m ?? null, raw: [] }));
      if (a.r) { t.reg = a.r; t.cn = a.n ?? null; t.model = a.m ?? null; }
      for (const p of a.p || []) {
        const abs = data.t0 + p[0];
        if (abs < fromS || abs > nowS + 60) continue;
        t.raw.push([abs, p[1] / 1e5, p[2] / 1e5, p[3]]);
        total++;
      }
    }
  }
  // Größe begrenzen: bei sehr viel Verkehr gröber abtasten
  const MAX_POINTS = 60000;
  if (total / Math.max(1, step / 5) > MAX_POINTS) step = Math.min(60, Math.ceil((total * 5) / MAX_POINTS / 5) * 5);
  const out = [];
  for (const t of tracks.values()) {
    t.raw.sort((x, y) => x[0] - y[0]);
    const pts = [];
    let last = -Infinity;
    for (const p of t.raw) {
      if (p[0] - last < step) continue;
      last = p[0];
      pts.push([p[0] - fromS, +p[1].toFixed(5), +p[2].toFixed(5), p[3]]);
    }
    if (pts.length < 2) continue;
    out.push({ id: t.id, category: t.category, reg: t.reg, cn: t.cn, model: t.model, pts });
  }
  return {
    status: 200,
    body: {
      from: new Date(fromS * 1000).toISOString(),
      to: new Date(nowS * 1000).toISOString(),
      step,
      tracks: out,
      source: "Open Glider Network (ODbL)",
    },
  };
}
