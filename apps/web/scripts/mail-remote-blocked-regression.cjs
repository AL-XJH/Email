// Remote-content blocking regression: with `showRemoteImages` off, opening a
// message must not contact the sender's server through *any* tag, not just
// <img src>. The frame CSP used to be injected only when stripRemoteContent
// had already counted a blocked URL, so an SVG <image>, <video poster>,
// <picture><source> or CSS escape (`u\72l(...)`) produced no count and no CSP —
// a read receipt fired on open while the UI showed no blocked-content hint.
//
// The probe server is HTTPS on purpose: the site CSP allows `img-src https:`,
// so only the frame's own CSP can keep these requests from going out.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const assert = require("node:assert/strict")
const https = require("node:https")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const base = process.env.BASE_URL || "http://127.0.0.1:18091"
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
)

function probeServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-remote-blocked-"))
  const key = path.join(dir, "key.pem")
  const cert = path.join(dir, "cert.pem")
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" }
  )
  const seen = []
  const server = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    (req, res) => {
      seen.push(req.url)
      res.writeHead(200, { "content-type": "image/png", "content-length": PNG.length })
      res.end(PNG)
    }
  )
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, seen, port: server.address().port }))
  )
}

const permissions = [
  "mail.access",
  "mail.messages.read",
  "mail.messages.send",
  "mail.messages.delete",
]
const messageId = "mail_regression_remote_blocked"

async function fixture(browser, port) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  })
  const errors = []
  const probe = `https://127.0.0.1:${port}`
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.abort()
    let body = { items: [] }
    if (p === "/api/me")
      body = {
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
        preferences: { showRemoteImages: false },
      }
    if (p === "/api/public/settings") body = { siteTitle: "回归测试" }
    if (p === "/api/mail/mailboxes")
      body = {
        items: [
          {
            id: "mbx_regression",
            address: "a@example.test",
            displayName: "A",
            isPrimary: true,
            quotaBytes: 0,
            usedBytes: 0,
          },
        ],
      }
    if (
      [
        "/api/mail/folders",
        "/api/mail/labels",
        "/api/mail/scheduled-sends",
        "/api/mail/send-queue",
      ].includes(p)
    )
      body = []
    if (p === "/api/me/stats") body = { unread: 0, total: 0, storageUsed: 0, storageQuota: 0 }
    if (p === "/api/mail/messages")
      body = {
        items: [
          {
            id: messageId,
            subject: "remote content",
            snippet: "hello",
            size: 1024,
            from: "Sender <sender@example.test>",
            to: ["a@example.test"],
            cc: [],
            receivedAt: "2026-01-01T00:00:00Z",
            flags: { seen: false, flagged: false },
            hasAttachments: false,
          },
        ],
        total: 1,
        page: 1,
        pageSize: 30,
      }
    if (p === `/api/mail/messages/${messageId}`)
      body = {
        id: messageId,
        subject: "remote content",
        // Every vector here reaches the network as an image fetch if the frame
        // has no CSP: SVG <image>, <video poster>, <picture><source srcset> and
        // an escaped CSS url().
        bodyHtml: `<p>hello</p>
<svg width="40" height="10"><image id="svgprobe" href="${probe}/svg.png" width="40" height="10"></image></svg>
<video id="videoprobe" poster="${probe}/poster.png" width="40" height="10"></video>
<picture><source srcset="${probe}/source.png 1x"><img id="dataprobe" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="1" height="1"></picture>
<div id="cssprobe" style="background-image:u\\72l(${probe}/css.png);width:10px;height:10px"></div>
<map name="m"><area id="areaprobe" shape="rect" coords="0,0,40,40" href="${probe}/phish"></map>
<img usemap="#m" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="40" height="40">`,
        bodyText: "hello",
        attachments: [],
        to: ["a@example.test"],
        cc: [],
        from: "Sender <sender@example.test>",
        receivedAt: "2026-01-01T00:00:00Z",
        flags: {},
      }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    })
  })
  const p = await ctx.newPage()
  p.on("pageerror", (e) => errors.push(e.message))
  return { ctx, p, errors }
}

;(async () => {
  const { server, seen, port } = await probeServer()
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const run = async (name, fn) => {
    let f
    try {
      f = await fixture(browser, port)
      await fn(f)
      assert.deepEqual(f.errors, [])
      results.push({ name, pass: true })
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
    } finally {
      await f?.ctx.close()
      console.log(JSON.stringify(results.at(-1)))
    }
  }

  await run("no-network-before-showing-remote-content", async ({ p }) => {
    seen.length = 0
    await p.goto(`${base}/?mailboxId=mbx_regression&messageId=${messageId}`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    })
    const frameEl = await p
      .waitForFunction(() => document.querySelector("iframe"), null, { timeout: 20000 })
      .then((h) => h.asElement())
    const frame = await frameEl.contentFrame()
    await frame.waitForSelector("#svgprobe", { timeout: 15000 })
    // Give preload/decoders a moment to fire any unblocked subresource.
    await p.waitForTimeout(1500)
    assert.equal(
      seen.length,
      0,
      `sender was contacted before the user allowed remote content: ${JSON.stringify(seen)}`
    )
    // The blocked-content hint must appear even when none of the vectors is <img src>.
    assert.ok(
      await p.getByRole("button", { name: "显示远程图片" }).isVisible(),
      "blocked-content button missing"
    )
    // <area> navigates like <a>: it must be forced into a new tab, not the frame.
    const area = await frame.evaluate(() => {
      const el = document.getElementById("areaprobe")
      return {
        target: el.getAttribute("target"),
        rel: el.getAttribute("rel"),
        href: el.getAttribute("href"),
      }
    })
    assert.equal(area.target, "_blank", `<area> kept target=${area.target}`)
    assert.equal(area.rel, "noopener noreferrer", `<area> kept rel=${area.rel}`)
    // Allowing remote content must actually unblock the same vectors; otherwise
    // this test would pass on a build that blocks everything forever.
    await p.getByRole("button", { name: "显示远程图片" }).click()
    await p.waitForFunction(
      () => {
        const f = document.querySelector("iframe")
        const d = f && f.contentDocument
        return !!d && !!d.getElementById("svgprobe")
      },
      null,
      { timeout: 15000 }
    )
    await p.waitForTimeout(1500)
    assert.ok(
      seen.length > 0,
      "probe server received no request even after allowing remote content"
    )
  })

  await browser.close()
  server.close()
  console.log(`${results.filter((r) => r.pass).length}/${results.length} passed`)
  if (results.some((r) => !r.pass)) process.exitCode = 1
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
