import assert from "node:assert/strict"
import test from "node:test"
import { sourceLoader } from "./i18n-test-loader.mjs"

const {
  externalActionAllowed,
  externalBulkFolderName,
  externalMirrorRole,
  externalMoveTargetAllowed,
  externalRoleSet,
} = sourceLoader()("src/lib/external-organize")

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

test("镜像文件夹名能识别系统角色", () => {
  assert.equal(externalMirrorRole(mirrorInbox), "inbox")
  assert.equal(externalMirrorRole(mirrorSpam), "spam")
  assert.equal(externalMirrorRole(mirrorTrash), "trash")
  assert.equal(externalMirrorRole("外部 · Gmail · 存档"), "archive")
  // 本地文件夹与状态不明（已发送/所有邮件）的镜像不参与「当前角色」过滤。
  assert.equal(externalMirrorRole("Inbox"), "")
  assert.equal(externalMirrorRole("收件箱备份"), "")
  assert.equal(externalMirrorRole("外部 · Gmail · 已发送"), "")
})

test("移动到与当前文件夹同角色的目标被过滤", () => {
  // 在 Gmail 收件箱镜像里：不能提供「收件箱」，回收站/垃圾邮件仍可用。
  assert.equal(
    externalMoveTargetAllowed("inbox", gmailRoles, externalMirrorRole(mirrorInbox)),
    false
  )
  assert.equal(
    externalMoveTargetAllowed("trash", gmailRoles, externalMirrorRole(mirrorInbox)),
    true
  )
  // 在镜像垃圾邮件里不能再选「垃圾邮件」，但可以选收件箱。
  assert.equal(externalMoveTargetAllowed("spam", gmailRoles, externalMirrorRole(mirrorSpam)), false)
  assert.equal(externalMoveTargetAllowed("inbox", gmailRoles, externalMirrorRole(mirrorSpam)), true)
  // 没有当前角色时行为与旧版一致（本地邮件不受影响）。
  assert.equal(externalMoveTargetAllowed("inbox", gmailRoles), true)
})

test("外部批量动作用角色/展示名合成镜像名", () => {
  // 远端原名不是镜像名；批量删除/移入移出的方向判断必须靠角色。
  assert.equal(
    externalBulkFolderName("Gmail", {
      name: "[Gmail]/已删除邮件",
      displayName: "已删除邮件",
      role: "trash",
    }),
    "外部 · Gmail · 已删除邮件"
  )
  assert.equal(
    externalBulkFolderName("Gmail", { name: "Junk", displayName: "垃圾邮件", role: "Spam" }),
    "外部 · Gmail · 垃圾邮件"
  )
  assert.equal(
    externalBulkFolderName("Outlook", { name: "Archive", displayName: "归档", role: "archive" }),
    "外部 · Outlook · 归档"
  )
  // 没有 SPECIAL-USE 角色时退回后端翻译过的 displayName 末段。
  assert.equal(
    externalBulkFolderName("QQ", { name: "Deleted Messages", displayName: "已删除邮件" }),
    "外部 · QQ · 已删除邮件"
  )
  assert.equal(
    externalBulkFolderName("", { name: "Projects/2026", displayName: "Projects/2026" }),
    "外部 · 外部邮箱 · 2026"
  )
})
