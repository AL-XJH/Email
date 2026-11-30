// 入口空状态（无邮箱前台权限 / 暂无邮箱）表面回归：
// 面板统一为虚线软底 + 64px 图标块 + 品牌色图标 + 入场动画，且窄屏不溢出、深色不发亮。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const perms = ["mail.access", "mail.messages.read", "mail.send", "mail.organize"]

function user(permissions) {
  return {
    id: "u",
    role: "user",
    email: "u@example.test",
    displayName: "U",
    permissions,
    permissionGroupIds: [],
    permissionGroups: [],
    disabled: false,
    protected: false,
    twoFactorEnabled: false,
    mailboxCount: 1,
    mailboxQuotaBonus: 0,
    mailboxesCreatedTotal: 1,
    createdAt: "2026-01-01T00:00:00Z",
    limits: {},
  }
}

async function open(browser, { width = 1280, dark = false, permissions = perms, mailboxes = [] }) {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: dark ? "dark" : "light",
  })
  await ctx.addInitScript((theme) => {
    localStorage.setItem("lanqin:theme", theme)
    localStorage.setItem("lanqin:selected-mailbox", "mbx1")
  }, dark ? "dark" : "light")
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
    if (p === "/api/me") return json({ user: user(permissions), preferences: { showRemoteImages: true } })
    if (p === "/api/public/settings")
      return json({ siteTitle: "回归", externalImapEnabled: false, turnstileEnabled: false })
    if (p === "/api/mail/mailboxes")
      return json({
        items: mailboxes.map((id) => ({ id, address: "u@example.test", displayName: "U", isPrimary: true })),
      })
    if (p === "/api/mail/folders")
      return json({ items: [{ id: "f_inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 }] })
    if (p === "/api/mail/labels") return json({ items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue", "/api/mail/starred"].includes(p))
      return json({ items: [], total: 0, page: 1, pageSize: 30 })
    if (p === "/api/me/stats") return json({ unread: 0, total: 0, starredMessages: 0 })
    if (p === "/api/mail/messages") return json({ items: [], total: 0, page: 1, pageSize: 30 })
    return json({ items: [] })
  })
  const page = await ctx.newPage()
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto(`${base}/`, { waitUntil: "networkidle" })
  return { ctx, page, errors }
}

function parseColor(value) {
  const m = value.match(/rgba?\(([^)]+)\)/)
  if (m) {
    const parts = m[1].split(/[ ,/]+/).filter(Boolean).map(Number)
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 }
  }
  const s = value.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/)
  if (s) return { r: +s[1] * 255, g: +s[2] * 255, b: +s[3] * 255, a: s[4] ? +s[4] : 1 }
  const ok = value.match(/oklab\(\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*(?:\/\s*([\d.]+))?\)/)
  if (ok) return { oklab: true, L: +ok[1], oa: +ok[2], ob: +ok[3], a: ok[4] ? +ok[4] : 1 }
  return null
}

function isBrandBlue(parsed) {
  if (!parsed) return false
  if (parsed.oklab) return parsed.ob < -0.04
  return parsed.b > parsed.r + 12
}


async function panelMetrics(page, text) {
  const title = page.getByText(text, { exact: true }).first()
  await title.waitFor({ timeout: 10000 })
  return page.evaluate((label) => {
    const el = [...document.querySelectorAll("div")].find((d) => d.textContent === label)
    const card = el.parentElement
    const iconBlock = card.querySelector("div")
    const cs = getComputedStyle(card)
    const iconCs = getComputedStyle(iconBlock)
    const svg = iconBlock.querySelector("svg")
    const rect = iconBlock.getBoundingClientRect()
    return {
      borderStyle: cs.borderTopStyle,
      borderWidth: cs.borderTopWidth,
      background: cs.backgroundColor,
      animation: cs.animationName,
      iconWidth: Math.round(rect.width),
      iconHeight: Math.round(rect.height),
      iconBorderStyle: iconCs.borderTopStyle,
      iconBackground: iconCs.backgroundColor,
      iconColor: svg ? getComputedStyle(svg).color : "",
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  }, text)
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  async function run(name, fn) {
    try {
      await fn()
      results.push({ name, pass: true })
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
    }
    console.log(JSON.stringify(results.at(-1)))
  }

  await run("no-permission panel: dashed soft surface + 64px brand icon", async () => {
    const { ctx, page, errors } = await open(browser, { permissions: ["mail.messages.read"] })
    const m = await panelMetrics(page, "无邮箱前台权限")
    assert.equal(m.borderStyle, "dashed")
    assert.equal(m.borderWidth, "1px")
    const bg = parseColor(m.background)
    assert.ok(bg && bg.a > 0 && bg.a < 0.6, `panel bg alpha ${m.background}`)
    assert.equal(m.iconWidth, 64)
    assert.equal(m.iconHeight, 64)
    assert.equal(m.iconBorderStyle, "solid")
    const icon = parseColor(m.iconColor)
    assert.ok(isBrandBlue(icon), `icon should be brand blue, got ${m.iconColor}`)
    assert.match(m.animation, /mail-empty-in/)
    assert.equal(m.overflowX, 0)
    assert.equal(errors.length, 0, errors.join("; "))
    await page.screenshot({ path: "/tmp/lanqin-access-empty-light.png" })
    await ctx.close()
  })

  await run("no-mailbox panel uses same surface", async () => {
    const { ctx, page } = await open(browser, { mailboxes: [] })
    const m = await panelMetrics(page, "还没有可用邮箱")
    assert.equal(m.borderStyle, "dashed")
    assert.equal(m.iconWidth, 64)
    assert.equal(m.overflowX, 0)
    await page.screenshot({ path: "/tmp/lanqin-access-empty-nomb.png" })
    await ctx.close()
  })

  await run("390 mobile no overflow", async () => {
    const { ctx, page } = await open(browser, { width: 390, permissions: [] })
    await page.getByText("无邮箱前台权限", { exact: true }).waitFor({ timeout: 10000 })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    assert.equal(overflow, 0)
    await ctx.close()
  })

  await run("dark mode panel not glowing", async () => {
    const { ctx, page, errors } = await open(browser, { dark: true, permissions: [] })
    const m = await panelMetrics(page, "无邮箱前台权限")
    const bg = parseColor(m.background)
    const iconBg = parseColor(m.iconBackground)
    assert.ok(bg && bg.a < 0.6, `dark panel bg ${m.background}`)
    assert.ok(iconBg && iconBg.a < 1, `dark icon block ${m.iconBackground}`)
    assert.equal(m.overflowX, 0)
    assert.equal(errors.length, 0, errors.join("; "))
    await page.screenshot({ path: "/tmp/lanqin-access-empty-dark.png" })
    await ctx.close()
  })

  await browser.close()
  const failed = results.filter((r) => !r.pass)
  console.log(`\nRESULT ${results.length - failed.length}/${results.length}`)
  if (failed.length) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
