package app

import (
	"bufio"
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
)

const replyToHeaderLimit = 64 << 10

// persistedMaildirRoot returns the maildir root saved in system_settings.
// Startup migrations run before loadPersistedSystemSettings, so a root changed
// from the admin UI must not lose to the stale env/default value: repairs
// would then treat every real message path as "outside the maildir" and skip
// the whole batch while still writing their once-only markers.
func (a *App) persistedMaildirRoot(ctx context.Context) string {
	configured := strings.TrimSpace(a.config().MaildirRoot)
	var value string
	err := a.db.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key='maildirRoot'`).Scan(&value)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) && a.log != nil {
			a.log.Warn("read persisted maildir root", "error", err)
		}
		return configured
	}
	if value = strings.TrimSpace(value); value != "" {
		return value
	}
	return configured
}

// applyPersistedMaildirRoot makes maildir-dependent startup repairs use the
// same root the app will use once settings are loaded.
func (a *App) applyPersistedMaildirRoot(ctx context.Context) {
	root := a.persistedMaildirRoot(ctx)
	if root == "" || root == strings.TrimSpace(a.config().MaildirRoot) {
		return
	}
	a.updateConfig(func(cfg *Config) { cfg.MaildirRoot = root })
}

// backfillMessageReplyTo repairs historical rows without reading message bodies.
// Missing/unreadable files are retried on the next startup. Successful reads
// without Reply-To are remembered against their raw_path; filled rows are skipped.
func (a *App) backfillMessageReplyTo(ctx context.Context) error {
	rootPath := strings.TrimSpace(a.config().MaildirRoot)
	if rootPath == "" {
		return nil
	}
	if err := a.ensureTableColumn(ctx, "messages", "reply_to_checked_path", `ALTER TABLE messages ADD COLUMN reply_to_checked_path TEXT NOT NULL DEFAULT ''`); err != nil {
		return err
	}
	if err := a.migrateReplyToHeaderMarkers(ctx); err != nil {
		return err
	}

	root, err := os.OpenRoot(rootPath)
	if err != nil {
		if a.log != nil {
			a.log.Warn("reply-to backfill deferred: maildir root unavailable", "error", err)
		}
		return nil
	}
	defer root.Close()

	type candidate struct{ id, path string }
	lastID := ""
	updated, skipped := int64(0), 0
	for {
		rows, err := a.db.QueryContext(ctx, `SELECT m.id,m.raw_path FROM messages m WHERE m.reply_to='' AND m.raw_path<>'' AND m.id>? AND m.reply_to_checked_path<>m.raw_path ORDER BY m.id LIMIT 100`, lastID)
		if err != nil {
			return err
		}
		items := make([]candidate, 0, 100)
		for rows.Next() {
			var item candidate
			if err := rows.Scan(&item.id, &item.path); err != nil {
				rows.Close()
				return err
			}
			items = append(items, item)
		}
		err = rows.Err()
		closeErr := rows.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		if len(items) == 0 {
			break
		}
		lastID = items[len(items)-1].id
		for _, item := range items {
			if err := ctx.Err(); err != nil {
				return err
			}
			header, err := a.replyToRawHeader(root, rootPath, item.path)
			if err != nil {
				skipped++
				continue
			}
			replyTo := strings.TrimSpace(header.Get("Reply-To"))
			if replyTo == "" {
				// Only a successfully parsed header may be marked checked. Tie the
				// marker to raw_path so replacing/moving the file permits a retry.
				if _, err := a.db.ExecContext(ctx, `UPDATE messages SET reply_to_checked_path=? WHERE id=? AND raw_path=? AND reply_to=''`, item.path, item.id, item.path); err != nil {
					return err
				}
				continue
			}
			res, err := a.db.ExecContext(ctx, `UPDATE messages SET reply_to=? WHERE id=? AND raw_path=? AND reply_to=''`, validUTF8(replyTo), item.id, item.path)
			if err != nil {
				return err
			}
			n, err := res.RowsAffected()
			if err != nil {
				return err
			}
			updated += n
		}
	}
	if a.log != nil && (updated > 0 || skipped > 0) {
		a.log.Info("reply-to backfill", "updated", updated, "deferred", skipped)
	}
	return nil
}

func (a *App) replyToRawHeader(root *os.Root, rootPath, path string) (textproto.MIMEHeader, error) {
	ok, err := a.pathIsUnderMaildirRoot(path)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, errors.New("maildir path outside root")
	}
	rootAbs, err := filepath.Abs(rootPath)
	if err != nil {
		return nil, err
	}
	pathAbs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	rel, err := filepath.Rel(rootAbs, pathAbs)
	if err != nil {
		return nil, err
	}
	// Root also prevents a symlink inside Maildir from escaping the allowed root.
	info, err := root.Stat(rel)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("maildir message is not a regular file")
	}
	file, err := root.Open(rel)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return readReplyToHeader(file)
}

func readReplyToHeader(source io.Reader) (textproto.MIMEHeader, error) {
	reader := bufio.NewReader(io.LimitReader(source, replyToHeaderLimit+1))
	var header bytes.Buffer
	for {
		line, err := reader.ReadString('\n')
		if header.Len()+len(line) > replyToHeaderLimit {
			return nil, errors.New("mail header exceeds reply-to backfill limit")
		}
		header.WriteString(line)
		if err != nil {
			if errors.Is(err, io.EOF) {
				return nil, io.ErrUnexpectedEOF
			}
			return nil, err
		}
		if line == "\r\n" || line == "\n" {
			return textproto.NewReader(bufio.NewReader(bytes.NewReader(header.Bytes()))).ReadMIMEHeader()
		}
	}
}

// migrateReplyToHeaderMarkers 把旧版「一封邮件一行 system_settings」的 Reply-To
// 检查标记搬到 messages.reply_to_checked_path，然后删掉这些行，避免设置表
// 随邮件数无限增长（旧库升级只跑一次，计数为 0 时直接返回）。
func (a *App) migrateReplyToHeaderMarkers(ctx context.Context) error {
	var pending int
	if err := a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM system_settings WHERE key LIKE 'replyToHeaderChecked:%'`).Scan(&pending); err != nil {
		return err
	}
	if pending == 0 {
		return nil
	}
	if _, err := a.db.ExecContext(ctx, `UPDATE messages SET reply_to_checked_path=(SELECT s.value FROM system_settings s WHERE s.key='replyToHeaderChecked:'||messages.id) WHERE reply_to_checked_path='' AND EXISTS (SELECT 1 FROM system_settings s WHERE s.key='replyToHeaderChecked:'||messages.id AND s.value=messages.raw_path)`); err != nil {
		return err
	}
	if _, err := a.db.ExecContext(ctx, `DELETE FROM system_settings WHERE key LIKE 'replyToHeaderChecked:%'`); err != nil {
		return err
	}
	return nil
}
