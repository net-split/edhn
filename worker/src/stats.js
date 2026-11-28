// Tagesbilanz für die Startseite: Starts und Landungen am Platz, Vereinsflugzeuge, Tagesrekorde.
//
// Der minütliche Cron (history.js) übergibt pro anonymer ID die Positionen des Laufs.
// detectFlights() ist eine reine Funktion: sie vergleicht mit dem gespeicherten Zustand
// (Tabelle ac_state) und liefert Ereignisse (Tabelle events) und die zu schreibenden Zeilen.
//
// Regeln:
//  - Nahbereich: höchstens 3 km vom Platzmittelpunkt.
//  - In der Luft: AGL > 60 m oder > 55 km/h. Am Boden: AGL < 30 m und < 25 km/h.
//    Dazwischen bleibt der vorige Zustand (Hysterese).
//  - Boden -> Luft im Nahbereich = Start, Luft -> Boden im Nahbereich = Landung.
//    Außenlandungen zählen nicht.
//  - Erstmals (oder nach einer Lücke > 4 min) gesehen, schon in der Luft, im Nahbereich,
//    unter 150 m AGL und steigend = Start (inferred).
//  - In der Luft, seit > 4 min nicht gesehen, letzte Position im Nahbereich unter 150 m AGL
//    = Landung zur Zeit der letzten Position (inferred).
//  - Tageshöchstwert AGL pro Flugzeug, ohne Kategorie jet/unknown über 6.000 m.
//
// Schreibbudget (D1 Free: 100.000 geschriebene Zeilen pro Tag): eine Zeile wird nur
// geschrieben, wenn sich etwas Wesentliches geändert hat (siehe needsWrite).
// CPU-Budget (Free: 10 ms): ein SELECT zum Laden, ein db.batch zum Schreiben, die
// Auswertung für /stats per SQL-Aggregation.

const SOURCE = "Open Glider Network (ODbL)";

export const NEAR_M = 3000;
export const AIR_AGL = 60;
export const AIR_KMH = 55;
export const GND_AGL = 30;
export const GND_KMH = 25;
export const LOW_AGL = 150;
export const LOST_S = 240; // „nicht mehr gesehen“ nach 4 min
const SWEEP_BACK_S = 1800; // Kandidaten für geschlossene Landungen: letzte 30 min
export const AIRBORNE_S = 180;
export const AIRBORNE_MAX_AGL = 3000;
const RECORD_EXCL_CATS = new Set(["jet", "unknown"]);
const RECORD_EXCL_AGL = 6000;
// Wann ohne Zustandswechsel trotzdem geschrieben wird (Sekunden seit dem letzten Schreiben)
const KEEP_AIR_S = 90; // hält „airborne“ (3-min-Fenster) aktuell
const KEEP_GROUND_S = 180; // < LOST_S, damit eine Lücke sicher erkannt wird
const KEEP_HIGH_S = 600; // über 3.000 m AGL: Durchreisende, nur selten auffrischen
const MAX_STEP_M = 25; // neuer Höchstwert wird ab 25 m Zuwachs geschrieben

// Vereinsflotte (Stand Seite /flotte, 28.11.2026), siehe docs/CONTRACT.md
export const CLUB_FLEET = {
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
  "F-HGBZ": "Pipistrel Velis Electro",
};
export const normReg = (s) => (s ? String(s).toUpperCase().replace(/[^A-Z0-9]/g, "") : "");
const FLEET_BY_NORM = new Map(Object.entries(CLUB_FLEET).map(([reg, model]) => [normReg(reg), { reg, model }]));

/** Vereinsflugzeug? Nur mit bekannter Kennung (identifiziert). Liefert { reg, model } aus der Flottenliste. */
export function clubAircraft(reg) {
  return reg ? FLEET_BY_NORM.get(normReg(reg)) || null : null;
}

// ---------- Kalendertag Europe/Berlin ----------

const BERLIN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function berlinParts(ms) {
  const p = {};
  for (const x of BERLIN.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p;
}
function berlinOffsetMs(ms) {
  const p = berlinParts(ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
/** Lokaler Kalendertag in Europe/Berlin: { day: "YYYY-MM-DD", startS: Unix-s von 0 Uhr Ortszeit }. */
export function berlinDay(nowMs = Date.now()) {
  const p = berlinParts(nowMs);
  const midUtc = Date.UTC(+p.year, +p.month - 1, +p.day);
  // Offset zur lokalen Mitternacht selbst bestimmen (an Umstelltagen anders als jetzt)
  const startMs = midUtc - berlinOffsetMs(midUtc - berlinOffsetMs(nowMs));
  return { day: `${p.year}-${p.month}-${p.day}`, startS: Math.floor(startMs / 1000) };
}

// ---------- Erkennung (reine Funktion) ----------

const RAD = Math.PI / 180;
export function distM(lat1, lon1, lat2, lon2) {
  const x = (lon2 - lon1) * RAD * Math.cos(((lat1 + lat2) / 2) * RAD);
  const y = (lat2 - lat1) * RAD;
  return Math.sqrt(x * x + y * y) * 6371000;
}

function classify(f) {
  const v = f.speed ?? 0;
  if (f.agl > AIR_AGL || v > AIR_KMH) return "air";
  if (f.agl < GND_AGL && v < GND_KMH) return "ground";
  return null;
}
// Ohne Vorzustand im Zwischenbereich: Regel der Website („in der Luft“: > 50 m oder > 40 km/h)
const initialState = (f) => classify(f) || (f.agl > 50 || (f.speed ?? 0) > 40 ? "air" : "ground");
const climbing = (f, next) => (f.climb != null && f.climb > 0.3) || (next != null && next.agl - f.agl >= 3);
const recordEligible = (cat, agl) => !(RECORD_EXCL_CATS.has(cat) && agl > RECORD_EXCL_AGL);

/**
 * @param {object} input
 *  nowS, dayStartS, center: { lat, lon },
 *  tracks: [{ id, cat, reg, model, club, fixes: [{ ts (s), lat, lon, agl, speed (km/h|null), climb (m/s|null) }] }]
 *  prev: Map id -> gespeicherte ac_state-Zeile (für die gesehenen IDs)
 *  sweep: ac_state-Zeilen in der Luft, unter 150 m AGL, seit 4 bis 30 min nicht gesehen
 * @returns {{ upserts: object[], events: object[] }}
 */
export function detectFlights({ nowS, dayStartS, center, tracks, prev, sweep = [] }) {
  const near = (lat, lon) => lat != null && distM(lat, lon, center.lat, center.lon) <= NEAR_M;
  const upserts = [];
  const events = [];
  const seen = new Set();
  const ev = (row, ts, type, inferred, flightMin = null) =>
    events.push({ ts, type, ac: row.id, reg: row.reg, model: row.model, cat: row.cat, club: row.club ? 1 : 0, inferred: inferred ? 1 : 0, flight_min: flightMin });
  const landing = (row, ts, inferred) => {
    const min = row.takeoff_ts != null && ts >= row.takeoff_ts ? Math.round((ts - row.takeoff_ts) / 60) : null;
    ev(row, ts, "landing", inferred, min);
  };

  for (const t of tracks) {
    const fixes = t.fixes.slice().sort((a, b) => a.ts - b.ts);
    if (!fixes.length) continue;
    seen.add(t.id);
    const old = prev.get(t.id) || null;
    // Durchreisende Verkehrsflugzeuge hoch oben: kein Zustand nötig, spart Schreibzugriffe
    if (!old && fixes.every((f) => !recordEligible(t.cat, f.agl))) continue;

    const row = old
      ? { ...old, reg: t.reg, model: t.model, cat: t.cat, club: t.club ? 1 : 0 }
      : { id: t.id, ts: null, state: null, lat: null, lon: null, agl: null, takeoff_ts: null, reg: t.reg, model: t.model, cat: t.cat, club: t.club ? 1 : 0, max_agl: null, max_ts: null };
    // Tageshöchstwert vom Vortag verwerfen
    if (row.max_ts != null && row.max_ts < dayStartS) { row.max_agl = null; row.max_ts = null; }
    // Lücke > 4 min oder erstmals gesehen: erste Position wie ein Erstkontakt behandeln
    // Gespeichertes ts kann wegen gedrosselter Schreibzugriffe bis zu keepInterval alt sein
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
        // Wechsel während der Lücke: Zeitpunkt unbekannt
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
          row.takeoff_ts = f.ts; // auch bei Starts anderswo, für die Flugdauer
          if (isNear) ev(row, f.ts, "takeoff", false);
        } else {
          if (isNear) landing(row, f.ts, false); // Außenlandung: nicht gezählt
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

  // Verschwunden niedrig am Platz: geschlossene Landung zur Zeit der letzten Position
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

/** Höchstes Alter des gespeicherten ts ohne Zustandswechsel (siehe needsWrite). */
export function keepInterval(old, isNear) {
  if (!old) return 0;
  if (old.agl != null && old.agl >= AIRBORNE_MAX_AGL) return KEEP_HIGH_S;
  if (old.state === "air") return isNear ? 0 : KEEP_AIR_S;
  // per Schluss gelandet (Höhe noch über Bodenwert): ts ist die letzte echte Position, nicht gedrosselt
  if (old.agl != null && old.agl >= GND_AGL) return 0;
  return KEEP_GROUND_S;
}

/** Nur schreiben, wenn sich etwas Wesentliches geändert hat (D1-Schreibbudget). */
export function needsWrite(old, row, isNear, dayStartS) {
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
  if (row.state === "air" && isNear) return true; // am Platz in der Luft: jede Minute (für die Landeerkennung)
  return dt >= (row.state === "air" ? KEEP_AIR_S : KEEP_GROUND_S);
}

// ---------- D1 ----------

export const STATS_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ac_state (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, state TEXT NOT NULL, lat REAL, lon REAL, agl INTEGER, takeoff_ts INTEGER, reg TEXT, model TEXT, cat TEXT, club INTEGER NOT NULL DEFAULT 0, max_agl INTEGER, max_ts INTEGER) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS ac_state_ts ON ac_state (ts)",
  "CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, type TEXT NOT NULL, ac TEXT, reg TEXT, model TEXT, cat TEXT, club INTEGER NOT NULL DEFAULT 0, inferred INTEGER NOT NULL DEFAULT 0, flight_min INTEGER)",
  "CREATE INDEX IF NOT EXISTS events_ts ON events (ts)",
  "CREATE UNIQUE INDEX IF NOT EXISTS events_once ON events (ac, type, ts)",
];

const COLS = "id, ts, state, lat, lon, agl, takeoff_ts, reg, model, cat, club, max_agl, max_ts";
const LOAD_SQL =
  `SELECT ${COLS} FROM ac_state WHERE id IN (SELECT value FROM json_each(?)) ` +
  `UNION ALL SELECT ${COLS} FROM ac_state WHERE ts >= ? AND ts < ? AND state = 'air' AND agl < ${LOW_AGL}`;
const UPSERT_SQL =
  `INSERT INTO ac_state (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ` +
  "ts = excluded.ts, state = excluded.state, lat = excluded.lat, lon = excluded.lon, agl = excluded.agl, takeoff_ts = excluded.takeoff_ts, " +
  "reg = excluded.reg, model = excluded.model, cat = excluded.cat, club = excluded.club, max_agl = excluded.max_agl, max_ts = excluded.max_ts";
const EVENT_SQL = "INSERT OR IGNORE INTO events (ts, type, ac, reg, model, cat, club, inferred, flight_min) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";

/** Löschanweisungen für die 24-h-Grenze (laufen im Purge-Schritt jedes Crons). */
export const purgeStatements = (db, oldestS) => [
  db.prepare("DELETE FROM events WHERE ts < ?").bind(oldestS),
  db.prepare("DELETE FROM ac_state WHERE ts < ?").bind(oldestS),
];

/**
 * Lädt den Zustand, wertet aus und gibt die Schreibanweisungen zurück (der Aufrufer bündelt sie in einem db.batch).
 * Ein einziges SELECT pro Lauf.
 */
export async function flightStatements(db, tracks, cfg, nowMs = Date.now(), opts = {}) {
  const nowS = Math.floor(nowMs / 1000);
  const { results } = await db
    .prepare(LOAD_SQL)
    .bind(JSON.stringify(tracks.map((t) => t.id)), nowS - SWEEP_BACK_S, nowS - LOST_S)
    .all();
  const ids = new Set(tracks.map((t) => t.id));
  const prev = new Map();
  const sweep = [];
  // Kein Abschluss „verschwundener“ Flugzeuge, wenn der Lauf gar keine Daten hatte (OGN-Ausfall)
  // oder das Gerät nur wegen unbekanntem DDB-Status fehlt
  const extra = new Set(opts.extraSeen || []);
  for (const r of results || []) {
    if (ids.has(r.id)) prev.set(r.id, r);
    else if (!opts.skipSweep && !extra.has(r.id)) sweep.push(r);
  }
  const { upserts, events } = detectFlights({
    nowS,
    dayStartS: berlinDay(nowMs).startS,
    center: { lat: +cfg.CENTER_LAT, lon: +cfg.CENTER_LON },
    tracks, prev, sweep,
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

// ---------- GET /stats ----------

/**
 * Tagesbilanz als JSON-Text (Format siehe docs/CONTRACT.md). Nur SQL-Aggregation, ein db.batch.
 * oldestS: nichts davor wird ausgeliefert (24-h-Grenze).
 */
export async function statsBody(db, oldestS, nowMs = Date.now()) {
  const nowS = Math.floor(nowMs / 1000);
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
    q("SELECT MAX(ts) AS ts FROM minutes WHERE ts >= ?", from),
  ]);
  const rows = (i) => (res[i] && res[i].results) || [];
  const [counts] = rows(1);
  const flights = new Map(rows(4).map((r) => [r.reg, Math.max(r.t || 0, r.l || 0)]));
  const club = rows(3)
    .map((r) => {
      const fleet = clubAircraft(r.reg);
      if (!fleet) return null;
      const airborne = r.state === "air" && nowS - r.ts <= AIRBORNE_S;
      return { reg: fleet.reg, model: fleet.model, airborne, aglM: airborne ? Math.max(0, r.agl) : 0, lastSeen: r.ts, flightsToday: flights.get(r.reg) || 0 };
    })
    .filter(Boolean)
    .sort((a, b) => b.airborne - a.airborne || b.lastSeen - a.lastSeen);
  const [mx] = rows(5);
  const [lf] = rows(6);
  const [upd] = rows(7);
  const body = {
    day,
    updated: (upd && upd.ts) || Math.floor(nowS / 60) * 60,
    takeoffs: (counts && counts.takeoffs) || 0,
    landings: (counts && counts.landings) || 0,
    airborne: (rows(2)[0] || {}).n || 0,
    events: rows(0).map((e) => ({ t: e.ts, type: e.type, reg: e.reg ?? null, model: e.model ?? null, category: e.cat || "unknown", club: !!e.club, inferred: !!e.inferred })),
    club,
    records: {
      maxAgl: mx ? { aglM: mx.max_agl, reg: mx.reg ?? null, model: mx.model ?? null, t: mx.max_ts } : null,
      longestFlight: lf ? { minutes: lf.flight_min, reg: lf.reg ?? null, model: lf.model ?? null, category: lf.cat || "unknown", t: lf.ts } : null,
    },
    source: SOURCE,
  };
  return JSON.stringify(body);
}
