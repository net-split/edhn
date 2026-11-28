// Grobe CPU-Abschätzung: 60 Flugzeuge, je 2 Empfänger, 1 Meldung/s, 50 s = 6000 Zeilen + Empfängerzeilen
import { parseBeacon } from "../src/parse.js";
const lines = [];
const t = new Date(); const T = [t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()].map(n => String(n).padStart(2, "0")).join("");
for (let s = 0; s < 50; s++) for (let a = 0; a < 60; a++) for (let r = 0; r < 2; r++) {
  const id = (0x100000 + a).toString(16).toUpperCase();
  lines.push(`FLR${id}>OGFLR,qAS,Rx${r}:/${T}h5405.${String(10 + a).padStart(2, "0")}N/00955.20E'120/048/A=003000 !W35! id06${id} +250fpm -12.0rot 8.${r}dB 0e +1.2kHz`);
}
for (let i = 0; i < 300; i++) lines.push(`Neumuenst>OGNSDR,TCPIP*,qAC,GLIDERN2:/${T}h5404.72NI00956.43E&/A=000072`);
const t0 = performance.now();
const last = new Map(); let parsed = 0; const sampleMs = 5000;
// Ankunftszeit simulieren: 50 s verteilt
for (let i = 0; i < lines.length; i++) {
  const line = lines[i]; const now = 1e12 + (i / lines.length) * 50000;
  if (line.charCodeAt(0) === 35) continue;
  const gt = line.indexOf(">"); if (gt < 3) continue;
  const sender = line.slice(0, gt); const l = last.get(sender);
  if (l !== undefined && now - l < sampleMs - 250) continue;
  if (line.indexOf(" id") < 0) continue;
  const b = parseBeacon(line, Date.now()); if (!b) continue; last.set(sender, now); parsed++;
}
const ms = performance.now() - t0;
console.log(JSON.stringify({ lines: lines.length, parsed, ms: +ms.toFixed(2) }));

// Tagesbilanz: Erkennung für 60 Flugzeuge mit je 10 Positionen (ohne D1-Zugriffe)
const { detectFlights } = await import("../src/stats.js");
const nowS = Math.floor(Date.now() / 1000);
const tracks = [];
const prev = new Map();
for (let a = 0; a < 60; a++) {
  const id = "ac" + a;
  tracks.push({ id, cat: "glider", reg: null, model: null, club: false, fixes: Array.from({ length: 10 }, (_, i) => ({ ts: nowS - 55 + i * 5, lat: 54.0787 + a * 0.003, lon: 9.9405 + i * 0.001, agl: a % 3 ? 400 + i * 3 : 2, speed: a % 3 ? 90 : 0, climb: 1 })) });
  prev.set(id, { id, ts: nowS - 65, state: a % 3 ? "air" : "ground", lat: 54.0787, lon: 9.9405, agl: 400, takeoff_ts: null, reg: null, model: null, cat: "glider", club: 0, max_agl: 400, max_ts: nowS - 65 });
}
const t1 = performance.now();
const r = detectFlights({ nowS, dayStartS: nowS - 36000, center: { lat: 54.0787, lon: 9.9405 }, tracks, prev, sweep: [] });
console.log(JSON.stringify({ detect: { aircraft: 60, upserts: r.upserts.length, events: r.events.length, ms: +(performance.now() - t1).toFixed(2) } }));
