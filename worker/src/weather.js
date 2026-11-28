// Aktuelles Wetter am Platz für die Wolkendarstellung (Open-Meteo, CC BY 4.0).
// Abruf über den Worker, damit Besucher-IPs nicht an Dritte gehen; 15 min gecacht.

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
export const WEATHER_SOURCE = "Open-Meteo.com (CC BY 4.0)";

export function weatherUrl(cfg) {
  const q = new URLSearchParams({
    latitude: cfg.CENTER_LAT,
    longitude: cfg.CENTER_LON,
    current: "temperature_2m,dew_point_2m,cloud_cover,cloud_cover_low,wind_speed_10m,wind_direction_10m,is_day",
    wind_speed_unit: "ms",
    timezone: "UTC",
  });
  return `${OPEN_METEO}?${q}`;
}

/** Wandelt die Open-Meteo-Antwort in das schlanke Format für die Website. */
export function toWeather(om) {
  const c = (om && om.current) || {};
  const t = num(c.temperature_2m);
  const td = num(c.dew_point_2m);
  // Konvektive Wolkenbasis über Grund, Faustformel 125 m je Grad Spread
  const base = t != null && td != null ? Math.max(0, Math.round((125 * (t - td)) / 10) * 10) : null;
  return {
    cloudLowPct: num(c.cloud_cover_low),
    cloudPct: num(c.cloud_cover),
    cloudBaseM: base,
    windDirDeg: num(c.wind_direction_10m),
    windMs: num(c.wind_speed_10m),
    isDay: c.is_day == null ? null : c.is_day === 1,
    time: c.time ? c.time + "Z" : null,
    source: WEATHER_SOURCE,
  };
}

function num(v) {
  return typeof v === "number" && isFinite(v) ? v : null;
}

export async function getWeather(cfg) {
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
