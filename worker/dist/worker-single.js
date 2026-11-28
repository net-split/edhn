import { connect } from "cloudflare:sockets";
// EDHN Live-Verkehr, Cloudflare Worker (eine Datei, für den Dashboard-Editor)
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

function categoryName(type) {
  return CATEGORIES[type] ?? "unknown";
}

/**
 * Wandelt eine APRS-Zeile in ein Positionsobjekt um.
 * Gibt null zurück für Kommentare, Empfänger-Statusmeldungen und Unlesbares.
 * @param {string} line
 * @param {number} nowMs Referenzzeit (ms seit Epoche, UTC)
 */
function parseBeacon(line, nowMs = Date.now()) {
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


const DEFAULTS = {
  CENTER_LAT: "54.0787",
  CENTER_LON: "9.9405",
  ELEV_M: "22",
  RADIUS_KM: "40",
  READ_MS: "4500",
  FRESH_S: "10",
  STALE_S: "90",
  MAX_AGE_S: "120",
  APRS_HOST: "aprs.glidernet.org",
  APRS_PORT: "14580",
  ALLOWED_ORIGINS: "https://edhn.de,https://www.edhn.de,*.framer.app,*.framer.website,*.framercanvas.com,*.framer.com",
  ID_SALT: "edhn-live",
};

const SOURCE = "Open Glider Network (ODbL)";
const DDB_URL = "https://ddb.glidernet.org/download/?j=1&t=1&device_id=";
const DDB_TTL_S = 6 * 3600;

export default {
  async fetch(request, env, ctx) {
    const cfg = { ...DEFAULTS, ...env };
    const url = new URL(request.url);
    const cors = corsHeaders(request, cfg);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: cors });

    if (url.pathname === "/traffic") {
      try {
        const snapshot = await getSnapshot(url, cfg, ctx);
        return json(present(snapshot, cfg), cors);
      } catch (err) {
        return json({ error: "OGN gerade nicht erreichbar", detail: String(err).slice(0, 200), aircraft: [], source: SOURCE }, cors, 503);
      }
    }
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response("EDHN Live-Verkehr. Daten: Open Glider Network (ODbL). Endpunkt: /traffic", { headers: { ...cors, "content-type": "text/plain; charset=utf-8" } });
    }
    return new Response("Not found", { status: 404, headers: cors });
  },
};

// ---------- Snapshot mit Edge-Cache (stale-while-revalidate) ----------

async function getSnapshot(url, cfg, ctx) {
  const cache = caches.default;
  const key = new Request(new URL("/__snapshot", url).toString());
  const hit = await cache.match(key);
  const prev = hit ? await hit.json() : null;
  const ageS = prev ? (Date.now() - prev.builtAt) / 1000 : Infinity;

  if (prev && ageS < +cfg.FRESH_S) return prev;
  if (prev && ageS < +cfg.STALE_S) {
    ctx.waitUntil(refresh(prev, cfg, cache, key).catch(() => {}));
    return prev;
  }
  return refresh(prev, cfg, cache, key);
}

async function refresh(prev, cfg, cache, key) {
  const now = Date.now();
  const beacons = await readAprs(cfg);

  // Neueste Meldung pro Gerät, Stealth/No-Track sofort verwerfen
  const latest = new Map();
  for (const b of beacons) {
    if (b.stealth || b.noTrack) continue;
    const k = `${b.addressType}:${b.address}`;
    const old = latest.get(k);
    if (!old || b.ts >= old.ts) latest.set(k, b);
  }

  const ddb = await lookupDdb([...latest.values()], cache);
  const fresh = [];
  for (const b of latest.values()) {
    const entry = b.ddbType ? ddb.get(`${b.ddbType}${b.address}`) : null;
    if (entry && entry.tracked === "N") continue; // Halter will nicht verfolgt werden
    const identified = entry && entry.identified !== "N";
    const type = b.aircraftType || (entry && entry.aircraft_type) || 0;
    fresh.push({
      id: await anonId(`${b.addressType}:${b.address}`, cfg.ID_SALT),
      category: b.aircraftType ? b.category : categoryFromType(type),
      lat: b.lat, lon: b.lon,
      altM: b.altM,
      aglM: b.altM - +cfg.ELEV_M,
      trackDeg: b.trackDeg, speedKmh: b.speedKmh,
      climbMs: b.climbMs, turnRate: b.turnRate,
      reg: identified ? clean(entry.registration) : null,
      cn: identified ? clean(entry.cn) : null,
      model: identified ? clean(entry.aircraft_model) : null,
      ts: b.ts,
    });
  }

  // Lücken füllen: Flugzeuge aus dem letzten Snapshot behalten, solange jung genug
  const byId = new Map(fresh.map((a) => [a.id, a]));
  if (prev) {
    for (const a of prev.aircraft) {
      if (!byId.has(a.id) && now - a.ts < +cfg.MAX_AGE_S * 1000) byId.set(a.id, a);
    }
  }

  const snapshot = { builtAt: now, aircraft: [...byId.values()] };
  await cache.put(key, new Response(JSON.stringify(snapshot), { headers: { "cache-control": "max-age=300" } }));
  return snapshot;
}

function present(snapshot, cfg) {
  const now = Date.now();
  const aircraft = snapshot.aircraft
    .map(({ ts, ...a }) => ({ ...a, ageS: Math.max(0, Math.round((now - ts) / 1000)) }))
    .filter((a) => a.ageS <= +cfg.MAX_AGE_S)
    .sort((a, b) => b.aglM - a.aglM);
  return {
    updated: new Date(snapshot.builtAt).toISOString(),
    center: { lat: +cfg.CENTER_LAT, lon: +cfg.CENTER_LON, elevM: +cfg.ELEV_M, radiusKm: +cfg.RADIUS_KM },
    aircraft,
    source: SOURCE,
  };
}

// ---------- OGN-APRS lesen ----------

async function readAprs(cfg) {
  const socket = connect({ hostname: cfg.APRS_HOST, port: +cfg.APRS_PORT });
  const writer = socket.writable.getWriter();
  const call = "EDHNW" + Math.floor(Math.random() * 9000 + 1000);
  const filter = `r/${cfg.CENTER_LAT}/${cfg.CENTER_LON}/${cfg.RADIUS_KM}`;
  await writer.write(new TextEncoder().encode(`user ${call} pass -1 vers edhn-live 1.0 filter ${filter}\r\n`));

  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + +cfg.READ_MS;
  const now = Date.now();
  const out = [];
  let buf = "";
  try {
    while (Date.now() < deadline) {
      const left = deadline - Date.now();
      const r = await Promise.race([reader.read(), sleep(left).then(() => ({ timeout: true }))]);
      if (r.timeout || r.done) break;
      buf += decoder.decode(r.value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        const b = parseBeacon(line, now);
        if (b) out.push(b);
      }
    }
  } finally {
    try { reader.releaseLock(); } catch {}
    try { writer.releaseLock(); } catch {}
    try { await socket.close(); } catch {}
  }
  return out;
}

// ---------- OGN-Gerätedatenbank (nur die gesehenen Geräte, 6 h gecacht) ----------

async function lookupDdb(beacons, cache) {
  const result = new Map();
  const missing = [];
  for (const b of beacons) {
    if (!b.ddbType) continue;
    const k = `${b.ddbType}${b.address}`;
    if (result.has(k)) continue;
    const hit = await cache.match(ddbKey(k));
    if (hit) result.set(k, await hit.json());
    else missing.push(b);
  }
  if (missing.length) {
    const ids = [...new Set(missing.map((b) => b.address))];
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const res = await fetch(DDB_URL + chunk.join(","), { cf: { cacheTtl: 600 } });
      const data = res.ok ? await res.json() : { devices: [] };
      const found = new Map(data.devices.map((d) => [`${d.device_type}${d.device_id.toUpperCase()}`, d]));
      for (const b of missing.filter((m) => chunk.includes(m.address))) {
        const k = `${b.ddbType}${b.address}`;
        const entry = found.get(k) || { notFound: true };
        result.set(k, entry);
        await cache.put(ddbKey(k), new Response(JSON.stringify(entry), { headers: { "cache-control": `max-age=${DDB_TTL_S}` } }));
      }
    }
  }
  return result;
}

const ddbKey = (k) => new Request(`https://ddb-cache.edhn.invalid/${k}`);

// ---------- Hilfsfunktionen ----------

const CATS = ["unknown","glider","towplane","helicopter","parachute","dropplane","hangglider","paraglider","powered","jet","ufo","balloon","airship","uav","unknown","static"];
const categoryFromType = (t) => CATS[t] ?? "unknown";
const clean = (s) => (s && String(s).trim() ? String(s).trim() : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

async function anonId(raw, salt) {
  const data = new TextEncoder().encode(`${salt}:${raw}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash).slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function corsHeaders(request, cfg) {
  const origin = request.headers.get("Origin") || "";
  const allowed = cfg.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.some((a) => {
    if (a === "*") return true;
    if (a.startsWith("*.")) {
      try { return new URL(origin).hostname.endsWith(a.slice(1)); } catch { return false; }
    }
    return a === origin;
  });
  const h = { "Vary": "Origin", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
  if (ok) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function json(body, cors, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=5" },
  });
}
