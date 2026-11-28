// EDHN Live-Verkehr, Cloudflare Worker (eine Datei, für den Dashboard-Editor). Erzeugt aus src/ mit esbuild.

// src/worker.js
import { connect as connect2 } from "cloudflare:sockets";

// src/parse.js
var POS_RE = /^([^>]+)>([^,:]+)(?:,[^:]*)?:[\/@](\d{2})(\d{2})(\d{2})h(\d{2})(\d{2}\.\d+)([NS])(.)(\d{3})(\d{2}\.\d+)([EW])(.)(?:(\d{3})\/(\d{3}))?\/A=(-?\d{5,6})(.*)$/;
var CATEGORIES = [
  "unknown",
  "glider",
  "towplane",
  "helicopter",
  "parachute",
  "dropplane",
  "hangglider",
  "paraglider",
  "powered",
  "jet",
  "ufo",
  "balloon",
  "airship",
  "uav",
  "unknown",
  "static"
];
var ADDR_TYPE_TO_DDB = { 0: null, 1: "I", 2: "F", 3: "O" };
function categoryName(type) {
  return CATEGORIES[type] ?? "unknown";
}
function parseBeacon(line, nowMs = Date.now()) {
  if (!line || line.startsWith("#")) return null;
  const m = POS_RE.exec(line.trim());
  if (!m) return null;
  const [, , , hh, mi, ss, latD, latM, ns, , lonD, lonM, ew, symbol, course, speed, alt, rest] = m;
  const comment = rest || "";
  const idm = /\bid([0-9A-Fa-f]{2})([0-9A-Fa-f]{6})\b/.exec(comment);
  if (!idm) return null;
  const flags = parseInt(idm[1], 16);
  const stealth = (flags & 128) !== 0;
  const noTrack = (flags & 64) !== 0;
  const aircraftType = flags >> 2 & 15;
  const addressType = flags & 3;
  const address = idm[2].toUpperCase();
  const w = /!W(\d)(\d)!/.exec(comment);
  const latMin = parseFloat(latM) + (w ? parseInt(w[1], 10) / 1e3 : 0);
  const lonMin = parseFloat(lonM) + (w ? parseInt(w[2], 10) / 1e3 : 0);
  let lat = parseInt(latD, 10) + latMin / 60;
  let lon = parseInt(lonD, 10) + lonMin / 60;
  if (ns === "S") lat = -lat;
  if (ew === "W") lon = -lon;
  const fpm = /([+-]\d+)fpm/.exec(comment);
  const rot = /([+-]\d+(?:\.\d+)?)rot/.exec(comment);
  const now = new Date(nowMs);
  let ts = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), +hh, +mi, +ss);
  if (ts - nowMs > 5 * 60 * 1e3) ts -= 24 * 3600 * 1e3;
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
    trackDeg: course !== void 0 ? parseInt(course, 10) % 360 : null,
    speedKmh: speed !== void 0 ? Math.round(parseInt(speed, 10) * 1.852) : null,
    climbMs: fpm ? round(parseInt(fpm[1], 10) * 508e-5, 1) : null,
    turnRate: rot ? round(parseFloat(rot[1]), 1) : null,
    symbol,
    ts
  };
}
function round(v, d) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

// src/history.js
import { connect } from "cloudflare:sockets";
var DAY_S = 24 * 3600;
var MARGIN_S = 180;
var MAX_WINDOW_S = 4 * 3600;
var SCHEMA = [
  "CREATE TABLE IF NOT EXISTS minutes (ts INTEGER PRIMARY KEY, air INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)"
];
var schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady = true;
}
var oldestAllowedS = (nowMs = Date.now()) => Math.floor(nowMs / 1e3) - DAY_S + MARGIN_S;
var sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
async function readAprsSampled(cfg, readMs, sampleMs) {
  const socket = connect({ hostname: cfg.APRS_HOST, port: +cfg.APRS_PORT });
  const writer = socket.writable.getWriter();
  const call = "EDHNH" + Math.floor(Math.random() * 9e3 + 1e3);
  const filter = `r/${cfg.CENTER_LAT}/${cfg.CENTER_LON}/${cfg.RADIUS_KM}`;
  await writer.write(new TextEncoder().encode(`user ${call} pass -1 vers edhn-live 1.1 filter ${filter}\r
`));
  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + readMs;
  const lastParsed = /* @__PURE__ */ new Map();
  const out = [];
  let buf = "";
  try {
    while (Date.now() < deadline) {
      const r = await Promise.race([reader.read(), sleep(deadline - Date.now()).then(() => ({ timeout: true }))]);
      if (r.timeout || r.done) break;
      buf += decoder.decode(r.value, { stream: true });
      let start = 0;
      let nl;
      while ((nl = buf.indexOf("\n", start)) >= 0) {
        const s = start;
        start = nl + 1;
        if (buf.charCodeAt(s) === 35) continue;
        const gt = buf.indexOf(">", s);
        if (gt < 0 || gt > nl || gt - s < 3) continue;
        const sender = buf.slice(s, gt);
        const now = Date.now();
        const last = lastParsed.get(sender);
        if (last !== void 0 && now - last < sampleMs - 250) continue;
        const line = buf.slice(s, nl);
        if (line.indexOf(" id") < 0) continue;
        const b = parseBeacon(line.replace(/\r$/, ""), now);
        if (!b) continue;
        lastParsed.set(sender, now);
        out.push(b);
      }
      buf = buf.slice(start);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
    }
    try {
      writer.releaseLock();
    } catch {
    }
    try {
      await socket.close();
    } catch {
    }
  }
  return out;
}
async function purgeOld(db, nowMs = Date.now()) {
  await db.prepare("DELETE FROM minutes WHERE ts < ?").bind(oldestAllowedS(nowMs)).run();
}
async function collectMinute(scheduledTimeMs, cfg, env, deps) {
  const db = env.DB;
  if (!db) return { skipped: "no DB binding" };
  await ensureSchema(db);
  await purgeOld(db);
  const readMs = +cfg.HISTORY_READ_MS;
  const sampleMs = +cfg.HISTORY_SAMPLE_S * 1e3;
  const beacons = await readAprsSampled(cfg, readMs, sampleMs);
  const byDev = /* @__PURE__ */ new Map();
  for (const b of beacons) {
    if (b.stealth || b.noTrack) continue;
    const k = `${b.addressType}:${b.address}`;
    let d = byDev.get(k);
    if (!d) byDev.set(k, d = { beacon: b, fixes: [] });
    const last = d.fixes[d.fixes.length - 1];
    if (last && b.ts - last.ts < sampleMs - 500) continue;
    d.fixes.push(b);
    if (b.ts >= d.beacon.ts) d.beacon = b;
  }
  const ddb = await deps.lookupDdb([...byDev.values()].map((d) => d.beacon), caches.default);
  const minuteS = Math.floor(scheduledTimeMs / 6e4) * 60;
  const elev = +cfg.ELEV_M;
  const aircraft = [];
  let air = 0;
  for (const [key, d] of byDev) {
    const b = d.beacon;
    const entry = b.ddbType ? ddb.get(`${b.ddbType}${b.address}`) : null;
    if (b.ddbType && !entry) continue;
    if (entry && entry.tracked === "N") continue;
    const identified = entry && !entry.notFound && entry.identified !== "N";
    const type = b.aircraftType || entry && entry.aircraft_type || 0;
    const category = b.aircraftType ? b.category : deps.categoryFromType(type);
    if (category === "static") continue;
    const fixes = d.fixes.filter((f) => f.ts / 1e3 - minuteS > -60 && f.ts / 1e3 - minuteS < 120).sort((x, y) => x.ts - y.ts).map((f) => [Math.round(f.ts / 1e3) - minuteS, Math.round(f.lat * 1e5), Math.round(f.lon * 1e5), f.altM]);
    if (!fixes.length) continue;
    const maxAgl = +cfg.HISTORY_AIR_MAX_AGL;
    if (d.fixes.some((f) => f.altM - elev < maxAgl && (f.altM - elev > 60 || (f.speedKmh ?? 0) > 40))) air++;
    aircraft.push({
      i: await deps.anonId(key, minuteS * 1e3),
      c: category,
      r: identified ? deps.clean(entry.registration) : null,
      n: identified ? deps.clean(entry.cn) : null,
      m: identified ? deps.clean(entry.aircraft_model) : null,
      p: fixes
    });
  }
  if (aircraft.length) {
    await db.prepare("INSERT OR REPLACE INTO minutes (ts, air, data) VALUES (?, ?, ?)").bind(minuteS, air, JSON.stringify({ t0: minuteS, a: aircraft })).run();
  }
  return { minute: minuteS, aircraft: aircraft.length, air, beacons: beacons.length };
}
async function historyIndexBody(env) {
  await ensureSchema(env.DB);
  const nowS = Math.floor(Date.now() / 1e3);
  const oldest = oldestAllowedS();
  const { results } = await env.DB.prepare("SELECT ts, air FROM minutes WHERE ts >= ? ORDER BY ts").bind(oldest).all();
  const mins = (results || []).map((r) => "[" + r.ts + "," + r.air + "]").join(",");
  return `{"now":${nowS},"oldest":${oldest},"minutes":[${mins}],"source":"Open Glider Network (ODbL)"}`;
}
function historyWindow(url, nowMs = Date.now()) {
  const nowS = Math.floor(nowMs / 1e3);
  const oldest = oldestAllowedS(nowMs);
  let to = Math.round(+url.searchParams.get("to") || nowS);
  let from = Math.round(+url.searchParams.get("from") || 0);
  if (!from) from = to - Math.min(MAX_WINDOW_S, Math.max(600, Math.round(+url.searchParams.get("minutes") || 240) * 60));
  to = Math.min(Math.max(to, oldest), nowS);
  from = Math.max(from, oldest, to - MAX_WINDOW_S);
  from = Math.floor(from / 60) * 60;
  return { from, to };
}
async function historyBody(env, win) {
  await ensureSchema(env.DB);
  const { results } = await env.DB.prepare("SELECT data FROM minutes WHERE ts >= ? AND ts <= ? ORDER BY ts").bind(win.from, win.to).all();
  const rows = (results || []).map((r) => r.data).join(",");
  return `{"from":${win.from},"to":${win.to},"rows":[${rows}],"source":"Open Glider Network (ODbL)"}`;
}

// src/weather.js
var OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
var WEATHER_SOURCE = "Open-Meteo.com (CC BY 4.0)";
function weatherUrl(cfg) {
  const q = new URLSearchParams({
    latitude: cfg.CENTER_LAT,
    longitude: cfg.CENTER_LON,
    current: "temperature_2m,dew_point_2m,cloud_cover,cloud_cover_low,wind_speed_10m,wind_direction_10m,is_day",
    wind_speed_unit: "ms",
    timezone: "UTC"
  });
  return `${OPEN_METEO}?${q}`;
}
function toWeather(om) {
  const c = om && om.current || {};
  const t = num(c.temperature_2m);
  const td = num(c.dew_point_2m);
  const base = t != null && td != null ? Math.max(0, Math.round(125 * (t - td) / 10) * 10) : null;
  return {
    cloudLowPct: num(c.cloud_cover_low),
    cloudPct: num(c.cloud_cover),
    cloudBaseM: base,
    windDirDeg: num(c.wind_direction_10m),
    windMs: num(c.wind_speed_10m),
    isDay: c.is_day == null ? null : c.is_day === 1,
    time: c.time ? c.time + "Z" : null,
    source: WEATHER_SOURCE
  };
}
function num(v) {
  return typeof v === "number" && isFinite(v) ? v : null;
}
async function getWeather(cfg) {
  const cache = caches.default;
  const key = new Request("https://weather-cache.edhn.invalid/current");
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const res = await fetch(weatherUrl(cfg), { cf: { cacheTtl: 900 } });
  if (!res.ok) throw new Error("Open-Meteo HTTP " + res.status);
  const w = toWeather(await res.json());
  await cache.put(key, new Response(JSON.stringify(w), { headers: { "cache-control": "max-age=900" } }));
  return w;
}

// src/worker.js
var DEFAULTS = {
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
  HISTORY_READ_MS: "50000",
  HISTORY_SAMPLE_S: "5",
  HISTORY_AIR_MAX_AGL: "3000"
};
var SOURCE = "Open Glider Network (ODbL)";
var DDB_URL = "https://ddb.glidernet.org/download/?j=1&t=1&device_id=";
var DDB_TTL_S = 6 * 3600;
var worker_default = {
  async fetch(request, env, ctx) {
    const cfg = { ...DEFAULTS, ...env };
    const url = new URL(request.url);
    const cors = corsHeaders(request, cfg);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: cors });
    if (url.pathname === "/traffic") {
      try {
        const snapshot = await getSnapshot(url, cfg, ctx, env);
        return json(present(snapshot, cfg), cors);
      } catch (err) {
        return json({ error: "OGN gerade nicht erreichbar", detail: String(err).slice(0, 200), aircraft: [], source: SOURCE }, cors, 503);
      }
    }
    if (url.pathname === "/history" || url.pathname === "/history/index") {
      if (!env.DB) return json({ error: "Kein Verlauf konfiguriert", rows: [] }, cors, 404);
      try {
        const isIndex = url.pathname === "/history/index";
        const win = isIndex ? null : historyWindow(url);
        const minute = Math.floor(Date.now() / 6e4);
        const key = new Request(`https://history-cache.edhn.invalid/${isIndex ? "index" : win.from + "-" + win.to}/${minute}`);
        const cache = caches.default;
        const hit = await cache.match(key);
        const body = hit ? await hit.text() : isIndex ? await historyIndexBody(env) : await historyBody(env, win);
        if (!hit) ctx.waitUntil(cache.put(key, new Response(body, { headers: { "cache-control": "max-age=60" } })));
        return new Response(body, { headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=30" } });
      } catch (err) {
        return json({ error: "Verlauf gerade nicht verf\xFCgbar", detail: String(err).slice(0, 200), rows: [] }, cors, 503);
      }
    }
    if (url.pathname === "/weather") {
      try {
        return json(await getWeather(cfg), cors, 200, 600);
      } catch (err) {
        return json({ error: "Wetter gerade nicht verf\xFCgbar", source: WEATHER_SOURCE }, cors, 503);
      }
    }
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response("EDHN Live-Verkehr. Daten: Open Glider Network (ODbL). Endpunkte: /traffic, /history, /weather", { headers: { ...cors, "content-type": "text/plain; charset=utf-8" } });
    }
    return new Response("Not found", { status: 404, headers: cors });
  },
  // Jede Minute: Verlauf für den Zeitraffer sammeln (nur mit D1-Bindung DB)
  async scheduled(event, env, ctx) {
    const cfg = { ...DEFAULTS, ...env };
    ctx.waitUntil(
      loadIdKey(env, cfg).then(() => collectMinute(event.scheduledTime || Date.now(), cfg, env, { lookupDdb, anonId, categoryFromType, clean })).then((r) => console.log("history", JSON.stringify(r))).catch((err) => console.log("history failed", String(err)))
    );
  }
};
async function getSnapshot(url, cfg, ctx, env) {
  const cache = caches.default;
  const key = new Request(new URL("/__snapshot", url).toString());
  const hit = await cache.match(key);
  const prev = hit ? await hit.json() : null;
  const ageS = prev ? (Date.now() - prev.builtAt) / 1e3 : Infinity;
  if (prev && ageS < +cfg.FRESH_S) return prev;
  if (prev && ageS < +cfg.STALE_S) {
    ctx.waitUntil(refresh(prev, cfg, cache, key, env).catch(() => {
    }));
    return prev;
  }
  return refresh(prev, cfg, cache, key, env);
}
async function refresh(prev, cfg, cache, key, env) {
  const now = Date.now();
  await loadIdKey(env, cfg);
  const beacons = await readAprs(cfg);
  const latest = /* @__PURE__ */ new Map();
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
    if (b.ddbType && !entry) continue;
    if (entry && entry.tracked === "N") continue;
    const identified = entry && !entry.notFound && entry.identified !== "N";
    const type = b.aircraftType || entry && entry.aircraft_type || 0;
    fresh.push({
      id: await anonId(`${b.addressType}:${b.address}`, b.ts),
      category: b.aircraftType ? b.category : categoryFromType(type),
      lat: b.lat,
      lon: b.lon,
      altM: b.altM,
      aglM: b.altM - +cfg.ELEV_M,
      trackDeg: b.trackDeg,
      speedKmh: b.speedKmh,
      climbMs: b.climbMs,
      turnRate: b.turnRate,
      reg: identified ? clean(entry.registration) : null,
      cn: identified ? clean(entry.cn) : null,
      model: identified ? clean(entry.aircraft_model) : null,
      ts: b.ts
    });
  }
  const byId = new Map(fresh.map((a) => [a.id, a]));
  if (prev) {
    for (const a of prev.aircraft) {
      if (!byId.has(a.id) && now - a.ts < +cfg.MAX_AGE_S * 1e3) byId.set(a.id, a);
    }
  }
  const snapshot = { builtAt: now, aircraft: [...byId.values()] };
  await cache.put(key, new Response(JSON.stringify(snapshot), { headers: { "cache-control": "max-age=300" } }));
  return snapshot;
}
function present(snapshot, cfg) {
  const now = Date.now();
  const aircraft = snapshot.aircraft.map(({ ts, ...a }) => ({ ...a, ageS: Math.max(0, Math.round((now - ts) / 1e3)) })).filter((a) => a.ageS <= +cfg.MAX_AGE_S).sort((a, b) => b.aglM - a.aglM);
  return {
    updated: new Date(snapshot.builtAt).toISOString(),
    center: { lat: +cfg.CENTER_LAT, lon: +cfg.CENTER_LON, elevM: +cfg.ELEV_M, radiusKm: +cfg.RADIUS_KM },
    aircraft,
    source: SOURCE
  };
}
async function readAprs(cfg) {
  const socket = connect2({ hostname: cfg.APRS_HOST, port: +cfg.APRS_PORT });
  const writer = socket.writable.getWriter();
  const call = "EDHNW" + Math.floor(Math.random() * 9e3 + 1e3);
  const filter = `r/${cfg.CENTER_LAT}/${cfg.CENTER_LON}/${cfg.RADIUS_KM}`;
  await writer.write(new TextEncoder().encode(`user ${call} pass -1 vers edhn-live 1.0 filter ${filter}\r
`));
  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + +cfg.READ_MS;
  const now = Date.now();
  const out = [];
  let buf = "";
  try {
    while (Date.now() < deadline) {
      const left = deadline - Date.now();
      const r = await Promise.race([reader.read(), sleep2(left).then(() => ({ timeout: true }))]);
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
    try {
      reader.releaseLock();
    } catch {
    }
    try {
      writer.releaseLock();
    } catch {
    }
    try {
      await socket.close();
    } catch {
    }
  }
  return out;
}
var DDB_INDEX = () => new Request("https://ddb-cache.edhn.invalid/index-v2");
var DDB_FOUND_TTL_MS = DDB_TTL_S * 1e3;
var DDB_NOTFOUND_TTL_MS = 3600 * 1e3;
var DDB_MAX_CHUNKS = 3;
async function lookupDdb(beacons, cache) {
  const now = Date.now();
  let index = {};
  try {
    const hit = await cache.match(DDB_INDEX());
    if (hit) index = await hit.json() || {};
  } catch {
    index = {};
  }
  const result = /* @__PURE__ */ new Map();
  const missing = /* @__PURE__ */ new Map();
  for (const b of beacons) {
    if (!b.ddbType) continue;
    const k = `${b.ddbType}${b.address}`;
    const rec = index[k];
    const ttl = rec && rec.e ? DDB_FOUND_TTL_MS : DDB_NOTFOUND_TTL_MS;
    if (rec && now - rec.t < ttl) result.set(k, rec.e || { notFound: true });
    else missing.set(b.address, b);
  }
  let changed = false;
  const ids = [...missing.keys()];
  for (let i = 0; i < ids.length && i / 50 < DDB_MAX_CHUNKS; i += 50) {
    const chunk = ids.slice(i, i + 50);
    let devices;
    try {
      const res = await fetch(DDB_URL + chunk.join(","), { cf: { cacheTtl: 600 } });
      if (!res.ok) continue;
      const data = await res.json();
      if (!data || !Array.isArray(data.devices)) continue;
      devices = data.devices;
    } catch {
      continue;
    }
    const found = new Map(devices.map((d) => [`${d.device_type}${String(d.device_id).toUpperCase()}`, d]));
    for (const addr of chunk) {
      const b = missing.get(addr);
      const k = `${b.ddbType}${b.address}`;
      const d = found.get(k);
      const e = d ? { tracked: d.tracked, identified: d.identified, registration: d.registration, cn: d.cn, aircraft_model: d.aircraft_model, aircraft_type: d.aircraft_type } : null;
      index[k] = { e, t: now };
      result.set(k, e || { notFound: true });
      changed = true;
    }
  }
  if (changed) {
    for (const k of Object.keys(index)) if (now - index[k].t > DDB_FOUND_TTL_MS) delete index[k];
    await cache.put(DDB_INDEX(), new Response(JSON.stringify(index), { headers: { "cache-control": `max-age=${DDB_TTL_S}` } }));
  }
  return result;
}
var CATS = ["unknown", "glider", "towplane", "helicopter", "parachute", "dropplane", "hangglider", "paraglider", "powered", "jet", "ufo", "balloon", "airship", "uav", "unknown", "static"];
var categoryFromType = (t) => CATS[t] ?? "unknown";
var clean = (s) => s && String(s).trim() ? String(s).trim() : null;
var sleep2 = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
var idKey = null;
var idKeySource = "";
async function loadIdKey(env, cfg) {
  if (idKey) return;
  let secret = env && env.ID_SECRET ? String(env.ID_SECRET) : "";
  if (!secret && env && env.DB) {
    try {
      await ensureSchema(env.DB);
      const fresh = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('id_secret', ?)").bind(fresh).run();
      const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'id_secret'").all();
      secret = row.results && row.results[0] ? row.results[0].value : "";
      idKeySource = "d1";
    } catch {
      secret = "";
    }
  }
  if (!secret) {
    secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    idKeySource = "isolate";
  }
  idKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret + ":" + (cfg.ID_SALT || "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function anonId(raw, tsMs = Date.now()) {
  if (!idKey) idKey = await crypto.subtle.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const day = new Date(tsMs).toISOString().slice(0, 10);
  const sig = await crypto.subtle.sign("HMAC", idKey, new TextEncoder().encode(day + "|" + raw));
  return [...new Uint8Array(sig).slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function corsHeaders(request, cfg) {
  const origin = request.headers.get("Origin") || "";
  const allowed = cfg.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.some((a) => {
    if (a === "*") return true;
    if (a.startsWith("*.")) {
      try {
        return new URL(origin).hostname.endsWith(a.slice(1));
      } catch {
        return false;
      }
    }
    return a === origin;
  });
  const h = { "Vary": "Origin", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
  if (ok) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
function json(body, cors, status = 200, maxAge = 5) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${maxAge}` }
  });
}
export {
  worker_default as default
};
