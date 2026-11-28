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
