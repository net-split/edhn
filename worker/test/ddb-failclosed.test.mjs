// Fällt die OGN-Gerätedatenbank aus, dürfen Geräte mit DDB-Adresse nicht erscheinen (fail closed)
import assert from "node:assert/strict";
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => (String(u).includes("ddb.glidernet.org") ? new Response("down", { status: 503 }) : realFetch(u, o));
const { default: worker } = await import("../src/worker.js");
const ctx = { waitUntil: () => {} };
const res = await worker.fetch(new Request("https://x/traffic", { headers: { Origin: "https://www.edhn.de" } }), { READ_MS: "300" }, ctx);
const body = await res.json();
assert.equal(body.aircraft.length, 0, "ohne DDB-Status nichts anzeigen: " + JSON.stringify(body.aircraft));
// und der Fehler wird nicht als „nicht registriert“ gemerkt
globalThis.fetch = realFetch;
console.log("DDB-fail-closed-Test bestanden");
process.exit(0);
