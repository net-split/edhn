// Spielplatz für „Jetzt in der Luft“ mit Tagesbilanz: node build-stats.mjs [--watch] [--keep-fixture]
// Schiebt die Zeiten in public/stats-fixture.json auf „jetzt“, damit die 24-h-Prüfung der Komponente greift.
import * as esbuild from "esbuild"
import { fileURLToPath } from "node:url"
import fs from "node:fs"
import path from "node:path"
const here = path.dirname(fileURLToPath(import.meta.url))
const rewrite = {
    name: "framer-imports",
    setup(b) {
        b.onResolve({ filter: /^https:\/\/esm\.sh\// }, (a) => {
            const m = a.path.replace(/^https:\/\/esm\.sh\//, "").replace(/^([^@/]+)@[^/]+/, "$1")
            return b.resolve(m, { resolveDir: here, kind: a.kind })
        })
        b.onResolve({ filter: /^framer$/ }, () => ({ path: path.join(here, "src/framer-stub.tsx") }))
    },
}
if (!process.argv.includes("--keep-fixture")) {
    const f = path.join(here, "public/stats-fixture.json")
    const j = JSON.parse(fs.readFileSync(f, "utf8"))
    const now = Math.floor(Date.now() / 1000)
    const d = now - 60 - j.updated
    const sh = (o) => { for (const k of ["t", "lastSeen"]) if (o && typeof o[k] === "number") o[k] += d }
    j.updated += d
    j.events.forEach(sh); j.club.forEach(sh); sh(j.records.maxAgl); sh(j.records.longestFlight)
    j.day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(j.updated * 1000))
    fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n")
}
const watch = process.argv.includes("--watch")
const ctx = await esbuild.context({
    entryPoints: [path.join(here, "src/stats-main.tsx")],
    bundle: true, format: "esm", outfile: path.join(here, "dist/stats.js"),
    jsx: "automatic", sourcemap: true, target: "es2020", logLevel: "info",
    plugins: [rewrite], nodePaths: [path.join(here, "node_modules")],
})
await ctx.rebuild()
if (watch) await ctx.watch(); else await ctx.dispose()
