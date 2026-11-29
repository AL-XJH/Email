import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { sourceLoader, webRoot } from "./i18n-test-loader.mjs"

const load = sourceLoader({})
const { MAX_ATTACHMENT_COUNT, MAX_TOTAL_ATTACHMENT_BYTES, attachmentLimitProblem } = load(
  "src/lib/mail-size.ts"
)

const mib = 1024 * 1024
const file = (size) => ({ size })
const limits = {
  maxCount: MAX_ATTACHMENT_COUNT,
  maxFileBytes: 0,
  maxTotalBytes: MAX_TOTAL_ATTACHMENT_BYTES,
}

// 前端上限必须跟后端 maxAttachmentsPerMessage 一致，否则「预检通过、服务端
// 400」又会回来。这里是跨语言契约，读 Go 源码里的常量而不是再抄一遍数字。
test("attachment count cap matches the backend constant", () => {
  const go = fs.readFileSync(
    path.join(webRoot, "..", "..", "apps/api/internal/app/mail_handlers.go"),
    "utf8"
  )
  const match = go.match(/const maxAttachmentsPerMessage = (\d+)/)
  assert.ok(match, "backend maxAttachmentsPerMessage not found")
  assert.equal(MAX_ATTACHMENT_COUNT, Number(match[1]))
})

// 转发带 21 个附件的邮件：附件直接进写作窗口，不经过「添加附件」的 20 个上限。
test("forwarding a message with 21 attachments is rejected before sending", () => {
  assert.equal(attachmentLimitProblem(Array.from({ length: 21 }, () => file(1)), limits), "count")
})

test("a message at the attachment cap is allowed", () => {
  assert.equal(attachmentLimitProblem(Array.from({ length: 20 }, () => file(1)), limits), null)
})

test("a single file above the permission-group limit is rejected", () => {
  assert.equal(
    attachmentLimitProblem([file(26 * mib)], { ...limits, maxFileBytes: 25 * mib }),
    "file-size"
  )
  // 0 = 不限（权限组没设上限），不能把 0 当成 0 字节上限。
  assert.equal(attachmentLimitProblem([file(mib)], { ...limits, maxFileBytes: 0 }), null)
})

test("attachments over the total budget are rejected", () => {
  assert.equal(
    attachmentLimitProblem([file(20 * mib), file(6 * mib)], limits),
    "total-size"
  )
})

// 数量与大小同时超限时要先报数量：用户删掉一个附件后还有明确的下一步。
test("count is reported before size problems", () => {
  assert.equal(
    attachmentLimitProblem(
      [...Array.from({ length: 21 }, () => file(1)), file(99 * mib)],
      { ...limits, maxFileBytes: 10 * mib }
    ),
    "count"
  )
})
