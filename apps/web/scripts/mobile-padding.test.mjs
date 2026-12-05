import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { mobileFlushSelectors, paddingNeedsMobileFlush } = sourceLoader()("src/lib/mobile-padding")

test("纵向 >24 但横向 16 的简写不触发压平", () => {
  assert.equal(paddingNeedsMobileFlush("padding: 32px 16px"), false)
})

test("四值简写只看左右分量", () => {
  assert.equal(paddingNeedsMobileFlush("padding: 32px 12px 32px 12px"), false)
  assert.equal(paddingNeedsMobileFlush("padding: 0 32px 0 12px"), true)
})

test("四边都大的简写仍然压平", () => {
  assert.equal(paddingNeedsMobileFlush("padding: 40px"), true)
})

test("只有 padding-top 不触发", () => {
  assert.equal(paddingNeedsMobileFlush("padding-top: 40px"), false)
})

test("单独 padding-left/right >24 触发", () => {
  assert.equal(paddingNeedsMobileFlush("padding-left: 30px"), true)
  assert.equal(paddingNeedsMobileFlush("padding-right: 30px"), true)
  assert.equal(paddingNeedsMobileFlush("padding-left: 12px"), false)
})

test("多条声明里任意一条横向超阈值即触发", () => {
  assert.equal(paddingNeedsMobileFlush("color: red; padding: 8px 30px; margin: 0"), true)
  assert.equal(paddingNeedsMobileFlush("padding: 8px 12px; padding-top: 40px"), false)
})

test("带 !important 与单位混合也能解析", () => {
  assert.equal(paddingNeedsMobileFlush("padding: 32px 40px !important"), true)
  assert.equal(paddingNeedsMobileFlush("padding: 2em 12px"), false)
})

test("em/rem 依赖字号，解析阶段无法换算，跳过不误判", () => {
  assert.equal(paddingNeedsMobileFlush("padding: 2rem"), false)
  assert.equal(paddingNeedsMobileFlush("padding: 40em"), false)
  assert.equal(paddingNeedsMobileFlush("padding-left: 30rem"), false)
})

test("字符串和 data URI 里的 @ 不会吞掉后面的规则", () => {
  assert.deepEqual(mobileFlushSelectors('.a { content: "@" }\n.b { padding: 0 40px }'), [".b"])
  assert.deepEqual(
    mobileFlushSelectors(".a { background: url(foo@bar.png) }\n.b { padding: 0 40px }"),
    [".b"]
  )
})

test("@media 整块跳过，后续普通规则照常扫描", () => {
  const css = "@media (max-width: 600px) { .a { padding: 0 40px } } .b { padding: 0 40px }"
  assert.deepEqual(mobileFlushSelectors(css), [".b"])
})
