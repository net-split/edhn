// Lokaler Server: statische Dateien + Proxy auf den Live-Worker (gleiche Origin, kein CORS nötig)
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
const here = path.dirname(fileURLToPath(import.meta.url))
const PORT = +(process.env.PORT || 5173)
const UPSTREAM = process.env.UPSTREAM || "https://edhn-live.mail-272.workers.dev"
const types = { ".html": "text/html", ".js": "text/javascript", ".map": "application/json", ".json": "application/json", ".jpg": "image/jpeg", ".webp": "image/webp", ".png": "image/png", ".ktx2": "image/ktx2" }
const roots = [path.join(here, "public"), path.join(here, "dist"), path.join(here, "..", "assets")]
http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x")
    if (u.pathname === "/traffic" || u.pathname === "/stats" || u.pathname.startsWith("/history")) {
        try {
            const r = await fetch(UPSTREAM + u.pathname + u.search, { headers: { Origin: "https://edhn.framer.website" } })
            res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/json" })
            res.end(Buffer.from(await r.arrayBuffer()))
        } catch (e) { res.writeHead(502); res.end(String(e)) }
        return
    }
    const rel = u.pathname === "/" ? "/index.html" : decodeURIComponent(u.pathname)
    for (const r of roots) {
        const f = path.join(r, rel)
        if (f.startsWith(r) && fs.existsSync(f) && fs.statSync(f).isFile()) {
            res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" })
            fs.createReadStream(f).pipe(res)
            return
        }
    }
    res.writeHead(404); res.end("not found")
}).listen(PORT, () => console.log("http://localhost:" + PORT))
