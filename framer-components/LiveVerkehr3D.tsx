import * as React from "react"
import { addPropertyControls, ControlType, RenderTarget } from "framer"
// @ts-ignore URL-Import (esm.sh), Typen werden zur Laufzeit nicht benötigt
import * as THREE from "https://esm.sh/three@0.170.0"
// @ts-ignore URL-Import (esm.sh)
import { OrbitControls } from "https://esm.sh/three@0.170.0/examples/jsm/controls/OrbitControls.js"

// Live-Verkehr rund um EDHN in 3D (Daten: Open Glider Network, ODbL)
// Datenformat siehe CONTRACT.md: GET {WORKER_URL}/traffic

const CENTER = { lat: 54.0787, lon: 9.9405, elevM: 22, radiusKm: 40 }
const AIRFIELD_SCALE = 2.5
const DEFAULT_URL = "https://edhn-live.mail-272.workers.dev/traffic"
const TRAIL_SECONDS = 300
const TRAIL_MAX = 320
const COLORS = {
    glider: "#1E78DC",
    motor: "#2F7D4F",
    other: "#8A949B",
    text: "#1E3340",
    ink2: "#4D5D63",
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

type Mode = "demo" | "live" | "fallback"

function kindOf(category: string): "glider" | "motor" | "other" {
    if (category === "glider") return "glider"
    if (category === "towplane" || category === "powered" || category === "dropplane") return "motor"
    return "other"
}

function isAirborne(a: Aircraft) {
    return (a.aglM ?? 0) > 50 || (a.speedKmh ?? 0) > 40
}

function toXZ(lat: number, lon: number) {
    const kx = 111.32 * Math.cos((CENTER.lat * Math.PI) / 180)
    const kz = 110.574
    return { x: (lon - CENTER.lon) * kx, z: -(lat - CENTER.lat) * kz }
}

function fromXZ(x: number, z: number) {
    const kx = 111.32 * Math.cos((CENTER.lat * Math.PI) / 180)
    const kz = 110.574
    return { lat: CENTER.lat - z / kz, lon: CENTER.lon + x / kx }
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

// ---------- Demo-Simulation ----------
const D2R = Math.PI / 180

function demoTraffic(tSec: number): Traffic {
    const list: Aircraft[] = []
    const push = (id: string, category: string, x: number, z: number, agl: number, track: number, kmh: number, climb: number, turn: number) => {
        const ll = fromXZ(x, z)
        list.push({
            id, category, lat: ll.lat, lon: ll.lon, altM: Math.round(agl + CENTER.elevM), aglM: Math.round(agl),
            trackDeg: Math.round(((track % 360) + 360) % 360), speedKmh: Math.round(kmh), climbMs: Math.round(climb * 10) / 10,
            turnRate: Math.round(turn * 10) / 10, reg: null, cn: null, model: null, ageS: 1,
        })
    }
    const trackOf = (dx: number, dz: number) => Math.atan2(dx, -dz) / D2R
    // Segelflugzeuge kreisen in Thermik (gleiche Thermik = gleiche Drehrichtung), Bärte wandern langsam
    const thermals = [
        { cx: -6.5, cz: -4.0, w: 14, wander: 0.4 },
        { cx: 8.5, cz: 5.5, w: -13, wander: 2.1 },
        { cx: -2.5, cz: 11.5, w: 12, wander: 4.0 },
    ]
    const gliders = [
        { id: "demo-g1", th: 0, kmh: 88, phase: 0.0, base: 980, amp: 380, period: 560 },
        { id: "demo-g2", th: 0, kmh: 92, phase: 2.6, base: 720, amp: 300, period: 480 },
        { id: "demo-g3", th: 1, kmh: 90, phase: 1.3, base: 1150, amp: 350, period: 640 },
        { id: "demo-g4", th: 2, kmh: 86, phase: 4.2, base: 860, amp: 330, period: 520 },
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
        const climb = g.amp * ov * Math.cos(tSec * ov + g.phase)
        push(g.id, "glider", x, z, agl, track, g.kmh, climb, th.w)
    }
    // Segelflugzeug im Vorflug zwischen den Bärten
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
        push("demo-g5", "glider", x, z, agl, trackOf(dx, dz), kmh, climb - 0.6, (2 * Math.PI) / P / D2R)
    }
    // Schleppflugzeug: Linksplatzrunde Piste 26 mit Aufsetzen und Durchstarten
    {
        const S = AIRFIELD_SCALE
        const hdg = 256 * D2R
        const ux = Math.sin(hdg), uz = -Math.cos(hdg)
        const nx = Math.sin(hdg + Math.PI / 2), nz = -Math.cos(hdg + Math.PI / 2)
        const L = 1.2 * S, W = 1.0 * S, R = 0.35 * S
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
                let da = a1 - a0
                while (da > Math.PI) da -= 2 * Math.PI
                while (da < -Math.PI) da += 2 * Math.PI
                const a = a0 + da * Math.min(1, d / arc)
                pu = cu + R * Math.cos(a)
                pn = cn + R * Math.sin(a)
                dir = a + (da > 0 ? Math.PI / 2 : -Math.PI / 2)
                turn = da > 0 ? 1 : -1
                break
            }
            d -= arc
        }
        const x = pu * ux + pn * nx
        const z = pu * uz + pn * nz
        const ddx = Math.cos(dir) * ux + Math.sin(dir) * nx
        const ddz = Math.cos(dir) * uz + Math.sin(dir) * nz
        // Höhe: Aufsetzen kurz vor Pistenmitte, Durchstarten, Steigen auf 300 m, Sinkflug im Endanflug
        const rh = 0.3 * S
        const sTd = -0.7 * rh - (-L + R)
        const sLo = 0.15 * rh - (-L + R)
        let agl = 0, climb = 0
        if (!(sPos >= sTd && sPos <= sLo)) {
            const da = (sPos - sLo + per) % per
            const db = (sTd - sPos + per) % per
            const up = da * 111, down = db * 85
            agl = Math.min(300, up, down)
            climb = agl >= 300 ? 0 : up < down ? 4 : -3
        }
        push("demo-tow", "towplane", x, z, agl, trackOf(ddx, ddz), 130, climb, turn * ((v / R) / D2R))
    }
    // Motorsegler auf Strecke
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
        push("demo-tmg", "powered", x, z, agl, trackOf(dx, dz), kmh, (80 / 90) * Math.cos(tSec / 90), (2 * Math.PI) / P / D2R)
    }
    return { updated: new Date(tSec * 1000).toISOString(), aircraft: list }
}

// ---------- 3D-Hilfen ----------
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
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
    const sp = new THREE.Sprite(mat)
    sp.userData.aspect = w / h
    return sp
}

function makeGlider(color: string) {
    const g = new THREE.Group()
    const body = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.05 })
    const white = new THREE.MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.5 })
    const glass = new THREE.MeshStandardMaterial({ color: "#1E3340", roughness: 0.15, metalness: 0.3 })
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.055, 0.95, 10), body)
    fus.rotation.x = Math.PI / 2
    fus.position.z = 0.08
    g.add(fus)
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 8), body)
    nose.scale.set(1, 1, 1.8)
    nose.position.z = -0.4
    g.add(nose)
    const can = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), glass)
    can.scale.set(0.9, 0.7, 2.4)
    can.position.set(0, 0.04, -0.3)
    g.add(can)
    const wingGeo = new THREE.BoxGeometry(0.88, 0.014, 0.085)
    const wl = new THREE.Mesh(wingGeo, body)
    wl.position.set(-0.44, 0.02, -0.12)
    wl.rotation.z = 0.05
    g.add(wl)
    const wr = new THREE.Mesh(wingGeo, body)
    wr.position.set(0.44, 0.02, -0.12)
    wr.rotation.z = -0.05
    g.add(wr)
    const tipGeo = new THREE.BoxGeometry(0.12, 0.016, 0.07)
    const tl = new THREE.Mesh(tipGeo, white)
    tl.position.set(-0.86, 0.045, -0.12)
    tl.rotation.z = 0.05
    g.add(tl)
    const trr = new THREE.Mesh(tipGeo, white)
    trr.position.set(0.86, 0.045, -0.12)
    trr.rotation.z = -0.05
    g.add(trr)
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.16, 0.09), body)
    fin.position.set(0, 0.08, 0.52)
    g.add(fin)
    const stab = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.01, 0.06), white)
    stab.position.set(0, 0.16, 0.54)
    g.add(stab)
    g.traverse((o: any) => { if (o.isMesh) o.castShadow = true })
    return g
}

function makeMotor(color: string) {
    const g = new THREE.Group()
    const body = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.05 })
    const white = new THREE.MeshStandardMaterial({ color: "#FFFFFF", roughness: 0.5 })
    const glass = new THREE.MeshStandardMaterial({ color: "#1E3340", roughness: 0.15, metalness: 0.3 })
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.075, 0.68, 10), body)
    fus.rotation.x = Math.PI / 2
    fus.position.z = 0.05
    g.add(fus)
    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.06, 0.12, 10), white)
    nose.rotation.x = Math.PI / 2
    nose.position.z = -0.34
    g.add(nose)
    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.07, 10), white)
    spinner.rotation.x = -Math.PI / 2
    spinner.position.z = -0.43
    g.add(spinner)
    const prop = new THREE.Group()
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.022, 0.008), new THREE.MeshStandardMaterial({ color: "#1E3340", roughness: 0.6 }))
    prop.add(blade)
    const disc = new THREE.Mesh(
        new THREE.CircleGeometry(0.14, 24),
        new THREE.MeshBasicMaterial({ color: "#1E3340", transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false })
    )
    prop.add(disc)
    prop.position.z = -0.42
    g.add(prop)
    g.userData.prop = prop
    const can = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), glass)
    can.scale.set(1, 0.75, 1.7)
    can.position.set(0, 0.06, -0.16)
    g.add(can)
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.018, 0.15), body)
    wing.position.set(0, 0.075, -0.13)
    g.add(wing)
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.15, 0.11), body)
    fin.position.set(0, 0.08, 0.36)
    g.add(fin)
    const stab = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.012, 0.08), white)
    stab.position.set(0, 0.02, 0.37)
    g.add(stab)
    g.traverse((o: any) => { if (o.isMesh && o !== disc) o.castShadow = true })
    return g
}

function makeOther(color: string) {
    const g = new THREE.Group()
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5 })
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 12), mat)
    cone.rotation.x = -Math.PI / 2
    cone.castShadow = true
    g.add(cone)
    return g
}

type Track = {
    id: string
    data: Aircraft
    kind: "glider" | "motor" | "other"
    // Schätzung
    fixT: number
    fx: number
    fz: number
    fAgl: number
    trackDeg: number
    speed: number // km/s
    climb: number
    turnRate: number
    // Glättung
    errX: number
    errZ: number
    errH: number
    lastSeen: number
    // Darstellung
    group: any
    model: any
    hit: any
    drop: any
    shadow: any
    trail: any
    trailPts: Array<{ t: number; x: number; z: number; agl: number; climb: number }>
    lastTrailT: number
    cur: { x: number; z: number; agl: number; heading: number; climb: number }
}

function predict(tr: Track, now: number) {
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

const fmt1 = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })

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
    style?: React.CSSProperties
}) {
    const { dataUrl = DEFAULT_URL, pollSeconds = 10, heightExaggeration = 3, autoRotate = true, showDemoHint = true, maxAglM = 3000, style } = props
    const isCanvas = RenderTarget.current() === RenderTarget.canvas
    const isStatic = RenderTarget.current() === RenderTarget.thumbnail || RenderTarget.current() === RenderTarget.export
    const wrapRef = React.useRef<HTMLDivElement>(null)
    const mountRef = React.useRef<HTMLDivElement>(null)
    const tipRef = React.useRef<HTMLDivElement>(null)
    const engineRef = React.useRef<any>(null)
    const maxAgl = Number(maxAglM) > 0 ? Number(maxAglM) : 3000
    const optsRef = React.useRef({ heightExaggeration, autoRotate, isCanvas, maxAgl })
    optsRef.current = { heightExaggeration, autoRotate, isCanvas, maxAgl }
    const [mode, setMode] = React.useState<Mode>(resolveUrl(dataUrl) ? "live" : "demo")
    const [count, setCount] = React.useState<number | null>(null)
    const [updated, setUpdated] = React.useState<string>("")
    const [highCount, setHighCount] = React.useState(0)
    const [wheelHint, setWheelHint] = React.useState(false)
    const [webgl, setWebgl] = React.useState(true)
    const [narrow, setNarrow] = React.useState(false)

    // ---------- Szene ----------
    React.useEffect(() => {
        if (isStatic) return
        const mount = mountRef.current
        const wrap = wrapRef.current
        if (!mount || !wrap) return
        let renderer: any
        try {
            renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" })
        } catch (e) {
            setWebgl(false)
            return
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
        renderer.outputColorSpace = THREE.SRGBColorSpace
        renderer.toneMapping = THREE.NoToneMapping
        renderer.shadowMap.enabled = true
        renderer.shadowMap.type = THREE.PCFSoftShadowMap
        renderer.setClearColor(0x000000, 0)
        const canvas = renderer.domElement
        canvas.style.display = "block"
        canvas.style.width = "100%"
        canvas.style.height = "100%"
        canvas.style.outline = "none"
        canvas.setAttribute("aria-label", "3D-Ansicht des Luftverkehrs rund um den Flugplatz Neumünster")
        canvas.setAttribute("role", "img")
        mount.appendChild(canvas)

        const scene = new THREE.Scene()
        scene.fog = new THREE.Fog(0xeef3f2, 90, 190)
        const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 600)

        // Licht
        const hemi = new THREE.HemisphereLight(0xeef4fb, 0xf3ecdc, 2.1)
        scene.add(hemi)
        const sun = new THREE.DirectionalLight(0xfff7ec, 1.5)
        sun.position.set(-28, 60, 22)
        sun.castShadow = true
        sun.shadow.mapSize.set(1024, 1024)
        sun.shadow.camera.left = -45
        sun.shadow.camera.right = 45
        sun.shadow.camera.top = 45
        sun.shadow.camera.bottom = -45
        sun.shadow.camera.near = 1
        sun.shadow.camera.far = 160
        sun.shadow.radius = 4
        sun.shadow.bias = -0.0005
        scene.add(sun)

        // Boden: runde Scheibe 40 km
        const R = CENTER.radiusKm
        const disc = new THREE.Mesh(
            new THREE.CylinderGeometry(R, R, 0.9, 160, 1),
            [
                new THREE.MeshStandardMaterial({ color: 0xe5e1cf, roughness: 1 }),
                new THREE.MeshStandardMaterial({ color: 0xf6f4ea, roughness: 1 }),
                new THREE.MeshStandardMaterial({ color: 0xe5e1cf, roughness: 1 }),
            ]
        )
        disc.position.y = -0.45
        disc.receiveShadow = true
        scene.add(disc)
        // weicher Rand-Schimmer
        const glow = new THREE.Mesh(
            new THREE.RingGeometry(R, R + 6, 160),
            new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false })
        )
        glow.rotation.x = -Math.PI / 2
        glow.position.y = -0.9
        scene.add(glow)

        // Entfernungsringe
        const ringMat = new THREE.MeshBasicMaterial({ color: 0xc9d3d6, transparent: true, opacity: 0.9, depthWrite: false })
        const ringLabels: any[] = []
        for (const km of [10, 20, 30, 40]) {
            const ring = new THREE.Mesh(new THREE.RingGeometry(km - 0.06, km + 0.06, 192), ringMat)
            ring.rotation.x = -Math.PI / 2
            ring.position.y = 0.02
            scene.add(ring)
            const sp = textSprite(km + " km", { size: 34, color: "#6B7A80", weight: 600 })
            const a = 135 * D2R
            sp.position.set(Math.sin(a) * (km - 1.2), 0.5, -Math.cos(a) * (km - 1.2))
            sp.userData.base = 1.15
            scene.add(sp)
            ringLabels.push(sp)
        }
        // Achsenkreuz dezent
        const crossMat = new THREE.LineBasicMaterial({ color: 0xd6dbd6, transparent: true, opacity: 0.8 })
        const crossGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(-R, 0.03, 0), new THREE.Vector3(R, 0.03, 0),
            new THREE.Vector3(0, 0.03, -R), new THREE.Vector3(0, 0.03, R),
        ])
        scene.add(new THREE.LineSegments(crossGeo, crossMat))

        // Nordpfeil
        const north = new THREE.Group()
        const shape = new THREE.Shape()
        shape.moveTo(0, 2.2)
        shape.lineTo(1.1, -1.0)
        shape.lineTo(0, -0.35)
        shape.lineTo(-1.1, -1.0)
        shape.lineTo(0, 2.2)
        const arrow = new THREE.Mesh(
            new THREE.ShapeGeometry(shape),
            new THREE.MeshBasicMaterial({ color: 0x1e3340, side: THREE.DoubleSide })
        )
        arrow.rotation.x = -Math.PI / 2
        arrow.position.y = 0.05
        north.add(arrow)
        const nLabel = textSprite("N", { size: 44, color: "#1E3340", weight: 700 })
        nLabel.position.set(0, 1.4, -3.4)
        nLabel.userData.base = 1.5
        north.add(nLabel)
        ringLabels.push(nLabel)
        north.position.set(0, 0, -(R - 4))
        scene.add(north)

        // Flugplatz
        const S = AIRFIELD_SCALE
        const field = new THREE.Mesh(
            new THREE.CircleGeometry(1.0 * S, 48),
            new THREE.MeshStandardMaterial({ color: 0xd8e9d6, roughness: 1 })
        )
        field.rotation.x = -Math.PI / 2
        field.scale.set(1.25, 0.8, 1)
        field.rotation.z = -76 * D2R + Math.PI / 2
        field.position.y = 0.03
        field.receiveShadow = true
        scene.add(field)
        const rwy = (len: number, wid: number, hdg: number, color: number, y: number) => {
            const m = new THREE.Mesh(
                new THREE.BoxGeometry(wid, 0.04, len),
                new THREE.MeshStandardMaterial({ color, roughness: 0.9 })
            )
            m.rotation.y = -hdg * D2R
            m.position.y = y
            m.receiveShadow = true
            scene.add(m)
            return m
        }
        rwy(0.485 * S, 0.11 * S * 0.5, 5, 0x8fbf8c, 0.06)
        rwy(0.6 * S, 0.075 * S * 0.5, 76, 0x7d878f, 0.08)
        // Pistenmarkierung (Mittellinie) 08/26
        {
            const pts: any[] = []
            const hd = 76 * D2R
            const L = 0.6 * S * 0.42
            for (let i = -6; i < 6; i += 2) {
                const a = (i / 6) * L
                const b = ((i + 1) / 6) * L
                pts.push(new THREE.Vector3(Math.sin(hd) * a, 0.11, -Math.cos(hd) * a))
                pts.push(new THREE.Vector3(Math.sin(hd) * b, 0.11, -Math.cos(hd) * b))
            }
            const g = new THREE.BufferGeometry().setFromPoints(pts)
            scene.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff })))
        }
        const fieldLabel = textSprite("EDHN", { size: 36, color: "#1E3340", weight: 700, bg: "rgba(255,255,255,0.88)" })
        fieldLabel.position.set(0, 1.6, 0)
        fieldLabel.userData.base = 1.2
        scene.add(fieldLabel)
        ringLabels.push(fieldLabel)
        // Kamera & Steuerung
        let userMoved = false
        const onWheelCapture = (e: WheelEvent) => {
            if (!(e.ctrlKey || e.metaKey)) {
                e.stopImmediatePropagation()
                setWheelHint(true)
                window.clearTimeout(hintTimer)
                hintTimer = window.setTimeout(() => setWheelHint(false), 1400)
            }
        }
        let hintTimer = 0
        canvas.addEventListener("wheel", onWheelCapture, { capture: true })
        const controls = new OrbitControls(camera, canvas)
        controls.enableDamping = true
        controls.dampingFactor = 0.08
        controls.minDistance = 4
        controls.maxDistance = 150
        controls.maxPolarAngle = 1.42
        controls.minPolarAngle = 0.15
        controls.autoRotateSpeed = 0.35
        controls.zoomSpeed = 0.8
        controls.rotateSpeed = 0.6
        controls.panSpeed = 0.6
        controls.screenSpacePanning = false
        controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }
        canvas.style.touchAction = "pan-y"
        controls.target.set(0, 1.2, 0)
        const onStart = () => { userMoved = true }
        controls.addEventListener("start", onStart)
        const clampTarget = () => {
            const t = controls.target
            const d = Math.hypot(t.x, t.z)
            if (d > R) { t.x *= R / d; t.z *= R / d }
            t.y = Math.min(Math.max(t.y, 0), 8)
        }
        controls.addEventListener("change", clampTarget)

        const placeCamera = (aspect: number) => {
            const base = aspect >= 1.2 ? 92 : aspect >= 0.9 ? 108 : 126
            const pol = 50 * D2R
            const az = 18 * D2R
            camera.position.set(Math.sin(az) * Math.sin(pol) * base, Math.cos(pol) * base, Math.cos(az) * Math.sin(pol) * base)
            camera.lookAt(controls.target)
            controls.update()
        }

        // Flugzeuge
        const tracks = new Map<string, Track>()
        const hitTargets: any[] = []
        const hitGeo = new THREE.SphereGeometry(1.1, 10, 8)
        const hitMat = new THREE.MeshBasicMaterial({ visible: false })
        const shadowTex = (() => {
            const c = document.createElement("canvas")
            c.width = c.height = 64
            const ctx = c.getContext("2d") as CanvasRenderingContext2D
            const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
            g.addColorStop(0, "rgba(30,51,64,0.55)")
            g.addColorStop(1, "rgba(30,51,64,0)")
            ctx.fillStyle = g
            ctx.fillRect(0, 0, 64, 64)
            const t = new THREE.CanvasTexture(c)
            return t
        })()
        const shadowGeo = new THREE.PlaneGeometry(1, 1)

        const colorFor = (kind: string) => (kind === "glider" ? COLORS.glider : kind === "motor" ? COLORS.motor : COLORS.other)

        const createTrack = (a: Aircraft, now: number): Track => {
            const kind = kindOf(a.category)
            const color = colorFor(kind)
            const group = new THREE.Group()
            const model = kind === "glider" ? makeGlider(color) : kind === "motor" ? makeMotor(color) : makeOther(color)
            group.add(model)
            const hit = new THREE.Mesh(hitGeo, hitMat)
            hit.userData.id = a.id
            group.add(hit)
            hitTargets.push(hit)
            scene.add(group)
            const dropGeo = new THREE.BufferGeometry()
            dropGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3))
            const drop = new THREE.Line(dropGeo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35 }))
            drop.frustumCulled = false
            scene.add(drop)
            const shadow = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }))
            shadow.rotation.x = -Math.PI / 2
            shadow.position.y = 0.12
            scene.add(shadow)
            const tg = new THREE.BufferGeometry()
            tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3))
            tg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3))
            tg.setDrawRange(0, 0)
            const trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }))
            trail.frustumCulled = false
            scene.add(trail)
            const p = toXZ(a.lat, a.lon)
            return {
                id: a.id, data: a, kind, fixT: now, fx: p.x, fz: p.z, fAgl: a.aglM ?? 0,
                trackDeg: a.trackDeg ?? 0, speed: (a.speedKmh ?? 0) / 3600, climb: a.climbMs ?? 0, turnRate: a.turnRate ?? 0,
                errX: 0, errZ: 0, errH: 0, lastSeen: now, group, model, hit, drop, shadow, trail, trailPts: [], lastTrailT: 0,
                cur: { x: p.x, z: p.z, agl: a.aglM ?? 0, heading: (a.trackDeg ?? 0) * D2R, climb: a.climbMs ?? 0 },
            }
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
            scene.remove(tr.group, tr.drop, tr.shadow, tr.trail)
            disposeObj(tr.group)
            disposeObj(tr.drop)
            disposeObj(tr.shadow)
            disposeObj(tr.trail)
            const i = hitTargets.indexOf(tr.hit)
            if (i >= 0) hitTargets.splice(i, 1)
            tracks.delete(tr.id)
        }

        const ingest = (data: Traffic, reset: boolean) => {
            const now = performance.now()
            if (reset) Array.from(tracks.values()).forEach(removeTrack)
            const seen = new Set<string>()
            for (const a of data.aircraft || []) {
                if (typeof a.lat !== "number" || typeof a.lon !== "number") continue
                const p = toXZ(a.lat, a.lon)
                if (Math.hypot(p.x, p.z) > R + 2) continue
                const aglIn = a.aglM ?? Math.max(0, (a.altM ?? CENTER.elevM) - CENTER.elevM)
                if (aglIn > optsRef.current.maxAgl) continue
                seen.add(a.id)
                const age = Math.min(Math.max(a.ageS ?? 0, 0), 120) * 1000
                let tr = tracks.get(a.id)
                if (!tr) {
                    tr = createTrack(a, now)
                    tracks.set(a.id, tr)
                }
                // aktuelle Anzeige merken, neue Schätzung setzen, Differenz weich ausblenden
                const before = tr.cur
                tr.data = a
                tr.fixT = now - age
                tr.fx = p.x
                tr.fz = p.z
                tr.fAgl = a.aglM ?? Math.max(0, (a.altM ?? CENTER.elevM) - CENTER.elevM)
                tr.trackDeg = a.trackDeg ?? tr.trackDeg
                tr.speed = (a.speedKmh ?? 0) / 3600
                tr.climb = a.climbMs ?? 0
                tr.turnRate = Math.max(-30, Math.min(30, a.turnRate ?? 0))
                tr.lastSeen = now
                const np = predict(tr, now)
                const jump = Math.hypot(before.x - np.x, before.z - np.z)
                if (tr.trailPts.length > 0 && jump < 3) {
                    tr.errX = before.x - np.x
                    tr.errZ = before.z - np.z
                    tr.errH = before.agl - np.agl
                } else {
                    tr.errX = tr.errZ = tr.errH = 0
                }
                tr.data.ageS = a.ageS
                ;(tr as any).errT = now
            }
            for (const tr of Array.from(tracks.values())) {
                const dataAgl = tr.data.aglM ?? 0
                if (!seen.has(tr.id) && (now - tr.lastSeen > 150000 || dataAgl > optsRef.current.maxAgl - 300)) removeTrack(tr)
            }
        }

        // Hover / Tippen
        const raycaster = new THREE.Raycaster()
        const pointer = new THREE.Vector2()
        let hoverId: string | null = null
        let pinnedId: string | null = null
        let downX = 0, downY = 0
        const pick = (clientX: number, clientY: number) => {
            const r = canvas.getBoundingClientRect()
            pointer.x = ((clientX - r.left) / r.width) * 2 - 1
            pointer.y = -((clientY - r.top) / r.height) * 2 + 1
            raycaster.setFromCamera(pointer, camera)
            const hits = raycaster.intersectObjects(hitTargets.filter((h) => h.visible && h.parent && h.parent.visible), false)
            return hits.length ? (hits[0].object.userData.id as string) : null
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
            pinnedId = id && id !== pinnedId ? id : null
        }
        const onLeave = () => { hoverId = null }
        canvas.addEventListener("pointermove", onMove)
        canvas.addEventListener("pointerdown", onDown)
        canvas.addEventListener("pointerup", onUp)
        canvas.addEventListener("pointerleave", onLeave)

        // Größe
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
            if (!userMoved) placeCamera(w / h)
            setNarrow(w < 560)
            needsFrame = true
        }
        const ro = new ResizeObserver(resize)
        ro.observe(wrap)

        // Sichtbarkeit
        let visible = true
        let needsFrame = true
        const io = new IntersectionObserver((entries) => {
            visible = entries.some((en) => en.isIntersecting)
            if (visible) start()
        }, { rootMargin: "100px" })
        io.observe(wrap)

        const tmpV = new THREE.Vector3()
        const green = new THREE.Color("#2F7D4F")
        const blue = new THREE.Color("#1E78DC")
        const neutral = new THREE.Color("#9AA6AB")
        const cc = new THREE.Color()
        let raf = 0
        let running = false
        let last = performance.now()

        const updateTip = () => {
            const tip = tipRef.current
            if (!tip) return
            const id = pinnedId || hoverId
            const tr = id ? tracks.get(id) : undefined
            if (!tr || !tr.group.visible) {
                tip.style.opacity = "0"
                return
            }
            tmpV.copy(tr.group.position)
            tmpV.y += 0.9 * tr.group.scale.x
            tmpV.project(camera)
            if (tmpV.z > 1) {
                tip.style.opacity = "0"
                return
            }
            const x = (tmpV.x * 0.5 + 0.5) * width
            const y = (-tmpV.y * 0.5 + 0.5) * height
            const a = tr.data
            const title = a.reg || CATEGORY_LABEL[a.category] || "Luftfahrzeug"
            const sub = a.reg ? (a.model || CATEGORY_LABEL[a.category] || "") : ""
            const climb = tr.cur.climb
            const html =
                "<div style=\"font-weight:700;font-size:14px;color:#1E3340\">" + title + "</div>" +
                (sub ? "<div style=\"font-size:12px;color:#4D5D63;margin-top:1px\">" + sub + "</div>" : "") +
                "<div style=\"font-size:12px;color:#4D5D63;margin-top:6px;line-height:1.5\">" +
                Math.round(tr.cur.agl) + " m über Grund<br/>" +
                "<span style=\"color:" + (climb >= 0 ? "#2F7D4F" : "#1E78DC") + ";font-weight:600\">" +
                (climb >= 0 ? "+" : "−") + fmt1(Math.abs(climb)) + " m/s</span> " + (climb >= 0 ? "Steigen" : "Sinken") + "<br/>" +
                Math.round(tr.speed * 3600) + " km/h</div>"
            if (tip.dataset.html !== html) {
                tip.innerHTML = html
                tip.dataset.html = html
            }
            const tw = tip.offsetWidth
            const left = Math.min(Math.max(8, x - tw / 2), width - tw - 8)
            tip.style.transform = "translate(" + Math.round(left) + "px," + Math.round(y - tip.offsetHeight - 10) + "px)"
            tip.style.opacity = "1"
        }

        const frame = () => {
            raf = 0
            if (!running) return
            const now = performance.now()
            const dt = Math.min(0.1, (now - last) / 1000)
            last = now
            const o = optsRef.current
            controls.autoRotate = o.autoRotate && !o.isCanvas && !pinnedId
            controls.update(dt)
            const ex = o.heightExaggeration > 0 ? o.heightExaggeration : 1
            const camDist = camera.position.distanceTo(controls.target)
            const modelScale = Math.min(1.6, Math.max(0.14, camDist * 0.016))
            for (const sp of ringLabels) {
                const d = camera.position.distanceTo(sp.getWorldPosition(tmpV))
                const s = Math.min(4.5, Math.max(0.5, d * 0.024)) * (sp.userData.base || 1)
                sp.scale.set(s * (sp.userData.aspect || 1) * 0.6, s * 0.6, 1)
            }
            for (const tr of tracks.values()) {
                const p = predict(tr, now)
                const k = Math.exp(-(now - ((tr as any).errT || 0)) / 1500)
                const x = p.x + tr.errX * k
                const z = p.z + tr.errZ * k
                const agl = Math.max(0, p.agl + tr.errH * k)
                tr.cur = { x, z, agl, heading: p.heading, climb: tr.climb }
                const inside = Math.hypot(x, z) <= R
                tr.group.visible = inside
                tr.shadow.visible = inside
                tr.hit.visible = inside
                const y = (agl / 1000) * ex + 0.12
                tr.group.position.set(x, y, z)
                tr.group.scale.setScalar(modelScale)
                const roll = Math.max(-45, Math.min(45, tr.turnRate * 2.6)) * D2R
                const pitch = Math.max(-8, Math.min(8, tr.climb * 1.5)) * D2R
                tr.model.rotation.set(pitch, 0, -roll, "YXZ")
                tr.group.rotation.set(0, -p.heading, 0)
                if (tr.model.userData.prop) tr.model.userData.prop.rotation.z += dt * 40
                const pos = tr.drop.geometry.attributes.position.array as Float32Array
                pos[0] = x; pos[1] = y; pos[2] = z
                pos[3] = x; pos[4] = 0.08; pos[5] = z
                tr.drop.geometry.attributes.position.needsUpdate = true
                tr.drop.visible = inside && agl > 15
                const ss = 0.7 * modelScale + 0.15
                tr.shadow.position.set(x, 0.12, z)
                tr.shadow.scale.set(ss * 1.6, ss * 1.6, 1)
                ;(tr.shadow.material as any).opacity = Math.max(0.25, 1 - agl / 3000)
                // Spur
                const tSec = now / 1000
                if (inside && tSec - tr.lastTrailT >= 1) {
                    tr.lastTrailT = tSec
                    tr.trailPts.push({ t: tSec, x, z, agl, climb: tr.climb })
                }
                while (tr.trailPts.length && (tSec - tr.trailPts[0].t > TRAIL_SECONDS || tr.trailPts.length > TRAIL_MAX - 1)) tr.trailPts.shift()
                const tp = tr.trail.geometry.attributes.position.array as Float32Array
                const tc = tr.trail.geometry.attributes.color.array as Float32Array
                const n = tr.trailPts.length
                for (let i = 0; i < n; i++) {
                    const q = tr.trailPts[i]
                    tp[i * 3] = q.x
                    tp[i * 3 + 1] = (q.agl / 1000) * ex + 0.12
                    tp[i * 3 + 2] = q.z
                    const c = Math.max(-1, Math.min(1, q.climb / 2.5))
                    cc.copy(neutral).lerp(c >= 0 ? green : blue, Math.min(1, Math.abs(c) * 1.1 + 0.15))
                    const fade = 0.35 + 0.65 * (i / Math.max(1, n - 1))
                    cc.lerp(new THREE.Color(0xf6f5ef), 1 - fade)
                    tc[i * 3] = cc.r; tc[i * 3 + 1] = cc.g; tc[i * 3 + 2] = cc.b
                }
                tp[n * 3] = x; tp[n * 3 + 1] = y; tp[n * 3 + 2] = z
                tc[n * 3] = cc.r; tc[n * 3 + 1] = cc.g; tc[n * 3 + 2] = cc.b
                tr.trail.geometry.setDrawRange(0, n + 1)
                tr.trail.geometry.attributes.position.needsUpdate = true
                tr.trail.geometry.attributes.color.needsUpdate = true
            }
            renderer.render(scene, camera)
            updateTip()
            needsFrame = false
            if (visible && !document.hidden) raf = requestAnimationFrame(frame)
            else running = false
        }
        const start = () => {
            if (running) return
            running = true
            last = performance.now()
            raf = requestAnimationFrame(frame)
        }
        const onVis = () => { if (!document.hidden && visible) start() }
        document.addEventListener("visibilitychange", onVis)

        resize()
        start()

        engineRef.current = { ingest, start }

        return () => {
            running = false
            if (raf) cancelAnimationFrame(raf)
            window.clearTimeout(hintTimer)
            document.removeEventListener("visibilitychange", onVis)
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
            hitGeo.dispose()
            hitMat.dispose()
            shadowGeo.dispose()
            shadowTex.dispose()
            scene.traverse((c: any) => {
                if (c.geometry) c.geometry.dispose()
                if (c.material) {
                    const mats = Array.isArray(c.material) ? c.material : [c.material]
                    mats.forEach((m: any) => { if (m.map) m.map.dispose(); m.dispose() })
                }
            })
            renderer.dispose()
            renderer.forceContextLoss()
            if (canvas.parentNode) canvas.parentNode.removeChild(canvas)
            engineRef.current = null
        }
    }, [isStatic])

    // ---------- Daten ----------
    React.useEffect(() => {
        if (isStatic) return
        const url = resolveUrl(dataUrl)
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
            const air = (data.aircraft || []).filter(isAirborne)
            const aglOf = (a: Aircraft) => a.aglM ?? Math.max(0, (a.altM ?? CENTER.elevM) - CENTER.elevM)
            setCount(air.filter((a) => aglOf(a) <= lim).length)
            setHighCount(air.filter((a) => aglOf(a) > lim).length)
            const d = new Date(data.updated)
            setUpdated(isNaN(d.getTime()) ? "" : d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" }))
        }
        let lastAttempt = 0
        const tick = async () => {
            if (cancelled) return
            const nowMs = Date.now()
            if (!url) {
                apply(demoTraffic(nowMs / 1000), "demo")
            } else if (currentMode === "fallback" && nowMs - lastAttempt < 30000) {
                // Live-Quelle war nicht erreichbar: Demo weiterlaufen lassen, später erneut versuchen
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
        // kurz warten, bis die Szene steht
        timer = window.setTimeout(tick, 30)
        return () => {
            cancelled = true
            window.clearTimeout(timer)
            if (ctrl) ctrl.abort()
        }
    }, [dataUrl, pollSeconds, isStatic, maxAgl])

    const font = "Inter, system-ui, -apple-system, sans-serif"
    const display = "Archivo, Inter, system-ui, sans-serif"
    const isDemo = mode !== "live"
    const pill: React.CSSProperties = {
        background: "rgba(255,255,255,0.9)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        borderRadius: 14,
        boxShadow: "0 1px 2px rgba(30,51,64,0.08), 0 6px 18px rgba(30,51,64,0.08)",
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
            }}
        >
            <style>{"@keyframes edhnPulse{0%{box-shadow:0 0 0 0 rgba(47,125,79,.45)}70%{box-shadow:0 0 0 9px rgba(47,125,79,0)}100%{box-shadow:0 0 0 0 rgba(47,125,79,0)}}"}</style>
            <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />
            {!webgl && (
                <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center", fontSize: 15, color: COLORS.ink2 }}>
                    Dein Browser kann die 3D-Ansicht leider nicht darstellen.
                </div>
            )}
            <div
                ref={tipRef}
                style={{
                    ...pill,
                    position: "absolute",
                    left: 0,
                    top: 0,
                    padding: "10px 12px",
                    minWidth: 150,
                    pointerEvents: "none",
                    opacity: 0,
                    transition: "opacity .15s",
                    fontFamily: font,
                    zIndex: 3,
                }}
            />
            {/* oben links */}
            <div style={{ position: "absolute", left: narrow ? 12 : 18, top: narrow ? 12 : 18, display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start", zIndex: 2, maxWidth: "calc(100% - 24px)" }}>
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
                        <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 2 }}>
                            {updated ? "Aktualisiert " + updated + " Uhr" : "Wird geladen …"}
                        </div>
                    </div>
                </div>
                {isDemo && (
                    <div style={{ ...pill, padding: "8px 12px", display: "flex", flexDirection: "column", gap: 2, maxWidth: 300, background: "rgba(234,243,253,0.95)" }}>
                        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#1E78DC" }}>
                            Demo-Daten
                        </div>
                        {mode === "fallback" && (
                            <div style={{ fontSize: 12, color: COLORS.text, fontWeight: 600 }}>Live-Daten gerade nicht erreichbar</div>
                        )}
                        {showDemoHint && !narrow && (
                            <div style={{ fontSize: 12, color: COLORS.ink2, lineHeight: 1.4 }}>
                                Simulierte Flüge zur Vorschau, keine echten Flugzeuge.
                            </div>
                        )}
                    </div>
                )}
            </div>
            {wheelHint && (
                <div style={{ ...pill, position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", padding: "10px 14px", fontSize: 13, zIndex: 4, pointerEvents: "none" }}>
                    Zum Zoomen Strg (Mac: ⌘) gedrückt halten und scrollen
                </div>
            )}
            {/* unten links: Legende */}
            {!narrow && (
                <div style={{ ...pill, position: "absolute", left: 18, bottom: 18, padding: "10px 14px", display: "flex", gap: 14, alignItems: "center", fontSize: 12, color: COLORS.ink2, zIndex: 2 }}>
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
                        <span style={{ width: 26, height: 4, borderRadius: 4, background: "linear-gradient(90deg,#1E78DC,#9AA6AB,#2F7D4F)" }} />
                        Spur: Sinken / Steigen
                    </span>
                </div>
            )}
            {/* unten rechts: Quelle */}
            <div style={{ ...pill, position: "absolute", right: narrow ? 10 : 18, bottom: narrow ? 10 : 18, padding: "7px 11px", fontSize: 12, color: COLORS.ink2, zIndex: 2 }}>
                Daten:{" "}
                <a href="https://www.glidernet.org" target="_blank" rel="noopener noreferrer" style={{ color: "#1E78DC", textDecoration: "underline" }}>
                    Open Glider Network
                </a>{" "}
                (ODbL)
            </div>
        </div>
    )
}

addPropertyControls(LiveVerkehr3D, {
    dataUrl: {
        type: ControlType.String,
        title: "Daten-URL",
        defaultValue: DEFAULT_URL,
        placeholder: "https://…/traffic (leer = Demo)",
    },
    pollSeconds: {
        type: ControlType.Number,
        title: "Abfrage (s)",
        defaultValue: 10,
        min: 3,
        max: 120,
        step: 1,
        displayStepper: true,
    },
    heightExaggeration: {
        type: ControlType.Number,
        title: "Höhe ×",
        defaultValue: 3,
        min: 1,
        max: 10,
        step: 0.5,
    },
    autoRotate: {
        type: ControlType.Boolean,
        title: "Drehen",
        defaultValue: true,
    },
    showDemoHint: {
        type: ControlType.Boolean,
        title: "Demo-Hinweis",
        defaultValue: true,
    },
    maxAglM: {
        type: ControlType.Number,
        title: "Max. Höhe (m)",
        defaultValue: 3000,
        min: 500,
        max: 15000,
        step: 100,
        displayStepper: true,
    },
})
