import * as React from "react"
import { addPropertyControls, ControlType } from "framer"

// Kompakte Live-Anzeige für die Startseite mit Tagesbilanz (Daten: Open Glider Network, ODbL)

type Aircraft = { aglM?: number | null; altM?: number | null; speedKmh?: number | null }

type StatsEvent = { t: number; type: "takeoff" | "landing"; reg?: string | null; model?: string | null; category?: string | null }
type StatsClub = { reg?: string | null; model?: string | null; airborne?: boolean; lastSeen?: number }
type StatsRecord = { aglM?: number; minutes?: number; reg?: string | null; model?: string | null; category?: string | null; t?: number } | null
type Stats = {
    day: string
    updated: number
    takeoffs: number
    landings: number
    events: StatsEvent[]
    club: StatsClub[]
    records: { maxAgl?: StatsRecord; longestFlight?: StatsRecord } | null
}

const DEFAULT_URL = "https://edhn-live.mail-272.workers.dev/traffic"
const TZ = "Europe/Berlin"
const DAY_S = 24 * 3600
const STATS_POLL_MS = 60000
const NOTE = "Gezählt werden Starts und Landungen von Flugzeugen mit FLARM- oder OGN-Gerät"
const SOURCE = "Open Glider Network (ODbL)"

const C = { sky: "#1E78DC", skySoft: "#EAF3FD", green: "#2F7D4F", greenSoft: "#E7F2EB", ink: "#1E3340", ink2: "#4D5D63", line: "#D5DCDF", grey: "#9AA6AB" }

const CATEGORY_DE: Record<string, string> = {
    glider: "Segelflugzeug",
    towplane: "Schleppflugzeug",
    helicopter: "Hubschrauber",
    parachute: "Fallschirmspringer",
    dropplane: "Absetzflugzeug",
    hangglider: "Hängegleiter",
    paraglider: "Gleitschirm",
    powered: "Motorflugzeug",
    jet: "Jet",
    balloon: "Ballon",
    airship: "Luftschiff",
    uav: "Drohne",
}

function resolveUrl(raw: string) {
    const s = (raw || "").trim()
    if (!s) return ""
    try {
        const u = new URL(s)
        if (u.pathname === "/" || u.pathname === "") u.pathname = "/traffic"
        return u.toString()
    } catch (e) {
        return s
    }
}

// /stats aus der Daten-URL ableiten: …/traffic → …/stats
function deriveStatsUrl(trafficUrl: string) {
    if (!trafficUrl) return ""
    const [base, query] = trafficUrl.split("?")
    if (/\/traffic\/?$/.test(base)) return base.replace(/\/traffic\/?$/, "/stats") + (query ? "?" + query : "")
    return ""
}

function berlinDay(ms: number) {
    // en-CA liefert JJJJ-MM-TT
    return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms))
}

function berlinTime(s: number) {
    return new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(s * 1000))
}

const nf = new Intl.NumberFormat("de-DE")

function plural(n: number, one: string, many: string) {
    return n === 1 ? one : many
}

function craftName(reg?: string | null, model?: string | null, category?: string | null) {
    if (reg && model) return `${reg} (${model})`
    if (reg) return reg
    if (model) return model
    return CATEGORY_DE[category || ""] || "Luftfahrzeug"
}

function typeLabel(model?: string | null, category?: string | null) {
    return model || CATEGORY_DE[category || ""] || ""
}

function durationText(min: number) {
    const m = Math.round(min)
    const h = Math.floor(m / 60)
    const r = m % 60
    if (h === 0) return `${r} min`
    return r === 0 ? `${h} h` : `${h} h ${r} min`
}

function num(v: unknown) {
    const n = Number(v)
    return Number.isFinite(n) ? n : 0
}

// Antwort prüfen; nichts weitergeben, was älter als 24 h ist oder nicht zum heutigen Tag gehört
function parseStats(json: any, nowMs: number): Stats | null {
    if (!json || typeof json !== "object") return null
    const updated = num(json.updated)
    const nowS = nowMs / 1000
    if (!updated || nowS - updated > DAY_S) return null
    if (typeof json.day !== "string" || json.day !== berlinDay(nowMs)) return null
    const fresh = (t: unknown) => num(t) > 0 && nowS - num(t) <= DAY_S
    const rec = (r: any): StatsRecord => (r && typeof r === "object" && fresh(r.t) ? r : null)
    return {
        day: json.day,
        updated,
        takeoffs: Math.max(0, Math.round(num(json.takeoffs))),
        landings: Math.max(0, Math.round(num(json.landings))),
        events: (Array.isArray(json.events) ? json.events : []).filter((e: any) => e && (e.type === "takeoff" || e.type === "landing") && fresh(e.t)),
        club: (Array.isArray(json.club) ? json.club : []).filter((c: any) => c && typeof c.reg === "string" && c.reg),
        records: json.records ? { maxAgl: rec(json.records.maxAgl), longestFlight: rec(json.records.longestFlight) } : null,
    }
}

// Demo: entspricht der Simulation in „Live-Verkehr 3D“ (5 Segelflugzeuge, Schlepp, Motorsegler)
const DEMO_COUNT = 7

function demoStats(nowMs: number): Stats {
    const now = Math.floor(nowMs / 1000)
    return {
        day: berlinDay(nowMs),
        updated: now,
        takeoffs: 9,
        landings: 7,
        events: [{ t: now - 23 * 60, type: "takeoff", reg: "DEMO 1", model: "ASK 21", category: "glider" }],
        club: [
            { reg: "DEMO 1", airborne: true, lastSeen: now },
            { reg: "DEMO 2", airborne: true, lastSeen: now },
        ],
        records: {
            maxAgl: { aglM: 1240, reg: null, model: null, category: "glider", t: now - 50 * 60 },
            longestFlight: { minutes: 72, reg: null, model: null, category: "glider", t: now - 40 * 60 },
        },
    }
}

type State = { kind: "loading" } | { kind: "count"; n: number; demo: boolean }
type StatsState = { kind: "idle" } | { kind: "ok"; stats: Stats } | { kind: "failed" }

const srOnly: React.CSSProperties = {
    position: "absolute",
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
    border: 0,
}

/**
 * @framerSupportedLayoutWidth auto
 * @framerSupportedLayoutHeight auto
 */
export default function JetztInDerLuft(props: {
    dataUrl: string
    pollSeconds: number
    textColor: string
    fontSize: number
    showDemoBadge: boolean
    maxAglM: number
    statsUrl?: string
    showStats?: boolean
    style?: React.CSSProperties
}) {
    const { dataUrl = DEFAULT_URL, pollSeconds = 30, textColor = "#1E3340", fontSize = 16, showDemoBadge = true, maxAglM = 3000, statsUrl = "", showStats = true, style } = props
    const url = resolveUrl(dataUrl)
    const sUrl = showStats ? (statsUrl || "").trim() || deriveStatsUrl(url) : ""
    const lim = Number(maxAglM) > 0 ? Number(maxAglM) : 3000
    const [state, setState] = React.useState<State>(url ? { kind: "loading" } : { kind: "count", n: DEMO_COUNT, demo: true })
    const [statsState, setStatsState] = React.useState<StatsState>({ kind: "idle" })
    const [open, setOpen] = React.useState(false)
    const moreId = React.useId()

    React.useEffect(() => {
        if (!url) {
            setState({ kind: "count", n: DEMO_COUNT, demo: true })
            return
        }
        let cancelled = false
        let timer = 0
        let ctrl: AbortController | null = null
        const interval = Math.max(10, Number(pollSeconds) || 30) * 1000
        const tick = async () => {
            if (!document.hidden) {
                try {
                    ctrl = new AbortController()
                    const c = ctrl
                    const to = window.setTimeout(() => c.abort(), 8000)
                    const res = await fetch(url, { signal: c.signal, headers: { Accept: "application/json" } })
                    window.clearTimeout(to)
                    if (!res.ok) throw new Error("HTTP " + res.status)
                    const json = await res.json()
                    const list: Aircraft[] = Array.isArray(json && json.aircraft) ? json.aircraft : []
                    const n = list.filter((a) => {
                        const agl = a.aglM ?? Math.max(0, (a.altM ?? 22) - 22)
                        return ((a.aglM ?? 0) > 50 || (a.speedKmh ?? 0) > 40) && agl <= lim
                    }).length
                    if (!cancelled) setState({ kind: "count", n, demo: false })
                } catch (e) {
                    // Live-Quelle nicht erreichbar: Demo-Wert mit Hinweis
                    if (!cancelled) setState({ kind: "count", n: DEMO_COUNT, demo: true })
                }
            }
            if (!cancelled) timer = window.setTimeout(tick, interval)
        }
        tick()
        return () => {
            cancelled = true
            window.clearTimeout(timer)
            if (ctrl) ctrl.abort()
        }
    }, [url, pollSeconds, lim])

    // Tagesbilanz: jede Minute, pausiert im Hintergrund-Tab
    React.useEffect(() => {
        setStatsState({ kind: "idle" })
        if (!sUrl) return
        let cancelled = false
        let timer = 0
        let last = 0
        let stopped = false
        let delay = STATS_POLL_MS
        let ctrl: AbortController | null = null
        const load = async () => {
            last = Date.now()
            try {
                ctrl = new AbortController()
                const c = ctrl
                const to = window.setTimeout(() => c.abort(), 8000)
                const res = await fetch(sUrl, { signal: c.signal, headers: { Accept: "application/json" } })
                window.clearTimeout(to)
                if (res.status === 404) stopped = true // kein /stats am Worker: nicht weiter fragen
                if (!res.ok) throw new Error("HTTP " + res.status)
                const stats = parseStats(await res.json(), Date.now())
                delay = STATS_POLL_MS
                if (!cancelled) setStatsState(stats ? { kind: "ok", stats } : { kind: "failed" })
            } catch (e) {
                delay = Math.min(delay * 2, 10 * 60 * 1000)
                // /stats fehlt (404) oder ist nicht erreichbar: Bilanz still ausblenden
                if (!cancelled) setStatsState({ kind: "failed" })
            }
        }
        const tick = async () => {
            if (!document.hidden) await load()
            if (!cancelled && !stopped) timer = window.setTimeout(tick, delay)
        }
        const onVis = () => {
            if (!document.hidden && !stopped && Date.now() - last > STATS_POLL_MS) load()
        }
        tick()
        document.addEventListener("visibilitychange", onVis)
        return () => {
            cancelled = true
            window.clearTimeout(timer)
            document.removeEventListener("visibilitychange", onVis)
            if (ctrl) ctrl.abort()
        }
    }, [sUrl])

    const demo = state.kind === "count" && state.demo
    let stats: Stats | null = null
    let statsDemo = false
    if (showStats) {
        const nowMs = Date.now()
        if (statsState.kind === "ok" && statsState.stats.day === berlinDay(nowMs) && nowMs / 1000 - statsState.stats.updated < DAY_S) stats = statsState.stats
        // Demo-Bilanz nur ohne Datenquelle oder wenn der Worker ganz ausfällt, und nur sichtbar als Demo markiert
        else if (demo && showDemoBadge && (!sUrl || statsState.kind === "failed")) {
            stats = demoStats(nowMs)
            statsDemo = true
        }
    }

    const active = state.kind === "count" && state.n > 0
    const dot = active ? C.green : C.grey
    let text: React.ReactNode = "Live-Verkehr rund um EDHN"
    if (state.kind === "count") {
        text =
            state.n === 0 ? (
                "Gerade ist niemand in der Luft"
            ) : (
                <>
                    Jetzt in der Luft:{" "}
                    <strong style={{ fontWeight: 700, fontFamily: "Archivo, Inter, sans-serif", fontVariantNumeric: "tabular-nums" }}>{state.n}</strong>{" "}
                    {state.n === 1 ? "Flugzeug" : "Flugzeuge"} rund um EDHN
                </>
            )
    }

    const small = Math.max(12, Math.round(fontSize * 0.875))
    const strong: React.CSSProperties = { fontWeight: 650, color: textColor, fontVariantNumeric: "tabular-nums" }
    const items: { k: string; node: React.ReactNode; id?: string }[] = []
    const add = (k: string, node: React.ReactNode, id?: string) => items.push({ k, node, id })

    if (stats) {
        const nowS = Date.now() / 1000
        const t = stats.takeoffs
        const l = stats.landings
        add(
            "day",
            <span title={NOTE}>
                {t === 0 ? (
                    <>
                        Heute noch keine Starts
                        {l > 0 && (
                            <>
                                , <b style={strong}>{l}</b> {plural(l, "Landung", "Landungen")}
                            </>
                        )}
                    </>
                ) : (
                    <>
                        Heute <b style={strong}>{t}</b> {plural(t, "Start", "Starts")},{" "}
                        {l === 0 ? (
                            "noch keine Landung"
                        ) : (
                            <>
                                <b style={strong}>{l}</b> {plural(l, "Landung", "Landungen")}
                            </>
                        )}
                    </>
                )}
                <span style={srOnly}>. {NOTE}.</span>
            </span>
        )
        const lastStart = stats.events.filter((e) => e.type === "takeoff").sort((a, b) => b.t - a.t)[0]
        if (lastStart) {
            add(
                "last",
                <span>
                    Letzter Start <b style={strong}>{berlinTime(lastStart.t)}</b> Uhr:{" "}
                    <span style={{ whiteSpace: "nowrap" }}>{craftName(lastStart.reg, lastStart.model, lastStart.category)}</span>
                </span>
            )
        }
        const up = stats.club.filter((c) => c.airborne && (!c.lastSeen || nowS - c.lastSeen < 600)).map((c) => c.reg as string)
        if (up.length > 0) {
            const shown = up.slice(0, 3)
            const rest = up.length - shown.length
            add(
                "club",
                <span
                    style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 7,
                        maxWidth: "100%",
                        padding: "4px 11px 4px 9px",
                        borderRadius: 99,
                        background: C.greenSoft,
                        color: C.green,
                        fontWeight: 600,
                        boxShadow: "0 1px 2px rgba(30,51,64,.06), 0 4px 12px rgba(47,125,79,.10)",
                    }}
                >
                    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" style={{ flex: "none" }}>
                        <path fill="currentColor" d="M21 15.5v-1.8l-8-4.9V3.5a1.5 1.5 0 0 0-3 0v5.3l-8 4.9v1.8l8-2.4v5.1L8 19.6V21l3.5-1 3.5 1v-1.4l-2-1.4v-5.1z" />
                    </svg>
                    <span>
                        Verein in der Luft:{" "}
                        {shown.map((r, i) => (
                            <React.Fragment key={r}>
                                {i > 0 && ", "}
                                <span style={{ whiteSpace: "nowrap" }}>{r}</span>
                            </React.Fragment>
                        ))}
                        {rest > 0 && <span style={{ whiteSpace: "nowrap" }}>{` +${rest}`}</span>}
                    </span>
                </span>
            )
        }
        const maxAgl = stats.records && stats.records.maxAgl
        const longest = stats.records && stats.records.longestFlight
        const recs: { k: string; node: React.ReactNode }[] = []
        const recordCat = !maxAgl || !["jet", "unknown", "ufo", "static"].includes(String(maxAgl.category || ""))
        if (maxAgl && num(maxAgl.aglM) > 0 && num(maxAgl.aglM) <= lim && recordCat) {
            const ty = typeLabel(maxAgl.model, maxAgl.category)
            recs.push({
                k: "rmax",
                node: (
                <span title="Höhe über Grund im Umkreis von 40 km">
                    Höchster Flug <b style={strong}>{nf.format(Math.round(num(maxAgl.aglM) / 10) * 10)} m</b>
                    {ty && ` (${ty})`}
                </span>
                ),
            })
        }
        if (longest && num(longest.minutes) > 0) {
            recs.push({
                k: "rlong",
                node: (
                <span>
                    Längster Flug <b style={strong}>{durationText(num(longest.minutes))}</b>
                    {longest.model && ` (${longest.model})`}
                </span>
                ),
            })
        }
        if (recs.length > 0) {
            add(
                "more",
                <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={open ? moreId : undefined}
                    onClick={() => setOpen((o) => !o)}
                    style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        border: "none",
                        background: C.skySoft,
                        color: C.sky,
                        font: "inherit",
                        fontSize: small - 1,
                        fontWeight: 600,
                        lineHeight: 1.2,
                        padding: "4px 10px",
                        borderRadius: 99,
                        cursor: "pointer",
                    }}
                >
                    {open ? "Weniger" : "Mehr"}
                    <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .2s" }}>
                        <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                </button>
            )
            if (open) recs.forEach((r, i) => add(r.k, r.node, i === 0 ? moreId : undefined))
        }
        // Pflicht-Hinweis auf die Quelle, sobald Bilanzdaten zu sehen sind
        add(
            "src",
            statsDemo ? (
                <span style={{ fontSize: small - 2 }}>Beispielwerte</span>
            ) : (
                <span style={{ fontSize: small - 2 }}>
                    Daten:{" "}
                    <a href="https://www.glidernet.org" target="_blank" rel="noopener noreferrer" style={{ color: C.sky, textDecoration: "underline" }}>
                        {SOURCE}
                    </a>
                </span>
            )
        )
    }

    // Trennstriche stehen links an jedem Eintrag; am Zeilenanfang schneidet clip-path sie ab
    const SEP = fontSize >= 15 ? 14 : 11
    const cell: React.CSSProperties = {
        display: "inline-flex",
        alignItems: "center",
        minWidth: 0,
        maxWidth: "100%",
        boxSizing: "border-box",
        paddingLeft: SEP,
        borderLeft: `1px solid ${C.line}`,
        overflowWrap: "break-word",
    }

    return (
        <div
            role="status"
            aria-live="polite"
            title={stats ? `${NOTE}. Daten: ${SOURCE}` : undefined}
            style={{
                display: "inline-flex",
                maxWidth: "100%",
                boxSizing: "border-box",
                fontFamily: "Inter, system-ui, sans-serif",
                fontSize,
                fontWeight: 500,
                lineHeight: 1.35,
                letterSpacing: "-0.01em",
                color: textColor,
                ...style,
            }}
        >
            <style>{"@keyframes edhnDot{0%{box-shadow:0 0 0 0 rgba(47,125,79,.5)}70%{box-shadow:0 0 0 8px rgba(47,125,79,0)}100%{box-shadow:0 0 0 0 rgba(47,125,79,0)}}"}</style>
            <div
                style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    rowGap: 8,
                    columnGap: SEP - 1,
                    minWidth: 0,
                    maxWidth: `calc(100% + ${SEP + 1}px)`,
                    marginLeft: -(SEP + 1),
                    clipPath: `inset(-16px -16px -16px ${SEP + 1}px)`,
                }}
            >
                <span style={{ ...cell, gap: 10 }}>
                    <span
                        aria-hidden="true"
                        style={{
                            width: 10,
                            height: 10,
                            borderRadius: 99,
                            background: dot,
                            flex: "none",
                            animation: active ? "edhnDot 2s infinite" : "none",
                        }}
                    />
                    <span style={{ minWidth: 0, flex: "0 1 auto" }}>{text}</span>
                    {demo && showDemoBadge && (
                        <span
                            style={{
                                fontSize: 11,
                                fontWeight: 700,
                                letterSpacing: "0.08em",
                                textTransform: "uppercase",
                                color: C.sky,
                                background: C.skySoft,
                                borderRadius: 99,
                                padding: "3px 8px",
                                flex: "none",
                            }}
                        >
                            Demo
                        </span>
                    )}
                </span>
                {items.map((it) => (
                    <span key={it.k} id={it.id} style={{ ...cell, fontSize: small, color: C.ink2 }}>
                        {it.node}
                    </span>
                ))}
            </div>
        </div>
    )
}

addPropertyControls(JetztInDerLuft, {
    dataUrl: { type: ControlType.String, title: "Daten-URL", defaultValue: DEFAULT_URL, placeholder: "https://…/traffic (leer = Demo)" },
    pollSeconds: { type: ControlType.Number, title: "Abfrage (s)", defaultValue: 30, min: 10, max: 300, step: 5, displayStepper: true },
    textColor: { type: ControlType.Color, title: "Textfarbe", defaultValue: "#1E3340" },
    fontSize: { type: ControlType.Number, title: "Schriftgröße", defaultValue: 16, min: 12, max: 24, step: 1 },
    showDemoBadge: { type: ControlType.Boolean, title: "Demo-Hinweis", defaultValue: true },
    maxAglM: { type: ControlType.Number, title: "Max. Höhe (m)", defaultValue: 3000, min: 500, max: 15000, step: 100, displayStepper: true },
    showStats: { type: ControlType.Boolean, title: "Tagesbilanz", defaultValue: true },
    statsUrl: { type: ControlType.String, title: "Bilanz-URL", defaultValue: "", placeholder: "leer = aus Daten-URL (/stats)", hidden: (p: any) => p.showStats === false },
})
