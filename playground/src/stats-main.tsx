import * as React from "react"
import { createRoot } from "react-dom/client"
import JetztInDerLuft from "../../framer-components/JetztInDerLuft"

// Testseite für die Tagesbilanz im „Live-Band“ (1136 px und 360 px)

const now = Math.floor(Date.now() / 1000)
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
const json = (o: unknown) => "data:application/json," + encodeURIComponent(JSON.stringify(o))

// Feste Verkehrsdaten (3 Flugzeuge in der Luft), damit die Seite ohne Worker gleich aussieht
const traffic = json({
    aircraft: [
        { aglM: 820, speedKmh: 95 },
        { aglM: 1240, speedKmh: 88 },
        { aglM: 300, speedKmh: 140 },
        { aglM: 0, speedKmh: 0 },
    ],
})
const one = json({
    day, updated: now - 60, takeoffs: 1, landings: 0, airborne: 1,
    events: [{ t: now - 600, type: "takeoff", reg: null, model: null, category: "towplane", club: false, inferred: false }],
    club: [], records: { maxAgl: null, longestFlight: null }, source: "Open Glider Network (ODbL)",
})
const none = json({ day, updated: now - 60, takeoffs: 0, landings: 0, airborne: 0, events: [], club: [], records: null, source: "Open Glider Network (ODbL)" })
const stale = json({ day: "2026-01-01", updated: now - 3 * 86400, takeoffs: 5, landings: 5, events: [], club: [], records: null })

const cases: { id: string; label: string; props: any }[] = [
    { id: "fixture", label: "Fixture (stats-fixture.json), 4 Vereinsflugzeuge in der Luft", props: { dataUrl: traffic, statsUrl: "/stats-fixture.json" } },
    { id: "one", label: "1 Start, keine Landung, ohne Kennzeichen", props: { dataUrl: traffic, statsUrl: one } },
    { id: "none", label: "Heute noch keine Starts", props: { dataUrl: traffic, statsUrl: none } },
    { id: "missing", label: "statsUrl existiert nicht (404): Bilanz ausgeblendet", props: { dataUrl: traffic, statsUrl: "/gibt-es-nicht/stats" } },
    { id: "stale", label: "Veraltete Bilanz (älter als 24 h): ausgeblendet", props: { dataUrl: traffic, statsUrl: stale } },
    { id: "demo", label: "Demo (leere Daten-URL)", props: { dataUrl: "" } },
    { id: "live", label: "Live über den Proxy (/traffic, /stats abgeleitet)", props: { dataUrl: "/traffic" } },
]

function Band({ width, children }: { width: number; children: React.ReactNode }) {
    const narrow = width < 600
    return (
        <div
            style={{
                width,
                boxSizing: "border-box",
                display: "flex",
                flexDirection: narrow ? "column" : "row",
                alignItems: narrow ? "flex-start" : "center",
                justifyContent: "space-between",
                gap: narrow ? 12 : 24,
                padding: narrow ? "14px 16px" : "14px 24px",
                background: "#fff",
                borderRadius: 18,
                boxShadow: "0 1px 2px rgba(30,51,64,.06), 0 8px 24px rgba(30,51,64,.08)",
            }}
        >
            <div style={{ flex: "0 1 auto", minWidth: 0, maxWidth: "100%" }}>{children}</div>
            <a href="#" style={{ flex: "none", color: "#1E78DC", fontWeight: 600, fontSize: 15, textDecoration: "none", whiteSpace: "nowrap" }}>
                Zur Live-Karte →
            </a>
        </div>
    )
}

function App() {
    return (
        <div style={{ padding: 24, display: "grid", gap: 28 }}>
            {cases.map((c) => (
                <section key={c.id} data-case={c.id} style={{ display: "grid", gap: 10 }}>
                    <div style={{ fontSize: 12, color: "#4D5D63", fontWeight: 600 }}>{c.label}</div>
                    <div data-w="1136">
                        <Band width={1136}>
                            <JetztInDerLuft pollSeconds={30} textColor="#1E3340" fontSize={16} showDemoBadge maxAglM={3000} {...c.props} />
                        </Band>
                    </div>
                    <div data-w="360">
                        <Band width={360}>
                            <JetztInDerLuft pollSeconds={30} textColor="#1E3340" fontSize={16} showDemoBadge maxAglM={3000} {...c.props} />
                        </Band>
                    </div>
                </section>
            ))}
        </div>
    )
}

createRoot(document.getElementById("root")!).render(<App />)
