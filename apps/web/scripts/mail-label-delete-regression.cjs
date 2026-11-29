// 标签删除回归：
// 1) 删除标签必须先弹确认，不能再一键删掉（误点无法撤销）；
// 2) 已打开邮件详情里的标签徽章要立刻消失（详情缓存键是 ["message", id, view, account]，
//    精确 setQueryData 写不进去），失败时再回滚。
// 红：删除确认改动之前 + deleteLabel 用精确 key 的旧构建；绿：本次构建。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_label_delete"
const permissions = ["mail.read", "mail.send", "mail.organize"]

const labelIDs = { bill: "lbl_bill", project: "lbl_project" }
let labels = [
  { id: labelIDs.bill, name: "账单", color: "hsl(10 70% 50%)" },
  { id: labelIDs.project, name: "项目", color: "hsl(200 70% 45%)" },
]
let deleteMode = "delay" // delay | fail
let deleteRequests = 0

function message() {
  return {
    id: "m1",
    subject: "invoice alpha",
    snippet: "invoice alpha",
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
    labels: labels.map((label) => ({ ...label })),
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const record = (name, fn) =>
    fn().then(
      () => results.push({ name, pass: true }),
      (e) => results.push({ name, pass: false, error: e.message })
    )
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const errors = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
    if (p === "/api/me") {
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
    }
    if (p === "/api/public/settings") return json(200, { siteTitle: "回归" })
    if (p === "/api/mail/mailboxes") {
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
    }
    if (p === "/api/mail/folders")
      return json(200, {
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels" && req.method() === "GET") {
      return json(200, { items: labels.map((label) => ({ ...label })) })
    }
    if (p.startsWith("/api/mail/labels/") && req.method() === "DELETE") {
      deleteRequests += 1
      const id = p.split("/").pop()
      if (deleteMode === "fail") {
        await new Promise((resolve) => setTimeout(resolve, 600))
        return json(500, { error: "internal error" })
      }
      await new Promise((resolve) => setTimeout(resolve, 1200))
      labels = labels.filter((label) => label.id !== id)
      return json(200, { labels })
    }
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p))
      return json(200, { items: [], total: 0 })
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: 1, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/starred") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
    if (p === "/api/mail/messages") {
      const item = message()
      return json(200, { items: [item], total: 1, page: 1, pageSize: 30 })
    }
    if (p.startsWith("/api/mail/messages/")) {
      return json(200, {
        ...message(),
        bodyHtml: "<p>hi</p>",
        bodyText: "hi",
        attachments: [],
      })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  const badge = (name) => page.locator(`button[aria-label="移除标签 ${name}"]`)
  const rowDelete = (name) => page.locator(`button[aria-label="删除标签 ${name}"]`)

  async function waitForCount(locator, want, timeout = 4000) {
    const started = Date.now()
    let last = -1
    while (Date.now() - started < timeout) {
      last = await locator.count()
      if (last === want) return
      await page.waitForTimeout(60)
    }
    assert.equal(last, want, `元素数量 ${last} ≠ ${want}`)
  }

  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector('[aria-label="Sender invoice alpha"]', { timeout: 20000 })
    await page.locator('[aria-label="Sender invoice alpha"]').click()
    await waitForCount(badge("账单"), 1)
    await page.locator('button[aria-label="标签排序"]').click()
    await page.waitForSelector('button[aria-label="删除标签 账单"]', { timeout: 5000 })

    await record("delete-label-asks-for-confirmation", async () => {
      await rowDelete("账单").click()
      const dialog = page.getByRole("dialog")
      await dialog.waitFor({ state: "visible", timeout: 3000 })
      const text = await dialog.innerText()
      assert.ok(text.includes("删除标签“账单”？"), `弹窗标题=${JSON.stringify(text)}`)
      assert.ok(text.includes("邮件本身不会被删除"), "弹窗要说明邮件不会被删除")
      assert.equal(deleteRequests, 0, "确认前不能发 DELETE")
      await page.getByRole("button", { name: "取消", exact: true }).click()
      await dialog.waitFor({ state: "hidden", timeout: 3000 })
      assert.equal(deleteRequests, 0, "取消后仍不能发 DELETE")
      assert.equal(await rowDelete("账单").count(), 1, "取消后标签仍在")
    })

    await record("optimistic-detail-badge-removed-before-response", async () => {
      await rowDelete("账单").click()
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 3000 })
      await page.getByRole("button", { name: "删除标签", exact: true }).click()
      // DELETE 被人为拖到 1.2s；详情里的徽章应当已经在本地消失。
      await waitForCount(badge("账单"), 0, 900)
      await waitForCount(rowDelete("账单"), 0, 3000)
      assert.equal(deleteRequests, 1, `DELETE 次数=${deleteRequests}`)
      await page.waitForTimeout(400)
      assert.equal(await badge("账单").count(), 0, "成功后详情徽章不能回来")
    })

    await record("failed-delete-restores-detail-badge", async () => {
      deleteMode = "fail"
      await rowDelete("项目").click()
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 3000 })
      await page.getByRole("button", { name: "删除标签", exact: true }).click()
      await waitForCount(badge("项目"), 0, 500)
      // 500 之后回滚：徽章与侧栏行都要回来。
      await waitForCount(badge("项目"), 1, 5000)
      await waitForCount(rowDelete("项目"), 1, 5000)
      assert.equal(deleteRequests, 2, `DELETE 次数=${deleteRequests}`)
    })

    await record("delete-label-confirm-locks-while-pending", async () => {
      // DELETE 需要 1.2s：确认后按钮必须立刻进「处理中」并禁用，否则连点第二下
      // 会再发一次请求（第二次 404），把已经删掉的标签回滚回来并弹「删除标签失败」。
      deleteMode = "delay"
      await rowDelete("项目").click()
      const dialog = page.getByRole("dialog")
      await dialog.waitFor({ state: "visible", timeout: 3000 })
      await dialog.getByRole("button", { name: "删除标签", exact: true }).click()
      await page.waitForTimeout(200)
      assert.ok((await dialog.innerText()).includes("处理中"), "确认后按钮应显示处理中")
      const buttons = dialog.getByRole("button")
      assert.equal(await buttons.nth(1).isDisabled(), true, "处理中时确认按钮必须禁用")
      assert.equal(deleteRequests, 3, `DELETE 次数=${deleteRequests}`)
      await page.waitForTimeout(1500)
      assert.equal(deleteRequests, 3, "处理中重复点击不能再发请求")
    })

    assert.deepEqual(errors, [], "页面不应有未捕获异常：" + errors.join("; "))
  } catch (e) {
    results.push({ name: "setup", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    for (const item of results) console.log(JSON.stringify(item))
    if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
  }
}

main()
