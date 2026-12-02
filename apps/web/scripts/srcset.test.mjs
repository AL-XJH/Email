import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { parseSrcset, rebuildSrcsetWithoutRemote } = sourceLoader()("src/lib/srcset")

const isRemote = (value) => {
  const trimmed = value.trim()
  return trimmed !== "" && !/^data:/i.test(trimmed) && !/^cid:/i.test(trimmed)
}

const GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="

test("data URI 内部的逗号不是候选分隔符", () => {
  const candidates = parseSrcset(`${GIF} 1x, ${GIF} 2x`)
  assert.equal(candidates.length, 2)
  assert.equal(candidates[0].url, GIF)
  assert.equal(candidates[0].descriptor, "1x")
  assert.equal(candidates[1].descriptor, "2x")
})

test("纯 data: 的 srcset 原样保留", () => {
  const value = `${GIF} 1x, ${GIF} 2x`
  assert.equal(rebuildSrcsetWithoutRemote(value, isRemote), null)
})

test("混合候选只删掉远程那一条，data: 候选保留", () => {
  const value = `${GIF} 1x, https://tracker.example/x.png 2x`
  const rebuilt = rebuildSrcsetWithoutRemote(value, isRemote)
  assert.equal(rebuilt, `${GIF} 1x`)
})

test("全是远程候选时返回空串（调用方删除属性）", () => {
  assert.equal(
    rebuildSrcsetWithoutRemote("https://a.example/1.png 1x, //b.example/2.png 2x", isRemote),
    ""
  )
})

test("无 descriptor 的候选也能正确分词", () => {
  const candidates = parseSrcset("https://a.example/1.png, https://b.example/2.png")
  // 用 join 而不是 deepEqual：源码在 vm 沙箱里编译，数组原型跨 realm 不一致。
  assert.equal(
    candidates.map((candidate) => candidate.url).join("|"),
    "https://a.example/1.png|https://b.example/2.png"
  )
})

test("逗号后没有空白时按规范留在 URL 内（不是分隔符）", () => {
  const candidates = parseSrcset("https://a.example/1.png,https://b.example/2.png")
  assert.equal(candidates.length, 1)
  assert.equal(String(candidates[0].url), "https://a.example/1.png,https://b.example/2.png")
})
