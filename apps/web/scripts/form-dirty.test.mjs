import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { hasUnsavedChanges } = sourceLoader()("src/lib/form-dirty")

function control(overrides = {}) {
  return {
    name: "siteTitle",
    type: "text",
    value: "LanQin Email",
    defaultValue: "LanQin Email",
    checked: false,
    defaultChecked: false,
    disabled: false,
    readOnly: false,
    hidden: false,
    fileCount: 0,
    ...overrides,
  }
}

test("未改动的可见控件不算脏", () => {
  assert.equal(hasUnsavedChanges([control()]), false)
})

test("文本框值与首次渲染不同才算脏", () => {
  assert.equal(hasUnsavedChanges([control({ value: "新标题" })]), true)
})

test("隐藏、禁用、只读、无 name 的控件被忽略", () => {
  const controls = [
    control({ value: "x", hidden: true }),
    control({ value: "x", disabled: true }),
    control({ value: "x", readOnly: true }),
    control({ value: "x", name: "" }),
  ]
  assert.equal(hasUnsavedChanges(controls), false)
})

test("勾选框按 checked/defaultChecked 判断", () => {
  assert.equal(hasUnsavedChanges([control({ type: "checkbox", checked: true })]), true)
  assert.equal(
    hasUnsavedChanges([control({ type: "checkbox", checked: true, defaultChecked: true })]),
    false
  )
})

test("只有选了文件才算脏", () => {
  assert.equal(hasUnsavedChanges([control({ type: "file" })]), false)
  assert.equal(hasUnsavedChanges([control({ type: "file", fileCount: 1 })]), true)
})
