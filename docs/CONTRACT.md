# EDHN Live-Verkehr: Datenformat zwischen Worker und Website

Endpoint: `GET {WORKER_URL}/traffic` (JSON, CORS für edhn.de, Framer-Vorschau-Domains)

```json
{
  "updated": "2026-11-28T13:05:00Z",
  "center": { "lat": 54.0787, "lon": 9.9405, "elevM": 22, "radiusKm": 40 },
  "aircraft": [
    {
      "id": "a1b2c3d4",
      "category": "glider",
      "lat": 54.1012, "lon": 9.8811,
      "altM": 820, "aglM": 798,
      "trackDeg": 270, "speedKmh": 95,
      "climbMs": 1.8, "turnRate": -3.1,
      "reg": "D-1621", "cn": "21", "model": "ASK 21",
      "ageS": 2
    }
  ],
  "source": "Open Glider Network (ODbL)"
}
```

- `id`: anonymisierte, stabile Kennung (Hash), nie die echte Geräteadresse.
- `category`: glider, towplane, helicopter, parachute, dropplane, hangglider, paraglider, powered, jet, ufo, balloon, airship, uav, static, unknown.
- `reg`, `cn`, `model` fehlen (null), wenn der Halter in der OGN-Datenbank „nicht identifizieren“ gewählt hat oder das Gerät nicht registriert ist.
- Geräte mit „nicht verfolgen“ (DDB tracked=N), Stealth- oder No-Track-Bit werden vom Worker entfernt und erscheinen nie.
- `ageS`: Alter der Position in Sekunden (max. 120).
- Daten sind höchstens wenige Minuten alt und werden nicht gespeichert (OGN-Regel: nichts älter als 24 h weitergeben).
- Flugplatz EDHN: 54.0787 N, 9.9405 E, 22 m (72 ft). Piste 08/26 Asphalt 600 m, Kurs 076°/256°. Graspiste 01/19 485 m, Kurs 005°/185°.
- „In der Luft“ gilt: aglM > 50 oder speedKmh > 40.
- Pflicht-Hinweis auf der Seite: „Daten: Open Glider Network (ODbL)“ mit Link https://www.glidernet.org

## Verlauf für den Zeitraffer: `GET {WORKER_URL}/history?minutes=1440&step=10`

Nur verfügbar, wenn der Worker eine D1-Bindung `DB` hat (sonst 404, die Website blendet den Zeitraffer dann aus).

```json
{
  "from": "2026-11-27T15:00:00.000Z",
  "to": "2026-11-28T15:00:00.000Z",
  "step": 10,
  "tracks": [
    { "id": "a1b2c3d4", "category": "glider", "reg": "D-1621", "cn": "21", "model": "ASK 21",
      "pts": [[3600, 54.10123, 9.88111, 820], [3610, 54.10201, 9.88302, 826]] }
  ],
  "source": "Open Glider Network (ODbL)"
}
```

- `pts`: `[Sekunden seit from, Breite, Länge, Höhe MSL in m]`, Abstand mindestens `step` Sekunden.
- `minutes`: 10 bis 1440. Nie älter als 24 h (OGN-Regel), ältere Daten werden jede Minute gelöscht.
- Privatsphäre wie bei `/traffic`: Stealth/No-Track/DDB `tracked=N` werden nie gespeichert, `identified=N` ohne Kennung.
- Antwort ist 60 s cachebar.

## Wetter am Platz: `GET {WORKER_URL}/weather`

```json
{ "cloudLowPct": 45, "cloudPct": 60, "cloudBaseM": 660, "windDirDeg": 250, "windMs": 4.2, "isDay": true,
  "time": "2026-11-28T14:00Z", "source": "Open-Meteo.com (CC BY 4.0)" }
```

- Quelle Open-Meteo (CC BY 4.0), Abruf über den Worker, 15 min gecacht. Die Website nutzt es nur für Wolkenmenge, Wolkenbasis und Windrichtung der Wolken.
- `cloudBaseM`: Faustformel 125 m je Grad Spread (Temperatur minus Taupunkt), über Grund.
