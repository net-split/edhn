// Tagesbilanz: Start-/Landeerkennung, Vereinsflotte, Rekorde, 24-h-Grenze, /stats-Format
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeD1 } from "./mock/d1.mjs";
import { LINES } from "./mock/sockets.mjs";
const { collectMinute, ensureSchema, purgeOld, oldestAllowedS } = await import("../src/history.js");
const { berlinDay, detectFlights, flightStatements, statsBody, clubAircraft, CLUB_FLEET } = await import("../src/stats.js");
const { default: worker } = await import("../src/worker.js");

const cfg = {
  CENTER_LAT: "54.0787", CENTER_LON: "9.9405", ELEV_M: "22", RADIUS_KM: "40",
  APRS_HOST: "x", APRS_PORT: "1", HISTORY_READ_MS: "200", HISTORY_SAMPLE_S: "5", HISTORY_AIR_MAX_AGL: "3000",
};
const C = { lat: 54.0787, lon: 9.9405 };
const pos = (dx, dy) => ({ lat: C.lat + dy / 111195, lon: C.lon + dx / (111195 * Math.cos((C.lat * Math.PI) / 180)) });
const fix = (ts, dx, dy, agl, speed, climb = null) => ({ ts, ...pos(dx, dy), agl, speed, climb });
const ok = (name) => console.log("  ok " + name);

// Ein Cron-Lauf mit synthetischen Spuren: laden, erkennen, in einem Batch schreiben
async function run(db, nowS, tracks) {
  const r = await flightStatements(db, tracks, cfg, nowS * 1000);
  if (r.stmts.length) await db.batch(r.stmts);
  return r;
}
// 12 Positionen über die Minute vor nowS, f(sekundeImLauf, index) -> [dx, dy, agl, speed, climb?]
const minute = (nowS, f) => Array.from({ length: 12 }, (_, i) => { const [dx, dy, agl, sp, cl] = f(i * 5, i); return fix(nowS - 60 + i * 5, dx, dy, agl, sp, cl ?? null); });
const track = (id, fixes, extra = {}) => ({ id, cat: "glider", reg: null, model: null, club: false, fixes, ...extra });
const events = (db, ac) => db._db.prepare("SELECT ts, type, reg, model, cat, club, inferred, flight_min FROM events WHERE ac = ? ORDER BY ts, id").all(ac);
const state = (db, id) => db._db.prepare("SELECT * FROM ac_state WHERE id = ?").get(id);

// Sommertag, 12:00 Uhr Ortszeit (CEST)
const T0 = Date.UTC(2026, 6, 11, 10, 0, 0) / 1000;
const db = makeD1();
await ensureSchema(db);
const ask21 = { cat: "glider", reg: "D-1621", model: "ASK 21", club: true };

// 1. Windenstart: am Boden am Platz, dann innerhalb einer Minute auf 300 m
await run(db, T0 + 60, [track("winch01", minute(T0 + 60, () => [100, 0, 2, 0]), ask21)]);
assert.equal(events(db, "winch01").length, 0, "am Boden: kein Ereignis");
assert.equal(state(db, "winch01").state, "ground");
const winchAgl = [2, 2, 2, 5, 40, 120, 200, 260, 300, 310, 315, 320];
const winchSp = [0, 0, 0, 40, 90, 100, 100, 95, 90, 85, 85, 85];
await run(db, T0 + 120, [track("winch01", minute(T0 + 120, (s, i) => [100 + i * 30, 0, winchAgl[i], winchSp[i]]), ask21)]);
let ev = events(db, "winch01");
assert.equal(ev.length, 1);
assert.deepEqual({ ...ev[0] }, { ts: T0 + 60 + 20, type: "takeoff", reg: "D-1621", model: "ASK 21", cat: "glider", club: 1, inferred: 0, flight_min: null });
ok("Windenstart -> Start");

// 2. Flug in 2 km Entfernung, dann Landung am Platz
for (let m = 3; m <= 20; m++) await run(db, T0 + m * 60, [track("winch01", minute(T0 + m * 60, (s) => [2000, 0, 600 + (m < 10 ? m * 20 : 0), 90]), ask21)]);
const landAgl = [120, 90, 60, 40, 20, 8, 3, 2, 2, 2, 2, 2];
const landSp = [90, 85, 85, 80, 75, 60, 30, 20, 10, 0, 0, 0];
await run(db, T0 + 21 * 60, [track("winch01", minute(T0 + 21 * 60, (s, i) => [800 - i * 60, 0, landAgl[i], landSp[i]]), ask21)]);
ev = events(db, "winch01");
assert.equal(ev.length, 2);
const landTs = T0 + 20 * 60 + 35;
assert.equal(ev[1].type, "landing");
assert.equal(ev[1].ts, landTs, "Landung beim ersten Boden-Fix");
assert.equal(ev[1].inferred, 0);
assert.equal(ev[1].flight_min, Math.round((landTs - (T0 + 80)) / 60));
assert.equal(state(db, "winch01").takeoff_ts, null);
assert.equal(state(db, "winch01").max_agl, 780, "Tageshöchstwert");
ok("Landung mit Flugdauer");

// 3. Touch-and-go (abgebremst unter 25 km/h, dann wieder Fahrt) und Tiefüberflug ohne Abbremsen
await run(db, T0 + 22 * 60, [track("tg", minute(T0 + 22 * 60, () => [2500, 500, 400, 100]))]);
assert.equal(events(db, "tg").length, 0, "erstmals hoch in der Luft: kein Start");
const tgAgl = [80, 40, 10, 3, 2, 3, 10, 50, 100, 150, 200, 240];
const tgSp = [90, 85, 70, 30, 20, 35, 60, 85, 90, 95, 95, 95];
await run(db, T0 + 23 * 60, [track("tg", minute(T0 + 23 * 60, (s, i) => [-600 + i * 100, 0, tgAgl[i], tgSp[i]]))]);
ev = events(db, "tg");
assert.deepEqual(ev.map((e) => [e.type, e.inferred]), [["landing", 0], ["takeoff", 0]]);
assert.equal(ev[0].ts, T0 + 22 * 60 + 20);
assert.equal(ev[1].ts, T0 + 22 * 60 + 30);
await run(db, T0 + 22 * 60, [track("lp", minute(T0 + 22 * 60, () => [2500, -500, 300, 120]))]);
await run(db, T0 + 23 * 60, [track("lp", minute(T0 + 23 * 60, (s, i) => [-600 + i * 100, 0, i < 5 ? 60 : i === 5 ? 5 : 60 + (i - 5) * 30, 110]))]); // steigt danach weg
assert.equal(events(db, "lp").length, 0, "Tiefüberflug ohne Abbremsen zählt nicht");
ok("Touch-and-go = Landung + Start, Tiefüberflug ohne Ereignis");

// 4. Außenlandung 20 km entfernt
await run(db, T0 + 30 * 60, [track("out", minute(T0 + 30 * 60, () => [20000, 0, 300, 90]))]);
const outAgl = [200, 150, 100, 60, 30, 10, 3, 2, 2, 2, 2, 2];
const outSp = [90, 85, 85, 80, 75, 60, 30, 20, 0, 0, 0, 0];
await run(db, T0 + 31 * 60, [track("out", minute(T0 + 31 * 60, (s, i) => [20000 + i * 50, 0, outAgl[i], outSp[i]]))]);
assert.equal(events(db, "out").length, 0, "Außenlandung wird nicht gezählt");
assert.equal(state(db, "out").state, "ground");
ok("Außenlandung 20 km ohne Ereignis");

// 5. Verschwindet niedrig am Platz -> geschlossene Landung zur Zeit der letzten Position
const goneFix = minute(T0 + 40 * 60, (s, i) => [1500 - i * 80, 0, 140 - i * 6, 85]);
await run(db, T0 + 40 * 60, [track("gone", goneFix, { cat: "towplane" }), track("far", minute(T0 + 40 * 60, () => [10000, 0, 100, 120]), { cat: "towplane" })]);
for (let m = 41; m <= 43; m++) await run(db, T0 + m * 60, []);
assert.equal(events(db, "gone").length, 0, "nach 3 min noch nicht");
await run(db, T0 + 45 * 60, []);
ev = events(db, "gone");
assert.equal(ev.length, 1);
assert.equal(ev[0].type, "landing");
assert.equal(ev[0].inferred, 1);
assert.equal(ev[0].ts, goneFix[11].ts, "Zeit der letzten Position");
assert.equal(ev[0].reg, null);
assert.equal(state(db, "gone").state, "ground");
await run(db, T0 + 46 * 60, []);
assert.equal(events(db, "gone").length, 1, "nur einmal");
assert.equal(events(db, "far").length, 0, "weit weg verschwunden: keine Landung");
// taucht nach der Lücke hoch in der Luft wieder auf: Startzeit unbekannt, kein Start gezählt
await run(db, T0 + 47 * 60, [track("gone", minute(T0 + 47 * 60, () => [2000, 0, 400, 120]), { cat: "towplane" })]);
assert.equal(events(db, "gone").length, 1);
assert.equal(state(db, "gone").state, "air");
ok("Verschwinden niedrig am Platz -> inferred Landung");


// 6. Erstmals gesehen, niedrig am Platz und steigend -> inferred Start
await run(db, T0 + 50 * 60, [track("inf", minute(T0 + 50 * 60, (s, i) => [300 + i * 100, 0, 70 + i * 8, 110, 2.5]), { cat: "towplane" })]);
ev = events(db, "inf");
assert.deepEqual(ev.map((e) => [e.type, e.inferred, e.ts]), [["takeoff", 1, T0 + 49 * 60]]);
// gleiche Situation, aber sinkend (Anflug): kein Start
await run(db, T0 + 50 * 60, [track("app", minute(T0 + 50 * 60, (s, i) => [1500 - i * 100, 0, 140 - i * 5, 100, -2]))]);
assert.equal(events(db, "app").length, 0);
await run(db, T0 + 55 * 60, []);
assert.deepEqual(events(db, "app").map((e) => [e.type, e.inferred]), [["landing", 1]], "Anflug, dann verschwunden: inferred Landung");
ok("Erstkontakt niedrig steigend -> inferred Start");

// 7. Rekorde: Jet über 6.000 m und unknown über 6.000 m ausgeschlossen
await run(db, T0 + 55 * 60, [
  track("ls4", minute(T0 + 55 * 60, (s, i) => [8000, 8000, 1600 + i * 5, 90]), { cat: "glider", reg: "D-2833", model: "LS-4", club: true }),
  track("jet1", minute(T0 + 55 * 60, () => [-30000, 0, 10500, 800]), { cat: "jet" }),
  track("unk1", minute(T0 + 55 * 60, () => [-20000, 0, 7000, 500]), { cat: "unknown" }),
]);
assert.equal(state(db, "jet1"), undefined, "hoher Jet: kein Zustand gespeichert");
assert.equal(state(db, "unk1"), undefined);
ok("Rekord-Ausschluss jet/unknown > 6.000 m");

// 8. /stats aus dieser Datenbank: Format genau wie im Vertrag
const nowMs = (T0 + 56 * 60) * 1000;
const s = JSON.parse(await statsBody(db, oldestAllowedS(nowMs), nowMs));
assert.deepEqual(Object.keys(s), ["day", "updated", "takeoffs", "landings", "airborne", "events", "club", "records", "source"]);
assert.equal(s.day, "2026-07-11");
assert.equal(typeof s.updated, "number");
assert.equal(s.source, "Open Glider Network (ODbL)");
assert.equal(s.takeoffs, 3, "Winde, Touch-and-go, inferred");
assert.equal(s.landings, 4, "Landung, Touch-and-go, gone, app (Anflug und dann verschwunden)");
assert.ok(s.events.length <= 20);
for (const e of s.events) {
  assert.deepEqual(Object.keys(e), ["t", "type", "reg", "model", "category", "club", "inferred"]);
  assert.ok(e.type === "takeoff" || e.type === "landing");
  assert.equal(typeof e.club, "boolean");
  assert.equal(typeof e.inferred, "boolean");
}
assert.ok(s.events.every((e, i, a) => i === 0 || a[i - 1].t >= e.t), "neueste zuerst");
assert.equal(s.airborne, 1, "nur ls4: in der Luft, unter 3.000 m und in den letzten 3 min gesehen");
assert.equal(s.club.length, 2);
for (const c of s.club) assert.deepEqual(Object.keys(c), ["reg", "model", "airborne", "aglM", "lastSeen", "flightsToday"]);
const c21 = s.club.find((c) => c.reg === "D-1621");
assert.deepEqual(c21, { reg: "D-1621", model: "ASK 21", airborne: false, aglM: 0, lastSeen: T0 + 21 * 60 - 5, flightsToday: 1 });
const cls4 = s.club.find((c) => c.reg === "D-2833");
assert.equal(cls4.airborne, true);
assert.equal(cls4.aglM, 1655);
assert.equal(s.club[0].reg, "D-2833", "in der Luft zuerst");
assert.deepEqual(Object.keys(s.records), ["maxAgl", "longestFlight"]);
assert.deepEqual(s.records.maxAgl, { aglM: 1655, reg: "D-2833", model: "LS-4", t: T0 + 55 * 60 - 5 });
assert.deepEqual(s.records.longestFlight, { minutes: 19, reg: "D-1621", model: "ASK 21", category: "glider", t: landTs });
// leerer Tag: Rekorde null
const empty = makeD1();
await ensureSchema(empty);
const e0 = JSON.parse(await statsBody(empty, oldestAllowedS(nowMs), nowMs));
assert.deepEqual(e0.records, { maxAgl: null, longestFlight: null });
assert.deepEqual([e0.takeoffs, e0.landings, e0.airborne, e0.events.length, e0.club.length], [0, 0, 0, 0, 0]);
ok("/stats-Format wie im Vertrag");

// 9. Schreibbudget: kreisender Segler weit weg und geparktes Flugzeug am Platz
const budget = makeD1();
await ensureSchema(budget);
let writes = 0;
for (let m = 1; m <= 30; m++) {
  const t = T0 + m * 60;
  const r = await run(budget, t, [
    track("therm", minute(t, (s, i) => [8000 + 150 * Math.cos(i), 150 * Math.sin(i), 800 + (i % 3), 85])),
    track("park", minute(t, () => [200, 50, 3, 0])),
  ]);
  writes += r.upserts;
}
assert.ok(writes <= 2 + 15 + 10, "höchstens etwa eine Zeile alle 2 bzw. 3 Minuten, waren " + writes);
assert.equal(budget._db.prepare("SELECT COUNT(*) AS n FROM events").get().n, 0);
ok(`Schreibbudget: ${writes} Zustandszeilen für 2 Flugzeuge in 30 min`);

// 10. 24-h-Grenze: Ereignisse und Zustände älter als 24 h werden gelöscht
const purge = makeD1();
await ensureSchema(purge);
const pNow = Date.UTC(2026, 10, 28, 12) ;
const pS = pNow / 1000;
purge._db.prepare("INSERT INTO events (ts, type, ac, cat) VALUES (?, 'takeoff', 'old', 'glider'), (?, 'landing', 'new', 'glider')").run(pS - 25 * 3600, pS - 3600);
purge._db.prepare("INSERT INTO ac_state (id, ts, state, agl) VALUES ('old', ?, 'ground', 0), ('new', ?, 'ground', 0)").run(pS - 25 * 3600, pS - 3600);
await purgeOld(purge, pNow);
assert.deepEqual(purge._db.prepare("SELECT ac FROM events").all().map((r) => r.ac), ["new"]);
assert.deepEqual(purge._db.prepare("SELECT id FROM ac_state").all().map((r) => r.id), ["new"]);
ok("24-h-Löschung");

// 11. Kalendertag Europe/Berlin
const u = (y, mo, d, h, mi = 0, se = 0) => Date.UTC(y, mo - 1, d, h, mi, se);
assert.deepEqual(berlinDay(u(2026, 11, 28, 22, 59, 59)), { day: "2026-11-28", startS: u(2026, 11, 27, 23) / 1000 });
assert.deepEqual(berlinDay(u(2026, 11, 28, 23)), { day: "2026-11-29", startS: u(2026, 11, 28, 23) / 1000 });
assert.deepEqual(berlinDay(u(2026, 7, 11, 21, 59)), { day: "2026-07-11", startS: u(2026, 7, 10, 22) / 1000 });
assert.deepEqual(berlinDay(u(2026, 7, 11, 22)), { day: "2026-07-12", startS: u(2026, 7, 11, 22) / 1000 });
assert.deepEqual(berlinDay(u(2026, 3, 29, 12)), { day: "2026-03-29", startS: u(2026, 3, 28, 23) / 1000 }, "Umstellung auf Sommerzeit");
assert.deepEqual(berlinDay(u(2026, 10, 25, 12)), { day: "2026-10-25", startS: u(2026, 10, 24, 22) / 1000 }, "Umstellung auf Winterzeit");
const dayDb = async (...evs) => {
  const d = makeD1();
  await ensureSchema(d);
  for (const [ts, type] of evs) d._db.prepare("INSERT INTO events (ts, type, ac, cat) VALUES (?, ?, ?, 'glider')").run(ts / 1000, type, "x" + ts);
  return d;
};
const at23 = await dayDb([u(2026, 11, 28, 22, 55), "landing"], [u(2026, 11, 28, 23, 2), "takeoff"]); // 23:55 Uhr am 28., 0:02 Uhr am 29.
let b = JSON.parse(await statsBody(at23, oldestAllowedS(u(2026, 11, 28, 23, 5)), u(2026, 11, 28, 23, 5)));
assert.equal(b.day, "2026-11-29");
assert.deepEqual([b.takeoffs, b.landings], [1, 0], "Vortag (Ortszeit) zählt nicht");
const before = await dayDb([u(2026, 11, 28, 22, 55), "landing"], [u(2026, 11, 27, 22, 50), "takeoff"]);
b = JSON.parse(await statsBody(before, oldestAllowedS(u(2026, 11, 28, 22, 58)), u(2026, 11, 28, 22, 58)));
assert.equal(b.day, "2026-11-28");
assert.deepEqual([b.takeoffs, b.landings], [0, 1], "23:50 Uhr am 27. gehört zum Vortag");
// 25-Stunden-Tag (Ende der Sommerzeit): 23:30 Uhr, Tagesbeginn liegt 24,5 h zurück -> 24-h-Grenze gilt
const fall = await dayDb([u(2026, 10, 24, 22, 10), "takeoff"], [u(2026, 10, 25, 12), "landing"]); // 0:10 Uhr CEST am 25.10.
const late = u(2026, 10, 25, 22, 30);
b = JSON.parse(await statsBody(fall, oldestAllowedS(late), late));
assert.equal(b.day, "2026-10-25");
assert.deepEqual([b.takeoffs, b.landings], [0, 1], "nie älter als 24 h");
ok("Tagesgrenze Europe/Berlin");

// 12. Cron mit simuliertem APRS: Vereinsflugzeug D-1621 und identified=N
assert.deepEqual(clubAircraft("d 1621"), { reg: "D-1621", model: "ASK 21" });
assert.equal(clubAircraft(null), null);
assert.equal(Object.keys(CLUB_FLEET).length, 11);
LINES.splice(0, LINES.length,
  "# aprsc test",
  "FLRDDA5BA>OGFLR,qAS,Neumuenster:/{T}h5404.72N/00956.43E'076/054/A=000300 id06DDA5BA +500fpm +0.0rot",
  "FLRDD1234>OGFLR,qAS,Neumuenster:/{T}h5404.75N/00956.50E'076/060/A=000330 id0ADD1234 +600fpm +0.0rot",
);
const live = makeD1();
const ddb = new Map([
  ["FDDA5BA", { tracked: "Y", identified: "Y", registration: "D-1621", cn: "21", aircraft_model: "ASK-21 (Schleicher)", aircraft_type: 1 }],
  ["FDD1234", { tracked: "Y", identified: "N", registration: "D-EXYZ", cn: "", aircraft_model: "Robin DR400", aircraft_type: 2 }],
]);
const CATS = ["unknown", "glider", "towplane"];
const deps = {
  lookupDdb: async () => ddb,
  anonId: async (k) => createHash("sha256").update("t|" + k).digest("hex").slice(0, 8),
  categoryFromType: (t) => CATS[t] ?? "unknown",
  clean: (x) => (x && String(x).trim() ? String(x).trim() : null),
};
const res = await collectMinute(Date.now(), cfg, { DB: live }, deps);
assert.equal(res.aircraft, 2);
assert.equal(res.events, 2);
const lev = live._db.prepare("SELECT reg, model, cat, club, inferred, type FROM events ORDER BY cat").all().map((r) => ({ ...r }));
assert.deepEqual(lev, [
  { reg: "D-1621", model: "ASK 21", cat: "glider", club: 1, inferred: 1, type: "takeoff" },
  { reg: null, model: null, cat: "towplane", club: 0, inferred: 1, type: "takeoff" },
]);
assert.ok(!JSON.stringify(live._db.prepare("SELECT * FROM ac_state").all()).includes("EXYZ"), "identified=N: keine Kennung gespeichert");
assert.ok(!JSON.stringify(live._db.prepare("SELECT * FROM events").all()).includes("DDA5BA"), "keine Geräteadresse gespeichert");

// /stats über den Worker: CORS, Cache-Control, 404 ohne DB
const waits = [];
const ctx = { waitUntil: (p) => waits.push(p) };
const r404 = await worker.fetch(new Request("https://x/stats"), {}, ctx);
assert.equal(r404.status, 404);
const rs = await worker.fetch(new Request("https://x/stats", { headers: { Origin: "https://www.edhn.de" } }), { DB: live }, ctx);
assert.equal(rs.status, 200);
assert.equal(rs.headers.get("access-control-allow-origin"), "https://www.edhn.de");
assert.equal(rs.headers.get("cache-control"), "public, max-age=30");
const js = await rs.json();
assert.equal(js.takeoffs, 2);
assert.equal(js.airborne, 2);
assert.deepEqual(js.club.map((c) => [c.reg, c.model, c.airborne, c.flightsToday]), [["D-1621", "ASK 21", true, 1]]);
const clubEv = js.events.find((e) => e.club);
assert.deepEqual(clubEv && { reg: clubEv.reg, model: clubEv.model, club: clubEv.club }, { reg: "D-1621", model: "ASK 21", club: true });
assert.deepEqual(js.events.find((e) => !e.club), { t: js.events.find((e) => !e.club).t, type: "takeoff", reg: null, model: null, category: "towplane", club: false, inferred: true });
await Promise.all(waits);
const rc = await worker.fetch(new Request("https://x/stats"), { DB: makeD1() }, ctx);
assert.equal((await rc.json()).takeoffs, 2, "zweiter Abruf in derselben Minute aus dem Cache");
ok("Cron-Integration: Vereinsflugzeug, identified=N, /stats-Endpunkt");

// 5b. Am Boden mit gedrosselten Schreibzugriffen, dann kurze Empfangslücke und Windenstart: echter Start
{
  const B = T0 + 200 * 60;
  await run(db, B, [track("gap", minute(B, () => [150, 0, 2, 0]))]);
  await run(db, B + 60, [track("gap", minute(B + 60, () => [150, 0, 2, 0]))]);
  await run(db, B + 120, [track("gap", minute(B + 120, () => [150, 0, 2, 0]))]);
  // 4 min nichts empfangen, dann Start in der Minute bis B+420
  await run(db, B + 420, [track("gap", minute(B + 420, (s, i) => [150 + i * 40, 0, i < 3 ? 2 : 40 + i * 30, i < 3 ? 0 : 95]))]);
  const g = events(db, "gap");
  assert.equal(g.length, 1, "Start nach kurzer Lücke erkannt");
  assert.equal(g[0].type, "takeoff");
  assert.equal(g[0].inferred, 0);
  ok("Windenstart nach kurzer Empfangslücke am Boden");
}

// 5c. OGN-Ausfall (keine Meldungen) oder unbekannter DDB-Status: keine Phantom-Landung
{
  const B = T0 + 220 * 60;
  await run(db, B, [track("quiet", minute(B, (s, i) => [800, 0, 120 - i, 90]))]);
  for (let m = 1; m <= 6; m++) {
    const r = await flightStatements(db, [], cfg, (B + m * 60) * 1000, { skipSweep: true });
    if (r.stmts.length) await db.batch(r.stmts);
  }
  assert.equal(events(db, "quiet").length, 0, "kein Sweep ohne Daten");
  for (let m = 7; m <= 12; m++) {
    const r = await flightStatements(db, [], cfg, (B + m * 60) * 1000, { extraSeen: ["quiet"] });
    if (r.stmts.length) await db.batch(r.stmts);
  }
  assert.equal(events(db, "quiet").length, 0, "DDB unbekannt: nicht als verschwunden werten");
  ok("Kein Sweep bei OGN-Ausfall oder unbekanntem DDB-Status");
}

console.log("Stats-Test bestanden");
process.exit(0);
