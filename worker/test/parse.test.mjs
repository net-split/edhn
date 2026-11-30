import assert from "node:assert/strict";
import { parseBeacon } from "../src/parse.js";

const now = Date.UTC(2015, 6, 31, 12, 34, 56);

// Beispiel aus der python-ogn-client-Dokumentation
const a = parseBeacon("FLRDDDEAD>APRS,qAS,EDER:/114500h5029.86N/00956.98E'342/049/A=005524 id0ADDDEAD -454fpm -1.1rot 8.8dB 0e +51.2kHz gps4x5", now);
assert.equal(a.address, "DDDEAD");
assert.equal(a.addressType, 2);
assert.equal(a.ddbType, "F");
assert.equal(a.aircraftType, 2); // 0x0A = 0000 1010 -> Typ 2 (Schleppflugzeug), Adresse FLARM
assert.equal(a.stealth, false);
assert.equal(a.noTrack, false);
assert.ok(Math.abs(a.lat - (50 + 29.86 / 60)) < 1e-4);
assert.ok(Math.abs(a.lon - (9 + 56.98 / 60)) < 1e-4);
assert.equal(a.trackDeg, 342);
assert.equal(a.speedKmh, Math.round(49 * 1.852));
assert.equal(a.altM, Math.round(5524 * 0.3048));
assert.equal(a.climbMs, -2.3);
assert.equal(a.turnRate, -1.1);
assert.equal(a.ts, Date.UTC(2015, 6, 31, 11, 45, 0));

// Präzisionserweiterung und Segelflugzeug (id06 = Typ 1, FLARM)
const g = parseBeacon("FLR3D1234>OGFLR,qAS,Neumuenster:/131500h5404.72N\\00956.43E^076/054/A=002100 !W59! id063D1234 +198fpm +3.0rot 12.0dB 0e -2.1kHz", now);
assert.equal(g.aircraftType, 1);
assert.equal(g.category, "glider");
assert.ok(Math.abs(g.lat - (54 + 4.725 / 60)) < 1e-5);
assert.ok(Math.abs(g.lon - (9 + 56.439 / 60)) < 1e-5);

// No-Track-Bit (0x40) und Stealth-Bit (0x80)
const nt = parseBeacon("FLRAAAAAA>OGFLR,qAS,X:/131500h5404.72N/00956.43E'076/054/A=002100 id46AAAAAA +0fpm", now);
assert.equal(nt.noTrack, true);
const st = parseBeacon("FLRBBBBBB>OGFLR,qAS,X:/131500h5404.72N/00956.43E'076/054/A=002100 id86BBBBBB +0fpm", now);
assert.equal(st.stealth, true);

// Kommentare, Empfänger-Status und Empfänger-Positionen ohne id ignorieren
assert.equal(parseBeacon("# aprsc 2.1.4-g408ed49 28 Nov 2026 13:00:00 GMT GLIDERN1 1.2.3.4:14580", now), null);
assert.equal(parseBeacon("Neumuenst>OGNSDR,TCPIP*,qAC,GLIDERN2:/131500h5404.72NI00956.43E&/A=000072", now), null);
assert.equal(parseBeacon("", now), null);

// Mitternacht: Meldung 23:59:58, jetzt 00:00:05 -> Vortag
const mid = parseBeacon("FLRDDDEAD>APRS,qAS,X:/235958h5029.86N/00956.98E'342/049/A=005524 id06DDDEAD +0fpm", Date.UTC(2026, 10, 28, 0, 0, 5));
assert.equal(mid.ts, Date.UTC(2026, 10, 27, 23, 59, 58));

console.log("Alle Parser-Tests bestanden");
