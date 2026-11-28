import * as React from "react"
import { createRoot } from "react-dom/client"
import LiveVerkehr3D from "../../framer-components/LiveVerkehr3D"

const q = new URLSearchParams(location.search)
const props: any = {
    dataUrl: q.has("demo") ? "" : q.get("url") || "/traffic",
    pollSeconds: 10,
    heightExaggeration: 3,
    autoRotate: !q.has("still"),
    showDemoHint: true,
    maxAglM: 3000,
    quality: q.get("quality") || "auto",
    clouds: !q.has("noclouds"),
    imageryBase: q.has("noimg") ? "" : "/imagery/",
    showLabels: q.get("labels") || "all",
    clubHighlight: !q.has("noclub"),
}
const w = q.get("w") || "100vw"
const h = q.get("h") || "100vh"
createRoot(document.getElementById("root")!).render(
    <div style={{ width: w, height: h }}>
        <LiveVerkehr3D {...props} style={{ width: "100%", height: "100%" }} />
    </div>
)
