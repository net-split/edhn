// Mehrere Ansichten in einem Lauf: node shots.mjs "<query>" prefix
import { createRequire } from "node:module"
const { chromium } = createRequire(import.meta.url)("playwright")
const [q = "", prefix = "shots/v", w = "1200", h = "640"] = process.argv.slice(2)
const views = JSON.parse(process.env.VIEWS || "[]")
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })
const page = await browser.newPage({ viewport: { width: +w, height: +h } })
const logs = []
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning" && !/GPU stall|GL Driver/.test(m.text())) logs.push(m.type() + ": " + m.text()) })
page.on("pageerror", (e) => logs.push("pageerror: " + e.message))
await page.goto("http://localhost:5173/?" + q, { waitUntil: "load" })
await page.waitForFunction(() => window.__edhn, null, { timeout: 30000 })
await page.waitForTimeout(+(process.env.WARM || 6000))
const out = []
for (let i = 0; i < views.length; i++) {
    const v = views[i]
    if (v.view) await page.evaluate((a) => window.__edhn.view(...a), v.view)
    if (v.follow) await page.evaluate(() => { const s = window.__edhn; s.followAircraft && s.followAircraft(window.__edhnFirst || "demo-g1") })
    if (v.js) await page.evaluate(v.js)
    await page.waitForTimeout(v.wait || 2500)
    const f = `${prefix}${i}.png`
    await page.screenshot({ path: f })
    out.push(f)
}
const stats = await page.evaluate(() => window.__edhn.stats())
console.log(JSON.stringify({ out, stats, logs: logs.slice(-10) }))
await browser.close()
