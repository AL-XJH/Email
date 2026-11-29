import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const { externalActionAllowed, externalMoveTargetAllowed, externalRoleSet } = sourceLoader()(
  "src/lib/external-organize"
)

// Gmail 远端文件夹：\All / \Junk / \Trash / \Sent / \Drafts，没有 \Archive。
const gmailRoles = externalRoleSet([
  { role: "Inbox" },
  { role: "Sent" },
  { role: "Drafts" },
  { role: "Spam" },
  { role: "Trash" },
  { role: "All" },
])

// Outlook / Dovecot 风格的账号带归档文件夹。
const archiveRoles = externalRoleSet([{ role: "Inbox" }, { role: "Archive" }, { role: "Trash" }])

const mirrorInbox = "外部 · Gmail · 收件箱"
const mirrorTrash = "外部 · Gmail · 已删除邮件"
const mirrorSpam = "外部 · Gmail · 垃圾邮件"

test("角色集合统一小写并忽略空值", () => {
  assert.deepEqual(
    [...externalRoleSet([{ role: "Archive" }, { role: "" }, {}, { role: " Spam " }])].sort(),
    ["archive", "spam"]
  )
})

test("Gmail 没有归档角色时归档动作不可用", () => {
  assert.equal(externalActionAllowed("archive", mirrorInbox, gmailRoles), false)
  // 已经在归档文件夹里的邮件可以“取消归档”（只要 Inbox 镜像存在）。
  assert.equal(externalActionAllowed("archive", "外部 · Gmail · 归档", gmailRoles), true)
})

test("有归档角色的账号可以归档", () => {
  assert.equal(externalActionAllowed("archive", mirrorInbox, archiveRoles), true)
})

test("回收站/垃圾邮件按当前文件夹切换方向", () => {
  assert.equal(externalActionAllowed("trash", mirrorInbox, gmailRoles), true)
  assert.equal(externalActionAllowed("trash", mirrorTrash, gmailRoles), true)
  assert.equal(externalActionAllowed("spam", mirrorInbox, gmailRoles), true)
  assert.equal(externalActionAllowed("spam", mirrorSpam, gmailRoles), true)
  // 没有对应镜像角色的账号不能提供该动作。
  assert.equal(
    externalActionAllowed("spam", mirrorInbox, externalRoleSet([{ role: "Inbox" }])),
    false
  )
})

test("移动目标只允许该账号真实存在的镜像角色", () => {
  assert.equal(externalMoveTargetAllowed("inbox", gmailRoles), true)
  assert.equal(externalMoveTargetAllowed("Spam", gmailRoles), true)
  assert.equal(externalMoveTargetAllowed("archive", gmailRoles), false)
  assert.equal(externalMoveTargetAllowed("receipts", gmailRoles), false)
  assert.equal(externalMoveTargetAllowed("archive", archiveRoles), true)
})

test("角色集合为空（文件夹快照未加载）时不放行任何外部移动", () => {
  const empty = externalRoleSet(undefined)
  assert.equal(externalMoveTargetAllowed("inbox", empty), false)
  assert.equal(externalActionAllowed("archive", mirrorInbox, empty), false)
})
