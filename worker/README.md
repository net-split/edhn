# EDHN Live-Verkehr (Cloudflare Worker)

Liefert den aktuellen Flugverkehr im Umkreis von 40 km um den Flugplatz Neumünster (EDHN) aus dem Open Glider Network als JSON für die Website.

- Live: https://edhn-live.mail-272.workers.dev/traffic
- Cloudflare-Konto: Konto von Leon (Zugangsdaten nicht im Repo), Worker „edhn-live“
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
npm test                 # Parser-Tests
node --import ./test/mock/register.mjs test/worker.test.mjs   # Worker-Test mit simuliertem APRS
npx wrangler deploy      # Deployment per CLI (alternativ dist/worker-single.js im Dashboard einfügen)
```
`dist/worker-single.js` ist die Ein-Datei-Fassung für den Dashboard-Editor.

## Später sinnvoll
- Eigene Adresse, z. B. `live.edhn.de`, über Cloudflare „Custom Domains“, sobald edhn.de bei Cloudflare liegt oder ein CNAME gesetzt werden kann.
- Cloudflare-Konto auf ein Vereinskonto übertragen.

## Zeitraffer-Verlauf (seit Dezember 2026)
- Cron jede Minute (`[triggers] crons = ["* * * * *"]`): liest ca. 50 s den OGN-Strom, speichert pro Flugzeug höchstens alle 5 s eine Position.
- Speicher: Cloudflare D1, Datenbank `edhn-live-history`, Bindung `DB`, Tabelle `minutes(ts, data)`, eine Zeile pro Minute. Alles älter als 24 h wird bei jedem Lauf gelöscht.
- Endpunkte: `/history` (Zeitraffer), `/weather` (Open-Meteo, für die Wolken). Format: siehe `docs/CONTRACT.md`.
- Einrichtung: `npx wrangler d1 create edhn-live-history`, die ausgegebene `database_id` in `wrangler.toml` eintragen, dann `npx wrangler deploy`.
- Free-Plan-Grenzen: D1 ca. 2.900 geschriebene Zeilen pro Tag (Limit 100.000), Cron 10 ms CPU pro Lauf. Lasttest: 6.300 Zeilen in ca. 7 ms (`node test/bench.mjs`). Falls im Dashboard `exceededCpu` auftaucht, `HISTORY_READ_MS` senken (z. B. 30000).
- Tests: `npm test`.
