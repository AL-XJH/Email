import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { inlineImageSources } = sourceLoader()("src/lib/mail-format")

const message = {
  id: "msg_1",
  attachments: [
    {
      id: "att_logo",
      filename: "logo.png",
      contentType: "image/png",
      contentId: "Logo@Example.Test",
    },
    {
      id: "att_doc",
      filename: "invoice.pdf",
      contentType: "application/pdf",
      contentId: "doc@example.test",
    },
  ],
}

test("Content-ID 原样与大小写别名都映射到 ?inline=1 地址", () => {
  const sources = inlineImageSources(message)
  assert.equal(sources["Logo@Example.Test"], "/api/mail/attachments/att_logo?inline=1")
  assert.equal(sources["logo@example.test"], "/api/mail/attachments/att_logo?inline=1")
})

test("非图片附件即使带 Content-ID 也不进映射", () => {
  const sources = inlineImageSources(message)
  assert.equal(sources["doc@example.test"], undefined)
  assert.equal("att_doc" in sources, false)
})

// Content-ID 由发件人控制。普通对象上 cid:constructor / cid:__proto__ 会命中
// Object.prototype，正文里的图会被改写成 "function Object() {...}" 之类的
// 垃圾 src（不会执行，但请求 404 且看起来像应用坏了）。
test("原型链上的键不会变成图片地址", () => {
  const sources = inlineImageSources(message)
  for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.equal(sources[key], undefined, `prototype key ${key} leaked into cid map`)
  }
})

test("外部账号邮件的内嵌图走账号附件路由", () => {
  const sources = inlineImageSources({ ...message, externalAccountId: "acct_1" })
  assert.equal(
    sources["logo@example.test"],
    "/api/mail/external-accounts/acct_1/attachments/msg_1/att_logo?inline=1"
  )
})
