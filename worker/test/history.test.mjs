import assert from "node:assert/strict";
import { makeD1 } from "./mock/d1.mjs";
const { default: worker } = await import("../src/worker.js");
const DB = makeD1();
const env = { DB, HISTORY_READ_MS: "600", READ_MS: "300" };
const waits = [];
const ctx = { waitUntil: (p) => waits.push(p) };
const settle = async () => { while (waits.length) await Promise.all(waits.splice(0)); };

// Cron-Lauf
await worker.scheduled({ scheduledTime: Date.now() }, env, ctx);
await settle();
const rows = DB._db.prepare("SELECT ts, air, data FROM minutes").all();
assert.equal(rows.length, 1, "eine Zeile pro Minute");
const data = JSON.parse(rows[0].data);
assert.equal(data.a.length, 2, "No-Track und Empfänger dürfen nicht gespeichert werden");
assert.ok(data.a.every((a) => !/000000|123ABC/i.test(JSON.stringify(a))), "nur anonymisierte IDs");
assert.ok(data.a.every((a) => /^[0-9a-f]{8}$/.test(a.i)));
assert.equal(data.a.find((a) => a.c === "glider").r, "OY-XEL");
assert.equal(rows[0].air, 2);
assert.ok(data.a.every((a) => a.p.every((p) => p[0] > -60 && p[0] < 120)), "Zeitversatz innerhalb der Minute");
// geheimer Schlüssel wurde in D1 angelegt
const secret = DB._db.prepare("SELECT value FROM meta WHERE key='id_secret'").get();
assert.ok(secret && secret.value.length === 64);

// Alte Zeilen werden auch dann gelöscht, wenn das Sammeln scheitert
const old = Math.floor(Date.now() / 1000) - 25 * 3600;
DB._db.prepare("INSERT INTO minutes (ts, air, data) VALUES (?, 1, ?)").run(old, JSON.stringify({ t0: old, a: [] }));
await worker.scheduled({ scheduledTime: Date.now() + 60000 }, { ...env, HISTORY_READ_MS: "-1" }, ctx);
await settle();
assert.equal(DB._db.prepare("SELECT COUNT(*) AS n FROM minutes WHERE ts < ?").get(Math.floor(Date.now() / 1000) - 24 * 3600).n, 0, "nichts älter als 24 h");

// synthetischer Flug über 3 Minuten, alle 5 s
const nowS = Math.floor(Date.now() / 1000);
for (let m = 3; m >= 1; m--) {
  const t0 = Math.floor((nowS - m * 60) / 60) * 60;
  const p = [];
  for (let s = 0; s < 60; s += 5) p.push([s, 5407870 + s * 10, 994050 + m * 100, 600 + s]);
  DB._db.prepare("INSERT OR REPLACE INTO minutes (ts, air, data) VALUES (?, 1, ?)").run(t0, JSON.stringify({ t0, a: [{ i: "abcd1234", c: "glider", r: "D-1234", n: "34", m: "LS 4", p }] }));
}

// /history/index
const ri = await worker.fetch(new Request("https://x/history/index", { headers: { Origin: "https://www.edhn.de" } }), env, ctx);
assert.equal(ri.status, 200);
assert.equal(ri.headers.get("access-control-allow-origin"), "https://www.edhn.de");
const idx = await ri.json();
assert.ok(idx.minutes.length >= 3);
assert.ok(idx.minutes.every(([ts]) => ts >= Date.now() / 1000 - 24 * 3600));

// /history mit Fenster: Zeilen roh, nie älter als 24 h, Fenster max. 4 h
const rh = await worker.fetch(new Request(`https://x/history?from=${nowS - 600}&to=${nowS}`, { headers: { Origin: "https://www.edhn.de" } }), env, ctx);
assert.equal(rh.status, 200);
const h = await rh.json();
assert.ok(h.rows.length >= 3);
assert.ok(h.rows.some((r) => r.a.some((a) => a.i === "abcd1234")));
const r2 = await (await worker.fetch(new Request(`https://x/history?from=${nowS - 30 * 3600}&to=${nowS}`), env, ctx)).json();
assert.ok(r2.from >= nowS - 4 * 3600 - 60, "Fenster höchstens 4 h");
const r3 = await (await worker.fetch(new Request(`https://x/history?from=${nowS - 26 * 3600}&to=${nowS - 25 * 3600}`), env, ctx)).json();
assert.ok(r3.from >= nowS - 24 * 3600, "nie älter als 24 h");
await settle();

// ohne D1: Cron tut nichts, /history 404
await worker.scheduled({ scheduledTime: Date.now() }, { HISTORY_READ_MS: "100" }, ctx);
await settle();
assert.equal((await worker.fetch(new Request("https://x/history"), {}, ctx)).status, 404);
assert.equal((await worker.fetch(new Request("https://x/history/index"), {}, ctx)).status, 404);
console.log("History-Test bestanden");
process.exit(0);
