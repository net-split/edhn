// Minimaler Ersatz für das Framer-Modul im lokalen Spielplatz
export const ControlType: any = new Proxy({}, { get: (_t, k) => String(k) })
export function addPropertyControls(_c: any, _p: any) {}
export const RenderTarget = {
    canvas: "CANVAS",
    preview: "PREVIEW",
    thumbnail: "THUMBNAIL",
    export: "EXPORT",
    current: () => (new URLSearchParams(location.search).get("target") || "PREVIEW"),
}
