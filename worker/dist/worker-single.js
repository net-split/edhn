// EDHN Live-Verkehr, Cloudflare Worker (eine Datei, für den Dashboard-Editor). Erzeugt aus src/ mit esbuild.

// src/worker.js
import { connect as connect2 } from "cloudflare:sockets";

// src/parse.js
var POS_RE = /^([^>]+)>([^,:]+)(?:,[^:]*)?:[\/@](\d{2})(\d{2})(\d{2})h(\d{2})(\d{2}\.\d+)([NS])(.)(\d{3})(\d{2}\.\d+)([EW])(.)(?:(\d{3})\/(\d{3}))?\/A=(-?\d{5,6})(.*)$/;
var CATEGORIES = [
  "unknown",
  "glider",
  "towplane",
  "helicopter",
  "parachute",
  "dropplane",
  "hangglider",
  "paraglider",
  "powered",
  "jet",
  "ufo",
  "balloon",
  "airship",
  "uav",
  "unknown",
  "static"
];
var ADDR_TYPE_TO_DDB = { 0: null, 1: "I", 2: "F", 3: "O" };
function categoryName(type) {
  return CATEGORIES[type] ?? "unknown";
}
function parseBeacon(line, nowMs = Date.now()) {
  if (!line || line.startsWith("#")) return null;
  const m = POS_RE.exec(line.trim());
  if (!m) return null;
  const [, , , hh, mi, ss, latD, latM, ns, , lonD, lonM, ew, symbol, course, speed, alt, rest] = m;
  const comment = rest || "";
  const idm = /\bid([0-9A-Fa-f]{2})([0-9A-Fa-f]{6})\b/.exec(comment);
  if (!idm) return null;
  const flags = parseInt(idm[1], 16);
  const stealth = (flags & 128) !== 0;
  const noTrack = (flags & 64) !== 0;
  const aircraftType = flags >> 2 & 15;
  const addressType = flags & 3;
  const address = idm[2].toUpperCase();
  const w = /!W(\d)(\d)!/.exec(comment);
  const latMin = parseFloat(latM) + (w ? parseInt(w[1], 10) / 1e3 : 0);
  const lonMin = parseFloat(lonM) + (w ? parseInt(w[2], 10) / 1e3 : 0);
  let lat = parseInt(latD, 10) + latMin / 60;
  let lon = parseInt(lonD, 10) + lonMin / 60;
  if (ns === "S") lat = -lat;
  if (ew === "W") lon = -lon;
  const fpm = /([+-]\d+)fpm/.exec(comment);
  const rot = /([+-]\d+(?:\.\d+)?)rot/.exec(comment);
  const now = new Date(nowMs);
  let ts = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), +hh, +mi, +ss);
  if (ts - nowMs > 5 * 60 * 1e3) ts -= 24 * 3600 * 1e3;
  return {
    address,
    addressType,
    ddbType: ADDR_TYPE_TO_DDB[addressType] ?? null,
    stealth,
    noTrack,
    aircraftType,
    category: categoryName(aircraftType),
    lat: round(lat, 5),
    lon: round(lon, 5),
    altM: Math.round(parseInt(alt, 10) * 0.3048),
    trackDeg: course !== void 0 ? parseInt(course, 10) % 360 : null,
    speedKmh: speed !== void 0 ? Math.round(parseInt(speed, 10) * 1.852) : null,
    climbMs: fpm ? round(parseInt(fpm[1], 10) * 508e-5, 1) : null,
    turnRate: rot ? round(parseFloat(rot[1]), 1) : null,
    symbol,
    ts
  };
}
function round(v, d) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

// src/history.js
import { connect } from "cloudflare:sockets";

// src/stats.js
var SOURCE = "Open Glider Network (ODbL)";
var NEAR_M = 3e3;
var AIR_AGL = 60;
var AIR_KMH = 55;
var GND_AGL = 30;
var GND_KMH = 25;
var LOW_AGL = 150;
var LOST_S = 240;
var SWEEP_BACK_S = 1800;
var AIRBORNE_S = 180;
var AIRBORNE_MAX_AGL = 3e3;
var RECORD_EXCL_CATS = /* @__PURE__ */ new Set(["jet", "unknown"]);
var RECORD_EXCL_AGL = 6e3;
var KEEP_AIR_S = 90;
var KEEP_GROUND_S = 180;
var KEEP_HIGH_S = 600;
var MAX_STEP_M = 25;
var CLUB_FLEET = {
  "D-EIBK": "Piper PA-28-161 Warrior",
  "D-ELTX": "Tecnam P2008 JC MkII",
  "D-EOJT": "Cessna C150",
  "D-KSHN": "SF25C Turbo-Falke",
  "D-1621": "ASK 21",
  "D-8322": "DG 505",
  "D-2833": "LS-4",
  "D-9491": "ASW-17",
  "D-8847": "Club Astir 3b",
  "D-4196": "Astir CS",
  "F-HGBZ": "Pipistrel Velis Electro"
};
var normReg = (s) => s ? String(s).toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
var FLEET_BY_NORM = new Map(Object.entries(CLUB_FLEET).map(([reg, model]) => [normReg(reg), { reg, model }]));
function clubAircraft(reg) {
  return reg ? FLEET_BY_NORM.get(normReg(reg)) || null : null;
}
var BERLIN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});
function berlinParts(ms) {
  const p = {};
  for (const x of BERLIN.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p;
}
function berlinOffsetMs(ms) {
  const p = berlinParts(ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1e3) * 1e3;
}
function berlinDay(nowMs = Date.now()) {
  const p = berlinParts(nowMs);
  const midUtc = Date.UTC(+p.year, +p.month - 1, +p.day);
  const startMs = midUtc - berlinOffsetMs(midUtc - berlinOffsetMs(nowMs));
  return { day: `${p.year}-${p.month}-${p.day}`, startS: Math.floor(startMs / 1e3) };
}
var RAD = Math.PI / 180;
function distM(lat1, lon1, lat2, lon2) {
  const x = (lon2 - lon1) * RAD * Math.cos((lat1 + lat2) / 2 * RAD);
  const y = (lat2 - lat1) * RAD;
  return Math.sqrt(x * x + y * y) * 6371e3;
}
function classify(f) {
  const v = f.speed ?? 0;
  if (f.agl > AIR_AGL || v > AIR_KMH) return "air";
  if (f.agl < GND_AGL && v < GND_KMH) return "ground";
  return null;
}
var initialState = (f) => classify(f) || (f.agl > 50 || (f.speed ?? 0) > 40 ? "air" : "ground");
var climbing = (f, next) => f.climb != null && f.climb > 0.3 || next != null && next.agl - f.agl >= 3;
var recordEligible = (cat, agl) => !(RECORD_EXCL_CATS.has(cat) && agl > RECORD_EXCL_AGL);
function detectFlights({ nowS, dayStartS, center, tracks, prev, sweep = [] }) {
  const near = (lat, lon) => lat != null && distM(lat, lon, center.lat, center.lon) <= NEAR_M;
  const upserts = [];
  const events = [];
  const seen = /* @__PURE__ */ new Set();
  const ev = (row, ts, type, inferred, flightMin = null) => events.push({ ts, type, ac: row.id, reg: row.reg, model: row.model, cat: row.cat, club: row.club ? 1 : 0, inferred: inferred ? 1 : 0, flight_min: flightMin });
  const landing = (row, ts, inferred) => {
    const min = row.takeoff_ts != null && ts >= row.takeoff_ts ? Math.round((ts - row.takeoff_ts) / 60) : null;
    ev(row, ts, "landing", inferred, min);
  };
  for (const t of tracks) {
    const fixes = t.fixes.slice().sort((a, b) => a.ts - b.ts);
    if (!fixes.length) continue;
    seen.add(t.id);
    const old = prev.get(t.id) || null;
    if (!old && fixes.every((f) => !recordEligible(t.cat, f.agl))) continue;
    const row = old ? { ...old, reg: t.reg, model: t.model, cat: t.cat, club: t.club ? 1 : 0 } : { id: t.id, ts: null, state: null, lat: null, lon: null, agl: null, takeoff_ts: null, reg: t.reg, model: t.model, cat: t.cat, club: t.club ? 1 : 0, max_agl: null, max_ts: null };
    if (row.max_ts != null && row.max_ts < dayStartS) {
      row.max_agl = null;
      row.max_ts = null;
    }
    let fresh = !old || fixes[0].ts - old.ts > LOST_S + keepInterval(old, near(old.lat, old.lon));
    for (let i = 0; i < fixes.length; i++) {
      const f = fixes[i];
      const isNear = near(f.lat, f.lon);
      const cls = classify(f);
      if (row.state === null) {
        row.state = initialState(f);
        if (row.state === "air" && isNear && f.agl < LOW_AGL && climbing(f, fixes[i + 1])) {
          row.takeoff_ts = f.ts;
          ev(row, f.ts, "takeoff", true);
        }
      } else if (fresh && cls && cls !== row.state) {
        if (cls === "air") {
          row.takeoff_ts = null;
          if (isNear && f.agl < LOW_AGL && climbing(f, fixes[i + 1])) {
            row.takeoff_ts = f.ts;
            ev(row, f.ts, "takeoff", true);
          }
        } else {
          if (isNear) landing(row, f.ts, true);
          row.takeoff_ts = null;
        }
        row.state = cls;
      } else if (cls && cls !== row.state) {
        if (cls === "air") {
          row.takeoff_ts = f.ts;
          if (isNear) ev(row, f.ts, "takeoff", false);
        } else {
          if (isNear) landing(row, f.ts, false);
          row.takeoff_ts = null;
        }
        row.state = cls;
      }
      fresh = false;
      if (row.state === "air" && f.ts >= dayStartS && recordEligible(t.cat, f.agl) && (row.max_agl == null || f.agl > row.max_agl)) {
        row.max_agl = Math.round(f.agl);
        row.max_ts = f.ts;
      }
    }
    const last = fixes[fixes.length - 1];
    row.ts = last.ts;
    row.lat = Math.round(last.lat * 1e5) / 1e5;
    row.lon = Math.round(last.lon * 1e5) / 1e5;
    row.agl = Math.round(last.agl);
    if (needsWrite(old, row, near(row.lat, row.lon), dayStartS)) upserts.push(row);
  }
  for (const s of sweep) {
    if (seen.has(s.id) || s.state !== "air") continue;
    if (nowS - s.ts <= LOST_S || s.agl == null || s.agl >= LOW_AGL || !near(s.lat, s.lon)) continue;
    const row = { ...s };
    landing(row, s.ts, true);
    row.state = "ground";
    row.takeoff_ts = null;
    upserts.push(row);
  }
  return { upserts, events };
}
function keepInterval(old, isNear) {
  if (!old) return 0;
  if (old.agl != null && old.agl >= AIRBORNE_MAX_AGL) return KEEP_HIGH_S;
  if (old.state === "air") return isNear ? 0 : KEEP_AIR_S;
  if (old.agl != null && old.agl >= GND_AGL) return 0;
  return KEEP_GROUND_S;
}
function needsWrite(old, row, isNear, dayStartS) {
  if (!old) return true;
  if (row.state !== old.state || row.takeoff_ts !== old.takeoff_ts) return true;
  if (row.reg !== old.reg || row.model !== old.model || row.cat !== old.cat || row.club !== old.club) return true;
  if (row.max_ts !== old.max_ts) {
    if (old.max_ts == null || old.max_ts < dayStartS || row.max_agl == null) return true;
    if (row.max_agl - old.max_agl >= MAX_STEP_M) return true;
  }
  const dt = row.ts - old.ts;
  if (dt <= 0) return false;
  const low = row.agl < AIRBORNE_MAX_AGL || old.agl < AIRBORNE_MAX_AGL;
  if (!low) return dt >= KEEP_HIGH_S;
  if (row.state === "air" && isNear) return true;
  return dt >= (row.state === "air" ? KEEP_AIR_S : KEEP_GROUND_S);
}
var STATS_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ac_state (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, state TEXT NOT NULL, lat REAL, lon REAL, agl INTEGER, takeoff_ts INTEGER, reg TEXT, model TEXT, cat TEXT, club INTEGER NOT NULL DEFAULT 0, max_agl INTEGER, max_ts INTEGER) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS ac_state_ts ON ac_state (ts)",
  "CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, type TEXT NOT NULL, ac TEXT, reg TEXT, model TEXT, cat TEXT, club INTEGER NOT NULL DEFAULT 0, inferred INTEGER NOT NULL DEFAULT 0, flight_min INTEGER)",
  "CREATE INDEX IF NOT EXISTS events_ts ON events (ts)",
  "CREATE UNIQUE INDEX IF NOT EXISTS events_once ON events (ac, type, ts)"
];
var COLS = "id, ts, state, lat, lon, agl, takeoff_ts, reg, model, cat, club, max_agl, max_ts";
var LOAD_SQL = `SELECT ${COLS} FROM ac_state WHERE id IN (SELECT value FROM json_each(?)) UNION ALL SELECT ${COLS} FROM ac_state WHERE ts >= ? AND ts < ? AND state = 'air' AND agl < ${LOW_AGL}`;
var UPSERT_SQL = `INSERT INTO ac_state (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ts = excluded.ts, state = excluded.state, lat = excluded.lat, lon = excluded.lon, agl = excluded.agl, takeoff_ts = excluded.takeoff_ts, reg = excluded.reg, model = excluded.model, cat = excluded.cat, club = excluded.club, max_agl = excluded.max_agl, max_ts = excluded.max_ts`;
var EVENT_SQL = "INSERT OR IGNORE INTO events (ts, type, ac, reg, model, cat, club, inferred, flight_min) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";
var purgeStatements = (db, oldestS) => [
  db.prepare("DELETE FROM events WHERE ts < ?").bind(oldestS),
  db.prepare("DELETE FROM ac_state WHERE ts < ?").bind(oldestS)
];
async function flightStatements(db, tracks, cfg, nowMs = Date.now(), opts = {}) {
  const nowS = Math.floor(nowMs / 1e3);
  const { results } = await db.prepare(LOAD_SQL).bind(JSON.stringify(tracks.map((t) => t.id)), nowS - SWEEP_BACK_S, nowS - LOST_S).all();
  const ids = new Set(tracks.map((t) => t.id));
  const prev = /* @__PURE__ */ new Map();
  const sweep = [];
  const extra = new Set(opts.extraSeen || []);
  for (const r of results || []) {
    if (ids.has(r.id)) prev.set(r.id, r);
    else if (!opts.skipSweep && !extra.has(r.id)) sweep.push(r);
  }
  const { upserts, events } = detectFlights({
    nowS,
    dayStartS: berlinDay(nowMs).startS,
    center: { lat: +cfg.CENTER_LAT, lon: +cfg.CENTER_LON },
    tracks,
    prev,
    sweep
  });
  const stmts = [];
  for (const r of upserts) {
    stmts.push(db.prepare(UPSERT_SQL).bind(r.id, r.ts, r.state, r.lat, r.lon, r.agl, r.takeoff_ts, r.reg, r.model, r.cat, r.club, r.max_agl, r.max_ts));
  }
  for (const e of events) {
    stmts.push(db.prepare(EVENT_SQL).bind(e.ts, e.type, e.ac, e.reg, e.model, e.cat, e.club, e.inferred, e.flight_min));
  }
  return { stmts, upserts: upserts.length, events: events.length };
}
async function statsBody(db, oldestS, nowMs = Date.now()) {
  const nowS = Math.floor(nowMs / 1e3);
  const { day, startS } = berlinDay(nowMs);
  const from = Math.max(startS, oldestS);
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const res = await db.batch([
    q("SELECT ts, type, reg, model, cat, club, inferred FROM events WHERE ts >= ? ORDER BY ts DESC, id DESC LIMIT 20", from),
    q("SELECT COALESCE(SUM(type = 'takeoff'), 0) AS takeoffs, COALESCE(SUM(type = 'landing'), 0) AS landings FROM events WHERE ts >= ?", from),
    q(`SELECT COUNT(*) AS n FROM ac_state WHERE ts >= ? AND state = 'air' AND agl < ${AIRBORNE_MAX_AGL}`, Math.max(nowS - AIRBORNE_S, from)),
    q("SELECT reg, state, agl, MAX(ts) AS ts FROM ac_state WHERE ts >= ? AND club = 1 GROUP BY reg", from),
    q("SELECT reg, SUM(type = 'takeoff') AS t, SUM(type = 'landing') AS l FROM events WHERE ts >= ? AND club = 1 GROUP BY reg", from),
    q("SELECT max_agl, max_ts, reg, model FROM ac_state WHERE max_ts >= ? AND max_agl IS NOT NULL ORDER BY max_agl DESC, max_ts LIMIT 1", from),
    q("SELECT flight_min, reg, model, cat, ts FROM events WHERE ts >= ? AND type = 'landing' AND flight_min > 0 ORDER BY flight_min DESC, ts DESC LIMIT 1", from),
    q("SELECT MAX(ts) AS ts FROM minutes WHERE ts >= ?", from)
  ]);
  const rows = (i) => res[i] && res[i].results || [];
  const [counts] = rows(1);
  const flights = new Map(rows(4).map((r) => [r.reg, Math.max(r.t || 0, r.l || 0)]));
  const club = rows(3).map((r) => {
    const fleet = clubAircraft(r.reg);
    if (!fleet) return null;
    const airborne = r.state === "air" && nowS - r.ts <= AIRBORNE_S;
    return { reg: fleet.reg, model: fleet.model, airborne, aglM: airborne ? Math.max(0, r.agl) : 0, lastSeen: r.ts, flightsToday: flights.get(r.reg) || 0 };
  }).filter(Boolean).sort((a, b) => b.airborne - a.airborne || b.lastSeen - a.lastSeen);
  const [mx] = rows(5);
  const [lf] = rows(6);
  const [upd] = rows(7);
  const body = {
    day,
    updated: upd && upd.ts || Math.floor(nowS / 60) * 60,
    takeoffs: counts && counts.takeoffs || 0,
    landings: counts && counts.landings || 0,
    airborne: (rows(2)[0] || {}).n || 0,
    events: rows(0).map((e) => ({ t: e.ts, type: e.type, reg: e.reg ?? null, model: e.model ?? null, category: e.cat || "unknown", club: !!e.club, inferred: !!e.inferred })),
    club,
    records: {
      maxAgl: mx ? { aglM: mx.max_agl, reg: mx.reg ?? null, model: mx.model ?? null, t: mx.max_ts } : null,
      longestFlight: lf ? { minutes: lf.flight_min, reg: lf.reg ?? null, model: lf.model ?? null, category: lf.cat || "unknown", t: lf.ts } : null
    },
    source: SOURCE
  };
  return JSON.stringify(body);
}

// src/history.js
var DAY_S = 24 * 3600;
var MARGIN_S = 180;
var MAX_WINDOW_S = 4 * 3600;
var SCHEMA = [
  "CREATE TABLE IF NOT EXISTS minutes (ts INTEGER PRIMARY KEY, air INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  ...STATS_SCHEMA
];
var schemaReady = /* @__PURE__ */ new WeakSet();
async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady.add(db);
}
var oldestAllowedS = (nowMs = Date.now()) => Math.floor(nowMs / 1e3) - DAY_S + MARGIN_S;
var sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
async function readAprsSampled(cfg, readMs, sampleMs) {
  const socket = connect({ hostname: cfg.APRS_HOST, port: +cfg.APRS_PORT });
  const writer = socket.writable.getWriter();
  const call = "EDHNH" + Math.floor(Math.random() * 9e3 + 1e3);
  const filter = `r/${cfg.CENTER_LAT}/${cfg.CENTER_LON}/${cfg.RADIUS_KM}`;
  await writer.write(new TextEncoder().encode(`user ${call} pass -1 vers edhn-live 1.1 filter ${filter}\r
`));
  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + readMs;
  const lastParsed = /* @__PURE__ */ new Map();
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
        if (buf.charCodeAt(s) === 35) continue;
        const gt = buf.indexOf(">", s);
        if (gt < 0 || gt > nl || gt - s < 3) continue;
        const sender = buf.slice(s, gt);
        const now = Date.now();
        const last = lastParsed.get(sender);
        if (last !== void 0 && now - last < sampleMs - 250) continue;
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
    try {
      reader.releaseLock();
    } catch {
    }
    try {
      writer.releaseLock();
    } catch {
    }
    try {
      await socket.close();
    } catch {
    }
  }
  return out;
}
async function purgeOld(db, nowMs = Date.now()) {
  const oldest = oldestAllowedS(nowMs);
  await db.batch([db.prepare("DELETE FROM minutes WHERE ts < ?").bind(oldest), ...purgeStatements(db, oldest)]);
}
async function collectMinute(scheduledTimeMs, cfg, env, deps) {
  const db = env.DB;
  if (!db) return { skipped: "no DB binding" };
  await ensureSchema(db);
  await purgeOld(db);
  const readMs = +cfg.HISTORY_READ_MS;
  const sampleMs = +cfg.HISTORY_SAMPLE_S * 1e3;
  const beacons = await readAprsSampled(cfg, readMs, sampleMs);
  const byDev = /* @__PURE__ */ new Map();
  for (const b of beacons) {
    if (b.stealth || b.noTrack) continue;
    const k = `${b.addressType}:${b.address}`;
    let d = byDev.get(k);
    if (!d) byDev.set(k, d = { beacon: b, fixes: [] });
    const last = d.fixes[d.fixes.length - 1];
    if (last && b.ts - last.ts < sampleMs - 500) continue;
    d.fixes.push(b);
    if (b.ts >= d.beacon.ts) d.beacon = b;
  }
  const ddb = await deps.lookupDdb([...byDev.values()].map((d) => d.beacon), caches.default);
  const minuteS = Math.floor(scheduledTimeMs / 6e4) * 60;
  const elev = +cfg.ELEV_M;
  const aircraft = [];
  const tracks = [];
  let air = 0;
  const unknownIds = [];
  for (const [key, d] of byDev) {
    const b = d.beacon;
    const entry = b.ddbType ? ddb.get(`${b.ddbType}${b.address}`) : null;
    if (b.ddbType && !entry) {
      unknownIds.push(await deps.anonId(key, minuteS * 1e3));
      continue;
    }
    if (entry && entry.tracked === "N") continue;
    const identified = entry && !entry.notFound && entry.identified !== "N";
    const type = b.aircraftType || entry && entry.aircraft_type || 0;
    const category = b.aircraftType ? b.category : deps.categoryFromType(type);
    if (category === "static") continue;
    d.fixes.sort((x, y) => x.ts - y.ts);
    const fixes = d.fixes.filter((f) => f.ts / 1e3 - minuteS > -60 && f.ts / 1e3 - minuteS < 120).map((f) => [Math.round(f.ts / 1e3) - minuteS, Math.round(f.lat * 1e5), Math.round(f.lon * 1e5), f.altM]);
    if (!fixes.length) continue;
    const maxAgl = +cfg.HISTORY_AIR_MAX_AGL;
    if (d.fixes.some((f) => f.altM - elev < maxAgl && (f.altM - elev > 60 || (f.speedKmh ?? 0) > 40))) air++;
    const a = {
      i: await deps.anonId(key, minuteS * 1e3),
      c: category,
      r: identified ? deps.clean(entry.registration) : null,
      n: identified ? deps.clean(entry.cn) : null,
      m: identified ? deps.clean(entry.aircraft_model) : null,
      p: fixes
    };
    aircraft.push(a);
    const fleet = clubAircraft(a.r);
    tracks.push({
      id: a.i,
      cat: category,
      reg: fleet ? fleet.reg : a.r,
      model: fleet ? fleet.model : a.m,
      club: !!fleet,
      fixes: d.fixes.map((f) => ({ ts: Math.round(f.ts / 1e3), lat: f.lat, lon: f.lon, agl: f.altM - elev, speed: f.speedKmh, climb: f.climbMs }))
    });
  }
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
  return { minute: minuteS, aircraft: aircraft.length, air, beacons: beacons.length, stateWrites: flights.upserts, events: flights.events, ...flights.error ? { statsError: flights.error } : {} };
}
async function historyIndexBody(env) {
  await ensureSchema(env.DB);
  const nowS = Math.floor(Date.now() / 1e3);
  const oldest = oldestAllowedS();
  const { results } = await env.DB.prepare("SELECT ts, air FROM minutes WHERE ts >= ? ORDER BY ts").bind(oldest).all();
  const mins = (results || []).map((r) => "[" + r.ts + "," + r.air + "]").join(",");
  return `{"now":${nowS},"oldest":${oldest},"minutes":[${mins}],"source":"Open Glider Network (ODbL)"}`;
}
function historyWindow(url, nowMs = Date.now()) {
  const nowS = Math.floor(nowMs / 1e3);
  const oldest = oldestAllowedS(nowMs);
  let to = Math.round(+url.searchParams.get("to") || nowS);
  let from = Math.round(+url.searchParams.get("from") || 0);
  if (!from) from = to - Math.min(MAX_WINDOW_S, Math.max(600, Math.round(+url.searchParams.get("minutes") || 240) * 60));
  to = Math.min(Math.max(to, oldest), nowS);
  from = Math.max(from, oldest, to - MAX_WINDOW_S);
  from = Math.floor(from / 60) * 60;
  return { from, to };
}
async function historyBody(env, win) {
  await ensureSchema(env.DB);
  const { results } = await env.DB.prepare("SELECT data FROM minutes WHERE ts >= ? AND ts <= ? ORDER BY ts").bind(win.from, win.to).all();
  const rows = (results || []).map((r) => r.data).join(",");
  return `{"from":${win.from},"to":${win.to},"rows":[${rows}],"source":"Open Glider Network (ODbL)"}`;
}

// src/weather.js
var OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
var WEATHER_SOURCE = "Open-Meteo.com (CC BY 4.0)";
function weatherUrl(cfg) {
  const q = new URLSearchParams({
    latitude: cfg.CENTER_LAT,
    longitude: cfg.CENTER_LON,
    current: "temperature_2m,dew_point_2m,cloud_cover,cloud_cover_low,wind_speed_10m,wind_direction_10m,is_day",
    wind_speed_unit: "ms",
    timezone: "UTC"
  });
  return `${OPEN_METEO}?${q}`;
}
function toWeather(om) {
  const c = om && om.current || {};
  const t = num(c.temperature_2m);
  const td = num(c.dew_point_2m);
  const base = t != null && td != null ? Math.max(0, Math.round(125 * (t - td) / 10) * 10) : null;
  return {
    cloudLowPct: num(c.cloud_cover_low),
    cloudPct: num(c.cloud_cover),
    cloudBaseM: base,
    windDirDeg: num(c.wind_direction_10m),
    windMs: num(c.wind_speed_10m),
    isDay: c.is_day == null ? null : c.is_day === 1,
    time: c.time ? c.time + "Z" : null,
    source: WEATHER_SOURCE
  };
}
function num(v) {
  return typeof v === "number" && isFinite(v) ? v : null;
}
async function getWeather(cfg) {
  const cache = caches.default;
  const key = new Request("https://weather-cache.edhn.invalid/current");
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const res = await fetch(weatherUrl(cfg), { cf: { cacheTtl: 900 } });
  if (!res.ok) throw new Error("Open-Meteo HTTP " + res.status);
  const w = toWeather(await res.json());
  await cache.put(key, new Response(JSON.stringify(w), { headers: { "cache-control": "max-age=900" } }));
  return w;
}

// src/worker.js
var DEFAULTS = {
  CENTER_LAT: "54.0787",
  CENTER_LON: "9.9405",
  ELEV_M: "22",
  RADIUS_KM: "40",
  READ_MS: "4500",
  FRESH_S: "10",
  STALE_S: "90",
  MAX_AGE_S: "120",
  APRS_HOST: "aprs.glidernet.org",
  APRS_PORT: "14580",
  ALLOWED_ORIGINS: "https://edhn.de,https://www.edhn.de,*.framer.app,*.framer.website,*.framercanvas.com,*.framer.com",
  ID_SALT: "edhn-live",
  HISTORY_READ_MS: "50000",
  HISTORY_SAMPLE_S: "5",
  HISTORY_AIR_MAX_AGL: "3000"
};
var SOURCE2 = "Open Glider Network (ODbL)";
var DDB_URL = "https://ddb.glidernet.org/download/?j=1&t=1&device_id=";
var DDB_TTL_S = 6 * 3600;
var worker_default = {
  async fetch(request, env, ctx) {
    const cfg = { ...DEFAULTS, ...env };
    const url = new URL(request.url);
    const cors = corsHeaders(request, cfg);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: cors });
    if (url.pathname === "/traffic") {
      try {
        const snapshot = await getSnapshot(url, cfg, ctx, env);
        return json(present(snapshot, cfg), cors);
      } catch (err) {
        return json({ error: "OGN gerade nicht erreichbar", detail: String(err).slice(0, 200), aircraft: [], source: SOURCE2 }, cors, 503);
      }
    }
    if (url.pathname === "/history" || url.pathname === "/history/index") {
      if (!env.DB) return json({ error: "Kein Verlauf konfiguriert", rows: [] }, cors, 404);
      try {
        const isIndex = url.pathname === "/history/index";
        const win = isIndex ? null : historyWindow(url);
        const minute = Math.floor(Date.now() / 6e4);
        const key = new Request(`https://history-cache.edhn.invalid/${isIndex ? "index" : win.from + "-" + win.to}/${minute}`);
        const cache = caches.default;
        const hit = await cache.match(key);
        const body = hit ? await hit.text() : isIndex ? await historyIndexBody(env) : await historyBody(env, win);
        if (!hit) ctx.waitUntil(cache.put(key, new Response(body, { headers: { "cache-control": "max-age=60" } })));
        return new Response(body, { headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=30" } });
      } catch (err) {
        return json({ error: "Verlauf gerade nicht verf\xFCgbar", detail: String(err).slice(0, 200), rows: [] }, cors, 503);
      }
    }
    if (url.pathname === "/stats") {
      if (!env.DB) return json({ error: "Keine Tagesbilanz konfiguriert", source: SOURCE2 }, cors, 404);
      try {
        const minute = Math.floor(Date.now() / 6e4);
        const key = new Request(`https://stats-cache.edhn.invalid/${minute}`);
        const cache = caches.default;
        const hit = await cache.match(key);
        let body;
        if (hit) body = await hit.text();
        else {
          await ensureSchema(env.DB);
          body = await statsBody(env.DB, oldestAllowedS());
          ctx.waitUntil(cache.put(key, new Response(body, { headers: { "cache-control": "max-age=60" } })));
        }
        return new Response(body, { headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=30" } });
      } catch (err) {
        return json({ error: "Tagesbilanz gerade nicht verf\xFCgbar", detail: String(err).slice(0, 200), source: SOURCE2 }, cors, 503);
      }
    }
    if (url.pathname === "/weather") {
      try {
        return json(await getWeather(cfg), cors, 200, 600);
      } catch (err) {
        return json({ error: "Wetter gerade nicht verf\xFCgbar", source: WEATHER_SOURCE }, cors, 503);
      }
    }
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response("EDHN Live-Verkehr. Daten: Open Glider Network (ODbL). Endpunkte: /traffic, /history, /stats, /weather", { headers: { ...cors, "content-type": "text/plain; charset=utf-8" } });
    }
    return new Response("Not found", { status: 404, headers: cors });
  },
  // Jede Minute: Verlauf für den Zeitraffer sammeln (nur mit D1-Bindung DB)
  async scheduled(event, env, ctx) {
    const cfg = { ...DEFAULTS, ...env };
    ctx.waitUntil(
      loadIdKey(env, cfg).then(() => collectMinute(event.scheduledTime || Date.now(), cfg, env, { lookupDdb, anonId, categoryFromType, clean })).then((r) => console.log("history", JSON.stringify(r))).catch((err) => console.log("history failed", String(err)))
    );
  }
};
async function getSnapshot(url, cfg, ctx, env) {
  const cache = caches.default;
  const key = new Request(new URL("/__snapshot", url).toString());
  const hit = await cache.match(key);
  const prev = hit ? await hit.json() : null;
  const ageS = prev ? (Date.now() - prev.builtAt) / 1e3 : Infinity;
  if (prev && ageS < +cfg.FRESH_S) return prev;
  if (prev && ageS < +cfg.STALE_S) {
    ctx.waitUntil(refresh(prev, cfg, cache, key, env).catch(() => {
    }));
    return prev;
  }
  return refresh(prev, cfg, cache, key, env);
}
async function refresh(prev, cfg, cache, key, env) {
  const now = Date.now();
  await loadIdKey(env, cfg);
  const beacons = await readAprs(cfg);
  const latest = /* @__PURE__ */ new Map();
  for (const b of beacons) {
    if (b.stealth || b.noTrack) continue;
    const k = `${b.addressType}:${b.address}`;
    const old = latest.get(k);
    if (!old || b.ts >= old.ts) latest.set(k, b);
  }
  const ddb = await lookupDdb([...latest.values()], cache);
  const fresh = [];
  for (const b of latest.values()) {
    const entry = b.ddbType ? ddb.get(`${b.ddbType}${b.address}`) : null;
    if (b.ddbType && !entry) continue;
    if (entry && entry.tracked === "N") continue;
    const identified = entry && !entry.notFound && entry.identified !== "N";
    const type = b.aircraftType || entry && entry.aircraft_type || 0;
    fresh.push({
      id: await anonId(`${b.addressType}:${b.address}`, b.ts),
      category: b.aircraftType ? b.category : categoryFromType(type),
      lat: b.lat,
      lon: b.lon,
      altM: b.altM,
      aglM: b.altM - +cfg.ELEV_M,
      trackDeg: b.trackDeg,
      speedKmh: b.speedKmh,
      climbMs: b.climbMs,
      turnRate: b.turnRate,
      reg: identified ? clean(entry.registration) : null,
      cn: identified ? clean(entry.cn) : null,
      model: identified ? clean(entry.aircraft_model) : null,
      ts: b.ts
    });
  }
  const byId = new Map(fresh.map((a) => [a.id, a]));
  if (prev) {
    for (const a of prev.aircraft) {
      if (!byId.has(a.id) && now - a.ts < +cfg.MAX_AGE_S * 1e3) byId.set(a.id, a);
    }
  }
  const snapshot = { builtAt: now, aircraft: [...byId.values()] };
  await cache.put(key, new Response(JSON.stringify(snapshot), { headers: { "cache-control": "max-age=300" } }));
  return snapshot;
}
function present(snapshot, cfg) {
  const now = Date.now();
  const aircraft = snapshot.aircraft.map(({ ts, ...a }) => ({ ...a, ageS: Math.max(0, Math.round((now - ts) / 1e3)) })).filter((a) => a.ageS <= +cfg.MAX_AGE_S).sort((a, b) => b.aglM - a.aglM);
  return {
    updated: new Date(snapshot.builtAt).toISOString(),
    center: { lat: +cfg.CENTER_LAT, lon: +cfg.CENTER_LON, elevM: +cfg.ELEV_M, radiusKm: +cfg.RADIUS_KM },
    aircraft,
    source: SOURCE2
  };
}
async function readAprs(cfg) {
  const socket = connect2({ hostname: cfg.APRS_HOST, port: +cfg.APRS_PORT });
  const writer = socket.writable.getWriter();
  const call = "EDHNW" + Math.floor(Math.random() * 9e3 + 1e3);
  const filter = `r/${cfg.CENTER_LAT}/${cfg.CENTER_LON}/${cfg.RADIUS_KM}`;
  await writer.write(new TextEncoder().encode(`user ${call} pass -1 vers edhn-live 1.0 filter ${filter}\r
`));
  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + +cfg.READ_MS;
  const now = Date.now();
  const out = [];
  let buf = "";
  try {
    while (Date.now() < deadline) {
      const left = deadline - Date.now();
      const r = await Promise.race([reader.read(), sleep2(left).then(() => ({ timeout: true }))]);
      if (r.timeout || r.done) break;
      buf += decoder.decode(r.value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        const b = parseBeacon(line, now);
        if (b) out.push(b);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
    }
    try {
      writer.releaseLock();
    } catch {
    }
    try {
      await socket.close();
    } catch {
    }
  }
  return out;
}
var DDB_INDEX = () => new Request("https://ddb-cache.edhn.invalid/index-v2");
var DDB_FOUND_TTL_MS = DDB_TTL_S * 1e3;
var DDB_NOTFOUND_TTL_MS = 3600 * 1e3;
var DDB_MAX_CHUNKS = 3;
async function lookupDdb(beacons, cache) {
  const now = Date.now();
  let index = {};
  try {
    const hit = await cache.match(DDB_INDEX());
    if (hit) index = await hit.json() || {};
  } catch {
    index = {};
  }
  const result = /* @__PURE__ */ new Map();
  const missing = /* @__PURE__ */ new Map();
  for (const b of beacons) {
    if (!b.ddbType) continue;
    const k = `${b.ddbType}${b.address}`;
    const rec = index[k];
    const ttl = rec && rec.e ? DDB_FOUND_TTL_MS : DDB_NOTFOUND_TTL_MS;
    if (rec && now - rec.t < ttl) result.set(k, rec.e || { notFound: true });
    else missing.set(b.address, b);
  }
  let changed = false;
  const ids = [...missing.keys()];
  for (let i = 0; i < ids.length && i / 50 < DDB_MAX_CHUNKS; i += 50) {
    const chunk = ids.slice(i, i + 50);
    let devices;
    try {
      const res = await fetch(DDB_URL + chunk.join(","), { cf: { cacheTtl: 600 } });
      if (!res.ok) continue;
      const data = await res.json();
      if (!data || !Array.isArray(data.devices)) continue;
      devices = data.devices;
    } catch {
      continue;
    }
    const found = new Map(devices.map((d) => [`${d.device_type}${String(d.device_id).toUpperCase()}`, d]));
    const byAddr = /* @__PURE__ */ new Map();
    for (const d of devices) {
      const id = String(d.device_id).toUpperCase();
      if (!byAddr.has(id)) byAddr.set(id, d);
    }
    for (const addr of chunk) {
      const b = missing.get(addr);
      const k = `${b.ddbType}${b.address}`;
      const d = found.get(k) || byAddr.get(String(b.address).toUpperCase());
      const e = d ? { tracked: d.tracked, identified: d.identified, registration: d.registration, cn: d.cn, aircraft_model: d.aircraft_model, aircraft_type: d.aircraft_type } : null;
      index[k] = { e, t: now };
      result.set(k, e || { notFound: true });
      changed = true;
    }
  }
  if (changed) {
    for (const k of Object.keys(index)) if (now - index[k].t > DDB_FOUND_TTL_MS) delete index[k];
    await cache.put(DDB_INDEX(), new Response(JSON.stringify(index), { headers: { "cache-control": `max-age=${DDB_TTL_S}` } }));
  }
  return result;
}
var CATS = ["unknown", "glider", "towplane", "helicopter", "parachute", "dropplane", "hangglider", "paraglider", "powered", "jet", "ufo", "balloon", "airship", "uav", "unknown", "static"];
var categoryFromType = (t) => CATS[t] ?? "unknown";
var clean = (s) => s && String(s).trim() ? String(s).trim() : null;
var sleep2 = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
var idKey = null;
var idKeySource = "";
async function loadIdKey(env, cfg) {
  if (idKey) return;
  let secret = env && env.ID_SECRET ? String(env.ID_SECRET) : "";
  if (!secret && env && env.DB) {
    try {
      await ensureSchema(env.DB);
      const fresh = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('id_secret', ?)").bind(fresh).run();
      const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'id_secret'").all();
      secret = row.results && row.results[0] ? row.results[0].value : "";
      idKeySource = "d1";
    } catch {
      secret = "";
    }
  }
  if (!secret) {
    secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    idKeySource = "isolate";
  }
  idKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret + ":" + (cfg.ID_SALT || "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function anonId(raw, tsMs = Date.now()) {
  if (!idKey) idKey = await crypto.subtle.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const day = new Date(tsMs).toISOString().slice(0, 10);
  const sig = await crypto.subtle.sign("HMAC", idKey, new TextEncoder().encode(day + "|" + raw));
  return [...new Uint8Array(sig).slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function corsHeaders(request, cfg) {
  const origin = request.headers.get("Origin") || "";
  const allowed = cfg.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.some((a) => {
    if (a === "*") return true;
    if (a.startsWith("*.")) {
      try {
        return new URL(origin).hostname.endsWith(a.slice(1));
      } catch {
        return false;
      }
    }
    return a === origin;
  });
  const h = { "Vary": "Origin", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
  if (ok) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
function json(body, cors, status = 200, maxAge = 5) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${maxAge}` }
  });
}
export {
  worker_default as default
};
