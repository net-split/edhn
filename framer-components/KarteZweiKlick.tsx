import * as React from "react"
import { addPropertyControls, ControlType } from "framer"

// Zwei-Klick-Einbindung einer externen Karte (z. B. glidertracker.org).
// Vor dem Klick wird nichts von der externen Seite geladen.

/**
 * @framerSupportedLayoutWidth fixed
 * @framerSupportedLayoutHeight fixed
 */
export default function KarteZweiKlick(props: {
    src: string
    title: string
    buttonLabel: string
    notice: string
    privacyHref: string
    style?: React.CSSProperties
}) {
    const {
        src = "https://glidertracker.org/#lat=54.0787&lon=9.9405&z=10",
        title = "Live-Karte von glidertracker.org",
        buttonLabel = "Karte laden",
        notice = "Wenn du die Karte lädst, überträgt dein Browser Daten wie deine IP-Adresse an glidertracker.org.",
        privacyHref = "/datenschutz",
        style,
    } = props
    const [loaded, setLoaded] = React.useState(false)
    let host = "der externen Seite"
    try {
        host = new URL(src).hostname
    } catch (e) {}

    return (
        <div
            style={{
                position: "relative",
                width: "100%",
                height: "100%",
                overflow: "hidden",
                fontFamily: "Inter, system-ui, sans-serif",
                background: "#F6F5EF",
                ...style,
            }}
        >
            {loaded ? (
                <iframe
                    src={src}
                    title={title}
                    style={{ border: 0, width: "100%", height: "100%", display: "block" }}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    allow="fullscreen"
                />
            ) : (
                <div
                    style={{
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: 20,
                        backgroundColor: "#F6F5EF",
                        backgroundImage:
                            "radial-gradient(circle at 50% 50%, rgba(30,120,220,0.10) 0, rgba(30,120,220,0) 42%)," +
                            "linear-gradient(rgba(30,51,64,0.06) 1px, transparent 1px)," +
                            "linear-gradient(90deg, rgba(30,51,64,0.06) 1px, transparent 1px)",
                        backgroundSize: "100% 100%, 44px 44px, 44px 44px",
                    }}
                >
                    <div
                        style={{
                            background: "#FFFFFF",
                            borderRadius: 16,
                            padding: "28px 26px",
                            maxWidth: 440,
                            width: "100%",
                            textAlign: "center",
                            boxShadow: "0 1px 2px rgba(30,51,64,0.08), 0 10px 30px rgba(30,51,64,0.10)",
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            gap: 12,
                        }}
                    >
                        <div
                            aria-hidden="true"
                            style={{ width: 48, height: 48, borderRadius: 12, background: "#EAF3FD", display: "flex", alignItems: "center", justifyContent: "center" }}
                        >
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#1E78DC" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z" />
                                <path d="M15 5.764v15" />
                                <path d="M9 3.236v15" />
                            </svg>
                        </div>
                        <div style={{ fontFamily: "Archivo, Inter, sans-serif", fontWeight: 700, fontSize: 21, color: "#1E3340", lineHeight: 1.25 }}>{title}</div>
                        <div style={{ fontSize: 14, lineHeight: 1.5, color: "#4D5D63" }}>
                            {notice}{" "}
                            {privacyHref ? (
                                <a href={privacyHref} style={{ color: "#1E78DC", textDecoration: "underline" }}>
                                    Mehr in der Datenschutzerklärung
                                </a>
                            ) : null}
                        </div>
                        <button
                            type="button"
                            onClick={() => setLoaded(true)}
                            style={{
                                marginTop: 6,
                                appearance: "none",
                                border: 0,
                                cursor: "pointer",
                                background: "#1E78DC",
                                color: "#FFFFFF",
                                fontFamily: "Inter, system-ui, sans-serif",
                                fontWeight: 600,
                                fontSize: 15,
                                letterSpacing: "-0.02em",
                                padding: "15px 22px",
                                borderRadius: 10,
                            }}
                        >
                            {buttonLabel}
                        </button>
                        <div style={{ fontSize: 12, color: "#6B7A80" }}>Externer Inhalt von {host}</div>
                    </div>
                </div>
            )}
        </div>
    )
}

addPropertyControls(KarteZweiKlick, {
    src: { type: ControlType.String, title: "Karten-URL", defaultValue: "https://glidertracker.org/#lat=54.0787&lon=9.9405&z=10" },
    title: { type: ControlType.String, title: "Titel", defaultValue: "Live-Karte von glidertracker.org" },
    buttonLabel: { type: ControlType.String, title: "Button", defaultValue: "Karte laden" },
    notice: {
        type: ControlType.String,
        title: "Hinweis",
        displayTextArea: true,
        defaultValue: "Wenn du die Karte lädst, überträgt dein Browser Daten wie deine IP-Adresse an glidertracker.org.",
    },
    privacyHref: { type: ControlType.String, title: "Datenschutz-Link", defaultValue: "/datenschutz" },
})
