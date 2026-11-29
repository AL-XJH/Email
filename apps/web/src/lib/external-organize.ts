import { isArchiveFolder, isSpamFolder, isTrashFolder } from "./mail-format"

// 外部导入件只能留在该账号的镜像文件夹里（后端 handleMove 会拒绝其它目标，
// 否则外部视图按 folder_id 过滤后邮件直接“消失”）。前端能提供的移动目标是本地
// 系统文件夹，后端按角色名解析成镜像；账号没有对应角色时（Gmail / QQ 都没有
// \Archive），点了必然 400。这里统一按“该账号远端文件夹里真实存在的角色”判断，
// 避免在菜单里摆一排必失败的动作。
const externalMoveRoles = ["inbox", "archive", "spam", "trash"] as const

export function externalRoleSet(items: { role?: string }[] | undefined): Set<string> {
  const roles = new Set<string>()
  for (const item of items || []) {
    const role = (item.role || "").trim().toLowerCase()
    if (role) roles.add(role)
  }
  return roles
}

export function externalMoveTargetAllowed(
  folderRole: string | undefined,
  roles: ReadonlySet<string>
): boolean {
  const role = (folderRole || "").trim().toLowerCase()
  return (externalMoveRoles as readonly string[]).includes(role) && roles.has(role)
}

export function externalActionAllowed(
  action: "archive" | "trash" | "spam",
  folderName: string,
  roles: ReadonlySet<string>
): boolean {
  // 取消归档 / 移出回收站 / 移出垃圾邮件都是移回收件箱，需要 Inbox 镜像。
  const target =
    action === "archive"
      ? isArchiveFolder(folderName)
      : action === "trash"
        ? isTrashFolder(folderName)
        : isSpamFolder(folderName)
  if (target) return roles.has("inbox")
  return roles.has(action)
}
