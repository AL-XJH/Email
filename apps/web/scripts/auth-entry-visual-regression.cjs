// 入口/认证表面回归：登录/注册卡白底、404 品牌图标、认证骨架宽度与移动端布局。
// 不覆盖「请求超时 → AuthError」：那要等 15s 超时 + 1 次重试，放在人工截图里验证。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"

function rgb(value) {
  const m = value.match(/(\d+(?:\.\d+)?)/g)
  if (!m) return [0, 0, 0]
  return m.slice(0, 3).map(Number)
}

function luminance(value) {
  const [r, g, b] = rgb(value)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []

  async function fixture(width, theme = "light", meMode = "anon") {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } })
    await ctx.addInitScript((value) => {
      try {
        localStorage.setItem("lanqin:theme", value)
      } catch (error) {
        /* ignore */
      }
    }, theme)
    await ctx.route("**/api/**", async (route) => {
      const p = new URL(route.request().url()).pathname
      const json = (status, body) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
      if (p === "/api/events") return route.abort()
      if (p === "/api/public/settings")
        return json(200, {
          siteTitle: "LanQin 邮箱",
          turnstileEnabled: false,
          linuxDoSSOEnabled: true,
          openRegistration: true,
        })
      if (p === "/api/me" || p === "/api/auth/session") {
        if (meMode === "hang") return new Promise(() => {})
        return json(401, { error: "unauthorized" })
      }
      return json(200, {})
    })
    const page = await ctx.newPage()
    const errors = []
    page.on("pageerror", (error) => errors.push(error.message))
    return { ctx, page, errors }
  }

  const run = async (name, fn) => {
    try {
      await fn()
      results.push({ name, pass: true })
    } catch (error) {
      results.push({ name, pass: false, error: error.message })
    }
    console.log(JSON.stringify(results.at(-1)))
  }

  // 1) 登录卡：白底 + 无横向溢出
  {
    const f = await fixture(1440)
    await run("login-card-white", async () => {
      await f.page.goto(base + "/login", { waitUntil: "networkidle", timeout: 30000 })
      const card = f.page.locator(".auth-card")
      await card.waitFor()
      assert.equal(
        await card.evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgb(255, 255, 255)"
      )
      assert.equal(
        await f.page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
        ),
        true
      )
      assert.deepEqual(f.errors, [])
    })
    await f.ctx.close()
  }

  // 2) 登录卡深色：卡面比页面亮，不发光
  {
    const f = await fixture(1440, "dark")
    await run("login-card-dark-lift", async () => {
      await f.page.goto(base + "/login", { waitUntil: "networkidle", timeout: 30000 })
      const card = f.page.locator(".auth-card")
      await card.waitFor()
      const cardBg = await card.evaluate((el) => getComputedStyle(el).backgroundColor)
      const pageBg = await f.page.evaluate(() => getComputedStyle(document.body).backgroundColor)
      assert.ok(luminance(cardBg) > luminance(pageBg), `${cardBg} vs ${pageBg}`)
      assert.ok(luminance(cardBg) < 60, `card too bright: ${cardBg}`)
    })
    await f.ctx.close()
  }

  // 3) 注册卡与登录卡同表面
  {
    const f = await fixture(1440)
    await run("register-card-white", async () => {
      await f.page.goto(base + "/register", { waitUntil: "networkidle", timeout: 30000 })
      const card = f.page.locator(".auth-card")
      await card.waitFor()
      assert.equal(
        await card.evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgb(255, 255, 255)"
      )
      assert.deepEqual(f.errors, [])
    })
    await f.ctx.close()
  }

  // 4) 404：发丝边图标块 + 品牌色图标；移动端无溢出
  {
    const f = await fixture(1440)
    await run("not-found-brand-tile", async () => {
      await f.page.goto(base + "/missing-page", { waitUntil: "networkidle", timeout: 30000 })
      await f.page.locator("h1").waitFor()
      const tile = f.page.locator("h1").locator("xpath=..").locator("div.size-16")
      const border = await tile.evaluate((el) => getComputedStyle(el).borderTopWidth)
      assert.equal(border, "1px")
      const icon = await tile.locator("svg").evaluate((el) => getComputedStyle(el).color)
      const oklab = icon.match(/oklab\(([^)]+)\)/)
      if (oklab) {
        const parts = oklab[1].split("/")[0].trim().split(/\s+/).map(Number)
        assert.ok(parts[2] < -0.1, `icon not brand-ish: ${icon}`)
      } else {
        const [r, , b] = rgb(icon)
        assert.ok(b > r + 20, `icon not brand-ish: ${icon}`)
      }
    })
    await f.ctx.close()
  }
  {
    const f = await fixture(390)
    await run("entry-mobile-no-overflow", async () => {
      for (const path of ["/login", "/register", "/missing-page"]) {
        await f.page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 })
        const overflow = await f.page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        )
        assert.equal(overflow, false, `${path} overflows`)
      }
    })
    await f.ctx.close()
  }

  // 5) 认证骨架：桌面侧栏 255px 且用 shimmer；移动端侧栏收起
  {
    const f = await fixture(1440, "light", "hang")
    await run("auth-loading-sidebar-255", async () => {
      await f.page.goto(base + "/", { waitUntil: "domcontentloaded", timeout: 30000 })
      await f.page.waitForTimeout(500)
      const sidebar = f.page.locator("div.bg-sidebar").first()
      await sidebar.waitFor()
      assert.equal(
        await sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width)),
        255
      )
      const shimmer = await f.page
        .locator(".skeleton-shimmer")
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundImage)
      assert.ok(shimmer.includes("linear-gradient"), shimmer)
    })
    await f.ctx.close()
  }
  {
    const f = await fixture(390, "light", "hang")
    await run("auth-loading-mobile-drawerless", async () => {
      await f.page.goto(base + "/", { waitUntil: "domcontentloaded", timeout: 30000 })
      await f.page.waitForTimeout(500)
      const sidebar = f.page.locator("div.bg-sidebar").first()
      assert.equal(await sidebar.evaluate((el) => getComputedStyle(el).display), "none")
      const overflow = await f.page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
      )
      assert.equal(overflow, false)
    })
    await f.ctx.close()
  }

  await browser.close()
  const failed = results.filter((item) => !item.pass)
  console.log(`${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
