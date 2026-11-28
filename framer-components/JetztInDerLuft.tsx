import * as React from "react"
import { addPropertyControls, ControlType } from "framer"

// Kompakte Live-Anzeige für die Startseite (Daten: Open Glider Network, ODbL)

type Aircraft = { aglM?: number | null; altM?: number | null; speedKmh?: number | null }

const DEFAULT_URL = "https://edhn-live.mail-272.workers.dev/traffic"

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

// Demo: entspricht der Simulation in „Live-Verkehr 3D“ (5 Segelflugzeuge, Schlepp, Motorsegler)
const DEMO_COUNT = 7

type State = { kind: "loading" } | { kind: "count"; n: number; demo: boolean } | { kind: "offline" }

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
    style?: React.CSSProperties
}) {
    const { dataUrl = DEFAULT_URL, pollSeconds = 30, textColor = "#1E3340", fontSize = 16, showDemoBadge = true, maxAglM = 3000, style } = props
    const url = resolveUrl(dataUrl)
    const lim = Number(maxAglM) > 0 ? Number(maxAglM) : 3000
    const [state, setState] = React.useState<State>(url ? { kind: "loading" } : { kind: "count", n: DEMO_COUNT, demo: true })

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

    const active = state.kind === "count" && state.n > 0
    const dot = active ? "#2F7D4F" : "#9AA6AB"
    let text: React.ReactNode = "Live-Verkehr rund um EDHN"
    if (state.kind === "count") {
        text =
            state.n === 0 ? (
                "Gerade ist niemand in der Luft"
            ) : (
                <>
                    Jetzt in der Luft:{" "}
                    <strong style={{ fontWeight: 700, fontFamily: "Archivo, Inter, sans-serif" }}>{state.n}</strong>{" "}
                    {state.n === 1 ? "Flugzeug" : "Flugzeuge"} rund um EDHN
                </>
            )
    }

    return (
        <div
            role="status"
            aria-live="polite"
            style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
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
            <span>{text}</span>
            {state.kind === "count" && state.demo && showDemoBadge && (
                <span
                    style={{
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        color: "#1E78DC",
                        background: "#EAF3FD",
                        borderRadius: 99,
                        padding: "3px 8px",
                        flex: "none",
                    }}
                >
                    Demo
                </span>
            )}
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
})
