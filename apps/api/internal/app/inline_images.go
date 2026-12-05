package app

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// inlineImageMigrationMarker 记录内嵌图修复是否已经跑过。历史邮件需要重读
// 原始 MIME 才能把丢掉的 cid: 引用补回来，这个动作只做一次。
const inlineImageMigrationMarker = "inlineImageCIDs"

type legacyInlineImageRow struct {
	id      string
	rawPath string
}

var contentIDHeaderName = []byte("content-id:")

// containsFoldBytes 只做 ASCII 大小写不敏感查找，避免为找头部名把整封
// 原始 MIME（含全部 base64 附件）复制成一份小写副本。
func containsFoldBytes(data, needle []byte) bool {
	if len(needle) == 0 {
		return true
	}
	for i := 0; i+len(needle) <= len(data); i++ {
		if data[i] != 'c' && data[i] != 'C' {
			continue
		}
		matched := true
		for j := range needle {
			b := data[i+j]
			if b >= 'A' && b <= 'Z' {
				b += 'a' - 'A'
			}
			if b != needle[j] {
				matched = false
				break
			}
		}
		if matched {
			return true
		}
	}
	return false
}

type legacyAttachmentRow struct {
	id          string
	filename    string
	size        int64
	storagePath string
	used        bool
}

// attachmentFileMatchesBytes 比对磁盘上的附件与刚从原文解出的字节。
// 迁移的候选只能按 filename+size 缩小范围（旧库没有 content_id），
// 同名同大小的两张内嵌图必须再比内容才不会张冠李戴。
// 路径先过附件根目录校验：数据库里的路径写脏时不能拿来做任意文件读取。
func (a *App) attachmentFileMatchesBytes(storagePath string, want []byte) (bool, error) {
	root := filepath.Join(a.config().DataDir, "attachments")
	if ok, err := pathIsUnderRoot(root, storagePath); err != nil || !ok {
		return false, errors.New("attachment path outside attachments root")
	}
	have, err := os.ReadFile(storagePath)
	if err != nil {
		return false, err
	}
	return bytes.Equal(have, want), nil
}

// migrateInlineImageContentIDs 修复旧版本留下的两类内嵌图数据：
//
//  1. 旧的 HTML 消毒器把 <img src="cid:…"> 的 src 整条删掉，正文里的内嵌图
//     引用在入库时就已经丢失；
//  2. attachments 表没有 content_id，阅读器无法把 cid 映射到具体附件。
//
// 只处理 raw_path 非空且有附件的邮件：重新解析原始 MIME，把 body_html 换回
// 保留 cid 的版本，并按 filename+size 给缺失 content_id 的附件行补值。
// marker 写入后不再执行；单封坏信只跳过该封，不阻塞启动。
func (a *App) migrateInlineImageContentIDs(ctx context.Context) error {
	var marker string
	err := a.db.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key=?`, inlineImageMigrationMarker).Scan(&marker)
	if err == nil && marker == "v1" {
		return nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}

	rows, err := a.db.QueryContext(ctx, `SELECT id,raw_path FROM messages
		WHERE COALESCE(raw_path,'')<>'' AND has_attachments=1`)
	if err != nil {
		return err
	}
	var candidates []legacyInlineImageRow
	for rows.Next() {
		var item legacyInlineImageRow
		if err := rows.Scan(&item.id, &item.rawPath); err != nil {
			rows.Close()
			return err
		}
		candidates = append(candidates, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	updatedMessages, updatedAttachments := 0, 0
	deferred, skipped := 0, 0
	now := a.now().UTC().Format(time.RFC3339Nano)
	for _, item := range candidates {
		if ok, err := a.pathIsUnderMaildirRoot(item.rawPath); err != nil || !ok {
			// 路径暂时不可判定（根目录挂载未就绪/配置不一致）时不能写 marker，
			// 否则这批邮件的内嵌图引用永久修不回来。
			deferred++
			continue
		}
		raw, err := os.ReadFile(item.rawPath)
		if err != nil {
			// 只有 Maildir 根目录本身不可用才可能是挂载还没就绪；根目录在、
			// 单个 raw 文件不见了属于永久缺失（清理、部分恢复），重试也不会
			// 变好，不能因此让这次一次性迁移永远不写 marker。
			if _, rootErr := os.Stat(a.config().MaildirRoot); rootErr != nil {
				deferred++
			} else {
				skipped++
				if a.log != nil {
					a.log.Warn("inline image migration skipped unreadable message", "message", item.id, "path", item.rawPath, "error", err)
				}
			}
			continue
		}
		// Content-ID 头大小写由发件端决定，查找时不区分大小写。
		if !containsFoldBytes(raw, contentIDHeaderName) {
			continue
		}
		parsed, attachments, err := a.parseMaildirMessage(raw, "")
		if err != nil {
			// 文件读得到、但 MIME 解析不了：重试也不会变好，因此不拦 marker，
			// 但必须留痕——以前这里静默 continue，那封信的内嵌图修不回来也
			// 查不出原因。
			skipped++
			if a.log != nil {
				a.log.Warn("inline image migration skipped unparsable message", "message", item.id, "path", item.rawPath, "error", err)
			}
			continue
		}
		attRows, err := a.db.QueryContext(ctx, `SELECT id,filename,size_bytes,storage_path,COALESCE(content_id,'') FROM attachments WHERE message_id=?`, item.id)
		if err != nil {
			return err
		}
		var existing []legacyAttachmentRow
		hasContentID := false
		for attRows.Next() {
			var row legacyAttachmentRow
			var contentID string
			if err := attRows.Scan(&row.id, &row.filename, &row.size, &row.storagePath, &contentID); err != nil {
				attRows.Close()
				return err
			}
			if contentID != "" {
				hasContentID = true
			} else {
				existing = append(existing, row)
			}
		}
		if err := attRows.Err(); err != nil {
			attRows.Close()
			return err
		}
		attRows.Close()
		matched := 0
		for _, attachment := range attachments {
			contentID := strings.TrimSpace(attachment.ContentID)
			if contentID == "" {
				continue
			}
			decoded, err := attachment.contentBytes()
			if err != nil {
				skipped++
				if a.log != nil {
					a.log.Warn("inline image migration skipped undecodable attachment", "message", item.id, "attachment", attachment.Filename, "error", err)
				}
				continue
			}
			name := sanitizeAttachmentFilename(attachment.Filename)
			for i := range existing {
				if existing[i].used || existing[i].filename != name || existing[i].size != int64(len(decoded)) {
					continue
				}
				// 同名同大小的两张内嵌图（两个 logo.png、表格 spacer）只有
				// 比对字节才能分清；按顺序分配会把 Content-ID 张冠李戴，
				// 正文里的图串位。
				same, err := a.attachmentFileMatchesBytes(existing[i].storagePath, decoded)
				if err != nil {
					if a.log != nil {
						a.log.Warn("inline image migration could not compare attachment bytes", "message", item.id, "attachment", existing[i].id, "error", err)
					}
					continue
				}
				if !same {
					continue
				}
				if _, err := a.db.ExecContext(ctx, `UPDATE attachments SET content_id=? WHERE id=?`, contentID, existing[i].id); err != nil {
					return err
				}
				existing[i].used = true
				updatedAttachments++
				matched++
				break
			}
		}
		if !hasContentID && matched == 0 {
			// 正文里的 cid: 还没有任何附件行可映射。此时改写 body_html 只会
			// 留下永久悬空的引用（阅读器查不到就保留 src），所以保留旧正文。
			if strings.Contains(strings.ToLower(parsed.BodyHTML), "cid:") {
				skipped++
				if a.log != nil {
					a.log.Warn("inline image migration skipped unmatched message", "message", item.id)
				}
			}
			continue
		}
		if parsed.BodyHTML == "" {
			continue
		}
		var body string
		if err := a.db.QueryRowContext(ctx, `SELECT COALESCE(body_html,'') FROM messages WHERE id=?`, item.id).Scan(&body); err != nil {
			return err
		}
		if parsed.BodyHTML == body {
			continue
		}
		if _, err := a.db.ExecContext(ctx, `UPDATE messages SET body_html=? WHERE id=?`, parsed.BodyHTML, item.id); err != nil {
			return err
		}
		updatedMessages++
	}

	if deferred > 0 {
		if a.log != nil {
			a.log.Warn("inline image migration deferred", "messages", deferred)
		}
		return nil
	}
	if _, err := a.db.ExecContext(ctx, `INSERT INTO system_settings(key,value,updated_at) VALUES(?,?,?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`, inlineImageMigrationMarker, "v1", now); err != nil {
		return err
	}
	if a.log != nil && (updatedMessages+updatedAttachments > 0 || skipped > 0) {
		a.log.Info("inline image content ids migrated", "messages", updatedMessages, "attachments", updatedAttachments, "skipped", skipped)
	}
	return nil
}
