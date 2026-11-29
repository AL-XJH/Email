import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

// 外部账号的归档/垃圾邮件/回收站文件夹是「外部 · Outlook · 存档」这种镜像名，
// 系统文件夹只有 Archive/Spam/Trash。裸的中文名可能是用户自建文件夹，不能按
// 系统文件夹处理（否则会永久删除、显示「移出垃圾邮件」或改走错误的移动目标）。
const { isArchiveFolder, isSpamFolder, isTrashFolder } = sourceLoader({
  window: { localStorage: { getItem: () => "zh-CN" }, navigator: { language: "zh-CN" } },
})("src/lib/mail-format.ts")

test("isArchiveFolder recognizes only system and mirrored archive folders", () => {
  for (const name of [
    "Archive",
    "archive",
    "Archives",
    "外部 · Outlook · 存档",
    "外部 · Gmail · 归档",
    "外部 · Gmail · 已归档",
  ]) {
    assert.equal(isArchiveFolder(name), true, name)
  }
  for (const name of [
    "",
    "Inbox",
    "收件箱",
    "外部 · Outlook · 收件箱",
    "外部 · Gmail · 已删除邮件",
    "归档项目",
    "外部 · Gmail · 归档项目",
    "All Mail",
    "所有邮件",
    "归档",
    "存档",
    "已归档",
  ]) {
    assert.equal(isArchiveFolder(name), false, name)
  }
})

test("isSpamFolder ignores user folders with Chinese spam aliases", () => {
  for (const name of [
    "Spam",
    "spam",
    "Junk",
    "外部 · Gmail · 垃圾邮件",
    "外部 · Gmail · Junk Email",
  ]) {
    assert.equal(isSpamFolder(name), true, name)
  }
  for (const name of [
    "",
    "INBOX",
    "收件箱",
    "垃圾邮件",
    "垃圾箱",
    "垃圾邮件备份",
    "外部 · Gmail · 垃圾邮件备份",
  ]) {
    assert.equal(isSpamFolder(name), false, name)
  }
})

test("isTrashFolder ignores user folders with Chinese trash aliases", () => {
  for (const name of [
    "Trash",
    "trash",
    "外部 · Gmail · 已删除邮件",
    "外部 · QQ邮箱 · Deleted Messages",
    "外部 · 163邮箱 · 回收站",
  ]) {
    assert.equal(isTrashFolder(name), true, name)
  }
  for (const name of [
    "",
    "INBOX",
    "收件箱",
    "已删除",
    "已删除邮件",
    "回收站",
    "Deleted",
    "Deleted Messages",
    "Deleted 2024",
    "已删除的账单",
    "外部 · Gmail · 已删除的账单",
  ]) {
    assert.equal(isTrashFolder(name), false, name)
  }
})
