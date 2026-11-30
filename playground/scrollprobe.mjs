import { createRequire } from "node:module"
const { chromium } = createRequire(import.meta.url)("playwright")
const [w, h] = process.argv.slice(2).map(Number)
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined
const browser = await chromium.launch({ proxy, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
const page = await browser.newPage({ viewport: { width: w, height: h } })
await page.goto("https://warm-mind-856332.framer.app/live", { waitUntil: "domcontentloaded" })
for (const t of [300, 1500, 4000, 9000]) {
  await page.waitForTimeout(t === 300 ? 300 : t - 300)
  const r = await page.evaluate(() => {
    const c = document.querySelector("canvas")
    const wrap = c ? c.parentElement.parentElement : null
    const nav = [...document.querySelectorAll("nav, header")].map((n) => ({ tag: n.tagName, pos: getComputedStyle(n).position, top: Math.round(n.getBoundingClientRect().top), h: Math.round(n.getBoundingClientRect().height) }))
    return { scrollY: window.scrollY, wrapTop: wrap ? Math.round(wrap.getBoundingClientRect().top) : null, active: document.activeElement?.tagName + "." + (document.activeElement?.getAttribute("aria-label") || ""), nav: nav.slice(0, 3) }
  })
  console.log(t, JSON.stringify(r))
}
await browser.close()
