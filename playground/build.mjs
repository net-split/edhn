import * as esbuild from "esbuild"
import { fileURLToPath } from "node:url"
import path from "node:path"
const here = path.dirname(fileURLToPath(import.meta.url))
const rewrite = {
    name: "framer-imports",
    setup(b) {
        // esm.sh-URLs auf lokale Pakete umbiegen
        b.onResolve({ filter: /^https:\/\/esm\.sh\// }, (a) => {
            const m = a.path.replace(/^https:\/\/esm\.sh\//, "").replace(/^([^@/]+)@[^/]+/, "$1")
            return b.resolve(m, { resolveDir: here, kind: a.kind })
        })
        b.onResolve({ filter: /^framer$/ }, () => ({ path: path.join(here, "src/framer-stub.tsx") }))
    },
}
const watch = process.argv.includes("--watch")
const ctx = await esbuild.context({
    entryPoints: [path.join(here, "src/main.tsx")],
    bundle: true, format: "esm", outfile: path.join(here, "dist/app.js"),
    jsx: "automatic", sourcemap: true, target: "es2020", logLevel: "info",
    plugins: [rewrite], nodePaths: [path.join(here, "node_modules")],
})
await ctx.rebuild()
if (watch) await ctx.watch(); else await ctx.dispose()
