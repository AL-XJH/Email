import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { clampPageIndex } = sourceLoader()("src/lib/mail-pagination")

test("页数收缩时索引跟到最后一页", () => {
  assert.equal(clampPageIndex(2, 1), 0)
  assert.equal(clampPageIndex(1, 2), 1)
  assert.equal(clampPageIndex(5, 3), 2)
})

test("数据还没到（没有 pages）时不重置用户所在页码", () => {
  assert.equal(clampPageIndex(2, 0), 2)
})

test("非法/负索引归一到第一页", () => {
  assert.equal(clampPageIndex(-1, 3), 0)
  assert.equal(clampPageIndex(Number.NaN, 3), 0)
})

test("页脚按收缩后的索引计算范围，不再出现 31–30", () => {
  const pageSize = 30
  const itemCount = 30
  const totalCount = 30
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const index = clampPageIndex(2, totalPages)
  const start = itemCount > 0 ? index * pageSize + 1 : 0
  const end = itemCount > 0 ? Math.min(totalCount, start + itemCount - 1) : 0
  assert.equal(`${start}–${end} / ${totalCount}`, "1–30 / 30")
  assert.equal(index + 1, 1)
})
