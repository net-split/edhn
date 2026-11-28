import assert from "node:assert/strict";
import { makeD1 } from "./mock/d1.mjs";
const { default: worker } = await import("../src/worker.js");
const DB = makeD1();
const env = { DB, HISTORY_READ_MS: "600", READ_MS: "300" };
const waits = [];
const ctx = { waitUntil: (p) => waits.push(p) };

// Cron-Lauf
await worker.scheduled({ scheduledTime: Date.now() }, env, ctx);
await Promise.all(waits.splice(0));
const rows = DB._db.prepare("SELECT ts, data FROM minutes").all();
assert.equal(rows.length, 1, "eine Zeile pro Minute");
const data = JSON.parse(rows[0].data);
assert.equal(data.a.length, 2, "No-Track und Empfänger dürfen nicht gespeichert werden");
assert.ok(data.a.every((a) => !/000000|123ABC/.test(JSON.stringify(a))), "nur anonymisierte IDs");
const g = data.a.find((a) => a.c === "glider");
assert.equal(g.r, "OY-XEL");

// alte Zeile (älter als 24 h) wird beim nächsten Lauf gelöscht
const old = Math.floor(Date.now() / 1000) - 25 * 3600;
DB._db.prepare("INSERT INTO minutes (ts, data) VALUES (?, ?)").run(old, JSON.stringify({ t0: old, a: [{ i: "x", c: "glider", p: [[0, 5400000, 990000, 500], [10, 5400100, 990000, 510]] }] }));
await worker.scheduled({ scheduledTime: Date.now() + 60000 }, env, ctx);
await Promise.all(waits.splice(0));
assert.equal(DB._db.prepare("SELECT COUNT(*) AS n FROM minutes WHERE ts < ?").get(Math.floor(Date.now() / 1000) - 24 * 3600).n, 0, "nichts älter als 24 h");

// synthetischer Flug über 3 Minuten, alle 5 s
const nowS = Math.floor(Date.now() / 1000)
for (let m = 3; m >= 1; m--) {
  const t0 = Math.floor((nowS - m * 60) / 60) * 60
  const p = []
  for (let s = 0; s < 60; s += 5) p.push([s, 5407870 + s * 10, 994050 + m * 100, 600 + s])
  DB._db.prepare("INSERT OR REPLACE INTO minutes (ts, data) VALUES (?, ?)").run(t0, JSON.stringify({ t0, a: [{ i: "abcd1234", c: "glider", r: "D-1234", n: "34", m: "LS 4", p }] }))
}
// /history liefert Spuren, nie älter als 24 h, mit CORS
const res = await worker.fetch(new Request("https://x/history?minutes=1440", { headers: { Origin: "https://www.edhn.de" } }), env, ctx);
assert.equal(res.status, 200);
assert.equal(res.headers.get("access-control-allow-origin"), "https://www.edhn.de");
const h = await res.json();
assert.ok(Date.parse(h.from) >= Date.now() - 24 * 3600 * 1000 - 1000);
assert.ok(Array.isArray(h.tracks));
for (const t of h.tracks) for (const p of t.pts) assert.equal(p.length, 4);
console.log("history:", JSON.stringify({ tracks: h.tracks.length, step: h.step }));
const syn = h.tracks.find((t) => t.id === "abcd1234");
assert.ok(syn, "synthetische Spur fehlt");
assert.equal(syn.reg, "D-1234");
assert.ok(syn.pts.length >= 15 && syn.pts.length <= 19, "Abtastung 10 s: " + syn.pts.length);
assert.ok(syn.pts.every((p, i) => i === 0 || p[0] - syn.pts[i - 1][0] >= 10));

// ohne D1: Cron tut nichts, /history 404
await worker.scheduled({ scheduledTime: Date.now() }, { HISTORY_READ_MS: "100" }, ctx);
await Promise.all(waits.splice(0));
const r404 = await worker.fetch(new Request("https://x/history"), {}, ctx);
assert.equal(r404.status, 404);
console.log("History-Test bestanden");
process.exit(0);
