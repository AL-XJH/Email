package app

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"
)

// Search columns are shared by the FTS query and the LIKE fallback. They used to
// diverge: the fallback matched cc/bcc while FTS did not, so a normal-length
// query never found a Cc recipient (only 1–2 character queries fell back and
// could). Keep every consumer on one list.
const (
	messageSearchColumnList = "subject from_addr from_name to_addrs cc_addrs bcc_addrs recipient_addr snippet body_text"
	webmailSearchColumns    = messageSearchColumnList
	openAPISearchColumns    = messageSearchColumnList
	adminSearchColumns      = messageSearchColumnList
)

const messageFTSTableColumns = "subject, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, recipient_addr, snippet, body_text"

func (a *App) ensureMessageSearchFTS(ctx context.Context) error {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='messages_fts'`).Scan(&exists); err != nil {
		return err
	}
	created := exists == 0
	if !created {
		// 旧索引只有 to_addrs 之前那几个列：不换表的话按 Cc/Bcc 搜索永远命中不了。
		// FTS5 的列集不能 ALTER，只能丢表重建再 rebuild。
		var schemaSQL string
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='table' AND name='messages_fts'`).Scan(&schemaSQL); err != nil {
			return err
		}
		if !strings.Contains(schemaSQL, "cc_addrs") || !strings.Contains(schemaSQL, "bcc_addrs") {
			if _, err := tx.ExecContext(ctx, `DROP TABLE messages_fts`); err != nil {
				return fmt.Errorf("drop legacy message search index: %w", err)
			}
			created = true
		}
	}
	var triggerCount int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN ('messages_fts_ai','messages_fts_ad','messages_fts_au')`).Scan(&triggerCount); err != nil {
		return err
	}
	// messages 表被重建过（迁移 DROP TABLE）时 FTS 表和旧 rowid 还在，
	// 触发器却随表一起没了。只数 ai 触发器会漏掉 ad/au 缺失的情况：缺失期间
	// 发生的更新/删除会永久留在索引里，搜索出来的是已经不存在的旧词。
	needsRebuild := created || triggerCount < 3
	if created {
		_, err := tx.ExecContext(ctx, `CREATE VIRTUAL TABLE messages_fts USING fts5(
			`+messageFTSTableColumns+`,
			content='messages', content_rowid='rowid', tokenize='trigram'
		)`)
		if err != nil {
			if isFTSUnavailableError(err) {
				a.log.Warn("SQLite FTS5 unavailable; falling back to LIKE message search", "error", err)
				return nil
			}
			return fmt.Errorf("create message search index: %w", err)
		}
	}

	// 触发器引用的列集必须跟新表一致，IF NOT EXISTS 不会替换旧定义。
	// 改动这里必须同步 internal/backup/install/materialize.go 的 knownTriggers：
	// 恢复校验逐条比对触发器 SQL，漏改会让所有备份恢复报 restore_verification_failed。
	for _, name := range []string{"messages_fts_ai", "messages_fts_ad", "messages_fts_au"} {
		if _, err := tx.ExecContext(ctx, `DROP TRIGGER IF EXISTS `+name); err != nil {
			return fmt.Errorf("drop message search trigger %s: %w", name, err)
		}
	}
	triggers := []string{
		`CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
			INSERT INTO messages_fts(rowid,subject,from_addr,from_name,to_addrs,cc_addrs,bcc_addrs,recipient_addr,snippet,body_text)
			VALUES(new.rowid,new.subject,new.from_addr,new.from_name,new.to_addrs,new.cc_addrs,new.bcc_addrs,new.recipient_addr,new.snippet,new.body_text);
		END`,
		`CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
			INSERT INTO messages_fts(messages_fts,rowid,subject,from_addr,from_name,to_addrs,cc_addrs,bcc_addrs,recipient_addr,snippet,body_text)
			VALUES('delete',old.rowid,old.subject,old.from_addr,old.from_name,old.to_addrs,old.cc_addrs,old.bcc_addrs,old.recipient_addr,old.snippet,old.body_text);
		END`,
		`CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF subject,from_addr,from_name,to_addrs,cc_addrs,bcc_addrs,recipient_addr,snippet,body_text ON messages BEGIN
			INSERT INTO messages_fts(messages_fts,rowid,subject,from_addr,from_name,to_addrs,cc_addrs,bcc_addrs,recipient_addr,snippet,body_text)
			VALUES('delete',old.rowid,old.subject,old.from_addr,old.from_name,old.to_addrs,old.cc_addrs,old.bcc_addrs,old.recipient_addr,old.snippet,old.body_text);
			INSERT INTO messages_fts(rowid,subject,from_addr,from_name,to_addrs,cc_addrs,bcc_addrs,recipient_addr,snippet,body_text)
			VALUES(new.rowid,new.subject,new.from_addr,new.from_name,new.to_addrs,new.cc_addrs,new.bcc_addrs,new.recipient_addr,new.snippet,new.body_text);
		END`,
	}
	for _, stmt := range triggers {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("create message search trigger: %w", err)
		}
	}
	if needsRebuild {
		if _, err := tx.ExecContext(ctx, `INSERT INTO messages_fts(messages_fts) VALUES('rebuild')`); err != nil {
			return fmt.Errorf("backfill message search index: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `DROP INDEX IF EXISTS idx_messages_search`); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	a.messageSearchFTS = true
	return nil
}

func isFTSUnavailableError(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "no such module: fts5") ||
		strings.Contains(message, "no such tokenizer: trigram") ||
		strings.Contains(message, "error in tokenizer constructor")
}

func (a *App) canUseMessageFTS(query string) bool {
	return a.messageSearchFTS && utf8.RuneCountInString(query) >= 3
}

// q 里的 NUL 会原样进入 FTS5 MATCH 的引号短语，SQLite 直接报语法错误
// （HTTP 500）。UI 不会产生这种输入，但 URL 里可以；在进 SQL 前拒绝。
func validateMessageSearchQuery(query string) error {
	if strings.ContainsRune(query, 0) {
		return fmt.Errorf("search query contains invalid control characters")
	}
	return nil
}

func messageFTSLiteralQuery(query, columns string) string {
	literal := strings.ReplaceAll(query, `"`, `""`)
	return "{" + columns + `} : "` + literal + `"`
}
