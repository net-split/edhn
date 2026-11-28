// Screenshots der Tagesbilanz: node stats-shot.mjs [prefix]  (Server: PORT=5174 node serve.mjs)
import { createRequire } from "node:module"
const { chromium } = createRequire(import.meta.url)("playwright")
const [prefix = "shots/stats-"] = process.argv.slice(2)
const port = process.env.PORT || 5174
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 })
const logs = []
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(m.type() + ": " + m.text()) })
page.on("pageerror", (e) => logs.push("pageerror: " + e.message))
await page.goto(`http://localhost:${port}/stats.html`, { waitUntil: "load" })
await page.waitForTimeout(+(process.env.WARM || 4000))
const out = []
const shot = async (name, el) => { const f = `${prefix}${name}.png`; await (el || page).screenshot({ path: f, ...(el ? {} : { fullPage: true }) }); out.push(f) }
await shot("page")
for (const id of ["fixture", "missing", "demo", "live"]) {
    for (const w of ["1136", "360"]) await shot(`${id}-${w}`, page.locator(`[data-case=${id}] [data-w="${w}"]`))
}
// „Mehr“ aufklappen
for (const b of await page.locator('[data-case=fixture] button[aria-expanded]').all()) await b.click()
await page.waitForTimeout(400)
for (const w of ["1136", "360"]) await shot(`fixture-open-${w}`, page.locator(`[data-case=fixture] [data-w="${w}"]`))
// Überlauf prüfen: kein Element ragt aus seinem Band
const overflow = await page.evaluate(() => {
    const bad = []
    for (const band of document.querySelectorAll("[data-w]")) {
        const r = band.getBoundingClientRect()
        for (const el of band.querySelectorAll("[role=status] *")) {
            const e = el.getBoundingClientRect()
            if (e.width && (e.right > r.right + 0.5 || e.left < r.left - 0.5) && getComputedStyle(el).position !== "absolute") bad.push(band.closest("[data-case]").dataset.case + "/" + band.dataset.w + ": " + (el.textContent || "").slice(0, 40))
        }
    }
    return bad
})
const texts = await page.evaluate(() => [...document.querySelectorAll("[data-case] [data-w='360'] [role=status]")].map((s) => s.closest("[data-case]").dataset.case + ": " + s.textContent))
console.log(JSON.stringify({ out, overflow, texts, logs: logs.slice(-10) }, null, 1))
await browser.close()
