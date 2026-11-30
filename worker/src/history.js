// Verlauf der letzten 24 Stunden für den Zeitraffer auf der Website.
//
// Ein Cron läuft jede Minute, liest ca. 50 s lang den OGN-APRS-Strom und speichert
// pro Flugzeug höchstens alle HISTORY_SAMPLE_S Sekunden eine Position in D1
// (eine Zeile pro Minute, bereits im Auslieferungsformat).
// Regeln der OGN: Privatsphäre wie beim Live-Endpunkt (Stealth/No-Track/DDB tracked=N
// fliegen raus, identified=N ohne Kennung, unbekannter DDB-Status = nicht speichern),
// nichts älter als 24 h wird gespeichert oder ausgeliefert.
//
// CPU-Budget (Free-Plan 10 ms): Der Cron wertet pro Absender nur jede n-te Zeile aus,
// /history liefert die gespeicherten Zeilen unverändert aneinandergehängt aus,
// das Zusammensetzen der Spuren macht der Browser.

import { connect } from "cloudflare:sockets";
import { parseBeacon } from "./parse.js";
import { STATS_SCHEMA, clubAircraft, flightStatements, purgeStatements } from "./stats.js";

export const DAY_S = 24 * 3600;
const MARGIN_S = 180; // Sicherheitsabstand zur 24-h-Grenze (Cache-Laufzeiten)
export const MAX_WINDOW_S = 4 * 3600;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS minutes (ts INTEGER PRIMARY KEY, air INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  ...STATS_SCHEMA,
];
const schemaReady = new WeakSet();

export async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady.add(db);
}

/** Ältestes erlaubtes Datum (Sekunden): alles davor wird gelöscht und nie ausgeliefert. */
export const oldestAllowedS = (nowMs = Date.now()) => Math.floor(nowMs / 1000) - DAY_S + MARGIN_S;

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/**
 * Liest den APRS-Strom sparsam: pro Absender wird höchstens alle sampleMs eine Zeile
 * vollständig ausgewertet, alle anderen Zeilen kosten nur ein indexOf und einen Map-Zugriff.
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
      let start = 0;
      let nl;
      while ((nl = buf.indexOf("\n", start)) >= 0) {
        const s = start;
        start = nl + 1;
        if (buf.charCodeAt(s) === 35) continue; // "#"
        const gt = buf.indexOf(">", s);
        if (gt < 0 || gt > nl || gt - s < 3) continue;
        const sender = buf.slice(s, gt);
        const now = Date.now();
        const last = lastParsed.get(sender);
        if (last !== undefined && now - last < sampleMs - 250) continue;
        const line = buf.slice(s, nl);
        if (line.indexOf(" id") < 0) continue;
        const b = parseBeacon(line.replace(/\r$/, ""), now);
        if (!b) continue;
        lastParsed.set(sender, now);
        out.push(b);
      }
      buf = buf.slice(start);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
    try { writer.releaseLock(); } catch {}
    try { await socket.close(); } catch {}
  }
  return out;
}

/** Löscht alles, was älter als erlaubt ist (Verlauf, Ereignisse, Zustände). Läuft bei jedem Cron zuerst und unabhängig. */
export async function purgeOld(db, nowMs = Date.now()) {
  const oldest = oldestAllowedS(nowMs);
  await db.batch([db.prepare("DELETE FROM minutes WHERE ts < ?").bind(oldest), ...purgeStatements(db, oldest)]);
}

/**
 * Cron-Lauf: alte Daten löschen, sammeln, filtern, als eine Zeile in D1 schreiben,
 * Starts/Landungen erkennen (stats.js) und alles in einem db.batch schreiben.
 * deps: { lookupDdb, anonId, categoryFromType, clean } aus worker.js
 */
export async function collectMinute(scheduledTimeMs, cfg, env, deps) {
  const db = env.DB;
  if (!db) return { skipped: "no DB binding" };
  await ensureSchema(db);
  await purgeOld(db);
  const readMs = +cfg.HISTORY_READ_MS;
  const sampleMs = +cfg.HISTORY_SAMPLE_S * 1000;
  const beacons = await readAprsSampled(cfg, readMs, sampleMs);

  // Pro Gerät die Meldungen sammeln, Stealth/No-Track verwerfen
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
  const elev = +cfg.ELEV_M;
  const aircraft = [];
  const tracks = [];
  let air = 0;
  const unknownIds = [];
  for (const [key, d] of byDev) {
    const b = d.beacon;
    const entry = b.ddbType ? ddb.get(`${b.ddbType}${b.address}`) : null;
    if (b.ddbType && !entry) {
      // DDB-Status unbekannt: nicht speichern, aber auch nicht als „verschwunden“ werten
      unknownIds.push(await deps.anonId(key, minuteS * 1000));
      continue;
    }
    if (entry && entry.tracked === "N") continue;
    const identified = entry && !entry.notFound && entry.identified !== "N";
    const type = b.aircraftType || (entry && entry.aircraft_type) || 0;
    const category = b.aircraftType ? b.category : deps.categoryFromType(type);
    if (category === "static") continue;
    d.fixes.sort((x, y) => x.ts - y.ts);
    const fixes = d.fixes
      .filter((f) => f.ts / 1000 - minuteS > -60 && f.ts / 1000 - minuteS < 120)
      .map((f) => [Math.round(f.ts / 1000) - minuteS, Math.round(f.lat * 1e5), Math.round(f.lon * 1e5), f.altM]);
    if (!fixes.length) continue;
    // „in der Luft“ für die Zeitraffer-Auswahl: nur Verkehr unter HISTORY_AIR_MAX_AGL (Verkehrsflugzeuge zählen nicht)
    const maxAgl = +cfg.HISTORY_AIR_MAX_AGL;
    if (d.fixes.some((f) => f.altM - elev < maxAgl && (f.altM - elev > 60 || (f.speedKmh ?? 0) > 40))) air++;
    const a = {
      i: await deps.anonId(key, minuteS * 1000),
      c: category,
      r: identified ? deps.clean(entry.registration) : null,
      n: identified ? deps.clean(entry.cn) : null,
      m: identified ? deps.clean(entry.aircraft_model) : null,
      p: fixes,
    };
    aircraft.push(a);
    // Für die Tagesbilanz: alle Positionen des Laufs mit Geschwindigkeit aus den Meldungen
    const fleet = clubAircraft(a.r);
    tracks.push({
      id: a.i, cat: category,
      reg: fleet ? fleet.reg : a.r, model: fleet ? fleet.model : a.m, club: !!fleet,
      fixes: d.fixes.map((f) => ({ ts: Math.round(f.ts / 1000), lat: f.lat, lon: f.lon, agl: f.altM - elev, speed: f.speedKmh, climb: f.climbMs })),
    });
  }

  // Fehler in der Tagesbilanz dürfen den Verlauf nicht verhindern
  let flights = { stmts: [], upserts: 0, events: 0 };
  try {
    flights = await flightStatements(db, tracks, cfg, Date.now(), { skipSweep: beacons.length === 0, extraSeen: unknownIds });
  } catch (err) {
    flights.error = String(err).slice(0, 200);
  }
  const stmts = flights.stmts;
  if (aircraft.length) {
    stmts.unshift(
      db.prepare("INSERT OR REPLACE INTO minutes (ts, air, data) VALUES (?, ?, ?)").bind(minuteS, air, JSON.stringify({ t0: minuteS, a: aircraft }))
    );
  }
  if (stmts.length) await db.batch(stmts);
  return { minute: minuteS, aircraft: aircraft.length, air, beacons: beacons.length, stateWrites: flights.upserts, events: flights.events, ...(flights.error ? { statsError: flights.error } : {}) };
}

/**
 * GET /history/index -> { now, oldest, minutes: [[ts, air], ...] }
 * Klein und billig: damit wählt die Website das Zeitfenster für den Zeitraffer.
 */
export async function historyIndexBody(env) {
  await ensureSchema(env.DB);
  const nowS = Math.floor(Date.now() / 1000);
  const oldest = oldestAllowedS();
  const { results } = await env.DB.prepare("SELECT ts, air FROM minutes WHERE ts >= ? ORDER BY ts").bind(oldest).all();
  const mins = (results || []).map((r) => "[" + r.ts + "," + r.air + "]").join(",");
  return `{"now":${nowS},"oldest":${oldest},"minutes":[${mins}],"source":"Open Glider Network (ODbL)"}`;
}

/** Fenster aus der Anfrage, auf erlaubte Grenzen beschnitten. */
export function historyWindow(url, nowMs = Date.now()) {
  const nowS = Math.floor(nowMs / 1000);
  const oldest = oldestAllowedS(nowMs);
  let to = Math.round(+url.searchParams.get("to") || nowS);
  let from = Math.round(+url.searchParams.get("from") || 0);
  if (!from) from = to - Math.min(MAX_WINDOW_S, Math.max(600, Math.round(+url.searchParams.get("minutes") || 240) * 60));
  to = Math.min(Math.max(to, oldest), nowS);
  from = Math.max(from, oldest, to - MAX_WINDOW_S);
  from = Math.floor(from / 60) * 60;
  return { from, to };
}

/**
 * GET /history?from=<s>&to=<s> (höchstens 4 h, nie älter als 24 h)
 * -> { from, to, rows: [{ t0, a: [{ i, c, r, n, m, p: [[dtS, latE5, lonE5, altM], ...] }] }], source }
 * Die gespeicherten Zeilen werden unverändert aneinandergehängt (kein JSON-Parsen im Worker).
 */
export async function historyBody(env, win) {
  await ensureSchema(env.DB);
  const { results } = await env.DB
    .prepare("SELECT data FROM minutes WHERE ts >= ? AND ts <= ? ORDER BY ts")
    .bind(win.from, win.to)
    .all();
  const rows = (results || []).map((r) => r.data).join(",");
  return `{"from":${win.from},"to":${win.to},"rows":[${rows}],"source":"Open Glider Network (ODbL)"}`;
}
