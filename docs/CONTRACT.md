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

## Verlauf für den Zeitraffer

Nur verfügbar, wenn der Worker eine D1-Bindung `DB` hat (sonst 404, die Website blendet den Zeitraffer dann aus).

### `GET {WORKER_URL}/history/index`
```json
{ "now": 1795880000, "oldest": 1795793780, "minutes": [[1795870000, 3], [1795870060, 4]], "source": "Open Glider Network (ODbL)" }
```
- `minutes`: `[Minutenbeginn in Unix-Sekunden, Zahl der Flugzeuge in der Luft]`, nur Minuten mit Daten.

### `GET {WORKER_URL}/history?from=<Unix-s>&to=<Unix-s>`
```json
{ "from": 1795866400, "to": 1795880000,
  "rows": [ { "t0": 1795870000, "a": [ { "i": "a1b2c3d4", "c": "glider", "r": "D-1621", "n": "21", "m": "ASK 21",
            "p": [[3, 5410123, 988111, 820], [8, 5410201, 988302, 826]] } ] } ],
  "source": "Open Glider Network (ODbL)" }
```
- Fenster höchstens 4 h und nie älter als 24 h (minus 3 min Sicherheitsabstand); der Worker beschneidet die Anfrage.
- `rows`: eine Zeile pro Minute; `a[].p`: `[Sekunden ab t0, Breite·1e5, Länge·1e5, Höhe MSL in m]`, etwa alle 5 s.
- `i`: anonyme ID (HMAC mit geheimem Schlüssel, wechselt täglich um 0 Uhr UTC), `c`: Kategorie, `r`/`n`/`m`: Kennzeichen, Wettbewerbskennzeichen, Typ (nur wenn identifiziert).
- Privatsphäre wie bei `/traffic`: Stealth/No-Track/DDB `tracked=N` werden nie gespeichert, `identified=N` ohne Kennung, unbekannter DDB-Status (DDB nicht erreichbar) wird nicht gespeichert.
- Antworten sind 30 bis 60 s cachebar. Die Website setzt die Spuren selbst zusammen.

## Wetter am Platz: `GET {WORKER_URL}/weather`

```json
{ "cloudLowPct": 45, "cloudPct": 60, "cloudBaseM": 660, "windDirDeg": 250, "windMs": 4.2, "isDay": true,
  "time": "2026-11-28T14:00Z", "source": "Open-Meteo.com (CC BY 4.0)" }
```

- Quelle Open-Meteo (CC BY 4.0), Abruf über den Worker, 15 min gecacht. Die Website nutzt es nur für Wolkenmenge, Wolkenbasis und Windrichtung der Wolken.
- `cloudBaseM`: Faustformel 125 m je Grad Spread (Temperatur minus Taupunkt), über Grund.

## Tagesbilanz für die Startseite: `GET {WORKER_URL}/stats`

Nur mit D1-Bindung `DB` (sonst 404). Erkannt vom minütlichen Cron: Übergang Boden/Luft im Umkreis von 3 km um EDHN.
Zählt nur Luftfahrzeuge, deren FLARM- oder OGN-Signal empfangen wird.

```json
{
  "day": "2026-11-28",
  "updated": 1795878900,
  "takeoffs": 14,
  "landings": 12,
  "airborne": 3,
  "events": [
    { "t": 1795878000, "type": "takeoff", "reg": "D-1621", "model": "ASK 21", "category": "glider", "club": true, "inferred": false },
    { "t": 1795877400, "type": "landing", "reg": null, "model": null, "category": "towplane", "club": false, "inferred": true }
  ],
  "club": [
    { "reg": "D-1621", "model": "ASK 21", "airborne": true, "aglM": 820, "lastSeen": 1795878890, "flightsToday": 3 }
  ],
  "records": {
    "maxAgl": { "aglM": 1650, "reg": "D-2833", "model": "LS-4", "t": 1795874000 },
    "longestFlight": { "minutes": 95, "reg": null, "model": null, "category": "glider", "t": 1795876000 }
  },
  "source": "Open Glider Network (ODbL)"
}
```

- `day`: lokaler Kalendertag in Europe/Berlin. `takeoffs`, `landings`, `events`, `records`, `club[].flightsToday` beziehen sich auf diesen Tag.
- `airborne`: Luftfahrzeuge in der Luft unter 3.000 m über Grund im 40-km-Umkreis, Stand letzte Cron-Minute.
- `events`: neueste zuerst, höchstens 20. `type`: `takeoff` oder `landing` (nur am Platz). `inferred: true` = aus Verschwinden bzw. Auftauchen niedrig am Platz geschlossen.
- `club`: Vereinsflugzeuge (Liste `CLUB_FLEET` im Worker), die heute empfangen wurden. Nur wenn sie in der OGN-Datenbank identifizierbar sind.
- `reg`/`model` nur bei identifizierten Geräten (DDB `identified` nicht `N`), sonst `null`. Privatsphäre wie bei `/traffic`.
- `records`: Werte des Tages oder `null`. Nichts wird länger als 24 h gespeichert.
  - `maxAgl`: höchste Höhe über Grund eines Luftfahrzeugs in der Luft im 40-km-Umkreis (ohne jet/unknown über 6.000 m), `t` = Zeit dieser Position.
  - `longestFlight`: längste Flugdauer einer heute am Platz erkannten Landung mit bekannter Startzeit, `t` = Landezeit.
- `club[].airborne`: in der Luft und in den letzten 3 min empfangen. `aglM`: letzte Höhe über Grund, `0`, wenn nicht `airborne`. `lastSeen`: letzter gespeicherter Empfang (auf etwa 3 min genau). `flightsToday`: größere Zahl aus Starts und Landungen des Tages.
- `updated`: Minute der letzten gespeicherten Verlaufszeile des Tages (sonst aktuelle Minute).
- Alle Zeiten in Unix-Sekunden.
- Cachebar 30 bis 60 s.

### Vereinsflotte (Stand Seite /flotte, 28.11.2026)
D-EIBK Piper PA-28-161 Warrior · D-ELTX Tecnam P2008 JC MkII · D-EOJT Cessna C150 · D-KSHN SF25C Turbo-Falke · D-1621 ASK 21 · D-8322 DG 505 · D-2833 LS-4 · D-9491 ASW-17 · D-8847 Club Astir 3b · D-4196 Astir CS · F-HGBZ Pipistrel Velis Electro
