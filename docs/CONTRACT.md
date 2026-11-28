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
