package app

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// externalIMAPFolderStateRow 是 external_imap_folder_states 里的一行。
type externalIMAPFolderStateRow struct {
	RemoteFolder  string
	LocalFolderID string
	UIDValidity   uint32
	LastUID       uint32
}

const externalIMAPDetachedFolderSuffix = "（远端已删除）"

// reconcileExternalIMAPFolders 收敛「远端文件夹改名 / 删除」留下的陈旧状态。
//
// 同步以前只按 remote_folder 名字找状态行，于是：
//   - 远端改名：旧状态行永远留着、旧镜像文件夹冻结不再同步，新名字又被当成新文件夹
//     建一个空镜像，两边的邮件看起来都缺一半；
//   - 远端删除：状态行和映射都还在，之后对这封邮件做移动 / 删除 / 标已读一律打向
//     一个已经不存在的文件夹，每次都报错，而且永远好不了。
//
// 这里在每次 LIST 之后对一次账。改名用 UIDVALIDITY 认：它由服务器在文件夹创建时
// 随机生成，改名保持不变，删除后重建会换一个新的。只在「一个消失的名字 + 一个没有
// 状态行的新名字共享同一个 UIDVALIDITY」时才认为是改名，其余一律按删除处理。
func (a *App) reconcileExternalIMAPFolders(ctx context.Context, account externalIMAPAccountRecord, folders []externalIMAPRemoteFolder) {
	// 空 LIST 不可能是「用户把文件夹全删了」，多半是服务器返回空（Gmail 在并发
	// 会话里偶发）。照它删状态会把几千封邮件的映射一起清掉，宁可这一轮不对账。
	if len(folders) == 0 {
		return
	}
	// 后台同步与手动「立即同步」会同时进来：改名不是幂等的，两条路径交错会把
	// 同一份状态行挪两次、把新名字的镜像文件夹删掉又重建。对账本身只有几条
	// SQL，用进程内互斥串行化最省事。
	a.externalIMAPFolderMu.Lock()
	defer a.externalIMAPFolderMu.Unlock()
	states, err := a.externalIMAPFolderStates(ctx, account.ID)
	if err != nil {
		a.log.Warn("external imap folder reconcile skipped", "account", account.ID, "error", err)
		return
	}
	if len(states) == 0 {
		return
	}
	// 身份必须按原样字符串比较：external_imap_messages / external_imap_folder_states
	// 里的 remote_folder 都是原样存的，SQLite 的 = 也区分大小写。这里如果按大写
	// 归一，服务器把 Archive 改成 archive 时会被当成「没变」，状态行不跟着挪，
	// 之后按新名字查不到映射，星标 / 已读回写全部静默失效。
	live := make(map[string]string, len(folders)) // 远端原名 -> 远端原名
	liveValidity := make(map[string]uint32, len(folders))
	for _, folder := range folders {
		key := folder.Name
		if strings.TrimSpace(key) == "" {
			continue
		}
		live[key] = folder.Name
		liveValidity[key] = folder.UIDValidity
	}
	known := make(map[string]bool, len(states))
	for _, state := range states {
		known[state.RemoteFolder] = true
	}
	var gone []externalIMAPFolderStateRow
	var fresh []externalIMAPRemoteFolder
	for _, state := range states {
		if _, ok := live[state.RemoteFolder]; !ok {
			gone = append(gone, state)
		}
	}
	if len(gone) == 0 {
		return
	}
	for _, folder := range folders {
		key := folder.Name
		if known[key] {
			continue
		}
		fresh = append(fresh, folder)
	}
	// 同一个 UIDVALIDITY 恰好一个消失、一个新出现 => 改名。
	renames := map[int]int{} // gone 下标 -> fresh 下标
	if len(fresh) > 0 {
		type pair struct{ gone, fresh []int }
		byValidity := map[uint32]*pair{}
		for i, state := range gone {
			if state.UIDValidity == 0 {
				continue
			}
			entry, ok := byValidity[state.UIDValidity]
			if !ok {
				entry = &pair{}
				byValidity[state.UIDValidity] = entry
			}
			entry.gone = append(entry.gone, i)
		}
		for i, folder := range fresh {
			if folder.UIDValidity == 0 {
				continue
			}
			if entry, ok := byValidity[folder.UIDValidity]; ok {
				entry.fresh = append(entry.fresh, i)
			}
		}
		for _, entry := range byValidity {
			if len(entry.gone) == 1 && len(entry.fresh) == 1 {
				renames[entry.gone[0]] = entry.fresh[0]
			}
		}
	}
	for i, state := range gone {
		if j, ok := renames[i]; ok {
			a.renameExternalIMAPFolderState(ctx, account, state, fresh[j].Name)
			continue
		}
		if state.UIDValidity == 0 {
			// 状态行的 UIDVALIDITY 是 0（STATUS 失败时写进去的）。没有它就无法
			// 判断「这个名字消失」是不是改名，按删除处理会把还存在的文件夹断开、
			// 清掉全部映射，下一轮再整箱重导一遍。宁可这一轮留着不动。
			a.log.Warn("external imap folder vanish not confirmed: unknown uid validity", "account", account.ID, "folder", state.RemoteFolder)
			continue
		}
		a.detachExternalIMAPFolder(ctx, account, state)
	}
}

func (a *App) externalIMAPFolderStates(ctx context.Context, accountID string) ([]externalIMAPFolderStateRow, error) {
	rows, err := a.db.QueryContext(ctx, `SELECT remote_folder, COALESCE(local_folder_id,''), uid_validity, last_uid
		FROM external_imap_folder_states WHERE account_id=?`, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []externalIMAPFolderStateRow
	for rows.Next() {
		var row externalIMAPFolderStateRow
		var uidValidity, lastUID int64
		if err := rows.Scan(&row.RemoteFolder, &row.LocalFolderID, &uidValidity, &lastUID); err != nil {
			return nil, err
		}
		row.UIDValidity = uint32(uidValidity)
		row.LastUID = uint32(lastUID)
		out = append(out, row)
	}
	return out, rows.Err()
}

// renameExternalIMAPFolderState 把旧名字的状态行、映射、待重试、墓碑、隐藏标记一起
// 挪到新名字下。映射必须跟着挪：UIDVALIDITY 没变意味着 UID 仍然指向同一封信，
// 挪过去之后移动 / 删除 / 写标记立刻就能打到新名字上，不用重下一遍邮件。
func (a *App) renameExternalIMAPFolderState(ctx context.Context, account externalIMAPAccountRecord, state externalIMAPFolderStateRow, target string) {
	now := a.now().UTC().Format(time.RFC3339Nano)
	var orphanLocalFolderID string
	_ = a.db.QueryRowContext(ctx, `SELECT COALESCE(local_folder_id,'') FROM external_imap_folder_states WHERE account_id=? AND remote_folder=?`,
		account.ID, target).Scan(&orphanLocalFolderID)
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
		return
	}
	defer func() { _ = tx.Rollback() }()
	// 新名字在改名被识别之前可能已经同步过几封（先建了空镜像）。先把两边的 (uid_validity, uid) 都读出来，在 Go 里求交集再逐条删：自引用
	// 的 DELETE ... WHERE EXISTS (SELECT ... FROM 同表) 在 MySQL 上是 1093；
	// 而同 (uid_validity,uid) 的行以旧名字那份为准，否则下面的 UPDATE 撞主键。
	type mappingKey struct {
		validity uint32
		uid      uint32
	}
	readKeys := func(folder string) ([]mappingKey, error) {
		rows, err := tx.QueryContext(ctx, `SELECT uid_validity, uid FROM external_imap_messages WHERE account_id=? AND remote_folder=?`, account.ID, folder)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var keys []mappingKey
		for rows.Next() {
			var key mappingKey
			if err := rows.Scan(&key.validity, &key.uid); err != nil {
				return nil, err
			}
			keys = append(keys, key)
		}
		return keys, rows.Err()
	}
	sourceKeys, err := readKeys(state.RemoteFolder)
	if err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
		return
	}
	targetKeys, err := readKeys(target)
	if err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
		return
	}
	keep := make(map[mappingKey]bool, len(sourceKeys))
	for _, key := range sourceKeys {
		keep[key] = true
	}
	for _, key := range targetKeys {
		if !keep[key] {
			continue
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM external_imap_messages WHERE account_id=? AND remote_folder=? AND uid_validity=? AND uid=?`,
			account.ID, target, key.validity, key.uid); err != nil {
			a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
			return
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE external_imap_messages SET remote_folder=?, updated_at=? WHERE account_id=? AND remote_folder=?`,
		target, now, account.ID, state.RemoteFolder); err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
		return
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM external_imap_folder_states WHERE account_id=? AND remote_folder=?`, account.ID, target); err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
		return
	}
	if _, err := tx.ExecContext(ctx, `UPDATE external_imap_folder_states SET remote_folder=?, updated_at=? WHERE account_id=? AND remote_folder=?`,
		target, now, account.ID, state.RemoteFolder); err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
		return
	}
	for _, table := range []string{"external_imap_pending_fetches", "external_imap_deleted_messages"} {
		if _, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE account_id=? AND remote_folder=?`, table), account.ID, target); err != nil {
			a.log.Warn("external imap folder rename failed", "account", account.ID, "table", table, "error", err)
			return
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf(`UPDATE %s SET remote_folder=? WHERE account_id=? AND remote_folder=?`, table), target, account.ID, state.RemoteFolder); err != nil {
			a.log.Warn("external imap folder rename failed", "account", account.ID, "table", table, "error", err)
			return
		}
	}
	// 隐藏标记跟着名字走，否则藏起来的文件夹改名后会重新冒出来。
	if _, err := tx.ExecContext(ctx, `DELETE FROM external_imap_hidden_folders WHERE account_id=? AND remote_folder=?`, account.ID, target); err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "error", err)
		return
	}
	if _, err := tx.ExecContext(ctx, `UPDATE external_imap_hidden_folders SET remote_folder=? WHERE account_id=? AND remote_folder=?`, target, account.ID, state.RemoteFolder); err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "error", err)
		return
	}
	if err := tx.Commit(); err != nil {
		a.log.Warn("external imap folder rename failed", "account", account.ID, "from", state.RemoteFolder, "to", target, "error", err)
		return
	}
	// 改名被识别之前为新名字建的空镜像文件夹现在没人引用了：留着会在侧栏多一个
	// 同名空文件夹，而 folders 表还有 UNIQUE(mailbox_id,name)，不删掉旧镜像改不过名。
	if orphanLocalFolderID != "" && orphanLocalFolderID != state.LocalFolderID {
		// 一条语句里带「没有邮件」条件：先 COUNT 再 DELETE 的话，中间并发导入
		// 一封信就会被 folders 的 ON DELETE CASCADE 连邮件一起删掉。
		if _, err := a.db.ExecContext(ctx, `DELETE FROM folders WHERE id=? AND mailbox_id=? AND NOT EXISTS (SELECT 1 FROM messages WHERE folder_id=?)`,
			orphanLocalFolderID, account.MailboxID, orphanLocalFolderID); err != nil {
			a.log.Warn("failed to delete orphaned external imap folder", "folder", orphanLocalFolderID, "error", err)
		}
	}
	a.log.Info("external imap folder renamed on server", "account", account.ID, "from", state.RemoteFolder, "to", target)
}

// detachExternalIMAPFolder 处理远端文件夹已被删除的情况。
//
// 本地邮件和本地文件夹都保留——那是用户的数据，远端删了不该顺手清空本地。
// 只断开关联：状态行、映射、待重试、墓碑、隐藏标记全清，之后这些邮件在本地当作
// 普通邮件（可以移动、删除、加星），不会再对着已消失的远端名字发命令。
func (a *App) detachExternalIMAPFolder(ctx context.Context, account externalIMAPAccountRecord, state externalIMAPFolderStateRow) {
	var localName string
	if state.LocalFolderID != "" {
		err := a.db.QueryRowContext(ctx, `SELECT name FROM folders WHERE id=? AND mailbox_id=?`, state.LocalFolderID, account.MailboxID).Scan(&localName)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			// 名字读不出来时不能继续：状态行一旦删掉就再也没有机会给镜像文件夹改名，
			// 用户只会看到它停在外部名字下、怎么点都没有反应。留给下一轮重试。
			a.log.Warn("external imap folder detach skipped", "account", account.ID, "folder", state.RemoteFolder, "error", err)
			return
		}
	}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		a.log.Warn("external imap folder detach failed", "account", account.ID, "folder", state.RemoteFolder, "error", err)
		return
	}
	defer func() { _ = tx.Rollback() }()
	statements := []struct {
		query string
		args  []any
	}{
		{`DELETE FROM external_imap_folder_states WHERE account_id=? AND remote_folder=?`, []any{account.ID, state.RemoteFolder}},
		{`DELETE FROM external_imap_messages WHERE account_id=? AND remote_folder=?`, []any{account.ID, state.RemoteFolder}},
		{`DELETE FROM external_imap_pending_fetches WHERE account_id=? AND remote_folder=?`, []any{account.ID, state.RemoteFolder}},
		{`DELETE FROM external_imap_deleted_messages WHERE account_id=? AND remote_folder=?`, []any{account.ID, state.RemoteFolder}},
		{`DELETE FROM external_imap_hidden_folders WHERE account_id=? AND remote_folder=?`, []any{account.ID, state.RemoteFolder}},
	}
	for _, statement := range statements {
		if _, err := tx.ExecContext(ctx, statement.query, statement.args...); err != nil {
			a.log.Warn("external imap folder detach failed", "account", account.ID, "folder", state.RemoteFolder, "error", err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		a.log.Warn("external imap folder detach failed", "account", account.ID, "folder", state.RemoteFolder, "error", err)
		return
	}
	if localName != "" {
		a.markDetachedExternalIMAPFolder(ctx, account.MailboxID, state.LocalFolderID, localName)
	}
	a.log.Info("external imap folder disappeared on server, kept local copies", "account", account.ID, "folder", state.RemoteFolder, "messages_folder", state.LocalFolderID)
}

// markDetachedExternalIMAPFolder 给断开关联的镜像文件夹改名，免得用户以为它还在同步。
func (a *App) markDetachedExternalIMAPFolder(ctx context.Context, mailboxID, folderID, name string) {
	base := strings.TrimSpace(name)
	if base == "" || folderID == "" {
		return
	}
	if strings.HasSuffix(base, externalIMAPDetachedFolderSuffix) {
		return
	}
	var candidate string
	for attempt := 1; ; attempt++ {
		switch {
		case attempt == 1:
			candidate = base + externalIMAPDetachedFolderSuffix
		case attempt <= 20:
			candidate = fmt.Sprintf("%s%s %d", base, externalIMAPDetachedFolderSuffix, attempt)
		case attempt == 21:
			// 20 个「…（远端已删除） N」都被占了，退回带文件夹 ID 的名字：
			// 不能再拿一个没查重过的候选去 UPDATE，撞 UNIQUE(mailbox_id,name)
			// 的话状态行已经清掉，名称却还是外部名字。
			candidate = fmt.Sprintf("%s%s %s", base, externalIMAPDetachedFolderSuffix, folderID)
		default:
			a.log.Warn("failed to rename detached external imap folder: no free name", "folder", folderID)
			return
		}
		var clash string
		err := a.db.QueryRowContext(ctx, `SELECT id FROM folders WHERE mailbox_id=? AND name=? AND id<>?`, mailboxID, candidate, folderID).Scan(&clash)
		if errors.Is(err, sql.ErrNoRows) {
			break
		}
		if err != nil {
			a.log.Warn("failed to rename detached external imap folder", "folder", folderID, "error", err)
			return
		}
	}
	if _, err := a.db.ExecContext(ctx, `UPDATE folders SET name=? WHERE id=? AND mailbox_id=?`, candidate, folderID, mailboxID); err != nil {
		a.log.Warn("failed to rename detached external imap folder", "folder", folderID, "error", err)
	}
}
