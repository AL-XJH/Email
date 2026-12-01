// 管理端行操作与数据统计密度回归
// 锁住：① 三张管理表行尾操作同一右缘、同一按钮尺寸；② 用户行统一 53px；
// ③ 用户行邮箱列不重复登录地址；④ 数据统计右栏两张卡与左栏等高、圆环 128；
// ⑤ 文件夹行单行主信息 + 条，不再有第三行「未读 0」；⑥ 深色轨道至少 25% 前景叠层。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/admin-row-stats-density-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"

const permissions = [
  "admin.overview.view",
  "admin.users.view",
  "admin.users.update",
  "admin.users.delete",
  "admin.users.reset_password",
  "admin.permission-groups.view",
  "admin.permission_groups.view",
  "admin.domains.view",
  "admin.dns.view",
  "admin.mailboxes.view",
  "admin.mailboxes.create",
  "admin.mailboxes.update",
  "admin.mailboxes.delete",
  "admin.aliases.view",
  "admin.aliases.create",
  "admin.aliases.update",
  "admin.aliases.delete",
  "admin.messages.view",
  "admin.settings.view",
  "mail.access",
  "mail.read",
  "mail.send",
  "mail.organize",
  "mail.stats.view",
  "mail.mailboxes.apply",
]

const user = {
  id: "u1",
  role: "admin",
  email: "xjh@example.test",
  displayName: "XJH",
  permissions,
  permissionGroupIds: [],
  permissionGroups: [],
  disabled: false,
  protected: true,
  twoFactorEnabled: true,
  mailboxCount: 1,
  mailboxQuotaBonus: 0,
  mailboxesCreatedTotal: 2,
  createdAt: "2025-10-02T10:00:00Z",
  limits: { maxMailboxes: 5, maxAttachmentMb: 25 },
  mailboxes: ["xjh@example.test"],
}
const groups = [
  {
    id: "pg_regular_user",
    name: "普通用户",
    description: "",
    permissions: [],
    system: true,
    userCount: 5,
  },
  { id: "pg_support", name: "客服", description: "", permissions: [], system: false, userCount: 1 },
]
const users = [
  user,
  {
    ...user,
    id: "u2",
    email: "lin@example.test",
    displayName: "林可",
    role: "user",
    protected: false,
    twoFactorEnabled: false,
    permissionGroups: [groups[0], groups[1]],
    permissionGroupIds: ["pg_regular_user", "pg_support"],
    mailboxes: ["lin@example.test"],
    mailboxCount: 1,
  },
  {
    ...user,
    id: "u3",
    email: "chen@example.test",
    displayName: "",
    role: "user",
    protected: false,
    disabled: true,
    permissionGroups: [groups[0]],
    permissionGroupIds: ["pg_regular_user"],
    mailboxes: ["chen@example.test", "orders@example.test"],
    mailboxCount: 2,
  },
  {
    ...user,
    id: "u4",
    email: "wang@example.test",
    displayName: "王砚",
    role: "user",
    protected: false,
    permissionGroups: [groups[0]],
    permissionGroupIds: ["pg_regular_user"],
    mailboxes: ["wang@example.test"],
    mailboxCount: 1,
  },
  {
    ...user,
    id: "u5",
    email: "zhao@example.test",
    displayName: "赵一鸣",
    role: "user",
    protected: false,
    permissionGroups: [groups[0]],
    permissionGroupIds: ["pg_regular_user"],
    mailboxes: [],
    mailboxCount: 0,
  },
]
const mailbox = (id, address, name, owner, quotaMb, status = "active") => ({
  id,
  address,
  displayName: name,
  isPrimary: owner === address,
  quotaBytes: quotaMb * 1024 * 1024,
  usedBytes: 1024,
  userId: "u2",
  userEmail: owner,
  quotaMb,
  status,
  createdAt: "2025-10-02T10:00:00Z",
})
const mailboxes = [
  mailbox("mbx1", "xjh@example.test", "XJH", "xjh@example.test", 2048),
  mailbox("mbx2", "lin@example.test", "林可", "lin@example.test", 2048),
  mailbox("mbx3", "orders@example.test", "订单", "chen@example.test", 1024),
  mailbox("mbx4", "sun@example.test", "", "sun@example.test", 512, "disabled"),
]
const aliases = [
  { id: "al1", source: "hello@example.test", destination: "xjh@example.test", enabled: true },
  { id: "al2", source: "billing@example.test", destination: "lin@example.test", enabled: false },
]
const domains = [
  { id: "d1", name: "example.test", status: "active", createdAt: "2025-10-02T10:00:00Z" },
]
const stats = {
  totalMessages: 214,
  unreadMessages: 23,
  starredMessages: 6,
  attachmentCount: 41,
  attachmentBytes: 84_000_000,
  storageBytes: 157_400_000,
  quotaBytes: 2_147_483_648,
  quotaUsedPct: 7.3,
  byFolder: [
    { folder: "Inbox", role: "inbox", count: 128, unread: 12, bytes: 92_000_000 },
    { folder: "Sent", role: "sent", count: 38, unread: 0, bytes: 41_000_000 },
    { folder: "Archive", role: "archive", count: 26, unread: 0, bytes: 16_400_000 },
    { folder: "Drafts", role: "drafts", count: 9, unread: 0, bytes: 1_200_000 },
    { folder: "Junk", role: "junk", count: 7, unread: 7, bytes: 3_100_000 },
    { folder: "Trash", role: "trash", count: 4, unread: 0, bytes: 2_700_000 },
    { folder: "Notes", role: "custom", count: 2, unread: 0, bytes: 1_000_000 },
  ],
}

async function routeApi(route) {
  const p = new URL(route.request().url()).pathname
  const json = (body) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })
  if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
  if (p === "/api/me") return json({ user, preferences: {}, avatarUrl: "" })
  if (p === "/api/public/settings")
    return json({ siteTitle: "回归", externalImapEnabled: false, turnstileEnabled: false })
  if (p === "/api/admin/overview") return json({})
  if (p === "/api/admin/users") return json({ items: users })
  if (p === "/api/admin/permission-groups") return json({ items: groups })
  if (p === "/api/admin/domains") return json({ items: domains })
  if (p === "/api/admin/mailboxes") return json({ items: mailboxes })
  if (p === "/api/admin/aliases") return json({ items: aliases })
  if (p === "/api/mail/mailboxes") return json({ items: mailboxes.slice(0, 1) })
  if (p === "/api/me/stats" || p === "/api/me/stats/summary") return json(stats)
  return json({ items: [] })
}

const results = []
async function check(name, fn) {
  try {
    await fn()
    results.push({ name, pass: true })
  } catch (e) {
    results.push({ name, pass: false, error: e.message })
  }
  console.log(JSON.stringify(results.at(-1)))
}

const box = (el) => {
  const r = el.getBoundingClientRect()
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    w: Math.round(r.width),
    h: Math.round(r.height),
    right: Math.round(r.right),
  }
}

async function open(browser, path, width = 1440, height = 1000, dark = false) {
  const ctx = await browser.newContext({ viewport: { width, height } })
  await ctx.addInitScript(
    (theme) => {
      try {
        localStorage.setItem("lanqin:theme", theme)
      } catch {}
    },
    dark ? "dark" : "light"
  )
  await ctx.route("**/api/**", routeApi)
  const page = await ctx.newPage()
  await page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(500)
  return { ctx, page }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })

  {
    const { ctx, page } = await open(browser, "/admin?section=users")
    await check("管理端用户表：行高统一 53px", async () => {
      const heights = await page.evaluate(() =>
        [...document.querySelectorAll("tbody tr")].map((r) =>
          Math.round(r.getBoundingClientRect().height)
        )
      )
      assert.ok(heights.length >= 5, `rows=${heights.length}`)
      assert.ok(
        heights.every((h) => Math.abs(h - 53) <= 1),
        `row heights: ${heights.join(",")}`
      )
    })
    await check("管理端用户表：行尾操作同宽同右缘", async () => {
      const clusters = await page.evaluate(() =>
        [...document.querySelectorAll('.data-table [data-row-actions="user"]')]
          .filter((el) => el.getBoundingClientRect().width > 0)
          .map((el) => {
            const r = el.getBoundingClientRect()
            const buttons = [...el.querySelectorAll("button")].map((b) => {
              const br = b.getBoundingClientRect()
              return {
                w: Math.round(br.width),
                h: Math.round(br.height),
                right: Math.round(br.right),
              }
            })
            return { w: Math.round(r.width), x: Math.round(r.x), buttons }
          })
      )
      assert.ok(clusters.length >= 5, `clusters=${clusters.length}`)
      for (const c of clusters) {
        assert.deepEqual(
          c.buttons.map((b) => b.w),
          [76, 32],
          `button widths ${JSON.stringify(c.buttons)}`
        )
        assert.deepEqual(
          c.buttons.map((b) => b.h),
          [32, 32],
          "button heights"
        )
        assert.equal(c.buttons[1].right, 1383, `right edge ${c.buttons[1].right}`)
      }
      assert.equal(new Set(clusters.map((c) => c.x)).size, 1, "cluster left edges differ")
    })
    await check("管理端用户表：身份一行、默认标记外置", async () => {
      const info = await page.evaluate(() => {
        const row = document.querySelector(".data-table tbody tr")
        const cell = row?.children[1]
        const badge = cell?.querySelector(".rounded-lg")
        const r = badge?.getBoundingClientRect()
        return {
          text: cell?.textContent?.trim(),
          badgeText: badge?.textContent?.trim(),
          height: r ? Math.round(r.height) : 0,
        }
      })
      assert.equal(info.badgeText, "超级管理员", `badge=${info.badgeText}`)
      assert.ok(info.text.includes("默认"), `cell=${info.text}`)
      assert.ok(info.height <= 26, `role cell height ${info.height}`)
    })
    await check("管理端用户表：同登录邮箱不重复地址", async () => {
      const text = await page.evaluate(() =>
        document.querySelector("tbody tr")?.children[3]?.textContent?.trim()
      )
      assert.equal(text, "同登录邮箱", `mailbox cell=${text}`)
    })
    await ctx.close()
  }

  {
    const { ctx, page } = await open(browser, "/admin?section=mailboxes")
    await check("管理端邮箱表：单图标操作 32px、右缘对齐", async () => {
      const buttons = await page.evaluate(() =>
        [...document.querySelectorAll('.data-table [data-row-actions="mailbox"] button')].map(
          (b) => {
            const r = b.getBoundingClientRect()
            return {
              w: Math.round(r.width),
              h: Math.round(r.height),
              right: Math.round(r.right),
              label: b.getAttribute("aria-label") || "",
            }
          }
        )
      )
      assert.ok(buttons.length >= 4, `buttons=${buttons.length}`)
      for (const b of buttons) {
        assert.equal(b.w, 32, `width ${b.w}`)
        assert.equal(b.h, 32, `height ${b.h}`)
        assert.equal(b.right, 1383, `right ${b.right}`)
        assert.ok(b.label.startsWith("邮箱操作"), `label=${b.label}`)
      }
    })
    await ctx.close()
  }

  {
    const { ctx, page } = await open(browser, "/admin?section=aliases")
    await check("管理端别名表：单图标操作同尺寸同右缘", async () => {
      const buttons = await page.evaluate(() =>
        [...document.querySelectorAll('.data-table [data-row-actions="alias"] button')].map((b) => {
          const r = b.getBoundingClientRect()
          return {
            w: Math.round(r.width),
            h: Math.round(r.height),
            right: Math.round(r.right),
            label: b.getAttribute("aria-label") || "",
          }
        })
      )
      assert.ok(buttons.length >= 2, `buttons=${buttons.length}`)
      for (const b of buttons) {
        assert.equal(b.w, 32)
        assert.equal(b.h, 32)
        assert.equal(b.right, 1383)
        assert.ok(b.label.startsWith("别名操作"), `label=${b.label}`)
      }
    })
    await ctx.close()
  }

  {
    const { ctx, page } = await open(browser, "/profile?tab=stats")
    await check("数据统计：左右两栏等高、圆环 128", async () => {
      const out = await page.evaluate(() => {
        const split = document.querySelector("[data-stats-split]")
        const cards = split
          ? [...split.children].map((el) => Math.round(el.getBoundingClientRect().height))
          : []
        const ring = document.querySelector("[data-ring-track]")?.closest(".relative")
        return {
          cards,
          ring: ring ? Math.round(ring.getBoundingClientRect().height) : 0,
        }
      })
      assert.equal(out.cards.length, 2, `cards=${out.cards.length}`)
      assert.ok(Math.abs(out.cards[0] - out.cards[1]) <= 1, `heights ${out.cards.join("/")}`)
      assert.equal(out.ring, 128, `ring=${out.ring}`)
    })
    await check("数据统计：文件夹行主信息单行 + 条", async () => {
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll("[data-folder-row]")].map((el) => ({
          h: Math.round(el.getBoundingClientRect().height),
          lines: el.children.length,
        }))
      )
      assert.equal(rows.length, 7, `rows=${rows.length}`)
      assert.ok(
        rows.every((r) => r.lines === 2),
        `children=${rows.map((r) => r.lines).join(",")}`
      )
      assert.ok(
        rows.every((r) => r.h <= 40),
        `heights=${rows.map((r) => r.h).join(",")}`
      )
    })
    await check("数据统计：图例两行同基线、环心对齐", async () => {
      const out = await page.evaluate(() => {
        const ring = document.querySelector("[data-ring-track]")?.closest(".relative")
        const legend = document.querySelector("[data-read-state-card] dl")
        const dots = document.querySelectorAll("[data-read-state-card] dt span.rounded-full")
        const r = ring?.getBoundingClientRect()
        const l = legend?.getBoundingClientRect()
        return {
          ringCenter: r ? Math.round(r.y + r.height / 2) : 0,
          legendCenter: l ? Math.round(l.y + l.height / 2) : 0,
          dots: dots.length,
        }
      })
      assert.equal(out.dots, 2, `dots=${out.dots}`)
      assert.ok(
        Math.abs(out.ringCenter - out.legendCenter) <= 1,
        `centers ${out.ringCenter}/${out.legendCenter}`
      )
    })
    await ctx.close()
  }

  {
    const { ctx, page } = await open(browser, "/profile?tab=stats", 1440, 1000, true)
    await check("数据统计深色：轨道为可见透明叠层", async () => {
      const out = await page.evaluate(() => {
        const circle = document.querySelector("[data-ring-track]")
        const cards = [...document.querySelectorAll(".rounded-xl")]
        const folder = cards.find((el) => el.textContent.includes("文件夹分布"))
        const bar = folder?.querySelector("[aria-hidden].h-2")
        return {
          ring: circle ? getComputedStyle(circle).color : "",
          bar: bar ? getComputedStyle(bar).backgroundColor : "",
        }
      })
      for (const value of [out.ring, out.bar]) {
        const alpha = Number((value.match(/\/\s*([\d.]+)\)/) || [])[1])
        assert.ok(alpha >= 0.25, `track alpha ${alpha} (${value})`)
      }
    })
    await ctx.close()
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
