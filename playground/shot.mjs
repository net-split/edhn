// Screenshot mit WebGL (SwiftShader). Aufruf: node shot.mjs "<query>" out.png [w h waitMs scale]
import { createRequire } from "node:module"
const { chromium } = createRequire(import.meta.url)("playwright")
const [q = "", out = "shots/shot.png", w = "1200", h = "640", wait = "6000", scale = "1"] = process.argv.slice(2)
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +scale })
const logs = []
page.on("console", (m) => logs.push(m.type() + ": " + m.text()))
page.on("pageerror", (e) => logs.push("pageerror: " + e.message))
await page.goto("http://localhost:5173/?" + q, { waitUntil: "load" })
await page.waitForTimeout(+wait)
await page.screenshot({ path: out })
const stats = await page.evaluate(() => window.__edhn?.stats?.() ?? null).catch(() => null)
console.log(JSON.stringify({ out, stats, logs: logs.slice(-15) }, null, 1))
await browser.close()
