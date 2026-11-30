# EDHN Live-Verkehr (Cloudflare Worker)

Liefert den aktuellen Flugverkehr im Umkreis von 40 km um den Flugplatz Neumünster (EDHN) aus dem Open Glider Network als JSON für die Website.

- Live: https://edhn-live.mail-272.workers.dev/traffic
- Cloudflare-Konto: Konto des Website-Betreuers (Zugangsdaten nicht im Repo), Worker „edhn-live“
- Datenformat: siehe CONTRACT.md

## So funktioniert es
1. Ein Besucher ruft `/traffic` auf.
2. Ist der letzte Stand jünger als 10 s, kommt er sofort aus dem Edge-Cache. Bis 90 s alt wird er sofort ausgeliefert und im Hintergrund erneuert.
3. Sonst verbindet sich der Worker 4,5 s lang mit `aprs.glidernet.org:14580` (Filter `r/54.0787/9.9405/40`), liest die Positionsmeldungen und schließt die Verbindung.
4. Für jedes gesehene Gerät wird die OGN-Gerätedatenbank abgefragt (6 h gecacht).

## Datenschutz und OGN-Regeln
- Stealth- oder No-Track-Bit im Funksignal: Flugzeug wird verworfen.
- DDB `tracked=N`: Flugzeug wird verworfen.
- DDB `identified=N` oder nicht registriert: kein Kennzeichen, kein Typ.
- Geräteadressen werden nur gehasht ausgegeben.
- Nichts wird länger als 5 Minuten zwischengespeichert. Quelle „Open Glider Network (ODbL)“ steht im JSON und muss auf der Website genannt werden.

## Einstellungen (Cloudflare → Worker → Settings → Variables, optional)
`CENTER_LAT`, `CENTER_LON`, `ELEV_M`, `RADIUS_KM`, `READ_MS`, `FRESH_S`, `STALE_S`, `MAX_AGE_S`, `ALLOWED_ORIGINS` (Komma-Liste, `*.domain` erlaubt).

## Entwickeln
```
npm test                 # alle Tests (Parser, Wetter, Worker, Verlauf, DDB, Tagesbilanz)
node --import ./test/mock/register.mjs test/worker.test.mjs   # Worker-Test mit simuliertem APRS
npx wrangler deploy      # Deployment per CLI (alternativ dist/worker-single.js im Dashboard einfügen)
```
`dist/worker-single.js` ist die Ein-Datei-Fassung für den Dashboard-Editor.

## Später sinnvoll
- Eigene Adresse, z. B. `live.edhn.de`, über Cloudflare „Custom Domains“, sobald edhn.de bei Cloudflare liegt oder ein CNAME gesetzt werden kann.
- Cloudflare-Konto auf ein Vereinskonto übertragen.

## Zeitraffer-Verlauf (seit Dezember 2026)
- Cron jede Minute (`[triggers] crons = ["* * * * *"]`): liest ca. 50 s den OGN-Strom, speichert pro Flugzeug höchstens alle 5 s eine Position.
- Speicher: Cloudflare D1, Datenbank `edhn-live-history`, Bindung `DB`, Tabelle `minutes(ts, data)`, eine Zeile pro Minute, dazu `ac_state` und `events` für die Tagesbilanz. Alles älter als 24 h wird bei jedem Lauf gelöscht.
- Endpunkte: `/history` (Zeitraffer), `/stats` (Tagesbilanz), `/weather` (Open-Meteo, für die Wolken). Format: siehe `docs/CONTRACT.md`.
- Einrichtung: `npx wrangler d1 create edhn-live-history`, die ausgegebene `database_id` in `wrangler.toml` eintragen, dann `npx wrangler deploy`.
- Free-Plan-Grenzen: D1 ca. 2.900 geschriebene Zeilen pro Tag (Limit 100.000), Cron 10 ms CPU pro Lauf. Lasttest: 6.300 Zeilen in ca. 7 ms (`node test/bench.mjs`). Falls im Dashboard `exceededCpu` auftaucht, `HISTORY_READ_MS` senken (z. B. 30000).
- Tests: `npm test`.

## Tagesbilanz `/stats` (Starts, Landungen, Vereinsflugzeuge)
- Der minütliche Cron wertet nach dem Sammeln pro anonymer ID die Positionen des Laufs aus (`src/stats.js`, reine Funktion `detectFlights`) und schreibt alles zusammen mit der Verlaufszeile in einem einzigen `db.batch`.
- Tabellen: `ac_state` (Zustand pro anonymer ID: Boden/Luft, letzte Position, Startzeit, Tageshöchstwert; `WITHOUT ROWID`, Index auf `ts`) und `events` (Start/Landung mit Kennung nur bei identifizierten Geräten, Index auf `ts`). Beide werden im Purge-Schritt jedes Crons auf 24 h gekürzt.
- Regeln: Nahbereich 3 km um den Platzmittelpunkt. In der Luft bei AGL > 60 m oder > 55 km/h, am Boden bei AGL < 30 m und < 25 km/h, dazwischen bleibt der vorige Zustand. Boden → Luft im Nahbereich = Start, Luft → Boden im Nahbereich = Landung, Außenlandungen zählen nicht. Erstkontakt (oder Wiederauftauchen nach > 4 min) niedrig (< 150 m) und steigend am Platz = Start mit `inferred: true`. Seit > 4 min nicht gesehen, letzte Position niedrig am Platz = Landung mit `inferred: true` zur Zeit der letzten Position. Flugdauer bei Landungen, wenn die Startzeit bekannt ist. Tageshöchstwert ohne jet/unknown über 6.000 m.
- Vereinsflotte: Konstante `CLUB_FLEET` in `src/stats.js` (11 Flugzeuge laut CONTRACT.md). Vergleich über die normierte Kennung (Großbuchstaben, ohne Bindestrich/Leerzeichen), nur bei identifizierten Geräten. Typbezeichnung kommt dann aus der Flottenliste.
- `GET /stats`: Kalendertag Europe/Berlin, nie älter als 24 h, ein `db.batch` mit acht kleinen SQL-Abfragen, Cache pro Minute, `Cache-Control: public, max-age=30`, ohne D1 404.
- Schreibbudget (D1 Free: 100.000 Zeilen pro Tag). Eine `ac_state`-Zeile wird nur geschrieben bei Zustandswechsel, neuer Kennung, neuem Tageshöchstwert (ab 25 m Zuwachs), in der Luft im Nahbereich (jede Minute, für die Landeerkennung) und sonst als Auffrischung: in der Luft unter 3.000 m alle 2 min, am Boden alle 3 min, darüber alle 10 min. Hohe Jets/unknown über 6.000 m ohne Vorgeschichte bekommen gar keine Zeile. Schätzung für einen starken Flugtag: 25 Flugzeuge gleichzeitig in der Luft über 10 h ca. 9.000 Schreibvorgänge, 10 geparkte Geräte ca. 2.000, 30 Durchreisende über 3.000 m rund um die Uhr ca. 4.300, Erstkontakte ca. 500, zusammen ca. 16.000; mit Index-Einträgen (D1 zählt sie mit) ca. 32.000. Dazu Ereignisse (einige Hundert, je 3 Zeilen mit Indizes), die Löschungen nach 24 h (ca. 1.000) und der Verlauf (ca. 2.900). Insgesamt ca. 37.000 pro Tag, an ruhigen Tagen deutlich weniger. Der Test `test/stats.test.mjs` prüft das Budget an einem kreisenden Segler und einem geparkten Flugzeug (25 Zeilen in 30 min statt 60).
- CPU: ein SELECT zum Laden (Primärschlüssel plus `ts`-Index), Auswertung in JS (`node test/bench.mjs`: 60 Flugzeuge in ca. 0,6 ms), ein `db.batch` zum Schreiben.
- Grenzen: Die anonyme ID wechselt um 0 Uhr UTC (1 bzw. 2 Uhr Ortszeit); ein Flug über diese Grenze zählt als neuer Erstkontakt. Durchstarten ohne Abbremsen unter 25 km/h und Tiefüberflüge werden nicht als Landung gezählt. Eine Empfangslücke niedrig am Platz (> 4 min) wird als geschlossene Landung gezählt; taucht das Flugzeug danach hoch wieder auf, wird kein Start gezählt. Erkannt wird nur, wer FLARM oder OGN sendet und empfangen wird. Der Tageshöchstwert gilt für alle Luftfahrzeuge im 40-km-Umkreis außer jet/unknown über 6.000 m, also auch für Motorflugzeuge auf Reiseflughöhe.
