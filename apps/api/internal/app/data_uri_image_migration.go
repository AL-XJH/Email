package app

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"
	"time"
)

// dataURIImageBodiesRebuilt 标记：存量邮件重新过一遍清洗规则只需要做一次。
// 新邮件在入库时就走新策略，不依赖这张表。
const dataURIImageBodiesRebuilt = "dataURIImageBodiesRebuilt"

// rebuildDataURIImageBodies 修复「旧清洗规则把 data: 内联图当外链删掉」的存量邮件。
// 只重读原文里真的含 data:image 的信，避免全库重新解析 MIME；解析失败或文件
// 已被清理的邮件跳过，不覆盖已经正确的正文。
func (a *App) rebuildDataURIImageBodies(ctx context.Context) error {
	var marker string
	err := a.db.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key=?`, dataURIImageBodiesRebuilt).Scan(&marker)
	if err == nil && marker == "v1" {
		return nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	rows, err := a.db.QueryContext(ctx, `SELECT id,raw_path FROM messages WHERE raw_path<>'' AND body_html<>''`)
	if err != nil {
		return err
	}
	type pendingMessage struct {
		id, rawPath string
	}
	var pending []pendingMessage
	for rows.Next() {
		var item pendingMessage
		if err := rows.Scan(&item.id, &item.rawPath); err != nil {
			rows.Close()
			return err
		}
		pending = append(pending, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	type update struct {
		id       string
		bodyHTML string
	}
	var updates []update
	for _, item := range pending {
		raw, readErr := os.ReadFile(item.rawPath)
		if readErr != nil || !bytes.Contains(bytes.ToLower(raw), []byte("data:image/")) {
			continue
		}
		parsed, _, parseErr := a.parseMaildirMessage(raw, "")
		if parseErr != nil || strings.TrimSpace(parsed.BodyHTML) == "" {
			continue
		}
		updates = append(updates, update{id: item.id, bodyHTML: parsed.BodyHTML})
	}
	if len(updates) == 0 {
		return a.markDataURIImageBodiesRebuilt(ctx)
	}
	now := a.now().UTC().Format(time.RFC3339Nano)
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, item := range updates {
		if _, err := tx.ExecContext(ctx, `UPDATE messages SET body_html=?,updated_at=? WHERE id=?`, item.bodyHTML, now, item.id); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if a.log != nil {
		a.log.Info("rebuilt message bodies with inline data URI images", "messages", len(updates))
	}
	return a.markDataURIImageBodiesRebuilt(ctx)
}

func (a *App) markDataURIImageBodiesRebuilt(ctx context.Context) error {
	now := a.now().UTC().Format(time.RFC3339Nano)
	_, err := a.db.ExecContext(ctx, `INSERT INTO system_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`,
		dataURIImageBodiesRebuilt, "v1", now)
	return err
}
