// Parser für OGN-APRS-Positionsmeldungen (FLARM, OGN-Tracker, ICAO u. a.)
// Format-Beispiel:
// FLRDDDEAD>APRS,qAS,EDER:/114500h5029.86N/00956.98E'342/049/A=005524 !W62! id0ADDDEAD -454fpm -1.1rot 8.8dB 0e +51.2kHz gps4x5

const POS_RE =
  /^([^>]+)>([^,:]+)(?:,[^:]*)?:[\/@](\d{2})(\d{2})(\d{2})h(\d{2})(\d{2}\.\d+)([NS])(.)(\d{3})(\d{2}\.\d+)([EW])(.)(?:(\d{3})\/(\d{3}))?\/A=(-?\d{5,6})(.*)$/;

const CATEGORIES = [
  "unknown", "glider", "towplane", "helicopter", "parachute", "dropplane",
  "hangglider", "paraglider", "powered", "jet", "ufo", "balloon",
  "airship", "uav", "unknown", "static",
];

const ADDR_TYPE_TO_DDB = { 0: null, 1: "I", 2: "F", 3: "O" };

export function categoryName(type) {
  return CATEGORIES[type] ?? "unknown";
}

/**
 * Wandelt eine APRS-Zeile in ein Positionsobjekt um.
 * Gibt null zurück für Kommentare, Empfänger-Statusmeldungen und Unlesbares.
 * @param {string} line
 * @param {number} nowMs Referenzzeit (ms seit Epoche, UTC)
 */
export function parseBeacon(line, nowMs = Date.now()) {
  if (!line || line.startsWith("#")) return null;
  const m = POS_RE.exec(line.trim());
  if (!m) return null;
  const [, , , hh, mi, ss, latD, latM, ns, , lonD, lonM, ew, symbol, course, speed, alt, rest] = m;

  // Empfänger (Bodenstationen) nutzen das Symbol "I" bzw. "&"; die ignorieren wir.
  const comment = rest || "";
  const idm = /\bid([0-9A-Fa-f]{2})([0-9A-Fa-f]{6})\b/.exec(comment);
  if (!idm) return null;

  const flags = parseInt(idm[1], 16);
  const stealth = (flags & 0x80) !== 0;
  const noTrack = (flags & 0x40) !== 0;
  const aircraftType = (flags >> 2) & 0x0f;
  const addressType = flags & 0x03;
  const address = idm[2].toUpperCase();

  // Präzisionserweiterung !Wab!: a = 1/1000 Minute Breite, b = Länge
  const w = /!W(\d)(\d)!/.exec(comment);
  const latMin = parseFloat(latM) + (w ? parseInt(w[1], 10) / 1000 : 0);
  const lonMin = parseFloat(lonM) + (w ? parseInt(w[2], 10) / 1000 : 0);
  let lat = parseInt(latD, 10) + latMin / 60;
  let lon = parseInt(lonD, 10) + lonMin / 60;
  if (ns === "S") lat = -lat;
  if (ew === "W") lon = -lon;

  const fpm = /([+-]\d+)fpm/.exec(comment);
  const rot = /([+-]\d+(?:\.\d+)?)rot/.exec(comment);

  // Zeitstempel der Meldung (UTC, nur Uhrzeit). Liegt er in der Zukunft, ist er vom Vortag.
  const now = new Date(nowMs);
  let ts = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), +hh, +mi, +ss);
  if (ts - nowMs > 5 * 60 * 1000) ts -= 24 * 3600 * 1000;

  return {
    address,
    addressType,
    ddbType: ADDR_TYPE_TO_DDB[addressType] ?? null,
    stealth,
    noTrack,
    aircraftType,
    category: categoryName(aircraftType),
    lat: round(lat, 5),
    lon: round(lon, 5),
    altM: Math.round(parseInt(alt, 10) * 0.3048),
    trackDeg: course !== undefined ? parseInt(course, 10) % 360 : null,
    speedKmh: speed !== undefined ? Math.round(parseInt(speed, 10) * 1.852) : null,
    climbMs: fpm ? round(parseInt(fpm[1], 10) * 0.00508, 1) : null,
    turnRate: rot ? round(parseFloat(rot[1]), 1) : null,
    symbol,
    ts,
  };
}

function round(v, d) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}
