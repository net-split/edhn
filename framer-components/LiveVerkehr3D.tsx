import * as React from "react"
import { addPropertyControls, ControlType, RenderTarget } from "framer"

// Live-Verkehr rund um EDHN in 3D (Daten: Open Glider Network, ODbL)
// Datenformat: GET {WORKER_URL}/traffic, optional /history und /weather (siehe CONTRACT.md)
// three.js wird erst geladen, wenn die Ansicht wirklich gebraucht wird (esm.sh).

const CENTER = { lat: 54.0787, lon: 9.9405, elevM: 22, radiusKm: 40 }
const DEFAULT_URL = "https://edhn-live.mail-272.workers.dev/traffic"
const TRAIL_SECONDS = 300
const TRAIL_MAX = 320
const REPLAY_TRAIL_S = 480
// OGN-Feld „rot“: halbe Umdrehungen pro Minute, 1 rot = 3 °/s (positiv = Rechtskurve)
const ROT_TO_DEG_S = 3

// Luftbild-Ebenen (vorgerechnet mit tools/bake_imagery.py, quadratisch, zentriert auf EDHN)
// Stufen: lo = Handy/Start, md = Start Desktop, hi = beim Heranzoomen
const IMAGERY: Array<{ sizeKm: number; files: Record<string, string> }> = [
    { sizeKm: 96, files: { lo: "l0_lo.webp", md: "l0_hi.webp", hi: "l0_hi.webp" } },
    { sizeKm: 20, files: { lo: "l1_lo.webp", md: "l1_md.webp", hi: "l1_hi.webp" } },
    { sizeKm: 4, files: { lo: "l2_lo.webp", md: "l2_lo.webp", hi: "l2_hi.webp" } },
]
// Gehostete Dateien (Framer-Assets, CDN mit CORS). Mit imageryBase lässt sich ein anderer Ordner nutzen.
const IMAGERY_ASSETS: Record<string, string> = {
    "l0_hi.webp": "https://framerusercontent.com/images/zCAFR6LVUc1ihTBKe7Kg4DT7Vvo.webp",
    "l0_lo.webp": "https://framerusercontent.com/images/ZRcDfNfLmARdbvecrdPI4yAWeMo.webp",
    "l1_hi.webp": "https://framerusercontent.com/images/ckuog6GRJBIZ18gJnc2TESklZA.webp",
    "l1_md.webp": "https://framerusercontent.com/images/WPV5F09Di3aMdXIpkJdp5ito.webp",
    "l1_lo.webp": "https://framerusercontent.com/images/GbQc7ffQatTROX2FcgenJugp7k.webp",
    "l2_hi.webp": "https://framerusercontent.com/images/rXYIB6QPCY77uBgfUj9cKtuYM.webp",
    "l2_lo.webp": "https://framerusercontent.com/images/QojTwhlA50i1C1BPHHVl7gf9uUE.webp",
}
// Quellenvermerke laut Lizenz (CC BY 4.0); EOX verlangt online den Link auf s2maps.eu
const IMAGERY_CREDIT = "© GeoBasis-DE/LVermGeo SH/CC BY 4.0"
const IMAGERY_CREDIT_2 = "Sentinel-2 cloudless 2016 by EOX"
const IMAGERY_CREDIT_2_URL = "https://s2maps.eu"

// Vereinsflotte (Stand Seite /flotte, 28.11.2026, siehe docs/CONTRACT.md), Schlüssel = normalisiertes Kennzeichen
const CLUB_FLEET: Record<string, string> = {
    "D-EIBK": "Piper PA-28-161 Warrior",
    "D-ELTX": "Tecnam P2008 JC MkII",
    "D-EOJT": "Cessna C150",
    "D-KSHN": "SF25C Turbo-Falke",
    "D-1621": "ASK 21",
    "D-8322": "DG 505",
    "D-2833": "LS-4",
    "D-9491": "ASW-17",
    "D-8847": "Club Astir 3b",
    "D-4196": "Astir CS",
    "F-HGBZ": "Pipistrel Velis Electro",
}
const normReg = (s?: string | null) => String(s || "").toUpperCase().replace(/\s+/g, "")
// nur für die Vorschau mit edhnDebug: fiktive Demo-Kennungen als Vereinsflugzeuge behandeln
const DEMO_CLUB = new Set(["DEMO1", "DEMO2"])

// Pisten: hdg = rechtweisender Kurs (Bezeichnung 076°/005° ist missweisend, Ortsmissweisung etwa +4°),
// Mitte relativ zum Platzbezugspunkt in km (x = Ost, z = Süd). 08/26 am Luftbild ausgerichtet, Lage von 01/19 noch ungeprüft (Graspiste im Luftbild kaum zu erkennen).
const RUNWAYS = [
    { a: "08", b: "26", hdg: 80, lenKm: 0.6, cx: 0.076, cz: -0.083 },
    { a: "01", b: "19", hdg: 9, lenKm: 0.485, cx: -0.15, cz: 0 },
]
// Windsack am Nordrand der Asphaltpiste, östlich der Schwelle 19 (Lage nach Vorgabe des Vereins)
const WINDSOCK = { x: 0.0, z: -0.165 }
// Orte zur Orientierung (Koordinaten: OpenStreetMap/Nominatim, 28.11.2026). tier 1 = Städte, 2 = Kleinstädte, 3 = Dörfer
const PLACES: Array<[string, number, number, number]> = [
    ["Kiel", 54.3227, 10.1356, 1], ["Neumünster", 54.0703, 9.9884, 1], ["Rendsburg", 54.3003, 9.665, 1],
    ["Itzehoe", 53.9194, 9.5172, 1], ["Bad Segeberg", 53.9369, 10.3045, 1], ["Plön", 54.1581, 10.4177, 1],
    ["Bad Bramstedt", 53.9167, 9.8833, 2], ["Nortorf", 54.1685, 9.856, 2], ["Bordesholm", 54.1762, 10.0221, 2],
    ["Kaltenkirchen", 53.8372, 9.9615, 2], ["Preetz", 54.2359, 10.2818, 2], ["Hohenwestedt", 54.0898, 9.6514, 2],
    ["Kellinghusen", 53.9495, 9.7189, 2], ["Wahlstedt", 53.9529, 10.2121, 2], ["Henstedt-Ulzburg", 53.7927, 9.9808, 2],
    ["Aukrug", 54.0842, 9.7883, 3], ["Boostedt", 54.0077, 10.0287, 3], ["Wankendorf", 54.1127, 10.205, 3],
    ["Trappenkamp", 54.039, 10.217, 3], ["Großenaspe", 53.9738, 9.9688, 3], ["Flintbek", 54.2432, 10.0633, 3],
    ["Bornhöved", 54.0699, 10.2271, 3], ["Brokstedt", 53.9901, 9.822, 3], ["Arpsdorf", 54.0394, 9.8586, 3],
    ["Wasbek", 54.074, 9.8986, 3], ["Ehndorf", 54.0533, 9.8939, 3], ["Padenstedt", 54.0488, 9.9173, 3],
    ["Tasdorf", 54.0956, 10.0313, 3], ["Westensee", 54.2757, 9.9021, 3],
]
const COMPASS8 = ["nördlich", "nordöstlich", "östlich", "südöstlich", "südlich", "südwestlich", "westlich", "nordwestlich"]
const LABEL_FAR = 35
const TOUR_KEY = "edhn3d.kamerafahrt"

const COLORS = {
    glider: "#1E78DC",
    motor: "#2F7D4F",
    other: "#8A949B",
    text: "#1E3340",
    ink2: "#4D5D63",
    green: "#2F7D4F",
    sky: "#1E78DC",
}
const CATEGORY_LABEL: Record<string, string> = {
    glider: "Segelflugzeug",
    towplane: "Schleppflugzeug",
    helicopter: "Hubschrauber",
    parachute: "Fallschirm",
    dropplane: "Absetzflugzeug",
    hangglider: "Hängegleiter",
    paraglider: "Gleitschirm",
    powered: "Motorflugzeug",
    jet: "Jet",
    ufo: "Unbekannt",
    balloon: "Ballon",
    airship: "Luftschiff",
    uav: "Drohne",
    static: "Bodenobjekt",
    unknown: "Luftfahrzeug",
}

type Aircraft = {
    id: string
    category: string
    lat: number
    lon: number
    altM?: number | null
    aglM?: number | null
    trackDeg?: number | null
    speedKmh?: number | null
    climbMs?: number | null
    turnRate?: number | null
    reg?: string | null
    cn?: string | null
    model?: string | null
    ageS?: number | null
}
type Traffic = { updated: string; aircraft: Aircraft[] }
type HistoryTrack = { id: string; category: string; reg?: string | null; cn?: string | null; model?: string | null; pts: number[][] }
type History = { from: string; to: string; tracks: HistoryTrack[] }
type Weather = { cloudLowPct?: number | null; cloudBaseM?: number | null; windDirDeg?: number | null; windMs?: number | null; isDay?: boolean | null }
type Mode = "demo" | "live" | "fallback"
type Kind = "glider" | "motor" | "heli" | "jet" | "para" | "balloon" | "other"

const D2R = Math.PI / 180
const KX = 111.32 * Math.cos(CENTER.lat * D2R)
const KZ = 110.574

function kindOf(category: string): Kind {
    switch (category) {
        case "glider": return "glider"
        case "towplane": case "powered": case "dropplane": return "motor"
        case "helicopter": return "heli"
        case "jet": return "jet"
        case "paraglider": case "hangglider": case "parachute": return "para"
        case "balloon": case "airship": return "balloon"
        default: return "other"
    }
}
const colorFor = (k: Kind) => (k === "glider" ? COLORS.glider : k === "motor" ? COLORS.motor : COLORS.other)

const aglOf = (a: Aircraft) => a.aglM ?? Math.max(0, (a.altM ?? CENTER.elevM) - CENTER.elevM)
// Etikett: Kennzeichen, sonst Wettbewerbskennzeichen; Segler mit beidem „D-1621 · 21“
function labelTextOf(a: Aircraft) {
    const reg = (a.reg || "").trim()
    const cn = (a.cn || "").trim()
    if (reg && cn && a.category === "glider") return reg + " · " + cn
    return reg || cn
}
// Muster aus den Daten, sonst aus der Vereinsflotte
const modelOf = (a: Aircraft) => a.model || CLUB_FLEET[normReg(a.reg)] || ""
function isAirborne(a: Aircraft) {
    return aglOf(a) > 50 || (a.speedKmh ?? 0) > 40
}
function toXZ(lat: number, lon: number) {
    return { x: (lon - CENTER.lon) * KX, z: -(lat - CENTER.lat) * KZ }
}
function fromXZ(x: number, z: number) {
    return { lat: CENTER.lat - z / KZ, lon: CENTER.lon + x / KX }
}
function resolveUrl(raw: string) {
    const s = (raw || "").trim()
    if (!s) return ""
    try {
        const u = new URL(s, typeof location !== "undefined" ? location.href : undefined)
        if (u.pathname === "/" || u.pathname === "") u.pathname = "/traffic"
        return u.toString()
    } catch (e) {
        return s
    }
}
function siblingUrl(trafficUrl: string, name: string) {
    if (!trafficUrl) return ""
    try {
        const u = new URL(trafficUrl)
        u.pathname = u.pathname.replace(/\/traffic\/?$/, "") + "/" + name
        u.search = ""
        return u.toString().replace(/([^:])\/\//, "$1/")
    } catch (e) {
        return ""
    }
}
const fmt1 = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
// Uhrzeiten immer in deutscher Ortszeit, egal wo der Besucher ist
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" })
// Abstand und Richtung vom Platz, z. B. „6,2 km nordwestlich von EDHN“
function whereFromField(x: number, z: number) {
    const d = Math.hypot(x, z)
    if (d < 0.5) return "am Flugplatz EDHN"
    const b = ((Math.atan2(x, -z) / D2R) + 360) % 360
    return fmt1(d) + " km " + COMPASS8[Math.round(b / 45) % 8] + " von EDHN"
}
const wrapPi = (a: number) => {
    while (a > Math.PI) a -= 2 * Math.PI
    while (a < -Math.PI) a += 2 * Math.PI
    return a
}

// ---------- Sonnenstand (nach SunCalc, V. Agafonkin, BSD) ----------
function sunPosition(date: Date, lat: number, lon: number) {
    const rad = D2R
    const d = date.valueOf() / 86400000 - 0.5 + 2440588 - 2451545
    const M = rad * (357.5291 + 0.98560028 * d)
    const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M))
    const L = M + C + rad * 102.9372 + Math.PI
    const e = rad * 23.4397
    const dec = Math.asin(Math.sin(e) * Math.sin(L))
    const ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L))
    const H = rad * (280.16 + 360.9856235 * d) - rad * -lon - ra
    const phi = rad * lat
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi))
    const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H))
    return { azimuth: az + Math.PI, altitude: alt } // Azimut ab Nord im Uhrzeigersinn
}

// ---------- Demo-Simulation ----------
function demoTraffic(tSec: number): Traffic {
    const list: Aircraft[] = []
    // fiktive Kennungen („DEMO 1“ …), damit niemand sie für echte Kennzeichen hält
    const push = (id: string, category: string, x: number, z: number, agl: number, track: number, kmh: number, climb: number, turnDegS: number, reg: string, cn: string | null) => {
        const ll = fromXZ(x, z)
        list.push({
            id, category, lat: ll.lat, lon: ll.lon, altM: Math.round(agl + CENTER.elevM), aglM: Math.round(agl),
            trackDeg: Math.round(((track % 360) + 360) % 360), speedKmh: Math.round(kmh), climbMs: Math.round(climb * 10) / 10,
            turnRate: Math.round((turnDegS / ROT_TO_DEG_S) * 10) / 10, reg, cn, model: null, ageS: 1,
        })
    }
    const trackOf = (dx: number, dz: number) => Math.atan2(dx, -dz) / D2R
    const thermals = [
        { cx: -6.5, cz: -4.0, w: 14, wander: 0.4 },
        { cx: 8.5, cz: 5.5, w: -13, wander: 2.1 },
        { cx: -2.5, cz: 11.5, w: 12, wander: 4.0 },
    ]
    const gliders = [
        { id: "demo-g1", th: 0, kmh: 88, phase: 0.0, base: 980, amp: 380, period: 560, reg: "DEMO 1", cn: "D1" },
        { id: "demo-g2", th: 0, kmh: 92, phase: 2.6, base: 720, amp: 300, period: 480, reg: "DEMO 2", cn: "D2" },
        { id: "demo-g3", th: 1, kmh: 90, phase: 1.3, base: 1150, amp: 350, period: 640, reg: "DEMO 3", cn: null },
        { id: "demo-g4", th: 2, kmh: 86, phase: 4.2, base: 860, amp: 330, period: 520, reg: "DEMO 4", cn: "D4" },
    ]
    for (const g of gliders) {
        const th = thermals[g.th]
        const om = (2 * Math.PI) / 2400
        const cx = th.cx + 1.4 * Math.sin(tSec * om + th.wander)
        const cz = th.cz + 0.8 * Math.cos(tSec * om + th.wander)
        const wr = th.w * D2R
        const r = g.kmh / 3600 / Math.abs(wr)
        const ang = tSec * wr + g.phase
        const x = cx + r * Math.sin(ang)
        const z = cz - r * Math.cos(ang)
        const s = th.w > 0 ? 1 : -1
        const track = trackOf(Math.cos(ang) * s, Math.sin(ang) * s)
        const ov = (2 * Math.PI) / g.period
        const agl = g.base + g.amp * Math.sin(tSec * ov + g.phase)
        const climb = g.amp * ov * Math.cos(tSec * ov + g.phase) + 0.9
        push(g.id, "glider", x, z, agl, track, g.kmh, climb, th.w, g.reg, g.cn)
    }
    {
        const P = 2200
        const a = (tSec / P) * 2 * Math.PI
        const x = 13 * Math.cos(a) - 2
        const z = 8 * Math.sin(a) - 1
        const dx = -13 * Math.sin(a)
        const dz = 8 * Math.cos(a)
        const kmh = ((Math.hypot(dx, dz) * 2 * Math.PI) / P) * 3600
        const agl = 950 - 220 * Math.sin(a * 2)
        const climb = -220 * 2 * Math.cos(a * 2) * ((2 * Math.PI) / P)
        push("demo-g5", "glider", x, z, agl, trackOf(dx, dz), kmh, climb - 0.6, (2 * Math.PI) / P / D2R, "DEMO 5", null)
    }
    {
        // Schleppflugzeug: Linksplatzrunde Piste 26 (echter Maßstab, ca. 1,2 km breit)
        const hdg = (RUNWAYS[0].hdg + 180) * D2R
        const ux = Math.sin(hdg), uz = -Math.cos(hdg)
        const nx = Math.sin(hdg + Math.PI / 2), nz = -Math.cos(hdg + Math.PI / 2)
        const L = 1.6, W = 1.2, R = 0.42
        const side = -1
        const straight = [
            { u0: -L + R, n0: 0, du: 1, dn: 0, len: 2 * L - 2 * R },
            { u0: L, n0: side * R, du: 0, dn: side, len: W - 2 * R },
            { u0: L - R, n0: side * W, du: -1, dn: 0, len: 2 * L - 2 * R },
            { u0: -L, n0: side * (W - R), du: 0, dn: -side, len: W - 2 * R },
        ]
        const arc = (Math.PI / 2) * R
        const per = straight.reduce((a, b) => a + b.len, 0) + 4 * arc
        const v = 130 / 3600
        const sPos = (tSec * v) % per
        let d = sPos
        let pu = 0, pn = 0, dir = 0, turn = 0
        for (let i = 0; i < 4; i++) {
            const st = straight[i]
            if (d <= st.len) {
                pu = st.u0 + st.du * d
                pn = st.n0 + st.dn * d
                dir = Math.atan2(st.dn, st.du)
                break
            }
            d -= st.len
            if (d <= arc || i === 3) {
                const nx2 = straight[(i + 1) % 4]
                const su = st.u0 + st.du * st.len, sn = st.n0 + st.dn * st.len
                const cu = su + nx2.du * R, cn = sn + nx2.dn * R
                const a0 = Math.atan2(sn - cn, su - cu)
                const a1 = Math.atan2(nx2.n0 - cn, nx2.u0 - cu)
                const da = wrapPi(a1 - a0)
                const a = a0 + da * Math.min(1, d / arc)
                pu = cu + R * Math.cos(a)
                pn = cn + R * Math.sin(a)
                dir = a + (da > 0 ? Math.PI / 2 : -Math.PI / 2)
                turn = da > 0 ? 1 : -1
                break
            }
            d -= arc
        }
        const x = pu * ux + pn * nx + RUNWAYS[0].cx
        const z = pu * uz + pn * nz + RUNWAYS[0].cz
        const ddx = Math.cos(dir) * ux + Math.sin(dir) * nx
        const ddz = Math.cos(dir) * uz + Math.sin(dir) * nz
        const sTd = 0.9, sLo = 1.5
        let agl = 0, climb = 0
        if (!(sPos >= sTd && sPos <= sLo)) {
            const da = (sPos - sLo + per) % per
            const db = (sTd - sPos + per) % per
            const up = da * 120, down = db * 90
            agl = Math.min(300, up, down)
            climb = agl >= 300 ? 0 : up < down ? 4 : -3
        }
        // Kurvenrichtung im Bild: Drehung um die Hochachse; dir wächst gegen den Uhrzeigersinn -> Linkskurve negativ
        push("demo-tow", "towplane", x, z, agl, trackOf(ddx, ddz), 130, climb, -turn * ((v / R) / D2R), "DEMO 6", null)
    }
    {
        const P = 3000
        const a = (tSec / P) * 2 * Math.PI + 1.2
        const rx = 22, rz = 15
        const x = rx * Math.cos(a) + 3
        const z = rz * Math.sin(a) - 3
        const dx = -rx * Math.sin(a)
        const dz = rz * Math.cos(a)
        const kmh = ((Math.hypot(dx, dz) * 2 * Math.PI) / P) * 3600
        const agl = 760 + 80 * Math.sin(tSec / 90)
        push("demo-tmg", "powered", x, z, agl, trackOf(dx, dz), kmh, (80 / 90) * Math.cos(tSec / 90), (2 * Math.PI) / P / D2R, "DEMO 7", null)
    }
    return { updated: new Date(tSec * 1000).toISOString(), aircraft: list }
}

// ---------- 3D-Bausteine (brauchen das geladene three-Modul) ----------
let T: any = null

function srgb(hex: string) {
    const c = new T.Color()
    c.setStyle(hex, T.NoColorSpace)
    return new T.Vector3(c.r, c.g, c.b)
}

function textSprite(text: string, opts: { size?: number; color?: string; weight?: number; bg?: string } = {}) {
    const size = opts.size ?? 40
    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D
    const font = (opts.weight ?? 600) + " " + size + "px Inter, system-ui, sans-serif"
    ctx.font = font
    const w = Math.ceil(ctx.measureText(text).width) + size
    const h = Math.ceil(size * 1.6)
    canvas.width = w
    canvas.height = h
    ctx.font = font
    if (opts.bg) {
        ctx.fillStyle = opts.bg
        const r = h / 2
        ctx.beginPath()
        ctx.moveTo(r, 0)
        ctx.lineTo(w - r, 0)
        ctx.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2)
        ctx.lineTo(r, h)
        ctx.arc(r, r, r, Math.PI / 2, (3 * Math.PI) / 2)
        ctx.fill()
    }
    ctx.fillStyle = opts.color ?? COLORS.ink2
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(text, w / 2, h / 2 + 1)
    const tex = new T.CanvasTexture(canvas)
    tex.colorSpace = T.SRGBColorSpace
    tex.anisotropy = 4
    const mat = new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false })
    const sp = new T.Sprite(mat)
    sp.userData.aspect = w / h
    sp.renderOrder = 10
    return sp
}

// Kennzeichen-Etikett: Verein = gefüllte Pille in Kategoriefarbe mit weißem Punkt, sonst weiß mit dunkler Schrift
function labelSprite(text: string, club: boolean, color: string) {
    const S = 2
    const size = 26 * S
    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D
    const font = "700 " + size + "px Inter, system-ui, sans-serif"
    ctx.font = font
    const tw = Math.ceil(ctx.measureText(text).width)
    const padX = 11 * S, dot = club ? 9 * S : 0, gap = club ? 7 * S : 0
    const h = Math.ceil(size * 1.42)
    const w = tw + padX * 2 + dot + gap
    const m = 7 * S
    canvas.width = w + m * 2
    canvas.height = h + m * 2
    const r = h / 2
    ctx.beginPath()
    ctx.moveTo(m + r, m)
    ctx.lineTo(m + w - r, m)
    ctx.arc(m + w - r, m + r, r, -Math.PI / 2, Math.PI / 2)
    ctx.lineTo(m + r, m + h)
    ctx.arc(m + r, m + r, r, Math.PI / 2, (3 * Math.PI) / 2)
    ctx.closePath()
    ctx.shadowColor = "rgba(30,51,64,0.28)"
    ctx.shadowBlur = 5 * S
    ctx.shadowOffsetY = 1.5 * S
    ctx.fillStyle = club ? color : "rgba(255,255,255,0.96)"
    ctx.fill()
    ctx.shadowColor = "rgba(0,0,0,0)"
    if (club) {
        ctx.fillStyle = "#FFFFFF"
        ctx.beginPath()
        ctx.arc(m + padX + dot / 2, m + h / 2, dot / 2, 0, Math.PI * 2)
        ctx.fill()
    }
    ctx.font = font
    ctx.fillStyle = club ? "#FFFFFF" : COLORS.text
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillText(text, m + padX + dot + gap, m + h / 2 + S)
    const tex = new T.CanvasTexture(canvas)
    tex.colorSpace = T.SRGBColorSpace
    tex.anisotropy = 4
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }))
    sp.userData.aspect = canvas.width / canvas.height
    sp.userData.hFrac = h / canvas.height
    sp.renderOrder = 11
    return sp
}

// weicher Ring (weiß, wird über die Materialfarbe eingefärbt)
function ringTexture() {
    const c = document.createElement("canvas")
    c.width = c.height = 128
    const ctx = c.getContext("2d") as CanvasRenderingContext2D
    const g = ctx.createRadialGradient(64, 64, 30, 64, 64, 62)
    g.addColorStop(0, "rgba(255,255,255,0)")
    g.addColorStop(0.55, "rgba(255,255,255,0.95)")
    g.addColorStop(0.72, "rgba(255,255,255,0.5)")
    g.addColorStop(1, "rgba(255,255,255,0)")
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
    const t = new T.CanvasTexture(c)
    t.colorSpace = T.SRGBColorSpace
    return t
}

// Pistenkennung flach auf dem Boden; Oberkante zeigt in Landerichtung
function groundText(text: string) {
    const c = document.createElement("canvas")
    c.width = 256
    c.height = 192
    const ctx = c.getContext("2d") as CanvasRenderingContext2D
    ctx.font = "800 150px Inter, system-ui, sans-serif"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.lineJoin = "round"
    ctx.lineWidth = 16
    ctx.strokeStyle = "rgba(30,51,64,0.45)"
    ctx.strokeText(text, 128, 102)
    ctx.fillStyle = "#FFFFFF"
    ctx.fillText(text, 128, 102)
    const t = new T.CanvasTexture(c)
    t.colorSpace = T.SRGBColorSpace
    t.anisotropy = 8
    const mesh = new T.Mesh(new T.PlaneGeometry(1, 0.75), new T.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, opacity: 0 }))
    mesh.rotation.x = -Math.PI / 2
    mesh.renderOrder = 1
    const g = new T.Group()
    g.add(mesh)
    g.userData.mesh = mesh
    return g
}

// Windsack: Mast und rot-weiß gestreifter Kegel entlang +x (Maßstab wie die Flugzeugmodelle)
function makeWindsock() {
    const g = new T.Group()
    const poleMat = new T.MeshStandardMaterial({ color: "#C9D1D6", roughness: 0.45, metalness: 0.2 })
    const pole = new T.Mesh(new T.CylinderGeometry(0.01, 0.014, 0.6, 8), poleMat)
    pole.position.y = 0.3
    g.add(pole)
    const yaw = new T.Group()
    yaw.position.y = 0.58
    g.add(yaw)
    const droop = new T.Group()
    yaw.add(droop)
    const red = new T.MeshStandardMaterial({ color: "#E0483E", roughness: 0.6, side: T.DoubleSide })
    const white = new T.MeshStandardMaterial({ color: "#FBFCFD", roughness: 0.6, side: T.DoubleSide })
    const L = 0.42, r0 = 0.065, r1 = 0.032, N = 5
    for (let i = 0; i < N; i++) {
        const ra = r0 + ((r1 - r0) * i) / N
        const rb = r0 + ((r1 - r0) * (i + 1)) / N
        const geo = new T.CylinderGeometry(rb, ra, L / N, 18, 1, true)
        geo.rotateZ(-Math.PI / 2)
        geo.translate(((i + 0.5) * L) / N, 0, 0)
        droop.add(new T.Mesh(geo, i % 2 === 0 ? red : white))
    }
    const hoop = new T.Mesh(new T.TorusGeometry(r0, 0.005, 6, 20), poleMat)
    hoop.rotation.y = Math.PI / 2
    droop.add(hoop)
    g.userData.yaw = yaw
    g.userData.droop = droop
    return g
}

// Rumpf als Drehkörper; profile: [z, r] von der Nase (−z) zum Heck (+z)
function lathe(profile: number[][], seg = 16, squashY = 1) {
    const pts = profile.map(([z, r]) => new T.Vector2(r, z))
    const g = new T.LatheGeometry(pts, seg)
    g.rotateX(Math.PI / 2)
    g.scale(1, squashY, 1)
    g.computeVertexNormals()
    return g
}

// Flügelhälfte (rechts, +x) als Grundriss mit gerundeten Kanten
// stations: [spanPos, chord], Viertel-Linie gerade, optional Pfeilung
function wingGeo(stations: number[][], thick: number, sweep = 0) {
    const s = new T.Shape()
    const le = stations.map(([x, c]) => [x, c * 0.25 - x * sweep])
    const te = stations.map(([x, c]) => [x, -c * 0.75 - x * sweep]).reverse()
    s.moveTo(le[0][0], le[0][1])
    for (let i = 1; i < le.length; i++) s.lineTo(le[i][0], le[i][1])
    for (const p of te) s.lineTo(p[0], p[1])
    s.lineTo(le[0][0], le[0][1])
    const bev = Math.min(thick * 0.45, Math.min(...stations.map((q) => q[1])) * 0.2)
    const g = new T.ExtrudeGeometry(s, { depth: Math.max(0.0005, thick - 2 * bev), bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 2, curveSegments: 4 })
    g.rotateX(-Math.PI / 2)
    g.translate(0, -thick / 2 + bev, 0)
    g.computeVertexNormals()
    return g
}

// senkrechte Fläche (Seitenleitwerk) im y-z-Raum; pts: [z, y]
function finGeo(pts: number[][], thick: number) {
    const s = new T.Shape()
    s.moveTo(-pts[0][0], pts[0][1])
    for (let i = 1; i < pts.length; i++) s.lineTo(-pts[i][0], pts[i][1])
    s.lineTo(-pts[0][0], pts[0][1])
    const bev = thick * 0.4
    const g = new T.ExtrudeGeometry(s, { depth: Math.max(0.0005, thick - 2 * bev), bevelEnabled: true, bevelThickness: bev, bevelSize: bev * 0.6, bevelSegments: 1, curveSegments: 2 })
    g.rotateY(Math.PI / 2)
    g.translate(-thick / 2 + bev, 0, 0)
    g.computeVertexNormals()
    return g
}

function materials(accent: string) {
    return {
        white: new T.MeshStandardMaterial({ color: "#FBFCFD", roughness: 0.38, metalness: 0.05 }),
        accent: new T.MeshStandardMaterial({ color: accent, roughness: 0.42, metalness: 0.05 }),
        glass: new T.MeshStandardMaterial({ color: "#36566B", roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.92 }),
        dark: new T.MeshStandardMaterial({ color: "#2B3A44", roughness: 0.6 }),
        grey: new T.MeshStandardMaterial({ color: "#C9D1D6", roughness: 0.5 }),
    }
}

function pairWing(group: any, stationsIn: number[][], stationsTip: number[][], thick: number, dihedral: number, y: number, z: number, m: any, sweep = 0) {
    const inner = wingGeo(stationsIn, thick, sweep)
    const tip = wingGeo(stationsTip, thick, sweep)
    for (const side of [1, -1]) {
        const w = new T.Group()
        w.add(new T.Mesh(inner, m.white))
        w.add(new T.Mesh(tip, m.accent))
        w.rotation.z = side * dihedral
        w.scale.x = side
        w.position.set(0, y, z)
        group.add(w)
    }
}

// Maßstab: 1 Einheit = 10 m (Spannweite Segler 18 m = 1,8)
function makeGlider(accent: string) {
    const g = new T.Group()
    const m = materials(accent)
    const fus = new T.Mesh(lathe([[-0.33, 0], [-0.31, 0.022], [-0.26, 0.038], [-0.18, 0.045], [-0.08, 0.042], [0.02, 0.03], [0.14, 0.018], [0.3, 0.012], [0.42, 0.01], [0.44, 0]], 18, 1.1), m.white)
    g.add(fus)
    const nose = new T.Mesh(lathe([[-0.335, 0], [-0.32, 0.019], [-0.3, 0.026], [-0.295, 0]], 18, 1.1), m.accent)
    g.add(nose)
    const can = new T.Mesh(new T.SphereGeometry(0.034, 18, 12), m.glass)
    can.scale.set(0.95, 0.75, 3.3)
    can.position.set(0, 0.026, -0.2)
    g.add(can)
    pairWing(g, [[0, 0.12], [0.5, 0.1], [0.76, 0.068]], [[0.76, 0.068], [0.9, 0.045]], 0.016, 3.2 * D2R, 0.012, -0.12, m)
    for (const side of [1, -1]) {
        const wl = new T.Mesh(finGeo([[0.0, 0.0], [0.04, 0.0], [0.035, 0.05], [0.02, 0.05]], 0.006), m.accent)
        wl.position.set(side * 0.905, 0.012 + Math.sin(3.2 * D2R) * 0.9, -0.12)
        g.add(wl)
    }
    const fin = new T.Mesh(finGeo([[0.32, 0.0], [0.44, 0.0], [0.45, 0.13], [0.39, 0.13]], 0.012), m.accent)
    g.add(fin)
    const stab = new T.Group()
    pairWing(stab, [[0, 0.06], [0.11, 0.045]], [[0.11, 0.045], [0.15, 0.035]], 0.008, 0, 0, 0, m)
    stab.position.set(0, 0.132, 0.42)
    g.add(stab)
    g.traverse((o: any) => { if (o.isMesh) o.castShadow = false })
    return g
}

function makeMotor(accent: string) {
    const g = new T.Group()
    const m = materials(accent)
    const fus = new T.Mesh(lathe([[-0.34, 0], [-0.33, 0.04], [-0.28, 0.058], [-0.12, 0.062], [0.02, 0.05], [0.2, 0.025], [0.36, 0.012], [0.38, 0]], 16, 1.15), m.white)
    g.add(fus)
    const cowl = new T.Mesh(lathe([[-0.345, 0], [-0.335, 0.042], [-0.27, 0.06], [-0.24, 0.0605], [-0.24, 0]], 16, 1.15), m.accent)
    g.add(cowl)
    const spinner = new T.Mesh(new T.ConeGeometry(0.02, 0.05, 12), m.white)
    spinner.rotation.x = -Math.PI / 2
    spinner.position.z = -0.37
    g.add(spinner)
    const prop = new T.Group()
    const blade = new T.Mesh(new T.BoxGeometry(0.19, 0.016, 0.006), m.dark)
    prop.add(blade)
    const disc = new T.Mesh(new T.CircleGeometry(0.1, 24), new T.MeshBasicMaterial({ color: "#2B3A44", transparent: true, opacity: 0.1, side: T.DoubleSide, depthWrite: false }))
    prop.add(disc)
    prop.position.z = -0.355
    g.add(prop)
    g.userData.prop = prop
    const can = new T.Mesh(new T.SphereGeometry(0.05, 16, 10), m.glass)
    can.scale.set(1, 0.72, 1.9)
    can.position.set(0, 0.045, -0.12)
    g.add(can)
    pairWing(g, [[0, 0.15], [0.38, 0.14]], [[0.38, 0.14], [0.5, 0.12]], 0.018, 5 * D2R, -0.03, -0.12, m)
    const fin = new T.Mesh(finGeo([[0.26, 0.0], [0.38, 0.0], [0.39, 0.11], [0.33, 0.11]], 0.01), m.accent)
    g.add(fin)
    const stab = new T.Group()
    pairWing(stab, [[0, 0.075], [0.12, 0.06]], [[0.12, 0.06], [0.17, 0.05]], 0.009, 0, 0, 0, m)
    stab.position.set(0, 0.012, 0.35)
    g.add(stab)
    for (const side of [1, -1]) {
        const wheel = new T.Mesh(new T.SphereGeometry(0.018, 10, 8), m.dark)
        wheel.scale.set(0.6, 1, 1)
        wheel.position.set(side * 0.1, -0.075, -0.16)
        g.add(wheel)
    }
    return g
}

function makeHeli(accent: string) {
    const g = new T.Group()
    const m = materials(accent)
    const body = new T.Mesh(lathe([[-0.2, 0], [-0.18, 0.06], [-0.08, 0.085], [0.06, 0.07], [0.14, 0.03], [0.16, 0]], 16, 1.2), m.accent)
    g.add(body)
    const can = new T.Mesh(new T.SphereGeometry(0.07, 16, 10), m.glass)
    can.scale.set(1, 0.9, 1.1)
    can.position.set(0, 0.02, -0.14)
    g.add(can)
    const boom = new T.Mesh(new T.CylinderGeometry(0.012, 0.02, 0.4, 8), m.white)
    boom.rotation.x = Math.PI / 2
    boom.position.set(0, 0.03, 0.32)
    g.add(boom)
    const fin = new T.Mesh(finGeo([[0.48, 0.0], [0.54, 0.0], [0.55, 0.1], [0.51, 0.1]], 0.008), m.accent)
    fin.position.y = 0.02
    g.add(fin)
    const rotor = new T.Group()
    for (const a of [0, Math.PI / 2]) {
        const b = new T.Mesh(new T.BoxGeometry(0.9, 0.006, 0.03), m.dark)
        b.rotation.y = a
        rotor.add(b)
    }
    rotor.add(new T.Mesh(new T.CircleGeometry(0.45, 32).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: "#2B3A44", transparent: true, opacity: 0.08, side: T.DoubleSide, depthWrite: false })))
    rotor.position.y = 0.13
    g.add(rotor)
    g.userData.rotor = rotor
    for (const side of [1, -1]) {
        const skid = new T.Mesh(new T.CylinderGeometry(0.006, 0.006, 0.36, 6), m.dark)
        skid.rotation.x = Math.PI / 2
        skid.position.set(side * 0.08, -0.11, -0.02)
        g.add(skid)
    }
    return g
}

function makeJet() {
    const g = new T.Group()
    const m = materials("#8A949B")
    const fus = new T.Mesh(lathe([[-0.9, 0], [-0.86, 0.05], [-0.74, 0.085], [0.5, 0.085], [0.8, 0.045], [0.9, 0.01], [0.91, 0]], 16), m.white)
    g.add(fus)
    pairWing(g, [[0, 0.42], [0.25, 0.28]], [[0.25, 0.28], [0.8, 0.1]], 0.03, 5 * D2R, -0.04, 0.05, m, 0.55)
    for (const side of [1, -1]) {
        const eng = new T.Mesh(new T.CylinderGeometry(0.045, 0.04, 0.2, 12), m.grey)
        eng.rotation.x = Math.PI / 2
        eng.position.set(side * 0.33, -0.09, -0.05)
        g.add(eng)
    }
    const fin = new T.Mesh(finGeo([[0.55, 0.05], [0.88, 0.05], [0.92, 0.36], [0.8, 0.36]], 0.02), m.accent)
    g.add(fin)
    const stab = new T.Group()
    pairWing(stab, [[0, 0.17], [0.3, 0.07]], [[0.3, 0.07], [0.34, 0.06]], 0.012, 0, 0, 0, m, 0.5)
    stab.position.set(0, 0.03, 0.75)
    g.add(stab)
    return g
}

function makePara(accent: string) {
    const g = new T.Group()
    const m = materials(accent)
    const wing = new T.Mesh(new T.TorusGeometry(0.42, 0.03, 6, 24, Math.PI * 0.62), m.accent)
    wing.rotation.z = Math.PI / 2 - Math.PI * 0.31
    wing.rotation.x = 0
    wing.scale.set(1, 1, 3.2)
    wing.position.y = -0.16
    g.add(wing)
    const pilot = new T.Mesh(new T.SphereGeometry(0.035, 10, 8), m.dark)
    pilot.position.y = -0.28
    g.add(pilot)
    return g
}

function makeBalloon(accent: string) {
    const g = new T.Group()
    const m = materials(accent)
    const env = new T.Mesh(lathe([[-0.4, 0], [-0.36, 0.2], [-0.2, 0.3], [0, 0.28], [0.18, 0.16], [0.3, 0.05], [0.31, 0]], 20), m.accent)
    env.rotation.x = -Math.PI / 2
    g.add(env)
    const basket = new T.Mesh(new T.BoxGeometry(0.07, 0.06, 0.07), m.dark)
    basket.position.y = -0.36
    g.add(basket)
    return g
}

function makeModel(kind: Kind, color: string) {
    switch (kind) {
        case "glider": return makeGlider(color)
        case "motor": return makeMotor(color)
        case "heli": return makeHeli(color)
        case "jet": return makeJet()
        case "para": return makePara(color)
        case "balloon": return makeBalloon(color)
        default: return makeMotor(color)
    }
}

const MODEL_SIZE: Record<Kind, number> = { glider: 1, motor: 0.9, heli: 0.85, jet: 1.1, para: 0.7, balloon: 0.8, other: 0.85 }

function cloudTexture() {
    const c = document.createElement("canvas")
    c.width = c.height = 128
    const ctx = c.getContext("2d") as CanvasRenderingContext2D
    const blob = (x: number, y: number, r: number, a: number) => {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r)
        g.addColorStop(0, "rgba(255,255,255," + a + ")")
        g.addColorStop(0.55, "rgba(255,255,255," + a * 0.55 + ")")
        g.addColorStop(1, "rgba(255,255,255,0)")
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fill()
    }
    blob(64, 64, 60, 0.85)
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < 9; i++) blob(34 + rnd() * 60, 34 + rnd() * 60, 18 + rnd() * 20, 0.35)
    const t = new T.CanvasTexture(c)
    t.colorSpace = T.SRGBColorSpace
    return t
}

function blobTexture(rgb: string, a: number) {
    const c = document.createElement("canvas")
    c.width = c.height = 64
    const ctx = c.getContext("2d") as CanvasRenderingContext2D
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
    g.addColorStop(0, "rgba(" + rgb + "," + a + ")")
    g.addColorStop(1, "rgba(" + rgb + ",0)")
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
    return new T.CanvasTexture(c)
}

// ---------- Shader ----------
const GROUND_VS = `
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`

const GROUND_FS = `
uniform sampler2D t0; uniform sampler2D t1; uniform sampler2D t2;
uniform vec3 has; uniform vec3 sizes;
uniform vec3 fogCol; uniform vec3 camPos; uniform float fogNear; uniform float fogFar;
uniform float R; uniform vec3 tint; uniform float light;
uniform vec4 clouds[12]; uniform float nClouds; uniform vec2 shadowOff;
uniform vec3 baseA; uniform vec3 baseB;
varying vec3 vW;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
vec2 uvOf(vec2 p, float s){ return vec2(0.5 + p.x / s, 0.5 - p.y / s); }
float edgeW(vec2 uv, float f){ vec2 d = min(uv, 1.0 - uv); return smoothstep(0.0, f, min(d.x, d.y)); }
void main(){
  vec2 p = vec2(vW.x, vW.z);
  float n = noise(p * 0.35) * 0.6 + noise(p * 1.3) * 0.4;
  vec3 col = mix(baseA, baseB, n);
  if (has.x > 0.5) { vec2 uv = uvOf(p, sizes.x); col = mix(col, texture2D(t0, uv).rgb, edgeW(uv, 0.02)); }
  if (has.y > 0.5) { vec2 uv = uvOf(p, sizes.y); col = mix(col, texture2D(t1, uv).rgb, edgeW(uv, 0.12)); }
  if (has.z > 0.5) { vec2 uv = uvOf(p, sizes.z); col = mix(col, texture2D(t2, uv).rgb, edgeW(uv, 0.15)); }
  // helle, ruhige Abstimmung passend zum Seitendesign
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(l), 0.28);
  col = col * 0.66 + vec3(0.29, 0.29, 0.26);
  col *= tint * light;
  // Wolkenschatten
  float sh = 0.0;
  for (int i = 0; i < 12; i++) {
    if (float(i) >= nClouds) break;
    vec4 c = clouds[i];
    vec2 d = p - (c.xy + shadowOff * c.w);
    sh = max(sh, exp(-dot(d, d) / (c.z * c.z)));
  }
  col *= 1.0 - 0.13 * sh;
  // Entfernungsringe
  float r = length(p);
  float aa = fwidth(r);
  for (int k = 1; k <= 4; k++) {
    float d = abs(r - float(k) * 10.0);
    float lw = (k == 4 ? 0.035 : 0.02) + aa * 0.6;
    float line = 1.0 - smoothstep(lw, lw + aa * 1.5, d);
    col = mix(col, vec3(1.0), line * (k == 4 ? 0.6 : 0.38));
  }
  float outside = smoothstep(R, R + 7.0, r);
  col = mix(col, fogCol, outside * 0.8);
  float fd = distance(camPos, vW);
  col = mix(col, fogCol, smoothstep(fogNear, fogFar, fd) * 0.95);
  gl_FragColor = vec4(col, 1.0);
}`

const SKY_VS = `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`

const SKY_FS = `
uniform vec3 zenith; uniform vec3 horizon; uniform vec3 glow; uniform vec3 sunDir; uniform float sunVis;
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.2, 1.0);
  vec3 col = mix(horizon, zenith, pow(max(h, 0.0), 0.55));
  float s = max(dot(d, normalize(sunDir)), 0.0);
  col = mix(col, glow, pow(s, 6.0) * 0.45 * sunVis + pow(s, 90.0) * 0.6 * sunVis);
  col += vec3(1.0, 0.98, 0.92) * smoothstep(0.9993, 0.9997, s) * sunVis;
  if (d.y < 0.0) col = mix(col, horizon, clamp(-d.y * 6.0, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}`

const THERMAL_VS = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`

const THERMAL_FS = `
uniform float time; uniform float alpha; uniform vec3 colA; uniform vec3 colB;
varying vec2 vUv;
void main(){
  float y = vUv.y;
  float band = 0.5 + 0.5 * sin((y * 9.0 - time * 0.9) * 6.2831);
  float a = smoothstep(0.0, 0.12, y) * (1.0 - smoothstep(0.75, 1.0, y));
  vec3 col = mix(colA, colB, y);
  gl_FragColor = vec4(col, alpha * a * (0.16 + 0.14 * band));
}`

const PARTICLE_VS = `
attribute vec3 seed;
uniform float time; uniform float height; uniform float radius; uniform float size;
varying float vA;
void main(){
  float ph = fract(seed.z + time * 0.06);
  float ang = seed.x + time * 0.5 + ph * 3.0;
  vec3 p = vec3(cos(ang) * radius * seed.y, ph * height, sin(ang) * radius * seed.y);
  vA = smoothstep(0.0, 0.1, ph) * (1.0 - smoothstep(0.8, 1.0, ph));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = size / -mv.z;
  gl_Position = projectionMatrix * mv;
}`

const PARTICLE_FS = `
uniform vec3 col; uniform float alpha;
varying float vA;
void main(){ vec2 c = gl_PointCoord - 0.5; float d = dot(c, c); if (d > 0.25) discard; gl_FragColor = vec4(col, vA * alpha * (1.0 - d * 4.0)); }`

// ---------- Engine-Typen ----------
type Fix = { t: number; x: number; z: number; agl: number; hdg: number; v: number; w: number; climb: number }
type Track = {
    id: string
    data: Aircraft
    kind: Kind
    fixT: number
    fx: number
    fz: number
    fAgl: number
    trackDeg: number
    speed: number // km/s
    climb: number
    turnRate: number // °/s
    errX: number
    errZ: number
    errH: number
    errT: number
    group: any
    model: any
    hit: any
    shadow: any
    halo: any
    label: any | null
    ring: any
    club: boolean
    phase: number
    trail: any
    curtain: any
    trailPts: Array<{ t: number; x: number; z: number; agl: number; climb: number }>
    lastTrailT: number
    fixes: Fix[]
    roll: number
    cur: { x: number; z: number; agl: number; heading: number; climb: number; v: number; w: number }
    replay?: HistoryTrack
}
type Row = {
    id: string; title: string; label: string; model: string; cat: string; color: string; club: boolean
    agl: number; climb: number; kmh: number; distKm: number; where: string; air: boolean; reg: string; cn: string
}
type Snap = { rows: Row[]; follow: (Row & { spark: number[] }) | null }
type Thermal = { id: number; x: number; z: number; climb: number; top: number; last: number; born: number; members: Set<string>; mesh: any; parts: any; label: any; labelText: string; fade: number }


// Letzte zusammenhängende Flugphase aus /history/index ([[Minute, Flugzeuge in der Luft], ...]),
// Lücken bis 45 min gehören dazu, höchstens 4 h, nie älter als 24 h
function pickSession(minutes: any): { start: number; end: number } | null {
    if (!Array.isArray(minutes)) return null
    const oldest = Date.now() / 1000 - 24 * 3600 + 300
    const act = minutes.filter((m: any) => Array.isArray(m) && m[1] > 0 && m[0] >= oldest).map((m: any) => +m[0]).sort((x: number, y: number) => x - y)
    if (!act.length) return null
    let end = act[act.length - 1]
    let start = end
    for (let i = act.length - 2; i >= 0; i--) {
        if (start - act[i] > 45 * 60) break
        start = act[i]
    }
    start = Math.max(start, end - 4 * 3600 + 60, oldest)
    end += 60
    if (end - start < 5 * 60) return null
    return { start: start * 1000, end: end * 1000 }
}

// Rohe Minutenzeilen aus /history zu Spuren je Flugzeug zusammensetzen
function buildHistory(json: any): History | null {
    if (!json || !Array.isArray(json.rows) || !(json.from > 0)) return null
    const from = +json.from
    const cut = Date.now() / 1000 - 24 * 3600 + 60
    const map = new Map<string, HistoryTrack>()
    for (const row of json.rows) {
        if (!row || !Array.isArray(row.a)) continue
        for (const a of row.a) {
            if (!a || !Array.isArray(a.p) || a.c === "static") continue
            let t = map.get(a.i)
            if (!t) map.set(a.i, (t = { id: String(a.i), category: String(a.c || "unknown"), reg: a.r ?? null, cn: a.n ?? null, model: a.m ?? null, pts: [] }))
            if (a.r) { t.reg = a.r; t.cn = a.n ?? null; t.model = a.m ?? null }
            for (const p of a.p) {
                const abs = row.t0 + p[0]
                if (!(abs >= cut)) continue
                t.pts.push([abs - from, p[1] / 1e5, p[2] / 1e5, p[3]])
            }
        }
    }
    const tracks: HistoryTrack[] = []
    for (const t of map.values()) {
        t.pts.sort((x, y) => x[0] - y[0])
        t.pts = t.pts.filter((p, i) => i === 0 || p[0] > t.pts[i - 1][0])
        if (t.pts.length > 1) tracks.push(t)
    }
    return { from: new Date(from * 1000).toISOString(), to: new Date((+json.to || from) * 1000).toISOString(), tracks }
}

function Icon(p: { children: React.ReactNode }) {
    return (
        <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            {p.children}
        </svg>
    )
}
const signed = (v: number) => (v >= 0 ? "+" : "−") + fmt1(Math.abs(v))
const climbColor = (v: number) => (v >= 0.1 ? COLORS.green : v <= -0.1 ? COLORS.sky : COLORS.ink2)

const escapeHtml = (v: any) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c])

/**
 * @framerSupportedLayoutWidth any-prefer-fixed
 * @framerSupportedLayoutHeight any-prefer-fixed
 */
export default function LiveVerkehr3D(props: {
    dataUrl: string
    pollSeconds: number
    heightExaggeration: number
    autoRotate: boolean
    showDemoHint: boolean
    maxAglM: number
    quality?: "auto" | "high" | "low"
    clouds?: boolean
    timelapse?: boolean
    imageryBase?: string
    showLabels?: "all" | "club" | "none"
    clubHighlight?: boolean
    style?: React.CSSProperties
}) {
    const {
        dataUrl = DEFAULT_URL, pollSeconds = 10, heightExaggeration = 3, autoRotate = true, showDemoHint = true, maxAglM = 3000,
        quality = "auto", clouds = true, timelapse = true, imageryBase = "", showLabels = "all", clubHighlight = true, style,
    } = props
    const imageryBaseRef = React.useRef(imageryBase)
    imageryBaseRef.current = (imageryBase || "").trim()
    const hasImagery = !!imageryBaseRef.current || Object.keys(IMAGERY_ASSETS).length > 0
    const target = RenderTarget.current()
    const isCanvas = target === RenderTarget.canvas
    const isStatic = target === RenderTarget.thumbnail || target === RenderTarget.export
    const wrapRef = React.useRef<HTMLDivElement>(null)
    const mountRef = React.useRef<HTMLDivElement>(null)
    const tipRef = React.useRef<HTMLDivElement>(null)
    const engineRef = React.useRef<any>(null)
    const maxAgl = Number(maxAglM) > 0 ? Number(maxAglM) : 3000
    const url = resolveUrl(dataUrl)
    const historyUrl = timelapse ? siblingUrl(url, "history") : ""
    // Wetter (Wind für den Windsack, Wolken) auch in der Demo vom Standard-Worker
    const weatherUrl = siblingUrl(url || DEFAULT_URL, "weather")
    // Kamerafahrt: Wahl der Besucherin oder des Besuchers (localStorage) vor der Voreinstellung
    const [tourPref, setTourPref] = React.useState<boolean | null>(null)
    const tourOn = tourPref ?? !!autoRotate
    const labelMode = showLabels === "club" || showLabels === "none" ? showLabels : "all"
    const optsRef = React.useRef({ heightExaggeration, autoRotate: tourOn, isCanvas, maxAgl, showLabels: labelMode, clubHighlight: clubHighlight !== false })
    optsRef.current = { heightExaggeration, autoRotate: tourOn, isCanvas, maxAgl, showLabels: labelMode, clubHighlight: clubHighlight !== false }
    const [listOpen, setListOpen] = React.useState(false)
    const [listCollapsed, setListCollapsed] = React.useState(false)
    const [listFilter, setListFilter] = React.useState<"all" | "club">("all")
    const uiRef = React.useRef({ listOpen: false })
    uiRef.current.listOpen = listOpen
    const [snap, setSnap] = React.useState<Snap | null>(null)
    const [topView, setTopView] = React.useState(false)
    const [fsMode, setFsMode] = React.useState<"" | "native" | "pseudo">("")
    const [copied, setCopied] = React.useState(false)
    const [box, setBox] = React.useState({ w: 0, h: 0 })
    const wantFollowRef = React.useRef<{ key: string; until: number } | null | undefined>(undefined)
    // Höhe der unteren Zeile (Legende, Quellen), damit Liste und Karte sie nicht verdecken
    const rowRef = React.useRef<HTMLDivElement>(null)
    const [rowH, setRowH] = React.useState(40)
    React.useEffect(() => {
        const el = rowRef.current
        if (!el || typeof ResizeObserver === "undefined") return
        const ro = new ResizeObserver(() => setRowH(Math.round(el.getBoundingClientRect().height)))
        ro.observe(el)
        return () => ro.disconnect()
    }, [])
    const [lib, setLib] = React.useState<boolean>(false)
    const [libError, setLibError] = React.useState(false)
    const [mode, setMode] = React.useState<Mode>(url ? "live" : "demo")
    const [count, setCount] = React.useState<number | null>(null)
    const [updated, setUpdated] = React.useState<string>("")
    const [highCount, setHighCount] = React.useState(0)
    const [wheelHint, setWheelHint] = React.useState(false)
    const [webgl, setWebgl] = React.useState(true)
    const [narrow, setNarrow] = React.useState(false)
    const [best, setBest] = React.useState<{ id: number; climb: number } | null>(null)
    const [follow, setFollow] = React.useState<{ id: string; title: string; sub: string } | null>(null)
    const [touring, setTouring] = React.useState(false)
    const [history, setHistory] = React.useState<History | null>(null)
    const [replay, setReplay] = React.useState<{ on: boolean; playing: boolean; from: number; to: number; speed: number } | null>(null)
    const replayTRef = React.useRef(0)
    const [replayClock, setReplayClock] = React.useState(0)
    const [creditsOpen, setCreditsOpen] = React.useState(false)
    const setReplayClockRef = React.useRef(setReplayClock)
    const [weather, setWeather] = React.useState<Weather | null>(null)
    const replayRef = React.useRef(replay)
    replayRef.current = replay

    const lowTier = React.useMemo(() => {
        if (quality === "high") return false
        if (quality === "low") return true
        if (typeof window === "undefined") return false
        const nav: any = navigator
        const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches
        return coarse || (nav.deviceMemory && nav.deviceMemory <= 4) || (nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) || window.innerWidth < 700
    }, [quality])
    const reducedMotion = React.useMemo(() => typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches, [])
    const cloudsOn = clouds && !lowTier

    // ---------- three.js nachladen ----------
    React.useEffect(() => {
        if (isStatic) return
        let cancelled = false
        if (T) {
            setLib(true)
            return
        }
        Promise.all([
            // @ts-ignore URL-Import (esm.sh)
            import("https://esm.sh/three@0.170.0"),
            // @ts-ignore URL-Import (esm.sh)
            import("https://esm.sh/three@0.170.0/examples/jsm/controls/OrbitControls.js"),
        ])
            .then(([three, oc]: any[]) => {
                if (cancelled) return
                T = { ...three, OrbitControls: oc.OrbitControls }
                setLib(true)
            })
            .catch(() => !cancelled && setLibError(true))
        return () => { cancelled = true }
    }, [isStatic])

    // ---------- Szene ----------
    React.useEffect(() => {
        if (isStatic || !lib) return
        const mount = mountRef.current
        const wrap = wrapRef.current
        if (!mount || !wrap) return
        let renderer: any
        try {
            renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: lowTier ? "low-power" : "high-performance" })
        } catch (e) {
            setWebgl(false)
            return
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowTier ? 1.3 : 1.75))
        renderer.outputColorSpace = T.SRGBColorSpace
        renderer.toneMapping = T.NoToneMapping
        const canvas = renderer.domElement
        canvas.style.display = "block"
        canvas.style.width = "100%"
        canvas.style.height = "100%"
        canvas.style.outline = "none"
        canvas.setAttribute("aria-label", "3D-Ansicht des Luftverkehrs rund um den Flugplatz Neumünster")
        canvas.setAttribute("role", "img")
        mount.appendChild(canvas)

        const scene = new T.Scene()
        const camera = new T.PerspectiveCamera(38, 1, 0.05, 900)
        const R = CENTER.radiusKm
        const disposables: any[] = []
        const keep = <X,>(x: X) => (disposables.push(x), x)

        // ----- Licht & Himmel -----
        const hemi = new T.HemisphereLight(0xeef4fb, 0xe9e4d2, 2.0)
        scene.add(hemi)
        const sunLight = new T.DirectionalLight(0xfff7ec, 1.7)
        scene.add(sunLight)
        scene.add(sunLight.target)
        const skyU = {
            zenith: { value: srgb("#A9CDF0") }, horizon: { value: srgb("#EEF4F6") }, glow: { value: srgb("#FFF1D6") },
            sunDir: { value: new T.Vector3(0, 1, 0) }, sunVis: { value: 1 },
        }
        const sky = new T.Mesh(keep(new T.SphereGeometry(600, 32, 16)), keep(new T.ShaderMaterial({ vertexShader: SKY_VS, fragmentShader: SKY_FS, uniforms: skyU, side: T.BackSide, depthWrite: false })))
        sky.renderOrder = -10
        sky.frustumCulled = false
        scene.add(sky)

        // ----- Boden mit Luftbild -----
        const blank = keep(new T.DataTexture(new Uint8Array([233, 230, 211, 255]), 1, 1))
        blank.needsUpdate = true
        const groundU: any = {
            t0: { value: blank }, t1: { value: blank }, t2: { value: blank },
            has: { value: new T.Vector3(0, 0, 0) },
            sizes: { value: new T.Vector3(IMAGERY[0].sizeKm, IMAGERY[1].sizeKm, IMAGERY[2].sizeKm) },
            fogCol: { value: srgb("#EEF4F6") }, camPos: { value: new T.Vector3() }, fogNear: { value: 120 }, fogFar: { value: 330 },
            R: { value: R }, tint: { value: new T.Vector3(1, 1, 1) }, light: { value: 1 },
            clouds: { value: Array.from({ length: 12 }, () => new T.Vector4()) }, nClouds: { value: 0 }, shadowOff: { value: new T.Vector2() },
            baseA: { value: srgb("#E6E3CF") }, baseB: { value: srgb("#D9E4CC") },
        }
        const groundSize = IMAGERY[0].sizeKm + 40
        const ground = new T.Mesh(keep(new T.PlaneGeometry(groundSize, groundSize, 1, 1)), keep(new T.ShaderMaterial({ vertexShader: GROUND_VS, fragmentShader: GROUND_FS, uniforms: groundU })))
        ground.rotation.x = -Math.PI / 2
        scene.add(ground)
        let disposed = false
        const loader = new T.TextureLoader()
        loader.setCrossOrigin("anonymous")
        const RANK: Record<string, number> = { lo: 1, md: 2, hi: 3 }
        const layerState = IMAGERY.map(() => ({ level: "", loading: "" }))
        const imgUrl = (file: string) => {
            const base = imageryBaseRef.current
            if (base) return base.replace(/\/?$/, "/") + file
            return IMAGERY_ASSETS[file] || ""
        }
        const loadLayer = (i: number, level: string) => {
            const st = layerState[i]
            if ((RANK[st.level] || 0) >= RANK[level] || (RANK[st.loading] || 0) >= RANK[level]) return Promise.resolve()
            const file = IMAGERY[i].files[level]
            const src = file ? imgUrl(file) : ""
            if (!src) return Promise.resolve()
            st.loading = level
            return new Promise<void>((res) => {
                loader.load(src, (tex: any) => {
                    st.loading = ""
                    if (disposed) { tex.dispose(); return res() }
                    if ((RANK[st.level] || 0) >= RANK[level]) { tex.dispose(); return res() }
                    tex.colorSpace = T.NoColorSpace
                    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
                    tex.minFilter = T.LinearMipmapLinearFilter
                    tex.generateMipmaps = true
                    const old = groundU["t" + i].value
                    groundU["t" + i].value = tex
                    if (old && old !== blank) old.dispose()
                    st.level = level
                    const h = groundU.has.value
                    if (i === 0) h.x = 1
                    if (i === 1) h.y = 1
                    if (i === 2) h.z = 1
                    start()
                    res()
                }, undefined, () => { st.loading = ""; res() })
            })
        }
        loadLayer(0, lowTier ? "lo" : "md").then(() => loadLayer(1, lowTier ? "lo" : "md"))
        // feinere Stufen erst, wenn die Kamera nah genug ist
        const refineImagery = (camDist: number, tgt: any) => {
            const r = Math.hypot(tgt.x, tgt.z)
            const big = renderer.capabilities.maxTextureSize >= 4096
            if (camDist < 34 && r < 12) {
                loadLayer(1, lowTier || !big ? "md" : "hi")
                loadLayer(2, "lo")
            }
            if (!lowTier && big && camDist < 9 && r < 2.5) loadLayer(2, "hi")
        }

        // Beschriftungen am Boden
        const labels: any[] = []
        for (const km of [10, 20, 30, 40]) {
            const sp = textSprite(km + " km", { size: 34, color: "#FFFFFF", weight: 700, bg: "rgba(30,51,64,0.35)" })
            const a = 145 * D2R
            sp.position.set(Math.sin(a) * km, 0.25, -Math.cos(a) * km)
            sp.userData.base = 0.95
            scene.add(sp)
            labels.push(sp)
        }
        const nLabel = textSprite("N", { size: 44, color: "#1E3340", weight: 700, bg: "rgba(255,255,255,0.85)" })
        nLabel.position.set(0, 0.4, -(R + 1.5))
        nLabel.userData.base = 1.25
        scene.add(nLabel)
        labels.push(nLabel)
        const fieldLabel = textSprite("EDHN", { size: 36, color: "#1E3340", weight: 700, bg: "rgba(255,255,255,0.92)" })
        fieldLabel.position.set(0, 0.55, 0)
        fieldLabel.userData.base = 1.7
        fieldLabel.center.set(0.5, 0)
        scene.add(fieldLabel)
        labels.push(fieldLabel)

        // Ortsnamen: beim Herauszoomen Städte, näher dran auch Dörfer
        const placeLabels: any[] = []
        for (const [name, lat, lon, tier] of PLACES) {
            const p = toXZ(lat, lon)
            const km = Math.hypot(p.x, p.z)
            const sp = textSprite(name, { size: tier === 1 ? 38 : tier === 2 ? 32 : 28, color: "#1E3340", weight: tier === 1 ? 700 : 600, bg: "rgba(255,255,255,0.8)" })
            sp.material.depthTest = true
            sp.material.opacity = 0
            sp.renderOrder = 7
            sp.center.set(0.5, 0)
            sp.position.set(p.x, 0.03, p.z)
            sp.userData.base = tier === 1 ? 1.75 : tier === 2 ? 1.4 : 1.2
            // sichtbar zwischen min und max Kameraabstand
            sp.userData.min = tier === 1 ? 9 : tier === 2 ? 6 : km < 8 ? 2.2 : 3.5
            sp.userData.max = tier === 1 ? 999 : tier === 2 ? 220 : km < 8 ? 18 : 55
            sp.visible = false
            scene.add(sp)
            placeLabels.push(sp)
        }
        const pin = new T.Mesh(keep(new T.CylinderGeometry(0.012, 0.012, 0.55, 6)), keep(new T.MeshBasicMaterial({ color: 0x1e3340, transparent: true, opacity: 0.55 })))
        pin.position.y = 0.275
        scene.add(pin)

        // Windsack am Platz (Ausrichtung aus /weather)
        const sock = makeWindsock()
        sock.position.set(WINDSOCK.x, 0, WINDSOCK.z)
        sock.visible = false
        scene.add(sock)
        // Pistenkennungen an den Schwellen, nur aus der Nähe
        const rwyMarks: any[] = []
        for (const rw of RUNWAYS) {
            const ux = Math.sin(rw.hdg * D2R), uz = -Math.cos(rw.hdg * D2R)
            const inset = rw.lenKm / 2 - 0.05
            for (const [txt, sgn] of [[rw.a, -1], [rw.b, 1]] as Array<[string, number]>) {
                const g = groundText(txt)
                g.position.set(rw.cx + ux * inset * sgn, 0.004, rw.cz + uz * inset * sgn)
                g.rotation.y = -(rw.hdg + (sgn > 0 ? 180 : 0)) * D2R
                g.visible = false
                scene.add(g)
                rwyMarks.push(g)
            }
        }

        // ----- Wolken -----
        const cloudTex = keep(cloudTexture())
        const cloudGroup = new T.Group()
        scene.add(cloudGroup)
        type Cloud = { g: any; x: number; z: number; w: number; base: number; tied?: number; fade: number; want: number }
        const cloudList: Cloud[] = []
        let cloudSeed = 11
        const crnd = () => ((cloudSeed = (cloudSeed * 16807) % 2147483647) / 2147483647)
        const makeCloud = (x: number, z: number, w: number, baseKm: number, tied?: number): Cloud => {
            const g = new T.Group()
            const puffs = 9 + Math.floor(crnd() * 6)
            for (let i = 0; i < puffs; i++) {
                const top = crnd()
                const m = new T.SpriteMaterial({ map: cloudTex, transparent: true, depthWrite: false, opacity: 0, color: new T.Color().setRGB(0.86 + 0.14 * top, 0.89 + 0.11 * top, 0.93 + 0.07 * top, T.SRGBColorSpace) })
                const s = new T.Sprite(m)
                const ang = crnd() * Math.PI * 2
                const rr = Math.sqrt(crnd()) * w * 0.55
                const sz = w * (0.45 + crnd() * 0.45) * (1 - top * 0.35)
                s.position.set(Math.cos(ang) * rr, top * w * 0.55 + sz * 0.22, Math.sin(ang) * rr * 0.8)
                s.scale.set(sz, sz * 0.8, 1)
                s.userData.op = 0.55 + 0.35 * top
                g.add(s)
            }
            g.position.set(x, baseKm, z)
            cloudGroup.add(g)
            return { g, x, z, w, base: baseKm, tied, fade: 0, want: 1 }
        }
        const removeCloud = (c: Cloud) => {
            cloudGroup.remove(c.g)
            c.g.traverse((o: any) => { if (o.material) o.material.dispose() })
        }

        // ----- Kamera & Steuerung -----
        let hintTimer = 0
        const onWheelCapture = (e: WheelEvent) => {
            if (!(e.ctrlKey || e.metaKey)) {
                e.stopImmediatePropagation()
                setWheelHint(true)
                window.clearTimeout(hintTimer)
                hintTimer = window.setTimeout(() => setWheelHint(false), 1400)
            }
        }
        canvas.addEventListener("wheel", onWheelCapture, { capture: true })
        const controls = new T.OrbitControls(camera, canvas)
        controls.enableDamping = true
        controls.dampingFactor = 0.08
        controls.minDistance = 0.6
        controls.maxDistance = 150
        controls.maxPolarAngle = 1.45
        controls.minPolarAngle = 0.12
        controls.autoRotateSpeed = 0.3
        controls.zoomSpeed = 0.9
        controls.rotateSpeed = 0.6
        controls.panSpeed = 0.7
        controls.screenSpacePanning = false
        controls.touches = { ONE: T.TOUCH.ROTATE, TWO: T.TOUCH.DOLLY_PAN }
        canvas.style.touchAction = "pan-y"
        const HOME_TARGET = new T.Vector3(0, 0.5, 0.8)
        const FIELD_TARGET = new T.Vector3(RUNWAYS[0].cx, 0.05, RUNWAYS[0].cz)
        controls.target.copy(HOME_TARGET)
        let userMoved = false
        let lastInteract = performance.now()
        type CamMode = "overview" | "follow" | "tour"
        let camMode: CamMode = "overview"
        let followId: string | null = null
        let tour: { list: Array<{ kind: "ac" | "th" | "field"; id: string | number }>; i: number; t0: number } | null = null
        let fly: { t0: number; dur: number; fromT: any; fromS: any; toT: () => any; toS: any } | null = null
        const homeSph = () => {
            const aspect = camera.aspect || 1.6
            const radius = aspect >= 1.2 ? 36 : aspect >= 0.9 ? 43 : 54
            return new T.Spherical(radius, 52 * D2R, 16 * D2R)
        }
        const placeHome = () => {
            const s = homeSph()
            controls.target.copy(HOME_TARGET)
            camera.position.copy(new T.Vector3().setFromSpherical(s).add(HOME_TARGET))
            camera.lookAt(controls.target)
            controls.update()
        }
        const curSph = () => new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
        const flyTo = (toT: () => any, toS: any, dur = 2600) => {
            fly = { t0: performance.now(), dur, fromT: controls.target.clone(), fromS: curSph(), toT, toS }
        }
        const stopAuto = () => {
            fly = null
            if (camMode === "tour") {
                camMode = "overview"
                tour = null
                setTouring(false)
            }
        }
        const onStart = () => {
            userMoved = true
            lastInteract = performance.now()
            stopAuto()
        }
        controls.addEventListener("start", onStart)
        const clampPrev = new T.Vector3()
        const clampTarget = () => {
            const t = controls.target
            clampPrev.copy(t)
            const lim = R + 3
            const d = Math.hypot(t.x, t.z)
            if (d > lim) { t.x *= lim / d; t.z *= lim / d }
            t.y = clamp(t.y, 0, yOf(optsRef.current.maxAgl) + 1)
            // Kamera um dieselbe Korrektur verschieben, sonst wandert sie beim Verfolgen davon
            if (t.x !== clampPrev.x || t.y !== clampPrev.y || t.z !== clampPrev.z) camera.position.add(clampPrev.sub(t).negate())
        }
        controls.addEventListener("change", clampTarget)

        // ----- Flugzeuge -----
        const tracks = new Map<string, Track>()
        const hitTargets: any[] = []
        const hitGeo = keep(new T.SphereGeometry(0.6, 10, 8))
        const hitMat = keep(new T.MeshBasicMaterial({ visible: false }))
        const shadowTex = keep(blobTexture("30,51,64", 0.5))
        const haloTex: Record<string, any> = {}
        const haloFor = (hex: string) => {
            if (!haloTex[hex]) {
                const c = new T.Color(hex)
                const o = { r: 0, g: 0, b: 0 }
                c.getRGB(o, T.SRGBColorSpace)
                haloTex[hex] = keep(blobTexture(Math.round(o.r * 255) + "," + Math.round(o.g * 255) + "," + Math.round(o.b * 255), 0.75))
            }
            return haloTex[hex]
        }
        const ringTex = keep(ringTexture())
        let clubDemo = false
        const clubOf = (a: Aircraft) => {
            const k = normReg(a.reg)
            return !!CLUB_FLEET[k] || (clubDemo && DEMO_CLUB.has(k))
        }
        const shadowGeo = keep(new T.PlaneGeometry(1, 1))
        const ex = () => (optsRef.current.heightExaggeration > 0 ? optsRef.current.heightExaggeration : 1)
        const yOf = (agl: number) => (agl / 1000) * ex() + 0.02

        const createTrack = (a: Aircraft, now: number): Track => {
            const kind = kindOf(a.category)
            const color = colorFor(kind)
            const group = new T.Group()
            const model = makeModel(kind, color)
            group.add(model)
            const halo = new T.Sprite(new T.SpriteMaterial({ map: haloFor(color), transparent: true, depthWrite: false, opacity: 0.55 }))
            halo.scale.set(2.4, 2.4, 1)
            halo.renderOrder = 6
            group.add(halo)
            const ring = new T.Sprite(new T.SpriteMaterial({ map: ringTex, color, transparent: true, depthWrite: false, opacity: 0 }))
            ring.renderOrder = 5
            ring.visible = false
            group.add(ring)
            const hit = new T.Mesh(hitGeo, hitMat)
            hit.userData.id = a.id
            group.add(hit)
            hitTargets.push(hit)
            scene.add(group)
            const shadow = new T.Mesh(shadowGeo, new T.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }))
            shadow.rotation.x = -Math.PI / 2
            shadow.renderOrder = 1
            scene.add(shadow)
            const tg = new T.BufferGeometry()
            tg.setAttribute("position", new T.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3))
            tg.setAttribute("color", new T.BufferAttribute(new Float32Array(TRAIL_MAX * 4), 4))
            tg.setDrawRange(0, 0)
            const trail = new T.Line(tg, new T.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }))
            trail.frustumCulled = false
            trail.renderOrder = 3
            scene.add(trail)
            const cg = new T.BufferGeometry()
            cg.setAttribute("position", new T.BufferAttribute(new Float32Array(TRAIL_MAX * 6), 3))
            cg.setAttribute("color", new T.BufferAttribute(new Float32Array(TRAIL_MAX * 8), 4))
            const idx: number[] = []
            for (let i = 0; i < TRAIL_MAX - 1; i++) {
                const a0 = i * 2, b0 = i * 2 + 1, a1 = i * 2 + 2, b1 = i * 2 + 3
                idx.push(a0, b0, a1, b0, b1, a1)
            }
            cg.setIndex(idx)
            cg.setDrawRange(0, 0)
            const curtain = new T.Mesh(cg, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide }))
            curtain.frustumCulled = false
            curtain.renderOrder = 2
            scene.add(curtain)
            const p = toXZ(a.lat, a.lon)
            const tr: Track = {
                id: a.id, data: a, kind, fixT: now, fx: p.x, fz: p.z, fAgl: aglOf(a),
                trackDeg: a.trackDeg ?? 0, speed: (a.speedKmh ?? 0) / 3600, climb: a.climbMs ?? 0, turnRate: 0,
                errX: 0, errZ: 0, errH: 0, errT: 0, group, model, hit, shadow, halo, label: null, ring, club: clubOf(a), phase: Math.random(), trail, curtain, trailPts: [], lastTrailT: 0,
                fixes: [], roll: 0,
                cur: { x: p.x, z: p.z, agl: aglOf(a), heading: (a.trackDeg ?? 0) * D2R, climb: a.climbMs ?? 0, v: 0, w: 0 },
            }
            setLabel(tr)
            return tr
        }
        const setLabel = (tr: Track) => {
            tr.club = clubOf(tr.data)
            const text = labelTextOf(tr.data)
            const hl = tr.club && optsRef.current.clubHighlight
            const key = text + "|" + (hl ? 1 : 0) + "|" + tr.kind
            if (tr.label && tr.label.userData.key === key) return
            if (tr.label) {
                scene.remove(tr.label)
                tr.label.material.map.dispose()
                tr.label.material.dispose()
                tr.label = null
            }
            if (!text) return
            const sp = labelSprite(text, hl, colorFor(tr.kind))
            sp.userData.key = key
            sp.center.set(0.5, -0.3)
            sp.visible = false
            scene.add(sp)
            tr.label = sp
        }
        const disposeObj = (o: any) => {
            o.traverse((c: any) => {
                if (c.geometry && c.geometry !== hitGeo && c.geometry !== shadowGeo) c.geometry.dispose()
                if (c.material) {
                    const mats = Array.isArray(c.material) ? c.material : [c.material]
                    mats.forEach((m: any) => { if (m !== hitMat) m.dispose() })
                }
            })
        }
        const removeTrack = (tr: Track) => {
            scene.remove(tr.group, tr.shadow, tr.trail, tr.curtain)
            if (tr.label) {
                scene.remove(tr.label)
                tr.label.material.map.dispose()
                tr.label.material.dispose()
            }
            disposeObj(tr.group)
            disposeObj(tr.shadow)
            disposeObj(tr.trail)
            disposeObj(tr.curtain)
            const i = hitTargets.indexOf(tr.hit)
            if (i >= 0) hitTargets.splice(i, 1)
            tracks.delete(tr.id)
            if (followId === tr.id) unfollow()
        }

        const predict = (tr: Track, now: number) => {
            const dt = Math.min(Math.max(0, (now - tr.fixT) / 1000), 45)
            const v = tr.speed
            const w = tr.turnRate * D2R
            const h0 = tr.trackDeg * D2R
            let x: number, z: number, heading: number
            if (Math.abs(w) < 1e-4) {
                x = tr.fx + Math.sin(h0) * v * dt
                z = tr.fz - Math.cos(h0) * v * dt
                heading = h0
            } else {
                const h1 = h0 + w * dt
                x = tr.fx + (v / w) * (Math.cos(h0) - Math.cos(h1))
                z = tr.fz - (v / w) * (Math.sin(h1) - Math.sin(h0))
                heading = h1
            }
            const agl = Math.max(0, tr.fAgl + tr.climb * dt)
            return { x, z, agl, heading }
        }

        // Vorzeichen der Drehrate ist für FLARM nicht dokumentiert: gegen die echte Kursänderung prüfen
        let signVotes = 0
        let turnSign = 1
        let lastLive: Traffic | null = null
        const ingest = (data: Traffic, reset: boolean) => {
            lastLive = data
            if (replayRef.current?.on) return
            const now = performance.now()
            if (reset) Array.from(tracks.values()).forEach(removeTrack)
            const seen = new Set<string>()
            for (const a of data.aircraft || []) {
                if (typeof a.lat !== "number" || typeof a.lon !== "number") continue
                if (a.category === "static") continue
                const p = toXZ(a.lat, a.lon)
                if (Math.hypot(p.x, p.z) > R + 2) continue
                const aglIn = aglOf(a)
                if (aglIn > optsRef.current.maxAgl) continue
                seen.add(a.id)
                const age = Math.min(Math.max(a.ageS ?? 0, 0), 120) * 1000
                let tr = tracks.get(a.id)
                if (!tr) {
                    tr = createTrack(a, now)
                    tracks.set(a.id, tr)
                }
                const before = tr.cur
                const isNewFix = !tr.data || a.ageS == null || tr.fixT !== now - age
                const prevFix = tr.fixes[tr.fixes.length - 1]
                if (isNewFix && prevFix && a.trackDeg != null && a.turnRate != null && Math.abs(a.turnRate) >= 0.7) {
                    const dtS = (Date.now() - age - prevFix.t) / 1000
                    const dH = wrapPi(a.trackDeg * D2R - prevFix.hdg) / D2R
                    const pred = a.turnRate * ROT_TO_DEG_S * dtS
                    if (dtS > 2 && dtS < 20 && Math.abs(pred) < 150 && Math.abs(dH) > 12 && Math.abs(dH) < 150) {
                        signVotes = clamp(signVotes + (Math.sign(dH) === Math.sign(a.turnRate) ? 1 : -1), -50, 50)
                        turnSign = signVotes <= -4 ? -1 : 1
                    }
                }
                tr.data = a
                setLabel(tr)
                tr.fixT = now - age
                tr.fx = p.x
                tr.fz = p.z
                tr.fAgl = aglIn
                tr.trackDeg = a.trackDeg ?? tr.trackDeg
                tr.speed = (a.speedKmh ?? 0) / 3600
                tr.climb = a.climbMs ?? 0
                tr.turnRate = clamp((a.turnRate ?? 0) * ROT_TO_DEG_S * turnSign, -40, 40)
                const np = predict(tr, now)
                const jump = Math.hypot(before.x - np.x, before.z - np.z)
                if (tr.trailPts.length > 0 && jump < 3) {
                    tr.errX = before.x - np.x
                    tr.errZ = before.z - np.z
                    tr.errH = before.agl - np.agl
                } else {
                    tr.errX = tr.errZ = tr.errH = 0
                }
                tr.errT = now
                if (isNewFix) {
                    const last = tr.fixes[tr.fixes.length - 1]
                    const tFix = Date.now() - age
                    if (!last || tFix - last.t > 1500) {
                        tr.fixes.push({ t: tFix, x: p.x, z: p.z, agl: aglIn, hdg: tr.trackDeg * D2R, v: tr.speed, w: tr.turnRate * D2R, climb: tr.climb })
                        while (tr.fixes.length && tFix - tr.fixes[0].t > 180000) tr.fixes.shift()
                    }
                }
            }
            for (const tr of Array.from(tracks.values())) {
                if (!seen.has(tr.id)) removeTrack(tr)
            }
        }

        // ----- Thermik -----
        const thermals: Thermal[] = []
        let thermalSeq = 1
        let simNowMs = Date.now()
        // „aktiv“ = in den letzten 150 s Simulationszeit gekreist; im Zeitraffer mindestens drei Prüfintervalle
        const activeWindow = () => {
            const rp = replayRef.current
            return rp?.on ? Math.max(150000, rp.speed * 300 * 3) : 150000
        }
        const thermalGeo = keep(new T.CylinderGeometry(1, 1, 1, 32, 1, true))
        thermalGeo.translate(0, 0.5, 0)
        const PARTS = lowTier ? 24 : 60
        const partGeo = keep(new T.BufferGeometry())
        {
            const pos = new Float32Array(PARTS * 3)
            const seed = new Float32Array(PARTS * 3)
            let s = 3
            const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
            for (let i = 0; i < PARTS; i++) {
                seed[i * 3] = r() * Math.PI * 2
                seed[i * 3 + 1] = 0.25 + 0.75 * Math.sqrt(r())
                seed[i * 3 + 2] = r()
            }
            partGeo.setAttribute("position", new T.BufferAttribute(pos, 3))
            partGeo.setAttribute("seed", new T.BufferAttribute(seed, 3))
        }
        const makeThermal = (x: number, z: number): Thermal => {
            const mat = new T.ShaderMaterial({
                vertexShader: THERMAL_VS, fragmentShader: THERMAL_FS, transparent: true, depthWrite: false, side: T.DoubleSide,
                uniforms: { time: { value: 0 }, alpha: { value: 0 }, colA: { value: srgb("#7FC79A") }, colB: { value: srgb("#F4E7B8") } },
            })
            const mesh = new T.Mesh(thermalGeo, mat)
            mesh.renderOrder = 4
            scene.add(mesh)
            const pmat = new T.ShaderMaterial({
                vertexShader: PARTICLE_VS, fragmentShader: PARTICLE_FS, transparent: true, depthWrite: false,
                uniforms: { time: { value: 0 }, height: { value: 1 }, radius: { value: 0.3 }, size: { value: 34 * renderer.getPixelRatio() }, col: { value: srgb("#FFFFFF") }, alpha: { value: 0 } },
            })
            const parts = new T.Points(partGeo, pmat)
            parts.frustumCulled = false
            parts.renderOrder = 5
            scene.add(parts)
            return { id: thermalSeq++, x, z, climb: 0, top: 0, last: simNowMs, born: simNowMs, members: new Set(), mesh, parts, label: null, labelText: "", fade: 0 }
        }
        const removeThermal = (th: Thermal) => {
            scene.remove(th.mesh, th.parts)
            th.mesh.material.dispose()
            th.parts.material.dispose()
            if (th.label) {
                scene.remove(th.label)
                th.label.material.map.dispose()
                th.label.material.dispose()
            }
            thermals.splice(thermals.indexOf(th), 1)
        }
        // Kreisflug-Erkennung: aus Kurs, Tempo und Drehrate ergibt sich der Kreismittelpunkt
        const circleCenters = (fixes: Fix[], nowT: number) => {
            const out: Array<{ x: number; z: number; climb: number; agl: number; t: number }> = []
            for (const f of fixes) {
                if (nowT - f.t > 75000) continue
                const wDeg = Math.abs(f.w) / D2R
                const kmh = f.v * 3600
                if (wDeg < 6 || wDeg > 40 || kmh < 45 || kmh > 200) continue
                const r = f.v / Math.abs(f.w)
                if (r > 0.45) continue
                const s = f.w > 0 ? 1 : -1
                const nx = Math.cos(f.hdg) * s, nz = Math.sin(f.hdg) * s
                out.push({ x: f.x + nx * r, z: f.z + nz * r, climb: f.climb, agl: f.agl, t: f.t })
            }
            return out
        }
        const updateThermals = (nowT: number, sourceTracks: Iterable<Track>) => {
            const found: Array<{ x: number; z: number; climb: number; agl: number; id: string }> = []
            for (const tr of sourceTracks) {
                if (tr.kind !== "glider" && tr.kind !== "para") continue
                const cs = circleCenters(tr.fixes, nowT)
                if (cs.length < 2) continue
                const span = cs[cs.length - 1].t - cs[0].t
                if (span < 12000) continue
                let x = 0, z = 0, c = 0, agl = 0
                for (const q of cs) { x += q.x; z += q.z; c += q.climb; agl = Math.max(agl, q.agl) }
                found.push({ x: x / cs.length, z: z / cs.length, climb: c / cs.length, agl, id: tr.id })
            }
            const t = nowT
            for (const f of found) {
                let th = thermals.find((h) => Math.hypot(h.x - f.x, h.z - f.z) < 0.7)
                if (!th) {
                    th = makeThermal(f.x, f.z)
                    thermals.push(th)
                    th.climb = f.climb
                }
                th.x += (f.x - th.x) * 0.35
                th.z += (f.z - th.z) * 0.35
                th.climb += (f.climb - th.climb) * 0.4
                th.top = Math.max(th.top * 0.98, f.agl)
                th.last = t
                th.members.add(f.id)
            }
            for (const th of thermals.slice()) {
                if (t - th.last > activeWindow() * 1.6 && th.fade <= 0.01) removeThermal(th)
            }
            let b: Thermal | null = null
            for (const th of thermals) {
                if (t - th.last < activeWindow() * 0.8 && th.climb > 0.3 && (!b || th.climb > b.climb)) b = th
            }
            setBest(b ? { id: b.id, climb: b.climb } : null)
        }

        // ----- Zeitraffer -----
        const replayTracks = (T_ms: number, h: History) => {
            const from = Date.parse(h.from)
            const tRel = (T_ms - from) / 1000
            const cutRel = (Date.now() - 24 * 3600 * 1000 - from) / 1000
            const now = performance.now()
            const seen = new Set<string>()
            for (const ht of h.tracks) {
                const pts = ht.pts
                if (!pts.length || tRel < pts[0][0] - 5 || tRel > pts[pts.length - 1][0] + 20 || tRel < cutRel) continue
                let lo = 0, hi = pts.length - 1
                while (hi - lo > 1) {
                    const mid = (lo + hi) >> 1
                    if (pts[mid][0] <= tRel) lo = mid
                    else hi = mid
                }
                const a = pts[lo], b = pts[Math.min(hi, pts.length - 1)]
                const span = Math.max(0.001, b[0] - a[0])
                const k = clamp((tRel - a[0]) / span, 0, 1)
                if (b[0] - a[0] > 90 && k > 0 && k < 1) continue // Lücke: nicht interpolieren
                const lat = a[1] + (b[1] - a[1]) * k
                const lon = a[2] + (b[2] - a[2]) * k
                const alt = a[3] + (b[3] - a[3]) * k
                const pa = toXZ(a[1], a[2]), pb = toXZ(b[1], b[2])
                const dist = Math.hypot(pb.x - pa.x, pb.z - pa.z)
                const hdg = dist > 0.001 ? Math.atan2(pb.x - pa.x, -(pb.z - pa.z)) : 0
                const agl = Math.max(0, alt - CENTER.elevM)
                if (agl > optsRef.current.maxAgl) continue
                const id = "h:" + ht.id
                seen.add(id)
                let tr = tracks.get(id)
                const pseudo: Aircraft = { id, category: ht.category, lat, lon, aglM: agl, altM: alt, reg: ht.reg ?? null, cn: ht.cn ?? null, model: ht.model ?? null, speedKmh: (dist / span) * 3600, climbMs: (b[3] - a[3]) / span }
                if (!tr) {
                    tr = createTrack(pseudo, now)
                    tr.replay = ht
                    tracks.set(id, tr)
                }
                tr.data = pseudo
                // Drehrate aus dem Kurs des vorherigen Abschnitts
                let w = 0
                if (lo > 0) {
                    const p0 = toXZ(pts[lo - 1][1], pts[lo - 1][2])
                    const h0 = Math.atan2(pa.x - p0.x, -(pa.z - p0.z))
                    const dtw = (a[0] - pts[lo - 1][0] + span) / 2
                    if (dtw > 0 && dtw < 30) w = wrapPi(hdg - h0) / dtw
                }
                const p = toXZ(lat, lon)
                tr.cur = { x: p.x, z: p.z, agl, heading: hdg, climb: (b[3] - a[3]) / span, v: dist / span, w }
                tr.speed = dist / span
                tr.turnRate = w / D2R
                // Spur direkt aus dem Verlauf
                tr.trailPts.length = 0
                let first = lo
                while (first > 0 && tRel - pts[first - 1][0] < REPLAY_TRAIL_S && pts[first - 1][0] >= cutRel) first--
                const step = Math.max(1, Math.ceil((lo - first + 1) / (TRAIL_MAX - 4)))
                for (let i = first; i <= lo; i += step) {
                    const q = pts[i]
                    const pq = toXZ(q[1], q[2])
                    const prev = pts[Math.max(0, i - 1)]
                    const cl = i > 0 ? (q[3] - prev[3]) / Math.max(1, q[0] - prev[0]) : 0
                    tr.trailPts.push({ t: q[0], x: pq.x, z: pq.z, agl: Math.max(0, q[3] - CENTER.elevM), climb: cl })
                }
                // Kreisflug-Merkmale für die Thermik-Erkennung
                tr.fixes.length = 0
                let j = lo
                while (j > 1 && tRel - pts[j][0] < 75) j--
                for (let i = Math.max(1, j); i <= lo; i++) {
                    const q0 = pts[i - 1], q1 = pts[i]
                    const dt = q1[0] - q0[0]
                    if (dt <= 0 || dt > 30) continue
                    const a0 = toXZ(q0[1], q0[2]), a1 = toXZ(q1[1], q1[2])
                    const hd = Math.atan2(a1.x - a0.x, -(a1.z - a0.z))
                    let ww = 0
                    if (i > 1) {
                        const qm = pts[i - 2]
                        const am = toXZ(qm[1], qm[2])
                        const hm = Math.atan2(a0.x - am.x, -(a0.z - am.z))
                        const dtt = (q1[0] - qm[0]) / 2
                        if (dtt > 0 && dtt < 30) ww = wrapPi(hd - hm) / dtt
                    }
                    tr.fixes.push({ t: from + q1[0] * 1000, x: a1.x, z: a1.z, agl: Math.max(0, q1[3] - CENTER.elevM), hdg: hd, v: Math.hypot(a1.x - a0.x, a1.z - a0.z) / dt, w: ww, climb: (q1[3] - q0[3]) / dt })
                }
            }
            for (const tr of Array.from(tracks.values())) {
                if (!seen.has(tr.id)) removeTrack(tr)
            }
        }
        let replayWasOn = false
        let lastClockPush = 0

        // ----- Hover / Tippen / Verfolgen -----
        const raycaster = new T.Raycaster()
        const pointer = new T.Vector2()
        let hoverId: string | null = null
        let downX = 0, downY = 0
        const pick = (clientX: number, clientY: number) => {
            const r = canvas.getBoundingClientRect()
            pointer.x = ((clientX - r.left) / r.width) * 2 - 1
            pointer.y = -((clientY - r.top) / r.height) * 2 + 1
            raycaster.setFromCamera(pointer, camera)
            const hits = raycaster.intersectObjects(hitTargets.filter((h) => h.parent && h.parent.visible), false)
            return hits.length ? (hits[0].object.userData.id as string) : null
        }
        const titleOf = (a: Aircraft) => a.reg || (CATEGORY_LABEL[a.category] || "Luftfahrzeug") + (a.cn ? " „" + a.cn + "“" : "")
        const subOf = (a: Aircraft) => (a.reg ? [a.cn ? "„" + a.cn + "“" : "", modelOf(a) || CATEGORY_LABEL[a.category] || ""].filter(Boolean).join(" · ") : modelOf(a))
        let topOn = false
        let topPrev: { sph: any; target: any } | null = null
        const clearTop = () => {
            topOn = false
            topPrev = null
            setTopView(false)
        }
        const followAircraft = (id: string) => {
            const tr = tracks.get(id)
            if (!tr) return
            followId = id
            camMode = "follow"
            tour = null
            setTouring(false)
            if (topOn) clearTop()
            setFollow({ id, title: titleOf(tr.data), sub: subOf(tr.data) })
            const s = curSph()
            flyTo(() => tr.group.position, new T.Spherical(2.4, clamp(s.phi, 0.8, 1.3), s.theta), 2200)
            lastSnap = 0
        }
        const unfollow = () => {
            followId = null
            if (camMode === "follow") camMode = "overview"
            setFollow(null)
            lastSnap = 0
        }
        const goHome = () => {
            unfollow()
            stopAuto()
            if (topOn) clearTop()
            camMode = "overview"
            flyTo(() => HOME_TARGET, homeSph(), 2400)
            lastInteract = performance.now()
        }
        // Ziel für Zoom und Draufsicht: verfolgtes Flugzeug oder fester Punkt
        const holdTarget = () => {
            const ft = followId ? tracks.get(followId) : undefined
            if (ft) return () => ft.group.position
            const t = controls.target.clone()
            return () => t
        }
        const zoomBy = (f: number) => {
            lastInteract = performance.now()
            userMoved = true
            if (camMode === "tour") stopAuto()
            const base = fly ? fly.toS : curSph()
            const toT = fly ? fly.toT : holdTarget()
            const r = clamp(base.radius * f, controls.minDistance, controls.maxDistance)
            flyTo(toT, new T.Spherical(r, base.phi, base.theta), 650)
        }
        const setTop = (on: boolean) => {
            lastInteract = performance.now()
            userMoved = true
            if (camMode === "tour") stopAuto()
            const s = fly ? fly.toS : curSph()
            if (on) {
                topPrev = { sph: s.clone(), target: controls.target.clone() }
                topOn = true
                flyTo(holdTarget(), new T.Spherical(s.radius, 0.08, s.theta), 1300)
            } else {
                const p = topPrev
                topOn = false
                topPrev = null
                const back = p ? p.sph : new T.Spherical(s.radius, 0.95, s.theta)
                const pt = p ? p.target.clone() : null
                flyTo(followId || !pt ? holdTarget() : () => pt, back, 1300)
            }
            setTopView(on)
        }
        const stopTour = () => {
            if (camMode === "tour") stopAuto()
            lastInteract = performance.now()
        }
        const onMove = (e: PointerEvent) => {
            if (e.pointerType !== "mouse") return
            hoverId = pick(e.clientX, e.clientY)
            canvas.style.cursor = hoverId ? "pointer" : "grab"
        }
        const onDown = (e: PointerEvent) => { downX = e.clientX; downY = e.clientY }
        const onUp = (e: PointerEvent) => {
            if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return
            const id = pick(e.clientX, e.clientY)
            lastInteract = performance.now()
            if (id && id !== followId) followAircraft(id)
            else if (id && id === followId) unfollow()
        }
        const onLeave = () => { hoverId = null }
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && followId) goHome() }
        canvas.addEventListener("pointermove", onMove)
        canvas.addEventListener("pointerdown", onDown)
        canvas.addEventListener("pointerup", onUp)
        canvas.addEventListener("pointerleave", onLeave)
        window.addEventListener("keydown", onKey)

        // ----- Kamerafahrt, wenn niemand interagiert -----
        const nextTourShot = () => {
            if (!tour) return
            tour.i++
            if (tour.i >= tour.list.length) {
                tour = null
                camMode = "overview"
                setTouring(false)
                flyTo(() => HOME_TARGET, homeSph(), 3200)
                lastInteract = performance.now()
                return
            }
            tour.t0 = performance.now()
            const shot = tour.list[tour.i]
            const s = curSph()
            if (shot.kind === "field") {
                // Platzrunde um den Flugplatz, nah genug für Pisten, Hallen und Windsack
                flyTo(() => FIELD_TARGET, new T.Spherical(tour.i === 0 ? 2.2 : 2.6, 0.95, s.theta), 4200)
            } else if (shot.kind === "ac") {
                const tr = tracks.get(shot.id as string)
                if (!tr) return nextTourShot()
                flyTo(() => tr.group.position, new T.Spherical(2.2 + (tour.i % 2) * 1.4, 1.05 + (tour.i % 3) * 0.1, s.theta + 0.6), 3400)
            } else {
                const th = thermals.find((h) => h.id === shot.id)
                if (!th) return nextTourShot()
                const v = new T.Vector3()
                flyTo(() => v.set(th.x, yOf(th.top) * 0.6, th.z), new T.Spherical(Math.max(5, yOf(th.top) * 2.4), 1.12, s.theta + 0.8), 3400)
            }
        }
        const startTour = () => {
            // Immer mit dem Flugplatz beginnen und enden, dazwischen Thermik und Flugzeuge
            const list: Array<{ kind: "ac" | "th" | "field"; id: string | number }> = [{ kind: "field", id: "edhn" }]
            const ths = thermals.filter((h) => simNowMs - h.last < activeWindow() * 0.6).sort((a, b) => b.climb - a.climb)
            if (ths[0]) list.push({ kind: "th", id: ths[0].id })
            const acs = Array.from(tracks.values()).filter((t) => t.group.visible && t.cur.agl > 30)
            acs.sort((a, b) => (b.kind === "glider" ? 1 : 0) - (a.kind === "glider" ? 1 : 0) || Math.hypot(a.cur.x, a.cur.z) - Math.hypot(b.cur.x, b.cur.z))
            for (const t of acs.slice(0, 2)) list.push({ kind: "ac", id: t.id })
            if (list.length > 1) list.push({ kind: "field", id: "edhn" })
            camMode = "tour"
            tour = { list, i: -1, t0: 0 }
            setTouring(true)
            nextTourShot()
        }

        // ----- Größe & Sichtbarkeit -----
        let width = 0, height = 0
        const resize = () => {
            const r = wrap.getBoundingClientRect()
            const w = Math.max(1, Math.round(r.width))
            const h = Math.max(1, Math.round(r.height))
            if (w === width && h === height) return
            width = w
            height = h
            renderer.setSize(w, h, false)
            camera.aspect = w / h
            camera.updateProjectionMatrix()
            if (!userMoved && camMode === "overview") placeHome()
            setNarrow(w < 560)
            setBox({ w, h })
            if (!running) start()
        }
        const ro = new ResizeObserver(resize)
        ro.observe(wrap)
        let visible = true
        const io = new IntersectionObserver((entries) => {
            visible = entries.some((en) => en.isIntersecting)
            if (visible) start()
        }, { rootMargin: "100px" })
        io.observe(wrap)

        // ----- Licht nach Sonnenstand -----
        let sunInfo = { alt: 0.6, dir: new T.Vector3(0.3, 0.8, 0.3) }
        const updateSun = (ms: number) => {
            const sp = sunPosition(new Date(ms), CENTER.lat, CENTER.lon)
            const alt = sp.altitude
            const dir = new T.Vector3(Math.sin(sp.azimuth) * Math.cos(alt), Math.sin(alt), -Math.cos(sp.azimuth) * Math.cos(alt))
            sunInfo = { alt, dir }
            const altDeg = alt / D2R
            const day = clamp((altDeg + 4) / 14, 0, 1) // 0 = Nacht, 1 = Tag
            const gold = clamp(1 - Math.abs(altDeg - 3) / 12, 0, 1) * (altDeg > -6 ? 1 : 0)
            const zen = new T.Color("#B7C4DE").lerp(new T.Color("#A3CBF0"), day)
            const hor = new T.Color("#E9E6F0").lerp(new T.Color("#EEF4F6"), day).lerp(new T.Color("#F7E7D2"), gold * 0.55)
            const toV = (c: any) => { const o = { r: 0, g: 0, b: 0 }; c.getRGB(o, T.SRGBColorSpace); return new T.Vector3(o.r, o.g, o.b) }
            skyU.zenith.value = toV(zen)
            skyU.horizon.value = toV(hor)
            skyU.glow.value = toV(new T.Color("#FFF3DA").lerp(new T.Color("#FFD9A8"), gold))
            skyU.sunDir.value.copy(dir)
            skyU.sunVis.value = clamp((altDeg + 3) / 5, 0, 1)
            groundU.fogCol.value = toV(new T.Color("#E4ECF1").lerp(new T.Color("#E9E6EF"), 1 - day).lerp(hor, 0.25))
            const lit = new T.Vector3(dir.x, Math.max(dir.y, Math.sin(18 * D2R)), dir.z).normalize()
            sunLight.position.copy(lit).multiplyScalar(80)
            sunLight.color.set(new T.Color("#FFF8EE").lerp(new T.Color("#FFD2A0"), gold * 0.8))
            sunLight.intensity = 0.6 + 1.2 * day
            hemi.intensity = 1.5 + 0.6 * day
            hemi.color.set(new T.Color("#DCE4F4").lerp(new T.Color("#EEF4FB"), day))
            const tintC = new T.Color("#E8E6F2").lerp(new T.Color("#FFFFFF"), day).lerp(new T.Color("#FFF1E0"), gold * 0.6)
            groundU.tint.value = toV(tintC)
            groundU.light.value = 0.9 + 0.1 * day
            const sl = Math.max(alt, 14 * D2R)
            const hlen = Math.max(1e-3, Math.hypot(dir.x, dir.z))
            groundU.shadowOff.value.set(-(dir.x / hlen) / Math.tan(sl), -(dir.z / hlen) / Math.tan(sl))
        }
        updateSun(Date.now())
        let lastSun = 0

        // ----- Hauptschleife -----
        const tmpV = new T.Vector3()
        const green = new T.Color("#2F7D4F")
        const blue = new T.Color("#1E78DC")
        const neutral = new T.Color("#A6B1B6")
        const cc = new T.Color()
        let raf = 0
        let running = false
        let last = performance.now()
        let lastThermalCheck = 0
        let lastCloudSync = 0
        let lastWeather: Weather | null = null

        const updateTip = () => {
            const tip = tipRef.current
            if (!tip) return
            const id = hoverId && hoverId !== followId ? hoverId : null
            const tr = id ? tracks.get(id) : undefined
            if (!tr || !tr.group.visible) {
                tip.style.opacity = "0"
                return
            }
            tmpV.copy(tr.group.position)
            tmpV.y += 0.5 * tr.group.scale.x
            tmpV.project(camera)
            if (tmpV.z > 1) {
                tip.style.opacity = "0"
                return
            }
            const x = (tmpV.x * 0.5 + 0.5) * width
            const y = (-tmpV.y * 0.5 + 0.5) * height
            const a = tr.data
            const climb = tr.cur.climb
            const sub = subOf(a)
            const badge = tr.club ? "<span style=\"display:inline-block;margin-left:6px;padding:1px 7px;border-radius:99px;background:#2F7D4F;color:#fff;font-size:10px;font-weight:700;vertical-align:2px\">Verein</span>" : ""
            const html =
                "<div style=\"font-weight:700;font-size:14px;color:#1E3340\">" + escapeHtml(titleOf(a)) + badge + "</div>" +
                (sub ? "<div style=\"font-size:12px;color:#4D5D63;margin-top:1px\">" + escapeHtml(sub) + "</div>" : "") +
                "<div style=\"font-size:12px;color:#4D5D63;margin-top:6px;line-height:1.5\">" +
                Math.round(tr.cur.agl) + " m über Grund<br/>" +
                "<span style=\"color:" + (climb >= 0 ? "#2F7D4F" : "#1E78DC") + ";font-weight:600\">" +
                (climb >= 0 ? "+" : "−") + fmt1(Math.abs(climb)) + " m/s</span> " + (climb >= 0 ? "Steigen" : "Sinken") + "<br/>" +
                Math.round(tr.speed * 3600) + " km/h</div>" +
                "<div style=\"font-size:11px;color:#1E78DC;margin-top:6px;font-weight:600\">Klicken zum Verfolgen</div>"
            if (tip.dataset.html !== html) {
                tip.innerHTML = html
                tip.dataset.html = html
            }
            const tw = tip.offsetWidth
            const left = Math.min(Math.max(8, x - tw / 2), width - tw - 8)
            tip.style.transform = "translate(" + Math.round(left) + "px," + Math.round(y - tip.offsetHeight - 14) + "px)"
            tip.style.opacity = "1"
        }

        const syncClouds = (nowMs: number, w: Weather | null) => {
            if (!cloudsOn) return
            const daylight = sunInfo.alt > -4 * D2R
            const baseM = w?.cloudBaseM && w.cloudBaseM > 300 ? Math.min(w.cloudBaseM, 2600) : 1400
            const baseKm = (baseM / 1000) * ex()
            const cover = w?.cloudLowPct != null ? clamp(w.cloudLowPct, 0, 100) : 0
            const ambient = daylight ? Math.round((cover / 100) * 14) : 0
            // Wolken über aktiver Thermik
            for (const th of thermals) {
                const active = simNowMs - th.last < activeWindow()
                let c = cloudList.find((q) => q.tied === th.id)
                if (active && !c && daylight) {
                    c = makeCloud(th.x, th.z, 1.6 + Math.min(1.2, th.climb * 0.35), baseKm, th.id)
                    cloudList.push(c)
                }
                if (c) {
                    c.want = active ? 1 : 0
                    c.x = th.x
                    c.z = th.z
                }
            }
            for (const c of cloudList) if (c.tied != null && !thermals.find((h) => h.id === c.tied)) c.want = 0
            const amb = cloudList.filter((c) => c.tied == null && c.want > 0)
            while (amb.length < ambient) {
                const a = crnd() * Math.PI * 2, r = 4 + Math.sqrt(crnd()) * (R - 4)
                const c = makeCloud(Math.cos(a) * r, Math.sin(a) * r, 1.8 + crnd() * 2.4, baseKm * (0.95 + crnd() * 0.15))
                cloudList.push(c)
                amb.push(c)
            }
            for (let i = ambient; i < amb.length; i++) amb[i].want = 0
            for (const c of cloudList) c.base = baseKm
        }

        // ----- Liste und Infokarte: höchstens zweimal pro Sekunde an React -----
        let lastSnap = 0
        let snapKey = ""
        if (wantFollowRef.current === undefined) {
            let key = ""
            try {
                const q = new URLSearchParams(location.search)
                key = normReg(q.get("folge") || q.get("follow") || "")
            } catch (e) {}
            wantFollowRef.current = key ? { key, until: 0 } : null
            if (key) {
                try { wrap.scrollIntoView({ block: "center" }) } catch (e) {}
            }
        }
        const rowOf = (tr: Track): Row => {
            const a = tr.data
            const kmh = Math.round(tr.speed * 3600)
            return {
                id: tr.id, title: titleOf(a), label: labelTextOf(a) || CATEGORY_LABEL[a.category] || "Luftfahrzeug", model: modelOf(a),
                cat: CATEGORY_LABEL[a.category] || "Luftfahrzeug", color: colorFor(tr.kind), club: tr.club,
                agl: Math.round(tr.cur.agl), climb: Math.round(tr.cur.climb * 10) / 10, kmh,
                distKm: Math.round(Math.hypot(tr.cur.x, tr.cur.z) * 10) / 10, where: whereFromField(tr.cur.x, tr.cur.z),
                air: tr.cur.agl > 50 || kmh > 40, reg: a.reg || "", cn: a.cn || "",
            }
        }
        const pushSnap = () => {
            // Wunsch aus der Adresse (?folge=…): bis zu 60 s lang suchen, Kennzeichen vor Wettbewerbskennzeichen
            const wf = wantFollowRef.current
            if (wf) {
                if (wf.until === 0 && tracks.size > 0) wf.until = Date.now() + 60000
                if (wf.until !== 0 && Date.now() > wf.until) wantFollowRef.current = null
                else {
                    const vis = Array.from(tracks.values()).filter((t) => t.group.visible)
                    const hit = vis.find((t) => normReg(t.data.reg) === wf.key) || vis.find((t) => normReg(t.data.cn) === wf.key)
                    if (hit) {
                        wantFollowRef.current = null
                        followAircraft(hit.id)
                    }
                }
            }
            for (const tr of tracks.values()) setLabel(tr)
            const ui = uiRef.current
            if (!ui.listOpen && !followId) {
                if (snapKey) {
                    snapKey = ""
                    setSnap(null)
                }
                return
            }
            const rows: Row[] = []
            if (ui.listOpen) {
                for (const tr of tracks.values()) if (tr.group.visible) rows.push(rowOf(tr))
                const hl = optsRef.current.clubHighlight
                rows.sort((a, b) => (hl ? (b.club ? 1 : 0) - (a.club ? 1 : 0) : 0) || a.distKm - b.distKm)
            }
            let f: Snap["follow"] = null
            const ft = followId ? tracks.get(followId) : undefined
            if (ft) {
                const pts = ft.trailPts
                const tEnd = pts.length ? pts[pts.length - 1].t : 0
                const recent = pts.filter((q) => tEnd - q.t <= 300)
                const step = Math.max(1, Math.ceil(recent.length / 60))
                const spark: number[] = []
                for (let i = 0; i < recent.length; i += step) spark.push(Math.round(recent[i].agl))
                spark.push(Math.round(ft.cur.agl))
                f = { ...rowOf(ft), spark }
            }
            const key = JSON.stringify([rows, f])
            if (key === snapKey) return
            snapKey = key
            setSnap({ rows, follow: f })
        }

        const frame = () => {
            raf = 0
            if (!running) return
            const now = performance.now()
            const dt = Math.min(0.1, (now - last) / 1000)
            last = now
            const o = optsRef.current
            const rp = replayRef.current

            // Zeitraffer an/aus
            if (rp?.on && !replayWasOn) {
                Array.from(tracks.values()).forEach(removeTrack)
                Array.from(thermals).forEach(removeThermal)
                replayWasOn = true
                lastClockPush = 0
            } else if (!rp?.on && replayWasOn) {
                Array.from(tracks.values()).forEach(removeTrack)
                Array.from(thermals).forEach(removeThermal)
                replayWasOn = false
                if (lastLive) ingest(lastLive, false)
            }
            // Wiedergabeuhr läuft hier, damit sie mit der Ansicht pausiert
            if (rp?.on && rp.playing) {
                let t = replayTRef.current + dt * 1000 * rp.speed
                if (t > rp.to) t = rp.from
                replayTRef.current = t
            }
            if (rp?.on && now - lastClockPush > 250) {
                lastClockPush = now
                setReplayClockRef.current(replayTRef.current)
            }
            const h = historyRef.current
            const simMs = rp?.on ? replayTRef.current : Date.now()
            // Sprung im Zeitraffer (Schieberegler): alte Thermik verwerfen
            if (rp?.on && (simMs < simNowMs - 30000 || simMs > simNowMs + 20 * 60000)) Array.from(thermals).forEach(removeThermal)
            simNowMs = simMs
            if (rp?.on && h) replayTracks(simMs, h)

            // Sonne höchstens alle 20 s neu berechnen (im Zeitraffer laufend)
            if (now - lastSun > (rp?.on ? 250 : 20000)) {
                lastSun = now
                updateSun(simMs)
            }

            // Kamera
            if (fly) {
                const k = clamp((now - fly.t0) / fly.dur, 0, 1)
                const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
                const toT = fly.toT()
                controls.target.copy(fly.fromT).lerp(toT, e)
                const r = Math.exp(Math.log(fly.fromS.radius) + (Math.log(fly.toS.radius) - Math.log(fly.fromS.radius)) * e)
                const phi = fly.fromS.phi + (fly.toS.phi - fly.fromS.phi) * e
                const th = fly.fromS.theta + wrapPi(fly.toS.theta - fly.fromS.theta) * e
                camera.position.setFromSpherical(new T.Spherical(r, phi, th)).add(controls.target)
                if (k >= 1) fly = null
            } else if ((camMode === "follow" || camMode === "tour") && (followId || tour)) {
                let p: any = null
                if (camMode === "follow" && followId) {
                    const ft = tracks.get(followId)
                    if (ft && !ft.group.visible) goHome()
                    else p = ft?.group.position
                }
                else if (tour) {
                    const shot = tour.list[tour.i]
                    if (shot?.kind === "ac") p = tracks.get(shot.id as string)?.group.position
                    else if (shot) {
                        const th = thermals.find((q) => q.id === shot.id)
                        if (th) p = tmpV.set(th.x, yOf(th.top) * 0.6, th.z).clone()
                    }
                }
                if (p) {
                    const d = p.clone().sub(controls.target)
                    controls.target.add(d)
                    camera.position.add(d)
                }
            }
            // Über dem Platz langsam weiter heranschweben statt drehen
            if (camMode === "tour" && tour && !fly && tour.list[tour.i]?.kind === "field") {
                const off = camera.position.clone().sub(controls.target)
                if (off.length() > 1.25) camera.position.copy(controls.target).add(off.multiplyScalar(1 - dt * 0.035))
            }
            if (camMode === "tour" && tour && !fly && now - tour.t0 > (tour.list[tour.i]?.kind === "field" ? 14000 : 11000)) nextTourShot()
            if (camMode === "overview" && !fly && !topOn && o.autoRotate && !o.isCanvas && !reducedMotion && now - lastInteract > 18000) startTour()
            if (camMode === "tour" && !o.autoRotate) stopTour()
            // Keine Dauerdrehung: Die Kamera steht ruhig und zoomt ab und zu auf den Platz (siehe Kamerafahrt)
            controls.autoRotate = false
            controls.minPolarAngle = topOn || fly ? 0.06 : 0.12
            controls.autoRotateSpeed = camMode === "tour" ? 0.9 : 0.3
            controls.update(dt)
            groundU.camPos.value.copy(camera.position)
            sky.position.copy(camera.position)

            const camDist = camera.position.distanceTo(controls.target)
            refineImagery(camDist, controls.target)
            const nearK = clamp((camDist - 1.5) / 28, 0, 1)
            const modelScale = clamp(camDist * (0.11 + (0.024 - 0.11) * Math.sqrt(nearK)), 0.04, 2)
            const haloOp = clamp((camDist - 6) / 18, 0, 1) * 0.6
            for (const sp of placeLabels) {
                const want = camDist >= sp.userData.min && camDist <= sp.userData.max ? 1 : 0
                const op = sp.material.opacity + (want - sp.material.opacity) * (1 - Math.exp(-dt * 4))
                sp.material.opacity = op
                sp.visible = op > 0.02
                if (sp.visible) {
                    const d = camera.position.distanceTo(sp.position)
                    const s = clamp(d * 0.022, 0.06, 4) * sp.userData.base
                    sp.scale.set(s * sp.userData.aspect * 0.6, s * 0.6, 1)
                }
            }
            for (const sp of labels) {
                const d = camera.position.distanceTo(sp.getWorldPosition(tmpV))
                const s = clamp(d * 0.024, 0.08, 4.5) * (sp.userData.base || 1)
                sp.scale.set(s * (sp.userData.aspect || 1) * 0.6, s * 0.6, 1)
            }
            pin.scale.set(clamp(camDist * 0.02, 0.1, 2), 1, clamp(camDist * 0.02, 0.1, 2))
            // Windsack nach Wind ausrichten; schlaff bei wenig Wind
            const wx = weatherRef.current
            const hasWind = !!wx && typeof wx.windDirDeg === "number" && typeof wx.windMs === "number"
            sock.visible = hasWind && camDist < 60
            if (sock.visible) {
                const ms = Math.max(0, wx!.windMs as number)
                const toward = ((wx!.windDirDeg as number) + 180) * D2R
                const tS = now / 1000
                sock.scale.setScalar(modelScale * 0.6)
                sock.userData.yaw.rotation.y = Math.PI / 2 - toward + Math.sin(tS * 2.3) * 0.05 * clamp(ms / 4, 0.3, 1.5)
                const droopDeg = ms < 2 ? 72 - 20 * ms : Math.max(0, 32 - (ms - 2) * 8)
                sock.userData.droop.rotation.z = -droopDeg * D2R + Math.sin(tS * 3.1) * 0.03
            }
            // Pistenkennungen nur nah am Platz
            const rwyOp = clamp((8 - camDist) / 1.5, 0, 1)
            const rwyNear = Math.hypot(controls.target.x, controls.target.z) < 6
            const rwyS = clamp(camDist * 0.034, 0.05, 0.2)
            for (const g of rwyMarks) {
                g.visible = rwyOp > 0.01 && rwyNear
                g.scale.set(rwyS, 1, rwyS)
                g.userData.mesh.material.opacity = rwyOp * 0.95
            }
            const pxToWorld = (2 * Math.tan((camera.fov * D2R) / 2)) / Math.max(1, height)

            const tSec = now / 1000
            const sunH = Math.hypot(sunInfo.dir.x, sunInfo.dir.z)
            const sunTan = Math.tan(Math.max(sunInfo.alt, 14 * D2R))
            for (const tr of tracks.values()) {
                let x: number, z: number, agl: number
                if (!tr.replay) {
                    const p = predict(tr, now)
                    const k = Math.exp(-(now - tr.errT) / 1500)
                    x = p.x + tr.errX * k
                    z = p.z + tr.errZ * k
                    agl = Math.max(0, p.agl + tr.errH * k)
                    tr.cur = { x, z, agl, heading: p.heading, climb: tr.climb, v: tr.speed, w: tr.turnRate * D2R }
                } else {
                    x = tr.cur.x
                    z = tr.cur.z
                    agl = tr.cur.agl
                }
                const inside = Math.hypot(x, z) <= R
                tr.group.visible = inside
                tr.shadow.visible = inside
                const y = yOf(agl)
                tr.group.position.set(x, y, z)
                tr.group.scale.setScalar(modelScale * MODEL_SIZE[tr.kind])
                tr.halo.material.opacity = haloOp
                // Querlage aus Tempo und Drehrate: tan(φ) = v·ω / g
                const vms = tr.cur.v * 1000
                const targetRoll = agl < 15 ? 0 : clamp(Math.atan((vms * tr.cur.w) / 9.81), -55 * D2R, 55 * D2R)
                tr.roll += (targetRoll - tr.roll) * (1 - Math.exp(-dt * 2.5))
                const pitch = clamp(tr.cur.climb * 0.9, -6, 6) * D2R * (tr.kind === "glider" ? 0.4 : 1)
                tr.model.rotation.set(pitch, 0, -tr.roll, "YXZ")
                tr.group.rotation.set(0, -tr.cur.heading, 0)
                if (tr.model.userData.prop) tr.model.userData.prop.rotation.z += dt * 45
                if (tr.model.userData.rotor) tr.model.userData.rotor.rotation.y += dt * 30
                // Schatten in Sonnenrichtung versetzt
                const off = (y / sunTan)
                const sx = x - (sunH > 0.01 ? (sunInfo.dir.x / sunH) * off : 0)
                const sz = z - (sunH > 0.01 ? (sunInfo.dir.z / sunH) * off : 0)
                const ss = modelScale * MODEL_SIZE[tr.kind] * 1.5
                tr.shadow.position.set(sx, 0.012, sz)
                tr.shadow.scale.set(ss, ss, 1)
                tr.shadow.material.opacity = clamp(1 - agl / 2500, 0.15, 0.9) * clamp((sunInfo.alt / D2R + 2) / 8, 0.25, 1)
                const hl = tr.club && o.clubHighlight
                // pulsierender Ring unter Vereinsflugzeugen
                if (hl && inside) {
                    const ph = (tSec * 0.55 + tr.phase) % 1
                    const rs = 1.1 + 2.3 * ph
                    tr.ring.visible = true
                    tr.ring.scale.set(rs, rs, 1)
                    tr.ring.material.opacity = 0.6 * (1 - ph) * (1 - ph * 0.3)
                } else tr.ring.visible = false
                if (tr.label) {
                    const d = camera.position.distanceTo(tr.group.position)
                    const isF = followId === tr.id
                    let show = inside && o.showLabels !== "none" && (o.showLabels === "all" || tr.club)
                    let op = 1
                    if (show && !hl && !isF) {
                        op = clamp((LABEL_FAR + 3 - d) / 6, 0, 1)
                        show = op > 0.02
                    }
                    tr.label.visible = show
                    if (show) {
                        // fast konstante Bildschirmgröße, mit Abstand etwas kleiner
                        const px = (hl ? 20 : 18) * (1 - 0.2 * clamp(d / LABEL_FAR, 0, 1))
                        const hw = (d * pxToWorld * px) / tr.label.userData.hFrac
                        tr.label.scale.set(hw * tr.label.userData.aspect, hw, 1)
                        // über dem Modell: Abstand in Pixeln nach dessen Bildgröße
                        const halfPx = (modelScale * MODEL_SIZE[tr.kind] * 0.5) / Math.max(1e-6, d * pxToWorld)
                        tr.label.center.y = -clamp(halfPx * 0.55 + 4, 4, 90) / (px / tr.label.userData.hFrac)
                        tr.label.position.set(x, y, z)
                        tr.label.material.opacity = op
                    }
                }
                // Spur
                if (!tr.replay) {
                    if (inside && tSec - tr.lastTrailT >= 1) {
                        tr.lastTrailT = tSec
                        tr.trailPts.push({ t: tSec, x, z, agl, climb: tr.climb })
                    }
                    while (tr.trailPts.length && (tSec - tr.trailPts[0].t > TRAIL_SECONDS || tr.trailPts.length > TRAIL_MAX - 2)) tr.trailPts.shift()
                }
                const tp = tr.trail.geometry.attributes.position.array as Float32Array
                const tc = tr.trail.geometry.attributes.color.array as Float32Array
                const cp = tr.curtain.geometry.attributes.position.array as Float32Array
                const ccol = tr.curtain.geometry.attributes.color.array as Float32Array
                const n = Math.min(tr.trailPts.length, TRAIL_MAX - 1)
                const writePt = (i: number, px: number, py: number, pz: number, climb: number, fade: number) => {
                    tp[i * 3] = px; tp[i * 3 + 1] = py; tp[i * 3 + 2] = pz
                    const c = clamp(climb / 2.5, -1, 1)
                    cc.copy(neutral).lerp(c >= 0 ? green : blue, Math.min(1, Math.abs(c) * 1.1 + 0.15))
                    tc[i * 4] = cc.r; tc[i * 4 + 1] = cc.g; tc[i * 4 + 2] = cc.b; tc[i * 4 + 3] = 0.25 + 0.75 * fade
                    cp[i * 6] = px; cp[i * 6 + 1] = py; cp[i * 6 + 2] = pz
                    cp[i * 6 + 3] = px; cp[i * 6 + 4] = 0.01; cp[i * 6 + 5] = pz
                    ccol[i * 8] = cc.r; ccol[i * 8 + 1] = cc.g; ccol[i * 8 + 2] = cc.b; ccol[i * 8 + 3] = 0.2 * fade
                    ccol[i * 8 + 4] = cc.r; ccol[i * 8 + 5] = cc.g; ccol[i * 8 + 6] = cc.b; ccol[i * 8 + 7] = 0.0
                }
                for (let i = 0; i < n; i++) {
                    const q = tr.trailPts[tr.trailPts.length - n + i]
                    writePt(i, q.x, yOf(q.agl), q.z, q.climb, i / Math.max(1, n))
                }
                let drawn = n
                if (inside) {
                    writePt(n, x, y, z, tr.cur.climb, 1)
                    drawn = n + 1
                }
                tr.trail.geometry.setDrawRange(0, drawn)
                tr.trail.geometry.attributes.position.needsUpdate = true
                tr.trail.geometry.attributes.color.needsUpdate = true
                tr.curtain.geometry.setDrawRange(0, Math.max(0, drawn - 1) * 6)
                tr.curtain.geometry.attributes.position.needsUpdate = true
                tr.curtain.geometry.attributes.color.needsUpdate = true
                tr.curtain.visible = tr.kind !== "jet"
            }

            // Thermik prüfen (alle 2 s, im Zeitraffer öfter)
            if (now - lastThermalCheck > (rp?.on ? 300 : 2000)) {
                lastThermalCheck = now
                updateThermals(simMs, tracks.values())
            }
            for (const th of thermals) {
                const age = simNowMs - th.last
                const want = age < activeWindow() && th.climb >= 0.3 ? 1 : 0
                th.fade += (want - th.fade) * (1 - Math.exp(-dt * 1.5))
                const hgt = Math.max(0.3, yOf(th.top + 150))
                const rad = 0.22 + clamp(th.climb, 0, 4) * 0.03
                th.mesh.position.set(th.x, 0, th.z)
                th.mesh.scale.set(rad, hgt, rad)
                th.mesh.material.uniforms.time.value = tSec
                th.mesh.material.uniforms.alpha.value = th.fade
                th.parts.position.set(th.x, 0, th.z)
                th.parts.material.uniforms.time.value = tSec
                th.parts.material.uniforms.height.value = hgt
                th.parts.material.uniforms.radius.value = rad
                th.parts.material.uniforms.alpha.value = th.fade * 0.7
                const txt = "+" + fmt1(Math.max(0, th.climb)) + " m/s"
                if (txt !== th.labelText) {
                    if (th.label) {
                        scene.remove(th.label)
                        th.label.material.map.dispose()
                        th.label.material.dispose()
                    }
                    th.label = textSprite(txt, { size: 30, color: "#FFFFFF", weight: 700, bg: "rgba(47,125,79,0.92)" })
                    th.label.center.set(0.5, 0)
                    scene.add(th.label)
                    th.labelText = txt
                }
                th.label.position.set(th.x, hgt + 0.05, th.z)
                const d = camera.position.distanceTo(th.label.position)
                const s = clamp(d * 0.022, 0.08, 3)
                th.label.scale.set(s * th.label.userData.aspect * 0.55, s * 0.55, 1)
                th.label.material.opacity = th.fade
                th.label.visible = th.fade > 0.05
            }

            // Wolken
            if (cloudsOn) {
                const w = weatherRef.current
                if (now - lastCloudSync > 3000 || w !== lastWeather) {
                    lastCloudSync = now
                    lastWeather = w
                    syncClouds(simMs, w)
                }
                const windDir = (w?.windDirDeg ?? 260) * D2R
                const windKmS = ((w?.windMs ?? 4) / 1000) * (rp?.on ? rp.speed : 1)
                const vx = -Math.sin(windDir) * windKmS, vz = Math.cos(windDir) * windKmS
                let ci = 0
                const cu = groundU.clouds.value
                for (const c of cloudList.slice()) {
                    if (c.tied == null) {
                        c.x += vx * dt
                        c.z += vz * dt
                        if (Math.hypot(c.x, c.z) > R + 6) {
                            c.x = -c.x * 0.95
                            c.z = -c.z * 0.95
                            c.fade = 0
                        }
                    }
                    c.fade += (c.want - c.fade) * (1 - Math.exp(-dt * 0.6))
                    c.g.position.set(c.x, c.base, c.z)
                    const cd = camera.position.distanceTo(c.g.position)
                    const near = clamp((cd - c.w * 0.6) / (c.w * 1.2), 0, 1)
                    c.g.children.forEach((s: any) => { s.material.opacity = s.userData.op * c.fade * near })
                    if (c.want === 0 && c.fade < 0.02) {
                        removeCloud(c)
                        cloudList.splice(cloudList.indexOf(c), 1)
                        continue
                    }
                    if (ci < 12 && c.fade > 0.05) {
                        cu[ci].set(c.x, c.z, c.w * 0.45, c.base)
                        ci++
                    }
                }
                groundU.nClouds.value = ci
            }

            renderer.render(scene, camera)
            updateTip()
            if (now - lastSnap > 500) {
                lastSnap = now
                pushSnap()
            }
            const animating = visible && !document.hidden
            if (animating) raf = requestAnimationFrame(frame)
            else running = false
        }
        const start = () => {
            if (running || disposed) return
            running = true
            last = performance.now()
            raf = requestAnimationFrame(frame)
        }
        const onVis = () => { if (!document.hidden && visible) start() }
        document.addEventListener("visibilitychange", onVis)

        resize()
        placeHome()
        start()

        const engine: any = {
            ingest, start, goHome, followAircraft, startTour, zoomBy, setTop, stopTour,
            pushSnap: () => { lastSnap = 0; start() },
            flyToThermal: (id: number) => {
                const th = thermals.find((h) => h.id === id)
                if (!th) return
                unfollow()
                stopAuto()
                const v = new T.Vector3()
                flyTo(() => v.set(th.x, yOf(th.top) * 0.6, th.z), new T.Spherical(Math.max(5, yOf(th.top) * 2.4), 1.1, curSph().theta), 2600)
                lastInteract = performance.now()
            },
            view: (x: number, y: number, z: number, r: number, phiDeg: number, thetaDeg: number) => {
                stopAuto()
                userMoved = true
                lastInteract = performance.now() + 1e9
                controls.target.set(x, y, z)
                camera.position.setFromSpherical(new T.Spherical(r, phiDeg * D2R, thetaDeg * D2R)).add(controls.target)
                controls.update()
            },
            zoom: (r: number) => {
                const sp = curSph()
                sp.radius = r
                camera.position.setFromSpherical(sp).add(controls.target)
                controls.update()
            },
            stats: () => ({
                tracks: tracks.size, thermals: thermals.map((t) => ({ climb: +t.climb.toFixed(2), top: Math.round(t.top), fade: +t.fade.toFixed(2) })),
                clouds: cloudList.length, layers: layerState.map((l) => l.level), cam: camMode, sunAltDeg: +(sunInfo.alt / D2R).toFixed(1), turnSign, signVotes,
            }),
        }
        engineRef.current = engine
        if (typeof location !== "undefined" && /edhnDebug/.test(location.search)) {
            // nur zum Testen: Demo-Kennungen „DEMO 1“ und „DEMO 2“ als Vereinsflugzeuge, Wetter vorgeben
            engine.setClubDemo = (on: boolean) => {
                clubDemo = !!on
                lastSnap = 0
            }
            engine.setWeather = (w: Weather | null) => setWeather(w)
            ;(window as any).__edhn = engine
        }

        return () => {
            disposed = true
            running = false
            if (raf) cancelAnimationFrame(raf)
            window.clearTimeout(hintTimer)
            document.removeEventListener("visibilitychange", onVis)
            window.removeEventListener("keydown", onKey)
            canvas.removeEventListener("wheel", onWheelCapture, { capture: true } as any)
            canvas.removeEventListener("pointermove", onMove)
            canvas.removeEventListener("pointerdown", onDown)
            canvas.removeEventListener("pointerup", onUp)
            canvas.removeEventListener("pointerleave", onLeave)
            ro.disconnect()
            io.disconnect()
            controls.removeEventListener("start", onStart)
            controls.removeEventListener("change", clampTarget)
            controls.dispose()
            Array.from(tracks.values()).forEach(removeTrack)
            Array.from(thermals).forEach(removeThermal)
            cloudList.forEach(removeCloud)
            scene.traverse((c: any) => {
                if (c.geometry) c.geometry.dispose()
                if (c.material) {
                    const mats = Array.isArray(c.material) ? c.material : [c.material]
                    mats.forEach((m: any) => { if (m.map) m.map.dispose(); m.dispose() })
                }
            })
            disposables.forEach((d) => d && d.dispose && d.dispose())
            renderer.dispose()
            renderer.forceContextLoss()
            if (canvas.parentNode) canvas.parentNode.removeChild(canvas)
            engineRef.current = null
            if ((window as any).__edhn === engine) delete (window as any).__edhn
        }
    }, [isStatic, lib, lowTier, cloudsOn, reducedMotion])

    // ---------- Live-Daten ----------
    React.useEffect(() => {
        if (isStatic) return
        let cancelled = false
        let timer = 0
        let ctrl: AbortController | null = null
        let currentMode: Mode | null = null
        const interval = Math.max(3, Number(pollSeconds) || 10) * 1000
        const apply = (data: Traffic, m: Mode) => {
            const eng = engineRef.current
            const reset = currentMode !== null && currentMode !== m && !(currentMode !== "live" && m !== "live")
            currentMode = m
            if (eng) eng.ingest(data, reset)
            setMode(m)
            const lim = optsRef.current.maxAgl
            const air = (data.aircraft || []).filter((a) => a.category !== "static" && isAirborne(a))
            setCount(air.filter((a) => aglOf(a) <= lim).length)
            setHighCount(air.filter((a) => aglOf(a) > lim).length)
            const d = new Date(data.updated)
            setUpdated(isNaN(d.getTime()) ? "" : d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Berlin" }))
        }
        let lastAttempt = 0
        const tick = async () => {
            if (cancelled) return
            const nowMs = Date.now()
            if (!url) {
                apply(demoTraffic(nowMs / 1000), "demo")
            } else if (currentMode === "fallback" && nowMs - lastAttempt < 30000) {
                apply(demoTraffic(nowMs / 1000), "fallback")
            } else if (!document.hidden) {
                lastAttempt = nowMs
                try {
                    ctrl = new AbortController()
                    const c = ctrl
                    const to = window.setTimeout(() => c.abort(), 8000)
                    const res = await fetch(url, { signal: c.signal, headers: { Accept: "application/json" } })
                    window.clearTimeout(to)
                    if (!res.ok) throw new Error("HTTP " + res.status)
                    const json = (await res.json()) as Traffic
                    if (!json || !Array.isArray(json.aircraft)) throw new Error("Format")
                    if (!cancelled) apply(json, "live")
                } catch (e) {
                    if (!cancelled) apply(demoTraffic(Date.now() / 1000), "fallback")
                }
            }
            if (!cancelled) timer = window.setTimeout(tick, currentMode === "live" ? interval : Math.min(interval, 3000))
        }
        timer = window.setTimeout(tick, 30)
        return () => {
            cancelled = true
            window.clearTimeout(timer)
            if (ctrl) ctrl.abort()
        }
    }, [url, pollSeconds, isStatic, maxAgl, lib])

    // ---------- Verlauf (Zeitraffer) und Wetter ----------
    const historyRef = React.useRef<History | null>(null)
    historyRef.current = history
    const weatherRef = React.useRef<Weather | null>(null)
    weatherRef.current = weather
    const [session, setSession] = React.useState<{ start: number; end: number } | null>(null)
    React.useEffect(() => {
        if (isStatic || !historyUrl) return
        let cancelled = false
        let loadedKey = ""
        const load = async () => {
            try {
                const ri = await fetch(historyUrl + "/index", { headers: { Accept: "application/json" } })
                if (!ri.ok) return
                const idx = await ri.json()
                const s = pickSession(idx && idx.minutes)
                if (cancelled) return
                if (!s) {
                    setSession(null)
                    return
                }
                const key = s.start + "-" + s.end
                if (key === loadedKey) return
                const res = await fetch(historyUrl + "?from=" + Math.floor(s.start / 1000) + "&to=" + Math.ceil(s.end / 1000), { headers: { Accept: "application/json" } })
                if (!res.ok) return
                const h = buildHistory(await res.json())
                if (cancelled || !h) return
                loadedKey = key
                setHistory(h)
                setSession(s)
            } catch (e) {}
        }
        load()
        const iv = window.setInterval(load, 5 * 60 * 1000)
        return () => { cancelled = true; window.clearInterval(iv) }
    }, [historyUrl, isStatic])

    React.useEffect(() => {
        if (isStatic || !weatherUrl) return
        let cancelled = false
        const load = async () => {
            try {
                const res = await fetch(weatherUrl, { headers: { Accept: "application/json" } })
                if (!res.ok) return
                const w = (await res.json()) as Weather
                if (!cancelled && w && typeof w === "object") setWeather(w)
            } catch (e) {}
        }
        load()
        const iv = window.setInterval(load, 15 * 60 * 1000)
        return () => { cancelled = true; window.clearInterval(iv) }
    }, [weatherUrl, isStatic])

    const startReplay = React.useCallback(() => {
        if (!session) return
        const dur = session.end - session.start
        const speed = clamp(Math.round(dur / 75000 / 10) * 10, 20, 240)
        replayTRef.current = session.start
        setReplayClock(session.start)
        setReplay({ on: true, playing: true, from: session.start, to: session.end, speed })
    }, [session])
    const stopReplay = React.useCallback(() => setReplay(null), [])

    // Zeitraffer automatisch zeigen, wenn live niemand fliegt
    const autoStarted = React.useRef(false)
    React.useEffect(() => {
        if (autoStarted.current || !session || mode !== "live" || count !== 0 || replay) return
        const id = window.setTimeout(() => {
            autoStarted.current = true
            startReplay()
        }, 2500)
        return () => window.clearTimeout(id)
    }, [session, mode, count, replay, startReplay])

    // ---------- Bedienelemente ----------
    React.useEffect(() => {
        try {
            const v = window.localStorage.getItem(TOUR_KEY)
            if (v === "1" || v === "0") setTourPref(v === "1")
        } catch (e) {}
    }, [])
    const toggleTour = () => {
        const next = !tourOn
        setTourPref(next)
        try {
            window.localStorage.setItem(TOUR_KEY, next ? "1" : "0")
        } catch (e) {}
        if (!next) engineRef.current?.stopTour()
    }
    React.useEffect(() => {
        engineRef.current?.pushSnap()
    }, [listOpen, listCollapsed])

    // Vollbild: Fullscreen-API, sonst (iOS Safari) Ersatz mit position: fixed
    React.useEffect(() => {
        const d: any = document
        const onChange = () => {
            const el = d.fullscreenElement || d.webkitFullscreenElement
            setFsMode((m) => (el && el === wrapRef.current ? "native" : m === "native" ? "" : m))
        }
        document.addEventListener("fullscreenchange", onChange)
        document.addEventListener("webkitfullscreenchange", onChange)
        return () => {
            document.removeEventListener("fullscreenchange", onChange)
            document.removeEventListener("webkitfullscreenchange", onChange)
        }
    }, [])
    React.useEffect(() => {
        if (fsMode !== "pseudo") return
        const body = document.body
        const prev = body.style.overflow
        body.style.overflow = "hidden"
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.stopImmediatePropagation()
                setFsMode("")
            }
        }
        window.addEventListener("keydown", onKey, true)
        return () => {
            body.style.overflow = prev
            window.removeEventListener("keydown", onKey, true)
        }
    }, [fsMode])
    const toggleFullscreen = () => {
        const el: any = wrapRef.current
        if (!el) return
        const d: any = document
        if (d.fullscreenElement || d.webkitFullscreenElement) {
            const exit = d.exitFullscreen || d.webkitExitFullscreen
            if (exit) exit.call(d)
            return
        }
        if (fsMode === "pseudo") {
            setFsMode("")
            return
        }
        const req = el.requestFullscreen || el.webkitRequestFullscreen
        if (req && (d.fullscreenEnabled || d.webkitFullscreenEnabled)) {
            try {
                const p = req.call(el)
                if (p && typeof p.catch === "function") p.catch(() => setFsMode("pseudo"))
            } catch (e) {
                setFsMode("pseudo")
            }
        } else setFsMode("pseudo")
    }

    // Link zum Verfolgen kopieren (?folge=Kennzeichen)
    const copyTimer = React.useRef(0)
    React.useEffect(() => () => window.clearTimeout(copyTimer.current), [])
    const copyFollowLink = (key: string) => {
        let link = ""
        try {
            const u = new URL(window.location.href)
            u.searchParams.delete("follow")
            u.searchParams.set("folge", key)
            link = u.toString()
        } catch (e) {
            return
        }
        const done = () => {
            setCopied(true)
            window.clearTimeout(copyTimer.current)
            copyTimer.current = window.setTimeout(() => setCopied(false), 2000)
        }
        const fallback = () => {
            try {
                const ta = document.createElement("textarea")
                ta.value = link
                ta.setAttribute("readonly", "")
                ta.style.position = "fixed"
                ta.style.opacity = "0"
                document.body.appendChild(ta)
                ta.select()
                const ok = document.execCommand("copy")
                document.body.removeChild(ta)
                if (ok) done()
            } catch (e) {}
        }
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, fallback)
            else fallback()
        } catch (e) {
            fallback()
        }
    }

    const font = "Inter, system-ui, -apple-system, sans-serif"
    const display = "Archivo, Inter, system-ui, sans-serif"
    const isDemo = mode !== "live"
    const inReplay = !!replay?.on
    const pill: React.CSSProperties = {
        background: "rgba(255,255,255,0.9)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        borderRadius: 14,
        boxShadow: "0 1px 2px rgba(30,51,64,0.08), 0 6px 18px rgba(30,51,64,0.08)",
    }
    const btn: React.CSSProperties = {
        ...pill,
        border: "none",
        cursor: "pointer",
        font: "600 13px " + font,
        color: COLORS.text,
        padding: "8px 12px",
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
    }
    const credit = hasImagery ? IMAGERY_CREDIT : ""
    const empty = !inReplay && mode === "live" && count === 0
    const ready = lib && webgl && !libError && !isStatic
    const edge = narrow ? 12 : 18
    const CLUSTER_W = 46
    const CLUSTER_H = 7 * 40 + 6 + 7 + 3 * 5
    const fsActive = fsMode !== ""
    const wind = weather && typeof weather.windDirDeg === "number" && typeof weather.windMs === "number" ? weather : null
    const fi = follow && snap?.follow && snap.follow.id === follow.id ? snap.follow : null
    const allRows = snap?.rows || []
    const rows = listFilter === "club" ? allRows.filter((r) => r.club) : allRows
    // Platz für die untere Zeile (Legende und Quellen) und die Zeitraffer-Leiste
    const bottomReserve = edge + rowH + 10 + (inReplay ? 58 : 0)
    // Liste als Blatt unten auf Handys und schmalen Ansichten, sonst als Seitenleiste rechts
    const sheet = narrow || (box.w > 0 && box.w < 900)
    const roomy = box.h >= (narrow ? 600 : 540)
    // unter der Bedienleiste ist genug Platz? Sonst steht das Blatt links neben ihr
    const underCluster = box.h - (edge + CLUSTER_H + 10) - bottomReserve
    const sheetBeside = underCluster < Math.min(box.h * 0.45, 260)
    // Infokarte (ca. 210 px, mit Höhenprofil ca. 275 px) passt nicht unter die Knöpfe: daneben stellen
    const cardBeside = narrow && box.h - bottomReserve - (box.h >= 600 ? 275 : 210) < edge + CLUSTER_H + 8
    const sheetMax = Math.max(150, sheetBeside ? Math.min(box.h * 0.45, box.h - edge - bottomReserve) : Math.min(box.h * 0.45, underCluster))
    const ctl = (active: boolean): React.CSSProperties => ({
        width: 40, height: 40, border: "none", borderRadius: 11, padding: 0, cursor: "pointer",
        background: active ? "#EAF3FD" : "transparent", color: active ? COLORS.sky : COLORS.text,
        display: "flex", alignItems: "center", justifyContent: "center",
    })
    const sep = <div style={{ height: 1, background: "rgba(30,51,64,0.09)", margin: "2px 8px" }} />
    const badge = (
        <span style={{ display: "inline-block", padding: "1px 7px", borderRadius: 99, background: COLORS.green, color: "#FFFFFF", fontSize: 10, fontWeight: 700, lineHeight: "16px", flex: "none" }}>Verein</span>
    )

    const listBody = (
        <>
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 10px 8px 14px" }}>
                <button
                    onClick={() => setListCollapsed((c) => !c)}
                    aria-expanded={!listCollapsed}
                    style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, border: "none", background: "none", padding: "4px 0", cursor: "pointer", font: "inherit", color: COLORS.text, textAlign: "left" }}
                >
                    <span style={{ fontWeight: 700, fontSize: 14 }}>Flugzeuge</span>
                    <span style={{ fontSize: 12, color: COLORS.ink2, fontVariantNumeric: "tabular-nums" }}>{snap ? allRows.length : ""}</span>
                    <span style={{ marginLeft: "auto", display: "flex", color: COLORS.ink2, transform: listCollapsed ? "rotate(180deg)" : "none", transition: "transform .2s" }}>
                        <Icon><path d="M6 15l6-6 6 6" /></Icon>
                    </span>
                </button>
                <button onClick={() => setListOpen(false)} aria-label="Liste schließen" title="Liste schließen" style={{ ...ctl(false), width: 32, height: 32 }}>
                    <Icon><path d="M6 6l12 12M18 6L6 18" /></Icon>
                </button>
            </div>
            {!listCollapsed && (
                <>
                    <div style={{ display: "flex", gap: 6, padding: "0 14px 8px" }}>
                        {([["all", "Alle"], ["club", "Nur Verein"]] as Array<["all" | "club", string]>).map(([k, l]) => (
                            <button
                                key={k}
                                onClick={() => setListFilter(k)}
                                aria-pressed={listFilter === k}
                                style={{
                                    border: "none", borderRadius: 99, padding: "6px 12px", minHeight: 32, cursor: "pointer", font: "600 12px " + font,
                                    background: listFilter === k ? COLORS.sky : "#EEF3F6", color: listFilter === k ? "#FFFFFF" : COLORS.text,
                                }}
                            >
                                {l}
                            </button>
                        ))}
                    </div>
                    <div style={{ overflowY: "auto", padding: "0 6px 8px", minHeight: 0, flex: 1, WebkitOverflowScrolling: "touch" } as React.CSSProperties}>
                        {rows.length === 0 ? (
                            <div style={{ padding: "14px 10px 10px", color: COLORS.ink2, fontSize: 13, textAlign: "center" }}>
                                {listFilter === "club" && allRows.length ? "Gerade kein Vereinsflugzeug in der Luft" : "Gerade niemand in der Luft"}
                            </div>
                        ) : (
                            rows.map((r) => {
                                const sel = follow?.id === r.id
                                const sub = r.model || (r.label !== r.cat ? r.cat : "")
                                return (
                                    <button
                                        key={r.id}
                                        onClick={() => {
                                            if (sel) engineRef.current?.goHome()
                                            else {
                                                engineRef.current?.followAircraft(r.id)
                                                if (sheet) setListOpen(false)
                                            }
                                        }}
                                        aria-pressed={sel}
                                        title={sel ? "Verfolgen beenden" : "Verfolgen"}
                                        style={{
                                            width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "8px 8px", minHeight: 44, boxSizing: "border-box",
                                            border: "none", borderRadius: 10, cursor: "pointer", font: "inherit", color: COLORS.text, textAlign: "left",
                                            background: sel ? "#EAF3FD" : "transparent", boxShadow: sel ? "inset 3px 0 0 " + COLORS.sky : "none",
                                        }}
                                    >
                                        <span style={{ width: 9, height: 9, borderRadius: 99, background: r.color, flex: "none" }} />
                                        <span style={{ flex: 1, minWidth: 0 }}>
                                            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                                <span style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.label}</span>
                                                {r.club && badge}
                                            </span>
                                            {sub && <span style={{ display: "block", fontSize: 12, color: COLORS.ink2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</span>}
                                        </span>
                                        <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", flex: "none", lineHeight: 1.35 }}>
                                            <span style={{ display: "block", fontSize: 13, fontWeight: 700 }}>{r.air ? r.agl.toLocaleString("de-DE") + " m" : "am Boden"}</span>
                                            <span style={{ display: "block", fontSize: 12, color: COLORS.ink2 }}>
                                                {r.air && <span style={{ color: climbColor(r.climb), fontWeight: 600 }}>{signed(r.climb) + " m/s"}</span>}
                                                {r.air ? " · " : ""}
                                                {fmt1(r.distKm) + " km"}
                                            </span>
                                        </span>
                                    </button>
                                )
                            })
                        )}
                    </div>
                </>
            )}
        </>
    )

    // Infokarte zum verfolgten Flugzeug
    let card: React.ReactNode = null
    if (follow) {
        const subLine = fi ? (fi.reg ? [fi.cn ? "„" + fi.cn + "“" : "", fi.model || fi.cat].filter(Boolean).join(" · ") : fi.model) : follow.sub
        const linkKey = fi ? fi.reg || fi.cn : ""
        let spark: React.ReactNode = null
        if (fi && roomy && fi.spark.length >= 3) {
            const v = fi.spark
            let lo = Math.min(...v), hi = Math.max(...v)
            if (hi - lo < 40) {
                const m = (hi + lo) / 2
                lo = m - 20
                hi = m + 20
            }
            const pts = v.map((a, i) => [(i / (v.length - 1)) * 100, 28 - ((a - lo) / (hi - lo)) * 24 - 2])
            const d = "M" + pts.map((q) => q[0].toFixed(1) + "," + q[1].toFixed(1)).join("L")
            const last = pts[pts.length - 1]
            spark = (
                <div style={{ marginTop: 10 }}>
                    <svg viewBox="0 0 100 30" preserveAspectRatio="none" width="100%" height={narrow ? 30 : 36} style={{ display: "block", overflow: "visible" }} aria-hidden="true">
                        <path d={d + "L100,30L0,30Z"} fill="rgba(30,120,220,0.10)" stroke="none" />
                        <path d={d} fill="none" stroke={COLORS.sky} strokeWidth={1.8} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
                        <circle cx={last[0]} cy={last[1]} r={2.2} fill={COLORS.sky} vectorEffect="non-scaling-stroke" />
                    </svg>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: COLORS.ink2, marginTop: 3 }}>
                        <span>Höhe, letzte 5 Minuten</span>
                        <span style={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(Math.min(...v)) + " bis " + Math.round(Math.max(...v)) + " m"}</span>
                    </div>
                </div>
            )
        }
        const pct = fi ? clamp(Math.abs(fi.climb) / 5, 0, 1) * 50 : 0
        card = (
            <div role="region" aria-label="Verfolgtes Flugzeug" style={{ ...pill, pointerEvents: "auto", padding: narrow ? "12px 14px" : "14px 16px", width: narrow ? "100%" : 286, boxSizing: "border-box" }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: COLORS.sky }}>Du folgst</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 2 }}>
                    <span style={{ fontFamily: display, fontWeight: 700, fontSize: 18, lineHeight: 1.2, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fi ? fi.title : follow.title}</span>
                    {fi?.club && badge}
                </div>
                {subLine && <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 1 }}>{subLine}</div>}
                {fi && (
                    <>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: narrow ? 8 : 10 }}>
                            <span style={{ fontFamily: display, fontWeight: 700, fontSize: narrow ? 28 : 32, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{fi.agl.toLocaleString("de-DE") + " m"}</span>
                            <span style={{ fontSize: 12, color: COLORS.ink2 }}>über Grund</span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
                            <span style={{ fontSize: 13, whiteSpace: "nowrap" }}>
                                <b style={{ color: climbColor(fi.climb), fontVariantNumeric: "tabular-nums" }}>{signed(fi.climb) + " m/s"}</b>
                                <span style={{ color: COLORS.ink2 }}>{fi.climb >= 0 ? " Steigen" : " Sinken"}</span>
                            </span>
                            <div aria-hidden="true" title="Variometer −5 bis +5 m/s" style={{ position: "relative", flex: 1, height: 6, borderRadius: 6, background: "#E6ECEF" }}>
                                <div style={{ position: "absolute", top: 0, bottom: 0, left: fi.climb >= 0 ? "50%" : 50 - pct + "%", width: pct + "%", background: climbColor(fi.climb), borderRadius: 6, transition: "left .45s, width .45s" }} />
                                <div style={{ position: "absolute", left: "50%", top: -3, bottom: -3, width: 2, marginLeft: -1, borderRadius: 2, background: "rgba(30,51,64,0.4)" }} />
                            </div>
                        </div>
                        <div style={{ fontSize: 12.5, color: COLORS.ink2, marginTop: 6, lineHeight: 1.4 }}>
                            <span style={{ fontVariantNumeric: "tabular-nums" }}>{fi.kmh + " km/h"}</span>
                            {" · " + fi.where}
                        </div>
                        {spark}
                    </>
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                    <button style={{ ...btn, boxShadow: "none", background: "#EEF3F6", minHeight: 40 }} onClick={() => engineRef.current?.goHome()}>
                        Übersicht
                    </button>
                    {linkKey && (
                        <button
                            style={{ ...btn, boxShadow: "none", minHeight: 40, background: copied ? "#E8F4EC" : "#EAF3FD", color: copied ? COLORS.green : COLORS.sky }}
                            onClick={() => copyFollowLink(linkKey)}
                            aria-live="polite"
                        >
                            {copied ? "Kopiert" : "Link kopieren"}
                        </button>
                    )}
                </div>
            </div>
        )
    }

    return (
        <div
            ref={wrapRef}
            style={{
                position: "relative",
                width: "100%",
                height: "100%",
                minHeight: 200,
                overflow: "hidden",
                fontFamily: font,
                color: COLORS.text,
                background: "linear-gradient(180deg, #CFE3F6 0%, #E4EFF8 38%, #F1F4F0 70%, #F6F5EF 100%)",
                ...style,
                ...(fsMode === "pseudo" ? { position: "fixed", inset: 0, width: "auto", height: "auto", zIndex: 2147483000, borderRadius: 0 } : null),
            }}
        >
            <style>{"@keyframes edhnPulse{0%{box-shadow:0 0 0 0 rgba(47,125,79,.45)}70%{box-shadow:0 0 0 9px rgba(47,125,79,0)}100%{box-shadow:0 0 0 0 rgba(47,125,79,0)}}@keyframes edhnSpin{to{transform:rotate(360deg)}}"}</style>
            <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />
            {!lib && !libError && !isStatic && (
                <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, fontSize: 14, color: COLORS.ink2 }}>
                    <span style={{ width: 16, height: 16, borderRadius: 99, border: "2px solid #C9D6DE", borderTopColor: COLORS.sky, animation: "edhnSpin 0.9s linear infinite" }} />
                    3D-Ansicht wird geladen …
                </div>
            )}
            {(!webgl || libError) && (
                <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center", fontSize: 15, color: COLORS.ink2 }}>
                    {libError ? "Die 3D-Ansicht konnte gerade nicht geladen werden. Bitte lade die Seite neu." : "Dein Browser kann die 3D-Ansicht leider nicht darstellen."}
                </div>
            )}
            <div
                ref={tipRef}
                style={{ ...pill, position: "absolute", left: 0, top: 0, padding: "10px 12px", minWidth: 150, pointerEvents: "none", opacity: 0, transition: "opacity .15s", fontFamily: font, zIndex: 3 }}
            />
            <div style={{ position: "absolute", left: edge, top: edge, display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start", zIndex: 2, maxWidth: "calc(100% - " + (edge * 2 + CLUSTER_W + 10) + "px)" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    {!inReplay ? (
                        <div style={{ ...pill, padding: narrow ? "10px 12px" : "12px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                            <span style={{ width: 10, height: 10, borderRadius: 99, background: "#2F7D4F", flex: "none", animation: "edhnPulse 2s infinite" }} />
                            <div>
                                <div style={{ fontSize: narrow ? 14 : 15, fontWeight: 600, lineHeight: 1.25 }}>
                                    Jetzt in der Luft: <span style={{ fontFamily: display, fontWeight: 700, fontSize: narrow ? 18 : 20 }}>{count === null ? "–" : count}</span>
                                </div>
                                {highCount > 0 && (
                                    <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 2 }}>
                                        {"+" + highCount + " in großer Höhe (über " + maxAgl.toLocaleString("de-DE") + " m, nicht gezeigt)"}
                                    </div>
                                )}
                                <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 2 }}>{updated ? "Aktualisiert " + updated + " Uhr" : "Wird geladen …"}</div>
                            </div>
                        </div>
                    ) : (
                        <div style={{ ...pill, padding: narrow ? "10px 12px" : "12px 16px", display: "flex", alignItems: "center", gap: 12, background: "rgba(234,243,253,0.95)" }}>
                            <div>
                                <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: COLORS.sky }}>Zeitraffer</div>
                                <div style={{ fontFamily: display, fontWeight: 700, fontSize: narrow ? 20 : 24, lineHeight: 1.15, fontVariantNumeric: "tabular-nums" }}>{hhmm(replayClock)} Uhr</div>
                                <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 2 }}>
                                    {hhmm(replay!.from) + " bis " + hhmm(replay!.to) + " Uhr, " + replay!.speed + "-fach"}
                                </div>
                            </div>
                        </div>
                    )}
                    {wind && !inReplay && (
                        <div style={{ ...pill, padding: "8px 11px", display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap" }} title="Wind am Platz (Open-Meteo)">
                            <span aria-hidden="true" style={{ display: "flex", color: COLORS.sky, transform: "rotate(" + Math.round((wind.windDirDeg as number) + 180) + "deg)" }}>
                                <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 20V4M6 10l6-6 6 6" />
                                </svg>
                            </span>
                            {(wind.windMs as number) < 0.5
                                ? "Windstill"
                                : "Wind " + String(Math.round(((wind.windDirDeg as number) % 360 + 360) % 360) || 360).padStart(3, "0") + "° · " + Math.round(wind.windMs as number) + " m/s"}
                        </div>
                    )}
                </div>
                {best && (
                    <button
                        style={{ ...btn, padding: narrow ? "8px 11px" : "9px 13px", background: "rgba(232,244,236,0.95)", color: "#1E3340" }}
                        onClick={() => engineRef.current?.flyToThermal(best.id)}
                        title="Zur Thermik fliegen"
                    >
                        <span style={{ width: 9, height: 9, borderRadius: 99, background: COLORS.green, flex: "none" }} />
                        <span>
                            Bester Bart{inReplay ? "" : " gerade"}: <b style={{ color: COLORS.green }}>{"+" + fmt1(best.climb) + " m/s"}</b>
                        </span>
                    </button>
                )}
                {!narrow && card}
                {!inReplay && session && !empty && mode === "live" && (
                    <button style={{ ...btn, padding: "8px 12px", fontSize: 12 }} onClick={startReplay}>
                        ▶ Zeitraffer der letzten Flüge
                    </button>
                )}
                {touring && !follow && (
                    <div style={{ ...pill, padding: "7px 11px", fontSize: 12, color: COLORS.ink2 }}>Kamerafahrt · Zum Stoppen ziehen oder tippen</div>
                )}
                {isDemo && (
                    <div style={{ ...pill, padding: "8px 12px", display: "flex", flexDirection: "column", gap: 2, maxWidth: 300, background: "rgba(234,243,253,0.95)" }}>
                        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: COLORS.sky }}>Demo-Daten</div>
                        {mode === "fallback" && <div style={{ fontSize: 12, color: COLORS.text, fontWeight: 600 }}>Live-Daten gerade nicht erreichbar</div>}
                        {showDemoHint && !narrow && !follow && <div style={{ fontSize: 12, color: COLORS.ink2, lineHeight: 1.4 }}>Simulierte Flüge zur Vorschau, keine echten Flugzeuge.</div>}
                    </div>
                )}
            </div>

            {/* Bedienleiste oben rechts */}
            {ready && (
                <div role="toolbar" aria-label="Ansicht steuern" aria-orientation="vertical" style={{ ...pill, position: "absolute", top: edge, right: edge, zIndex: 4, padding: 3, display: "flex", flexDirection: "column", gap: 1 }}>
                    <button style={ctl(fsActive)} onClick={toggleFullscreen} aria-label={fsActive ? "Vollbild beenden" : "Vollbild"} title={fsActive ? "Vollbild beenden" : "Vollbild"} aria-pressed={fsActive}>
                        <Icon>{fsActive ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}</Icon>
                    </button>
                    {sep}
                    <button style={ctl(false)} onClick={() => engineRef.current?.zoomBy(0.65)} aria-label="Hineinzoomen" title="Hineinzoomen">
                        <Icon><path d="M12 5v14M5 12h14" /></Icon>
                    </button>
                    <button style={ctl(false)} onClick={() => engineRef.current?.zoomBy(1.5)} aria-label="Herauszoomen" title="Herauszoomen">
                        <Icon><path d="M5 12h14" /></Icon>
                    </button>
                    {sep}
                    <button style={ctl(false)} onClick={() => engineRef.current?.goHome()} aria-label="Zum Platz" title="Zum Platz">
                        <Icon>
                            <circle cx="12" cy="12" r="7" />
                            <circle cx="12" cy="12" r="2.2" />
                            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                        </Icon>
                    </button>
                    <button style={ctl(topView)} onClick={() => engineRef.current?.setTop(!topView)} aria-label="Draufsicht" title={topView ? "Zurück zur vorigen Ansicht" : "Draufsicht"} aria-pressed={topView}>
                        <Icon>
                            <path d="M9 4L3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4z" />
                            <path d="M9 4v13M15 6.5v13" />
                        </Icon>
                    </button>
                    <button style={ctl(tourOn)} onClick={toggleTour} aria-label="Kamerafahrt" title={tourOn ? "Kamerafahrt ausschalten" : "Kamerafahrt einschalten"} aria-pressed={tourOn}>
                        <Icon>
                            <rect x="2.5" y="7" width="13" height="10" rx="2.5" />
                            <path d="M15.5 10.5L21 7.5v9l-5.5-3" />
                            {!tourOn && <path d="M3 3l18 18" />}
                        </Icon>
                    </button>
                    {sep}
                    <button style={ctl(listOpen)} onClick={() => { setListOpen((o) => !o); setListCollapsed(false) }} aria-label="Liste der Flugzeuge" title="Liste" aria-pressed={listOpen}>
                        <Icon>
                            <path d="M9 6h11M9 12h11M9 18h11" />
                            <path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" strokeWidth={3} />
                        </Icon>
                    </button>
                </div>
            )}

            {/* Liste am Desktop: rechts neben der Bedienleiste */}
            {ready && listOpen && !sheet && (
                <div
                    style={{
                        ...pill, position: "absolute", top: edge, right: edge + CLUSTER_W + 10, width: 300, maxWidth: "calc(100% - " + (edge * 2 + CLUSTER_W + 10) + "px)",
                        maxHeight: Math.max(160, box.h - edge - bottomReserve), zIndex: 4, display: "flex", flexDirection: "column", overflow: "hidden",
                    }}
                >
                    {listBody}
                </div>
            )}

            {empty && !(narrow && follow) && !(sheet && listOpen) && (
                <div style={{ position: "absolute", left: "50%", top: narrow ? "auto" : "50%", bottom: narrow ? 64 : "auto", transform: narrow ? "translateX(-50%)" : "translate(-50%,-50%)", zIndex: 2, width: "min(360px, calc(100% - 24px))" }}>
                    <div style={{ ...pill, padding: "16px 18px", textAlign: "center" }}>
                        <div style={{ fontFamily: display, fontWeight: 700, fontSize: 18 }}>Gerade ist niemand in der Luft</div>
                        <div style={{ fontSize: 13, color: COLORS.ink2, marginTop: 4, lineHeight: 1.45 }}>
                            {session
                                ? "Zuletzt geflogen: " + hhmm(session.start) + " bis " + hhmm(session.end) + " Uhr."
                                : "Sobald ein Flugzeug mit FLARM oder OGN-Tracker startet, erscheint es hier."}
                        </div>
                        {session && (
                            <button style={{ ...btn, marginTop: 12, background: COLORS.sky, color: "#FFFFFF" }} onClick={startReplay}>
                                ▶ Zeitraffer ansehen
                            </button>
                        )}
                    </div>
                </div>
            )}

            {wheelHint && (
                <div style={{ ...pill, position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", padding: "10px 14px", fontSize: 13, zIndex: 4, pointerEvents: "none" }}>
                    Zum Zoomen Strg (Mac: ⌘) gedrückt halten und scrollen
                </div>
            )}

            {/* Unten: Infokarte und Liste (Handy), Zeitraffer-Leiste, Legende und Quellen in einem Block, damit nichts überlappt */}
            <div style={{ position: "absolute", left: narrow ? 10 : 18, right: narrow ? 10 : 18, bottom: narrow ? 10 : 18, zIndex: 3, display: "flex", flexDirection: "column", gap: 8, pointerEvents: "none" }}>
                {narrow && !(sheet && listOpen) && <div style={{ marginRight: cardBeside ? CLUSTER_W + edge - 10 + 8 : 0 }}>{card}</div>}
                {sheet && ready && listOpen && (
                    <div style={{ ...pill, pointerEvents: "auto", maxHeight: listCollapsed ? "none" : sheetMax, marginRight: sheetBeside ? CLUSTER_W + edge - (narrow ? 10 : 18) + 8 : 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>{listBody}</div>
                )}
                {inReplay && (
                    <div style={{ ...pill, pointerEvents: "auto", alignSelf: "center", width: "100%", maxWidth: 560, boxSizing: "border-box", padding: "8px 10px", display: "flex", alignItems: "center", gap: 10 }}>
                        <button style={{ ...btn, boxShadow: "none", background: "#EEF3F6", padding: "6px 10px" }} onClick={() => setReplay((r) => (r ? { ...r, playing: !r.playing } : r))} aria-label={replay!.playing ? "Pause" : "Abspielen"}>
                            {replay!.playing ? "❚❚" : "▶"}
                        </button>
                        <input
                            type="range"
                            min={replay!.from}
                            max={replay!.to}
                            step={1000}
                            value={clamp(replayClock, replay!.from, replay!.to)}
                            onChange={(e) => {
                                const v = Number((e.target as HTMLInputElement).value)
                                replayTRef.current = v
                                setReplayClock(v)
                            }}
                            style={{ flex: 1, accentColor: COLORS.sky, minWidth: 0 }}
                            aria-label="Zeitpunkt im Zeitraffer"
                            aria-valuetext={hhmm(replayClock) + " Uhr"}
                        />
                        <button style={{ ...btn, boxShadow: "none", background: "#E8F4EC", color: COLORS.green, padding: "6px 10px", whiteSpace: "nowrap" }} onClick={stopReplay}>
                            ● Live
                        </button>
                    </div>
                )}
                <div ref={rowRef} style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 10 }}>
                    {!narrow && !inReplay ? (
                        <div style={{ ...pill, pointerEvents: "auto", padding: "10px 14px", display: "flex", gap: 14, alignItems: "center", fontSize: 12, color: COLORS.ink2, flex: "none" }}>
                            {[
                                ["Segelflug", COLORS.glider],
                                ["Motor/Schlepp", COLORS.motor],
                                ["Andere", COLORS.other],
                            ].map(([l, c]) => (
                                <span key={l} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    <span style={{ width: 9, height: 9, borderRadius: 99, background: c }} />
                                    {l}
                                </span>
                            ))}
                            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <span style={{ width: 26, height: 4, borderRadius: 4, background: "linear-gradient(90deg,#1E78DC,#A6B1B6,#2F7D4F)" }} />
                                Spur: Sinken / Steigen
                            </span>
                        </div>
                    ) : (
                        <span />
                    )}
                    <div style={{ ...pill, pointerEvents: "auto", padding: "7px 11px", fontSize: narrow ? 11 : 12, color: COLORS.ink2, maxWidth: narrow ? "100%" : 440, textAlign: "right", lineHeight: 1.4, marginLeft: "auto" }}>
                        Daten:{" "}
                        <a href="https://www.glidernet.org" target="_blank" rel="noopener noreferrer" style={{ color: COLORS.sky, textDecoration: "underline" }}>
                            Open Glider Network
                        </a>{" "}
                        (ODbL)
                        {(credit || weather) && narrow && !creditsOpen && (
                            <>
                                {" · "}
                                <button onClick={() => setCreditsOpen(true)} style={{ border: "none", background: "none", padding: 0, font: "inherit", color: COLORS.sky, textDecoration: "underline", cursor: "pointer" }}>
                                    weitere Quellen
                                </button>
                            </>
                        )}
                        {(!narrow || creditsOpen) && weather && (
                            <>
                                {" · Wetter: "}
                                <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer" style={{ color: COLORS.sky, textDecoration: "underline" }}>
                                    Open-Meteo.com
                                </a>
                            </>
                        )}
                        {(!narrow || creditsOpen) && credit && (
                            <>
                                {" · Luftbild: " + credit + ", "}
                                <a href={IMAGERY_CREDIT_2_URL} target="_blank" rel="noopener noreferrer" style={{ color: COLORS.sky, textDecoration: "underline" }}>
                                    {IMAGERY_CREDIT_2}
                                </a>
                                {" (CC BY 4.0), bearbeitet · Orte: © "}
                                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" style={{ color: COLORS.sky, textDecoration: "underline" }}>
                                    OpenStreetMap
                                </a>
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>
    )
}

addPropertyControls(LiveVerkehr3D, {
    dataUrl: { type: ControlType.String, title: "Daten-URL", defaultValue: DEFAULT_URL, placeholder: "https://…/traffic (leer = Demo)" },
    pollSeconds: { type: ControlType.Number, title: "Abfrage (s)", defaultValue: 10, min: 3, max: 120, step: 1, displayStepper: true },
    heightExaggeration: { type: ControlType.Number, title: "Höhe ×", defaultValue: 3, min: 1, max: 10, step: 0.5 },
    autoRotate: { type: ControlType.Boolean, title: "Kamerafahrt", defaultValue: true },
    showDemoHint: { type: ControlType.Boolean, title: "Demo-Hinweis", defaultValue: true },
    maxAglM: { type: ControlType.Number, title: "Max. Höhe (m)", defaultValue: 3000, min: 500, max: 15000, step: 100, displayStepper: true },
    quality: { type: ControlType.Enum, title: "Qualität", defaultValue: "auto", options: ["auto", "high", "low"], optionTitles: ["Automatisch", "Hoch", "Einfach"] },
    clouds: { type: ControlType.Boolean, title: "Wolken", defaultValue: true },
    timelapse: { type: ControlType.Boolean, title: "Zeitraffer", defaultValue: true },
    imageryBase: { type: ControlType.String, title: "Luftbild-Ordner", defaultValue: "", placeholder: "leer = eingebaute Luftbilder" },
    showLabels: { type: ControlType.Enum, title: "Kennzeichen", defaultValue: "all", options: ["all", "club", "none"], optionTitles: ["Alle", "Nur Verein", "Keine"] },
    clubHighlight: { type: ControlType.Boolean, title: "Verein hervorheben", defaultValue: true },
})
