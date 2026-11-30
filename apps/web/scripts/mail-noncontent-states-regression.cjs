// 本轮探针：邮件列表 / 详情的非内容态（骨架、空状态、错误态）
// 1) 列表骨架行与真实邮件行同节奏（6 行、发丝线 0.6、桌面高度差 ≤12px、无 100% 实线）
// 2) 列表空状态图标升级为 56px 发丝边品牌色瓦片（不再 40px 灰圆）
// 3) 列表错误态复用同一空状态面板 + role=alert + 重试
// 4) 详情加载骨架有元信息软底占位、不再用 100% Separator
// 5) 详情错误态同套面板；390 宽无横向溢出；深色不发光
// 用法：BASE_URL=http://127.0.0.1:18099 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node verify-noncontent-states.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_states"
const permissions = ["mail.read", "mail.send", "mail.organize"]
const delay = (ms) => new Promise((r) => setTimeout(r, ms))

function msg(over) {
  return Object.assign(
    {
      id: "m1",
      subject: "beta invoice",
      snippet: "beta invoice snippet",
      size: 1024,
      from: "Sender <sender@example.test>",
      to: ["a@example.test"],
      cc: [],
      receivedAt: "2026-01-02T00:00:00Z",
      isStarred: false,
      isRead: true,
      flags: { seen: true, flagged: false },
      hasAttachments: false,
      folder: "Inbox",
      labels: [],
      bodyHtml: "<p>hi</p>",
      bodyText: "hi",
      attachments: [],
    },
    over
  )
}

const toRgba = (page, cssColor) =>
  page.evaluate((color) => {
    const c = document.createElement("canvas")
    c.width = c.height = 1
    const ctx = c.getContext("2d")
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const d = ctx.getImageData(0, 0, 1, 1).data
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }
  }, cssColor)

async function makeContext(browser, opts) {
  const {
    width = 1280,
    height = 860,
    colorScheme = "light",
    messagesStatus = 200,
    messagesDelay = 0,
    detailStatus = 200,
    detailDelay = 0,
  } = opts || {}
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme })
  await ctx.addInitScript((dark) => {
    try {
      localStorage.setItem("lanqin:theme", dark ? "dark" : "light")
      localStorage.setItem("lanqin:selected-mailbox", "mbx_states")
    } catch {}
  }, colorScheme === "dark")
  const errors = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const u = new URL(req.url())
    const p = u.pathname
    const json = (s, b) =>
      route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(b) })
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me")
      return json(200, {
        user: {
          id: "u",
          role: "admin",
          email: "admin@example.test",
          displayName: "A",
          permissions,
          permissionGroupIds: [],
          permissionGroups: [],
          disabled: false,
          protected: true,
          twoFactorEnabled: false,
          mailboxCount: 1,
          mailboxQuotaBonus: 0,
          mailboxesCreatedTotal: 1,
          createdAt: "2026-01-01T00:00:00Z",
          limits: {},
        },
        preferences: { showRemoteImages: true },
        avatarUrl: "",
      })
    if (p === "/api/public/settings") return json(200, { siteTitle: "回归" })
    if (p === "/api/mail/mailboxes")
      return json(200, {
        items: [
          {
            id: MB,
            address: "a@example.test",
            displayName: "A",
            isPrimary: true,
            quotaBytes: 0,
            usedBytes: 0,
          },
        ],
      })
    if (p === "/api/mail/folders")
      return json(200, {
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/external-accounts") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends" || p === "/api/mail/send-queue") return json(200, [])
    if (p === "/api/me/stats" || p === "/api/me/stats/summary")
      return json(200, { unread: 0, total: 1, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/starred") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
    if (p === "/api/mail/messages") {
      if (messagesDelay) await delay(messagesDelay)
      if (messagesStatus !== 200) return json(messagesStatus, { error: "list failed" })
      const q = (u.searchParams.get("q") || "").trim()
      if (q !== "") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
      return json(200, { items: [msg()], total: 1, page: 1, pageSize: 30 })
    }
    if (p.startsWith("/api/mail/messages/")) {
      if (detailDelay) await delay(detailDelay)
      if (detailStatus !== 200) return json(detailStatus, { error: "detail failed" })
      const id = decodeURIComponent(p.split("/").pop())
      return json(200, { ...msg(), id })
    }
    return json(200, {})
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(String(e)))
  await page.goto(base + "/", { waitUntil: "domcontentloaded" })
  return { ctx, page, errors }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const run = async (name, fn) => {
    try {
      await fn()
      results.push({ name, pass: true })
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
    }
  }

  let skeletonHeight = 0
  const slow = await makeContext(browser, { messagesDelay: 1400 })
  await run("list-skeleton-six-rows-hairline", async () => {
    await slow.page.waitForSelector('[data-mail-skeleton="row"]', { timeout: 15000 })
    const rows = await slow.page.locator('[data-mail-skeleton="row"]').count()
    assert.equal(rows, 6, `骨架行数=${rows}`)
    const info = await slow.page.evaluate(() => {
      const row = document.querySelector('[data-mail-skeleton="row"]')
      const cs = getComputedStyle(row)
      return {
        height: row.getBoundingClientRect().height,
        borderColor: cs.borderBottomColor,
        borderWidth: cs.borderBottomWidth,
        ariaHiddenAncestor: !!row.closest('[aria-hidden="true"]'),
        leadW: row.firstElementChild.getBoundingClientRect().width,
      }
    })
    skeletonHeight = info.height
    assert.ok(info.ariaHiddenAncestor, "骨架容器应 aria-hidden")
    assert.equal(info.borderWidth, "1px", `行线宽=${info.borderWidth}`)
    const border = await toRgba(slow.page, info.borderColor)
    assert.ok(border.a > 0.5 && border.a < 0.7, `行线 alpha=${border.a}`)
    assert.ok(info.height >= 40 && info.height <= 80, `桌面骨架行高=${info.height}`)
    assert.ok(info.leadW >= 18 && info.leadW <= 22, `前导占位=${info.leadW}`)
  })
  await run("list-skeleton-matches-real-row", async () => {
    await slow.page.waitForSelector('[aria-label*="beta invoice"]', { timeout: 15000 })
    const real = await slow.page
      .locator('[aria-label*="beta invoice"]')
      .first()
      .evaluate((el) => el.getBoundingClientRect().height)
    assert.ok(Math.abs(real - skeletonHeight) <= 12, `骨架=${skeletonHeight}px 真实行=${real}px`)
  })
  await run("list-empty-tile-brand-56", async () => {
    const input = slow.page.getByPlaceholder("搜索发件人、主题、内容...")
    await input.fill("zzz-no-match")
    await slow.page.waitForFunction(
      () => document.body.innerText.includes("当前搜索没有匹配的邮件"),
      { timeout: 15000 }
    )
    const panel = slow.page.locator(".mail-empty").first()
    const tile = panel.locator("div").first()
    const box = await tile.boundingBox()
    assert.ok(
      box && box.width === 56 && box.height === 56,
      `图标块=${box && box.width}x${box && box.height}`
    )
    const style = await tile.evaluate((el) => {
      const cs = getComputedStyle(el)
      return {
        borderWidth: cs.borderTopWidth,
        borderColor: cs.borderTopColor,
        bg: cs.backgroundColor,
        iconColor: el.querySelector("svg") ? getComputedStyle(el.querySelector("svg")).color : "",
        animation: getComputedStyle(el.parentElement).animationName,
      }
    })
    assert.equal(style.borderWidth, "1px", `瓦片边框=${style.borderWidth}`)
    const border = await toRgba(slow.page, style.borderColor)
    assert.ok(border.a > 0.6 && border.a < 0.8, `瓦片边 alpha=${border.a}`)
    const bg = await toRgba(slow.page, style.bg)
    assert.ok(bg.a > 0.7 && bg.a <= 0.85, `瓦片底 alpha=${bg.a}`)
    const icon = await toRgba(slow.page, style.iconColor)
    assert.ok(icon.b > icon.r + 20, `图标不是品牌蓝 rgb(${icon.r},${icon.g},${icon.b})`)
    assert.match(style.animation, /mail-empty-in/, `入场动画=${style.animation}`)
    assert.deepEqual(slow.errors, [], "页面异常：" + slow.errors.join("; "))
    await slow.ctx.close()
  })

  const failed = await makeContext(browser, { messagesStatus: 500 })
  await run("list-error-uses-alert-panel", async () => {
    const alert = failed.page.locator('[role="alert"] .mail-empty').first()
    await alert.waitFor({ timeout: 15000 })
    const tile = failed.page.locator('[role="alert"] .mail-empty > div').first()
    const box = await tile.boundingBox()
    assert.ok(box && box.width === 56, `错误态图标块=${box && box.width}`)
    const button = failed.page.locator('[role="alert"] .mail-empty button', { hasText: "重试" })
    assert.ok((await button.count()) >= 1, "错误态缺少重试按钮")
    const iconColor = await failed.page
      .locator('[role="alert"] .mail-empty svg')
      .first()
      .evaluate((el) => getComputedStyle(el).color)
    const icon = await toRgba(failed.page, iconColor)
    assert.ok(icon.r > icon.b + 20, `错误态图标不是警示色 rgb(${icon.r},${icon.g},${icon.b})`)
    assert.deepEqual(failed.errors, [], "页面异常：" + failed.errors.join("; "))
    await failed.ctx.close()
  })

  const detailSlow = await makeContext(browser, { detailDelay: 1400 })
  await run("detail-skeleton-soft-meta-no-rule", async () => {
    await detailSlow.page.waitForSelector('[aria-label*="beta invoice"]', { timeout: 15000 })
    await detailSlow.page.locator('[aria-label*="beta invoice"]').first().click()
    await detailSlow.page.waitForSelector("section .skeleton-shimmer", { timeout: 15000 })
    const info = await detailSlow.page.evaluate(() => {
      const section = document.querySelector("section")
      const skeletons = section.querySelectorAll(".skeleton-shimmer").length
      const soft = section.querySelector('[class*="bg-muted/40"]')
      return {
        skeletons,
        separator: section.querySelectorAll("hr").length,
        softHeight: soft ? soft.getBoundingClientRect().height : 0,
        softBg: soft ? getComputedStyle(soft).backgroundColor : "",
      }
    })
    assert.ok(info.skeletons >= 7, `详情骨架块=${info.skeletons}`)
    assert.equal(info.separator, 0, `详情骨架不应再有 100% 分隔线`)
    assert.ok(info.softHeight >= 50, `缺少元信息软底占位（高 ${info.softHeight}）`)
    assert.ok(info.softBg && info.softBg !== "rgba(0, 0, 0, 0)", `元信息占位底=${info.softBg}`)
    assert.deepEqual(detailSlow.errors, [], "页面异常：" + detailSlow.errors.join("; "))
    await detailSlow.ctx.close()
  })

  const detailFailed = await makeContext(browser, { detailStatus: 500 })
  await run("detail-error-uses-alert-panel", async () => {
    await detailFailed.page.waitForSelector('[aria-label*="beta invoice"]', { timeout: 15000 })
    await detailFailed.page.locator('[aria-label*="beta invoice"]').first().click()
    const alert = detailFailed.page.locator('section [role="alert"]').first()
    await alert.waitFor({ timeout: 15000 })
    const tile = alert.locator(".mail-empty > div").first()
    const box = await tile.boundingBox()
    assert.ok(box && box.width === 56, `详情错误图标块=${box && box.width}`)
    const button = alert.locator("button", { hasText: "重试" })
    assert.equal(await button.count(), 1, "详情错误态缺少重试按钮")
    await detailFailed.ctx.close()
  })

  const mobile = await makeContext(browser, { width: 390, height: 844, messagesDelay: 900 })
  await run("mobile-skeleton-no-overflow", async () => {
    await mobile.page.waitForSelector('[data-mail-skeleton="row"]', { timeout: 15000 })
    const overflow = await mobile.page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    assert.ok(overflow <= 0, `390 骨架横向溢出=${overflow}`)
    await mobile.ctx.close()
  })

  const dark = await makeContext(browser, { colorScheme: "dark" })
  await run("dark-empty-tile-not-glowing", async () => {
    await dark.page.getByPlaceholder("搜索发件人、主题、内容...").fill("zzz-no-match")
    await dark.page.waitForSelector(".mail-empty", { timeout: 15000 })
    const tile = dark.page.locator(".mail-empty").first().locator("div").first()
    const bg = await tile.evaluate((el) => getComputedStyle(el).backgroundColor)
    const rgba = await toRgba(dark.page, bg)
    const luma = (0.2126 * rgba.r + 0.7152 * rgba.g + 0.0722 * rgba.b) / 255
    assert.ok(luma < 0.35, `深色空态瓦片亮度=${luma.toFixed(3)}`)
    await dark.ctx.close()
  })

  await browser.close()
  for (const item of results) console.log(JSON.stringify(item))
  if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
}

main()
