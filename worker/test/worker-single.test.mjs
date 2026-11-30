import assert from "node:assert/strict";
const { default: worker } = await import("../dist/worker-single.js");
const waits = []; const ctx = { waitUntil: p => waits.push(p) };
const env = { READ_MS: "800" };
const req = new Request("https://edhn-live.example.workers.dev/traffic", { headers: { Origin: "https://www.edhn.de" } });
const res = await worker.fetch(req, env, ctx);
assert.equal(res.status, 200);
assert.equal(res.headers.get("access-control-allow-origin"), "https://www.edhn.de");
const body = await res.json();
console.log(JSON.stringify(body, null, 1));
assert.equal(body.aircraft.length, 2, "No-Track und Empfänger dürfen nicht erscheinen");
const glider = body.aircraft.find(a => a.category === "glider");
assert.equal(glider.reg, "OY-XEL"); // aus echter DDB
assert.ok(!/000000/.test(glider.id), "ID muss anonymisiert sein");
const tow = body.aircraft.find(a => a.category === "towplane");
assert.equal(tow.reg, null);
assert.match(globalThis.__login, /filter r\/54\.0787\/9\.9405\/40/);
// fremde Origin -> kein CORS-Header
const r2 = await worker.fetch(new Request("https://x/traffic", { headers: { Origin: "https://evil.example" } }), env, ctx);
assert.equal(r2.headers.get("access-control-allow-origin"), null);
// Framer-Vorschau erlaubt
const r3 = await worker.fetch(new Request("https://x/traffic", { headers: { Origin: "https://flight-club.framer.website" } }), env, ctx);
assert.equal(r3.headers.get("access-control-allow-origin"), "https://flight-club.framer.website");
console.log("Worker-Test bestanden");
process.exit(0);
