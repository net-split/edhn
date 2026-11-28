// Screenshot der veröffentlichten Seite (über den Proxy der Umgebung)
import { createRequire } from "node:module"
const { chromium } = createRequire(import.meta.url)("playwright")
const [url, out = "shots/live.png", w = "1440", h = "900", wait = "15000", sel = ""] = process.argv.slice(2)
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined
const browser = await chromium.launch({ proxy, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })
const page = await browser.newPage({ viewport: { width: +w, height: +h }, ignoreHTTPSErrors: true })
const logs = []
page.on("console", (m) => { if (m.type() === "error" || (m.type() === "warning" && !/GPU stall|GL Driver/.test(m.text()))) logs.push(m.type() + ": " + m.text().slice(0, 200)) })
page.on("pageerror", (e) => logs.push("pageerror: " + e.message.slice(0, 300)))
const failed = []
page.on("requestfailed", (r) => failed.push(r.url().slice(0, 120) + " " + (r.failure()?.errorText || "")))
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 })
if (sel) { await page.waitForSelector(sel, { timeout: 30000 }).catch(() => {}); await page.locator(sel).first().scrollIntoViewIfNeeded().catch(() => {}) }
await page.waitForTimeout(+wait)
await page.screenshot({ path: out })
const info = await page.evaluate(() => ({ canvases: document.querySelectorAll("canvas").length, text: (document.querySelector('[aria-label*="3D-Ansicht"]')?.parentElement?.parentElement?.innerText || "").slice(0, 400) }))
console.log(JSON.stringify({ out, info, logs: logs.slice(-12), failed: failed.slice(-8) }, null, 1))
await browser.close()
