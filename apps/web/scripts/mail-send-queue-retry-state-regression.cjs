// 发送队列失败状态回归：退避重试中的行必须显示「将于 … 自动重试」，
// 终态失败才是「已停止自动重试」；报文被清理的行不能再显示可点的「重试任务」。
// 全部走 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_queue_retry"
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.settings"]

function row(overrides) {
  return {
    id: "sq_row",
    mailboxId: MB,
    recipients: ["rcpt@example.test"],
    source: "webmail",
    status: "failed",
    attemptCount: 1,
    maxAttempts: 5,
    createdAt: "2026-11-29T00:00:00Z",
    updatedAt: "2026-11-29T00:00:30Z",
    ...overrides,
  }
}

const items = [
  // 451 之后的退避重试：还会自动再试。
  row({
    id: "sq_retry",
    subject: "任务 重试中",
    retryState: "scheduled",
    retryable: true,
    payloadAvailable: true,
    nextAttemptAt: "2099-01-01T00:00:30Z",
    lastError: "451 4.7.1 try again later",
  }),
  // 永久 5xx：不会自动重试，但报文还在，允许手动重试。
  row({
    id: "sq_terminal",
    subject: "任务 终态",
    retryState: "terminal",
    retryable: true,
    payloadAvailable: true,
    nextAttemptAt: "2099-12-31T00:00:00Z",
    lastError: "550 5.1.1 no such user",
  }),
  // 7 天清理后报文已不在：重试必然 409，按钮不该出现。
  row({
    id: "sq_pruned",
    subject: "任务 已清报文",
    retryState: "terminal",
    retryable: false,
    payloadAvailable: false,
    nextAttemptAt: "2099-12-31T00:00:00Z",
    lastError: "550 5.1.1 no such user",
  }),
]

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const errors = []
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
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
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends") return json(200, { items: [] })
    if (p === "/api/me/stats")
      return json(200, { unread: 0, total: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages") return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
    if (p === "/api/mail/send-queue")
      return json(200, { items, total: items.length, activeCount: items.length, nextCursor: "" })
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page
      .getByRole("button", { name: /发送队列/ })
      .first()
      .click()
    await page.getByText("任务 重试中").waitFor({ timeout: 10000 })

    assert.equal(await page.getByText("等待重试").count(), 1, "退避重试中的行徽章应为「等待重试」")
    assert.equal(await page.getByText("发送失败").count(), 2, "终态失败的两行徽章应为「发送失败」")
    const retryHint = page.getByText(/将于 .* 自动重试/)
    assert.equal(await retryHint.count(), 1, "退避重试中的行应显示自动重试时间")
    assert.equal(
      await page.getByText("已停止自动重试").count(),
      2,
      "只有终态行显示「已停止自动重试」"
    )
    assert.equal(
      await page.getByRole("button", { name: "重试任务" }).count(),
      2,
      "报文已清理的行不应渲染重试按钮"
    )
    // 对方 MTA 的拒收原因必须原样显示：这是用户唯一能据此改地址/联系对方的信息。
    assert.equal(
      await page.getByText("550 5.1.1 no such user").count(),
      2,
      "队列行必须显示 SMTP 原始拒收原因，不能被吞成通用文案"
    )
    assert.equal(
      await page.getByText("操作未完成，请稍后重试").count(),
      0,
      "投递失败不应只剩「操作未完成」"
    )
    assert.deepEqual(errors, [])
    results.push({ name: "send-queue-retry-state", pass: true })
  } catch (e) {
    results.push({ name: "send-queue-retry-state", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    console.log(JSON.stringify(results.at(-1)))
    if (!results.at(-1).pass) process.exit(1)
  }
}

main()
