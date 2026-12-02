import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { paddingNeedsMobileFlush } = sourceLoader()("src/lib/mobile-padding")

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
