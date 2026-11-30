// 发送状态表面回归：待发送状态徽章 / 取消按钮不再是实心红 / 队列筛选控件同底 /
// 队列空态复用 MailEmptyState / 移动端筛选计数 chip 走品牌软底。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

const base = process.env.BASE_URL || "http://localhost:18123"
const MB = "mbx_send_status"
const permissions = ["mail.read", "mail.send", "mail.organize"]

const scheduled = [
  {
    id: "sch_1",
    mailboxId: MB,
    subject: "Quarterly report",
    to: ["ops@example.test"],
    snippet: "Attached is the quarterly report",
    sendAt: "2026-12-01T09:00:00Z",
    status: "pending",
    createdAt: "2026-11-30T08:00:00Z",
    updatedAt: "2026-11-30T08:00:00Z",
  },
  {
    id: "sch_2",
    mailboxId: MB,
    subject: "Old newsletter",
    to: ["news@example.test"],
    snippet: "already went out",
    sendAt: "2026-11-29T09:00:00Z",
    status: "sent",
    createdAt: "2026-11-29T08:00:00Z",
    updatedAt: "2026-11-29T09:00:00Z",
  },
]

function rgbOf(value) {
  const m = String(value).match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/)
  return m ? m.slice(1, 4).map(Number) : null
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
    console.log(JSON.stringify(results.at(-1)))
  }

  async function fixture(width, queueItems) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } })
    await ctx.route("**/api/**", async (route) => {
      const p = new URL(route.request().url()).pathname
      const json = (status, body) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
      if (p === "/api/events") return route.abort()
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
        })
      if (p === "/api/public/settings")
        return json(200, { siteTitle: "回归", externalImapEnabled: false })
      if (p === "/api/mail/mailboxes")
        return json(200, {
          items: [
            { id: MB, address: "a@example.test", displayName: "A", isPrimary: true, quotaBytes: 0, usedBytes: 0 },
          ],
        })
      if (p === "/api/mail/folders")
        return json(200, { items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 }] })
      if (p === "/api/mail/labels") return json(200, { items: [] })
      if (p === "/api/mail/external-accounts") return json(200, { items: [] })
      if (p === "/api/mail/scheduled-sends") return json(200, { items: scheduled, total: scheduled.length })
      if (p === "/api/mail/send-queue")
        return json(200, { items: queueItems, total: queueItems.length, hasMore: false })
      if (p === "/api/me/stats")
        return json(200, { unread: 0, total: 0, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
      if (p === "/api/mail/starred") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
      if (p === "/api/mail/messages") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
      return json(200, { items: [] })
    })
    const page = await ctx.newPage()
    const errors = []
    page.on("pageerror", (e) => errors.push(e.message))
    await page.goto(base + "/", { waitUntil: "networkidle", timeout: 30000 })
    return { ctx, page, errors }
  }

  async function openView(page, label) {
    const item = page.getByText(label, { exact: true }).first()
    await item.waitFor({ timeout: 15000 })
    await item.click()
    await page.waitForTimeout(400)
  }

  // 1) 桌面：待发送状态徽章 + 取消按钮
  {
    const f = await fixture(1280, [])
    try {
      await run("scheduled-pending-badge-soft-block", async () => {
        await openView(f.page, "稍后提醒")
        const row = f.page.getByText("Quarterly report", { exact: true }).first()
        await row.waitFor({ timeout: 10000 })
        const badge = f.page.getByText("等待发送", { exact: true }).first()
        const style = await badge.evaluate((el) => {
          const kids = [...el.children]
          return {
            bg: getComputedStyle(el).backgroundColor,
            dot: kids.some((k) => k.tagName === "SPAN" && k.className.includes("rounded-full")),
            font: getComputedStyle(el).fontWeight,
          }
        })
        const oklch = String(style.bg).match(/oklch\(([\d.]+)\s+([\d.]+)/)
        const rgb = rgbOf(style.bg)
        const light = oklch ? Number(oklch[1]) > 0.9 && Number(oklch[2]) < 0.02 : !!rgb && rgb[0] > 240
        assert.ok(oklch || rgb, `badge background unreadable: ${style.bg}`)
        assert.ok(light, `pending badge should be a neutral light block (zinc-50), got ${style.bg}`)
        assert.ok(style.dot, "status badge must render the 1.5px dot")
        assert.equal(style.font, "500", `status badge font-weight should be 500, got ${style.font}`)
      })
      await run("scheduled-cancel-not-solid-red", async () => {
        const btn = f.page.getByRole("button", { name: "取消发送" }).first()
        await btn.waitFor()
        const s = await btn.evaluate((el) => {
          const cs = getComputedStyle(el)
          return {
            bg: cs.backgroundColor,
            border: cs.borderTopColor,
            color: cs.color,
            cls: el.className.toString(),
          }
        })
        const bg = rgbOf(s.bg)
        assert.ok(
          !bg || !(bg[0] > 150 && bg[1] < 140 && bg[2] < 140),
          `cancel button must not be a solid red fill, got ${s.bg}`
        )
        assert.ok(
          s.cls.includes("border-destructive/30"),
          `cancel button should carry the destructive tint border, got ${s.cls}`
        )
        const text = rgbOf(s.color)
        assert.ok(text && text[0] > 180 && text[1] < 110, `cancel text should be destructive red, got ${s.color}`)
      })
      assert.deepEqual(f.errors, [])
    } catch (e) {
      results.push({ name: "desktop-fixture-errors", pass: false, error: e.message })
    } finally {
      await f.ctx.close()
    }
  }

  // 2) 桌面：队列筛选控件同底 + 空态复用 MailEmptyState
  {
    const f = await fixture(1280, [])
    try {
      await run("queue-filter-controls-share-surface", async () => {
        await openView(f.page, "发送队列")
        const input = f.page.getByPlaceholder("搜索 Message-ID").first()
        await input.waitFor({ timeout: 10000 })
        const trigger = f.page.locator("button:has-text('全部状态')").first()
        const [a, b] = await Promise.all([
          input.evaluate((el) => getComputedStyle(el).backgroundColor),
          trigger.evaluate((el) => getComputedStyle(el).backgroundColor),
        ])
        assert.equal(a, b, `filter input (${a}) and status select (${b}) should share the /60 surface`)
        assert.notEqual(a, "rgb(255, 255, 255)", "filter surface should not be opaque white")
      })
      await run("queue-empty-reuses-mail-empty", async () => {
        const empty = f.page.locator(".mail-empty").first()
        await empty.waitFor({ timeout: 10000 })
        const text = await empty.innerText()
        assert.ok(text.includes("发送队列为空"), `queue empty state text missing: ${text}`)
      })
      assert.deepEqual(f.errors, [])
    } catch (e) {
      results.push({ name: "queue-fixture-errors", pass: false, error: e.message })
    } finally {
      await f.ctx.close()
    }
  }

  // 3) 移动端：筛选计数 chip 品牌软底 + 空态带重置入口
  {
    const f = await fixture(390, [])
    try {
      await run("mobile-filter-chip-brand-soft", async () => {
        await f.page.getByRole("button", { name: "打开导航" }).click()
        await openView(f.page, "发送队列")
        const trigger = f.page.locator("button:has-text('全部状态')").first()
        await trigger.waitFor({ timeout: 10000 })
        await trigger.click()
        await f.page.getByRole("option", { name: "发送失败" }).click()
        await f.page.waitForTimeout(300)
        const chip = f.page.locator("button:has-text('筛选') span").first()
        await chip.waitFor({ timeout: 5000 })
        const style = await chip.evaluate((el) => ({
          bg: getComputedStyle(el).backgroundColor,
          color: getComputedStyle(el).color,
        }))
        const bg = rgbOf(style.bg)
        assert.ok(bg && bg[2] > bg[0] + 8, `filter chip should use brand-soft, got ${style.bg}`)
        const link = f.page.getByRole("button", { name: "重置筛选" }).first()
        await link.waitFor({ timeout: 5000 })
        const empty = await f.page.locator(".mail-empty").first().innerText()
        assert.ok(empty.includes("当前筛选没有匹配的发送任务"), `filtered empty text missing: ${empty}`)
      })
      assert.deepEqual(f.errors, [])
    } catch (e) {
      results.push({ name: "mobile-fixture-errors", pass: false, error: e.message })
    } finally {
      await f.ctx.close()
    }
  }

  // 4) 深色：状态徽章不发光（暗底 + 亮字），能力徽章不再用浅色底
  {
    const f = await fixture(1280, [])
    try {
      await run("dark-status-badge-not-glowing", async () => {
        await f.page.addInitScript(() => localStorage.setItem("lanqin:theme", "dark"))
        await f.page.reload({ waitUntil: "networkidle" })
        await f.page.waitForTimeout(300)
        await openView(f.page, "稍后提醒")
        const badge = f.page.getByText("等待发送", { exact: true }).first()
        await badge.waitFor({ timeout: 10000 })
        const s = await badge.evaluate((el) => ({
          bg: getComputedStyle(el).backgroundColor,
          color: getComputedStyle(el).color,
          dark: document.documentElement.classList.contains("dark"),
        }))
        assert.ok(s.dark, "dark class should be applied")
        const oklch = String(s.bg).match(/okl(?:ch|ab)\(([\d.]+)\s+([\d.]+)/)
        const rgb = rgbOf(s.bg)
        const darkBg = oklch ? Number(oklch[1]) < 0.45 : !!rgb && rgb[0] < 90
        assert.ok(darkBg, `dark status badge background should stay dark, got ${s.bg}`)
        const textRgb = rgbOf(s.color)
        if (textRgb) assert.ok(textRgb[0] + textRgb[1] + textRgb[2] > 240, `dark badge text should be light, got ${s.color}`)
      })
      assert.deepEqual(f.errors, [])
    } catch (e) {
      results.push({ name: "dark-fixture-errors", pass: false, error: e.message })
    } finally {
      await f.ctx.close()
    }
  }

  await browser.close()
  const passed = results.filter((r) => r.pass).length
  console.log(`${passed}/${results.length} passed`)
  if (passed !== results.length) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
