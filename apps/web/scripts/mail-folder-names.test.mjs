import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

// 外部账号的归档文件夹是镜像名「外部 · Outlook · 存档」，系统文件夹只有
// Archive；详情按钮/右键菜单用 isArchiveFolder 判断要不要显示「取消归档」。
const { isArchiveFolder } = sourceLoader({
  window: { localStorage: { getItem: () => "zh-CN" }, navigator: { language: "zh-CN" } },
})("src/lib/mail-format.ts")

test("isArchiveFolder recognizes system and mirrored archive folders", () => {
  for (const name of ["Archive", "archive", "Archives", "归档", "存档", "已归档", "外部 · Outlook · 存档", "外部 · Gmail · 归档"]) {
    assert.equal(isArchiveFolder(name), true, name)
  }
  for (const name of ["", "Inbox", "收件箱", "外部 · Outlook · 收件箱", "外部 · Gmail · 已删除邮件", "归档项目", "外部 · Gmail · 归档项目", "All Mail", "所有邮件"]) {
    assert.equal(isArchiveFolder(name), false, name)
  }
})
