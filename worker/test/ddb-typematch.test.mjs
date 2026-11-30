// FLARM sendet ICAO-Adresse (Typ I), DDB-Eintrag steht als „F“: trotzdem zuordnen (Kennzeichen und Privatsphäre)
import assert from "node:assert/strict";
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  if (String(u).includes("ddb.glidernet.org")) {
    return new Response(JSON.stringify({ devices: [
      { device_type: "F", device_id: "3ECC3B", registration: "D-KSHN", cn: "", aircraft_model: "SF-25", aircraft_type: "1", tracked: "Y", identified: "Y" },
      { device_type: "F", device_id: "3ECC3C", registration: "D-XXXX", cn: "", aircraft_model: "X", aircraft_type: "1", tracked: "N", identified: "Y" },
    ] }), { headers: { "content-type": "application/json" } });
  }
  return realFetch(u, o);
};
const sockets = await import("cloudflare:sockets");
const t = new Date(); const T = [t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()].map((n) => String(n).padStart(2, "0")).join("");
sockets.setLines?.([
  `ICA3ECC3B>OGFLR,qAS,Neumuenster:/${T}h5405.10N/00955.20E'120/048/A=003000 !W35! id053ECC3B +250fpm -12.0rot`,
  `ICA3ECC3C>OGFLR,qAS,Neumuenster:/${T}h5405.20N/00955.30E'120/048/A=003000 !W35! id053ECC3C +250fpm -12.0rot`,
]);
const { default: worker } = await import("../src/worker.js");
const res = await worker.fetch(new Request("https://x/traffic", { headers: { Origin: "https://www.edhn.de" } }), { READ_MS: "300" }, { waitUntil: () => {} });
const body = await res.json();
const regs = body.aircraft.map((a) => a.reg);
assert.ok(regs.includes("D-KSHN"), "ICAO-Adresse über F-Eintrag gefunden: " + JSON.stringify(body.aircraft));
assert.ok(!regs.includes("D-XXXX") && body.aircraft.length === 1, "tracked=N gilt auch bei Typ-Abweichung");
console.log("DDB-Typ-Test bestanden");
process.exit(0);
