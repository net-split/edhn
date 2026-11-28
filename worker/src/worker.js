// Cloudflare Worker: Live-Flugverkehr rund um EDHN aus dem Open Glider Network.
// Liefert GET /traffic als JSON (Format siehe CONTRACT.md).
//
// Regeln der OGN (https://www.glidernet.org/ogn-data-usage):
//  - Daten stehen unter ODbL, Quelle wird im JSON und auf der Website genannt.
//  - Privatsphäre-Wünsche aus der OGN-Gerätedatenbank (DDB) werden befolgt:
//    tracked=N -> Flugzeug erscheint nie; identified=N -> keine Kennung/kein Typ.
//  - Stealth- und No-Track-Bit im Funksignal -> Flugzeug erscheint nie.
//  - Live-Cache max. 5 min. Der Verlauf für den Zeitraffer (D1) hält höchstens 24 h
//    und wird bei jedem Cron-Lauf bereinigt (siehe history.js).

import { connect } from "cloudflare:sockets";
import { parseBeacon } from "./parse.js";
import { collectMinute, historyResponse } from "./history.js";
import { getWeather, WEATHER_SOURCE } from "./weather.js";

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
  HISTORY_READ_MS: "50000",
  HISTORY_SAMPLE_S: "5",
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
    if (url.pathname === "/history") {
      try {
        const cache = caches.default;
        const minute = Math.floor(Date.now() / 60000);
        const key = new Request(`https://history-cache.edhn.invalid/${minute}?${url.searchParams}`);
        const hit = await cache.match(key);
        let out = hit ? { status: 200, body: await hit.json() } : await historyResponse(url, cfg, env);
        if (!hit && out.status === 200) {
          ctx.waitUntil(cache.put(key, new Response(JSON.stringify(out.body), { headers: { "cache-control": "max-age=90" } })));
        }
        return json(out.body, cors, out.status, 60);
      } catch (err) {
        return json({ error: "Verlauf gerade nicht verfügbar", detail: String(err).slice(0, 200), tracks: [] }, cors, 503);
      }
    }
    if (url.pathname === "/weather") {
      try {
        return json(await getWeather(cfg), cors, 200, 600);
      } catch (err) {
        return json({ error: "Wetter gerade nicht verfügbar", source: WEATHER_SOURCE }, cors, 503);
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
      collectMinute(event.scheduledTime || Date.now(), cfg, env, { lookupDdb, anonId, categoryFromType, clean })
        .then((r) => console.log("history", JSON.stringify(r)))
        .catch((err) => console.log("history failed", String(err)))
    );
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

function json(body, cors, status = 200, maxAge = 5) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${maxAge}` },
  });
}
