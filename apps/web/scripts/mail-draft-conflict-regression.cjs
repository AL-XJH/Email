// 多标签页自动保存冲突：服务端按 baseModseq 做 CAS，旧快照必须 409，
// 前端停在「草稿已在其他窗口修改」并用「覆盖保存」显式重试。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const { setup, delay } = require("./regression-117.cjs")
const base = process.env.BASE_URL || "http://127.0.0.1:18098"
const report = []

async function until(check, message, attempts = 160) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return
    await delay(50)
  }
  throw new Error(message)
}

const draft = {
  id: "fixture-draft",
  mailboxId: "new-user-mailbox",
  mailboxAddress: "new-user@example.test",
  folder: "Drafts",
  from: "new-user@example.test",
  to: ["recipient@example.test"],
  cc: [],
  bcc: [],
  subject: "Conflict draft",
  snippet: "original body",
  bodyText: "original body",
  bodyHtml: "<p>original body</p>",
  receivedAt: "2026-11-20T08:00:00Z",
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  labels: [],
  imapModseq: 5,
}

async function scenario(name, run) {
  try {
    report.push({ name, pass: true, detail: await run() })
  } catch (error) {
    report.push({ name, pass: false, error: error.message })
  }
}

;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    headless: true,
    args: ["--no-sandbox"],
  })
  await scenario("draft-stale-tab-conflicts-and-overrides", async () => {
    const f = await setup(browser, { logged: true })
    f.page.setDefaultTimeout(5000)
    let serverModseq = 5
    const saves = []
    await f.context.route("**/api/**", async (route) => {
      const req = route.request()
      const path = new URL(req.url()).pathname
      const respond = (status, body) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
      if (path === "/api/mail/messages/fixture-draft") {
        return respond(200, { ...draft, imapModseq: serverModseq })
      }
      if (path === "/api/mail/messages") {
        return respond(200, { items: [{ ...draft, bodyText: undefined, bodyHtml: undefined }], totalCount: 1 })
      }
      if (path === "/api/mail/drafts/fixture-draft" && req.method() === "POST") {
        const payload = req.postDataJSON()
        saves.push(payload)
        if (payload.baseModseq !== serverModseq) {
          return respond(409, { error: "草稿已在其他窗口修改，请刷新后重新保存" })
        }
        serverModseq += 1
        return respond(200, { ...draft, ...payload, imapModseq: serverModseq })
      }
      return route.fallback()
    })
    try {
      await f.page.goto(base + "/")
      await f.page.locator(".mail-list-row").first().waitFor()
      await f.page.locator(".mail-list-row").first().click({ button: "right" })
      await f.page.getByRole("menu").getByRole("menuitem", { name: "编辑草稿", exact: true }).click()
      await f.page.getByRole("dialog").locator("input[name=subject]").waitFor()

      // 模拟另一个标签页在这封草稿上先保存了一次：服务端版本已从 5 变成 6。
      serverModseq = 6
      await f.page.locator("input[name=subject]").fill("local edit")

      await until(() => saves.length > 0, "autosave did not reach the server")
      assert.equal(saves[0].baseModseq, 5, `first autosave baseModseq=${saves[0].baseModseq}`)
      await f.page.getByRole("dialog").getByText("草稿已在其他窗口修改", { exact: false }).waitFor()
      assert.equal(await f.page.getByText(/草稿已保存/).count(), 0, "conflict was reported as saved")

      // 冲突后继续打字不能继续自动 POST 覆盖对方。
      const before = saves.length
      await f.page.locator("input[name=subject]").fill("local edit again")
      await delay(6500)
      assert.equal(saves.length, before, "autosave kept writing after a conflict")

      // 「覆盖保存」先取服务端当前版本，再用新基线提交。
      serverModseq = 6
      await f.page.getByRole("button", { name: "覆盖保存", exact: true }).click()
      await until(() => saves.length > before, "override save did not reach the server")
      const override = saves[saves.length - 1]
      assert.equal(override.baseModseq, 6, `override baseModseq=${override.baseModseq}`)
      assert.equal(override.subject, "local edit again")
      await f.page.getByRole("dialog").getByText(/草稿已保存/).waitFor()
      return { saves: saves.map((s) => s.baseModseq), finalModseq: serverModseq }
    } finally {
      await f.context.close()
    }
  })

  console.log(JSON.stringify(report, null, 2))
  await browser.close()
  if (report.some((item) => !item.pass)) process.exit(1)
})()
