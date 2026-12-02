// LQ-002: exercise the real srcdoc builder in Chromium, without an API/mailbox.
// Run: PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node scripts/mail-table-layout-regression.cjs
const assert = require("node:assert/strict")
const path = require("node:path")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const webRoot = path.resolve(process.env.WEB_ROOT || path.join(__dirname, ".."))
const harness = `<!doctype html><meta charset="utf-8"><script type="module">
import { buildMailFrameSrcDoc } from '/src/components/mail-content.ts';
window.buildMailFrame = buildMailFrameSrcDoc;
</script>`
const fixture = `<!doctype html><html><head><style>
  .stylesheet-shell { width:650px; }
  .stylesheet-button { width:180px; }
  .responsive-shell { width:650px; }
  @media (max-width:640px) { .responsive-shell { width:90%; } }
</style></head><body>
<table data-case="shell" width="650" cellspacing="0" cellpadding="0"><tr><td>
  <table data-case="nested-percent" width="100%" style="min-width:100%"><tr><td>
    <p>Notification content with enough words to wrap naturally on a phone.</p>
    <table data-case="button" width="220" cellpadding="0" cellspacing="0" style="background:#111"><tr><td align="center">Review usage</td></tr></table>
    <table data-case="signature" width="320" cellpadding="0" cellspacing="0"><tr><td width="80">Logo</td><td>Name and title</td></tr></table>
  </td></tr></table>
</td></tr></table>
<table data-case="inline-small" style="width:180px"><tr><td>Small table</td></tr></table>
<table data-case="inline-large" style="width:650px !important;min-width:650px"><tr><td>Large inline width</td></tr></table>
<table data-case="stylesheet-large" class="stylesheet-shell"><tr><td>Stylesheet width</td></tr></table>
<table data-case="half-width" width="50%"><tr><td>Half</td></tr></table>
<table data-case="auto"><tr><td>Auto</td></tr></table>
<table data-case="override" width="650" style="width:180px"><tr><td>Inline wins</td></tr></table>
<table data-case="class-override" width="650" class="stylesheet-button"><tr><td>Class wins</td></tr></table>
<table data-case="responsive-class" width="650" class="responsive-shell"><tr><td>Responsive author style</td></tr></table>
<table width="100%" cellpadding="0" cellspacing="0"><tr><td>
  <table width="650" cellpadding="0" cellspacing="0"><tr style="white-space:nowrap"><td>
    <table width="100%" style="min-width:100%"><tr><td style="padding-left:40px;padding-right:40px">
      <p>Synthetic notification: logs and traces use volume pricing. This content must wrap without forcing a narrow CTA to the full viewport.</p>
      <table data-case="notification-button" width="220" cellpadding="0" cellspacing="0"><tr><td>Open dashboard</td></tr></table>
    </td></tr></table>
  </td></tr></table>
</td></tr></table>
<script>window.untrustedMailRan=true</script><p onclick="window.untrustedMailRan=true">Safe text</p>
</body></html>`

async function run() {
  const { createServer } = await import("vite")
  const server = await createServer({
    root: webRoot,
    server: { host: "127.0.0.1", port: 0, strictPort: true, open: false },
    plugins: [
      {
        name: "table-regression-harness",
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== "/__table-regression") return next()
            res.setHeader("Content-Type", "text/html; charset=utf-8")
            res.end(await vite.transformIndexHtml(req.url, harness))
          })
        },
      },
    ],
  })
  let browser
  const results = []
  try {
    await server.listen()
    const port = server.httpServer.address().port
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } })
    await page.goto(`http://127.0.0.1:${port}/__table-regression`, { waitUntil: "networkidle" })
    await page.waitForFunction(() => typeof window.buildMailFrame === "function")
    for (const width of [800, 650, 390, 320, 240]) {
      const boxes = await page.evaluate(
        async ({ html, width }) => {
          const old = document.querySelector("iframe")
          old?.remove()
          const frame = document.createElement("iframe")
          frame.style.cssText = `display:block;width:${width}px;height:800px;border:0`
          frame.setAttribute("sandbox", "allow-same-origin")
          const loaded = new Promise((resolve) =>
            frame.addEventListener("load", resolve, { once: true })
          )
          frame.srcdoc = window.buildMailFrame(html, "", "zh-CN")
          document.body.append(frame)
          await loaded
          const doc = frame.contentDocument
          const widths = Object.fromEntries(
            [...doc.querySelectorAll("table[data-case]")].map((table) => [
              table.dataset.case,
              table.getBoundingClientRect().width,
            ])
          )
          return {
            widths,
            scrollWidth: doc.documentElement.scrollWidth,
            unsafeNodes: doc.querySelectorAll("script,[onclick]").length,
            authorText: doc.body.textContent.includes("Review usage"),
            referrer: doc.querySelector('meta[name="referrer"]')?.content,
            sandbox: frame.getAttribute("sandbox"),
          }
        },
        { html: fixture, width }
      )
      const check = (name, condition, details) => {
        results.push({ name: `${width}px ${name}`, pass: Boolean(condition), details })
      }
      const near = (actual, expected) => Math.abs(actual - expected) < 1
      for (const [name, declared] of [
        ["shell", 650],
        ["button", 220],
        ["signature", 320],
        ["inline-small", 180],
        ["inline-large", 650],
        ["override", 180],
        ["notification-button", 220],
      ]) {
        // Nested cells can consume a few pixels of border spacing. Once the
        // ancestor shrinks, a child must fit it, not retain its viewport width.
        const actual = boxes.widths[name]
        const shrinkingNestedSignature = name === "signature" && width <= declared
        check(
          `${name} preserves width unless overflowing`,
          shrinkingNestedSignature
            ? actual <= width && actual >= width - 8
            : near(actual, Math.min(declared, width)),
          actual
        )
      }
      check(
        "nested percent follows shell",
        near(boxes.widths["nested-percent"], Math.min(650, width)),
        boxes.widths["nested-percent"]
      )
      check(
        "50% stays 50%",
        near(boxes.widths["half-width"], width / 2),
        boxes.widths["half-width"]
      )
      check(
        "auto table is not stretched",
        boxes.widths.auto < Math.min(180, width),
        boxes.widths.auto
      )
      check(
        "class-styled large table fits",
        boxes.widths["stylesheet-large"] <= width + 1,
        boxes.widths["stylesheet-large"]
      )
      check(
        "authored class overrides width attribute",
        near(boxes.widths["class-override"], 180),
        boxes.widths["class-override"]
      )
      check(
        "authored responsive rule wins",
        near(boxes.widths["responsive-class"], width <= 640 ? width * 0.9 : 650),
        boxes.widths["responsive-class"]
      )
      check("no document overflow", boxes.scrollWidth <= width + 1, boxes.scrollWidth)
      check(
        "sanitization and sandbox preserved",
        boxes.unsafeNodes === 0 &&
          boxes.sandbox === "allow-same-origin" &&
          boxes.referrer === "no-referrer" &&
          boxes.authorText,
        boxes
      )
    }
    // Resize one existing srcdoc in both directions: the author width must not
    // become a sticky viewport measurement after reading on a narrow screen.
    const resizeBoxes = await page.evaluate(async () => {
      const frame = document.querySelector("iframe")
      const values = []
      for (const width of [800, 390, 800]) {
        frame.style.width = `${width}px`
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const doc = frame.contentDocument
        values.push({
          width,
          shell: doc.querySelector('[data-case="shell"]').getBoundingClientRect().width,
          button: doc.querySelector('[data-case="button"]').getBoundingClientRect().width,
          inline: doc.querySelector('[data-case="inline-large"]').getBoundingClientRect().width,
          overflow: doc.documentElement.scrollWidth,
        })
      }
      return values
    })
    for (const box of resizeBoxes) {
      results.push({
        name: `live resize ${box.width}px`,
        pass:
          Math.abs(box.shell - Math.min(box.width, 650)) < 1 &&
          Math.abs(box.button - 220) < 1 &&
          Math.abs(box.inline - Math.min(box.width, 650)) < 1 &&
          box.overflow <= box.width + 1,
        details: box,
      })
    }
    const fragment = await page.evaluate(async () => {
      const frame = document.querySelector("iframe")
      frame.style.width = "800px"
      const loaded = new Promise((resolve) =>
        frame.addEventListener("load", resolve, { once: true })
      )
      frame.srcdoc = window.buildMailFrame(
        '<table width="220"><tr><td>Fragment CTA</td></tr></table>',
        "",
        "en"
      )
      await loaded
      return frame.contentDocument.querySelector("table").getBoundingClientRect().width
    })
    results.push({
      name: "fragment keeps 220px table",
      pass: Math.abs(fragment - 220) < 1,
      details: fragment,
    })
    const failed = results.filter((x) => !x.pass)
    for (const result of results)
      console.log(
        `${result.pass ? "PASS" : "FAIL"} ${result.name} ${JSON.stringify(result.details)}`
      )
    console.log(
      JSON.stringify({
        passed: results.length - failed.length,
        failed: failed.length,
        total: results.length,
      })
    )
    assert.equal(failed.length, 0, failed.map((x) => x.name).join("; "))
  } finally {
    await browser?.close()
    await server.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
