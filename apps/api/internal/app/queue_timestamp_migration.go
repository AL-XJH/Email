package app

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"time"
)

// queueTimestampFixedWidthMarker 记录发送队列/事件时间列是否都已重写成定宽文本。
const queueTimestampFixedWidthMarker = "queueTimestampFixedWidth"

// queueTimestampColumns 列出所有用 queueTimestamp 写入的文本时间列（SQLite 是
// TEXT，Postgres 是 VARCHAR，排序和范围比较都按字符串字典序）。
//
// 定宽改造前写下的行是变宽 RFC3339Nano（"…:45Z" / "…:45.5Z"），同一秒内字典序
// 与时间顺序相反：send_queue 的 next_attempt_at<=now 会让老行晚一拍才被取到，
// delivery_events 列表在同秒内也会反序。这里在启动时一次性统一。
var queueTimestampColumns = []struct {
	table   string
	columns []string
}{
	{"send_queue", []string{"next_attempt_at", "created_at", "updated_at", "delivered_at", "lease_until"}},
	{"status_webhook_outbox", []string{"next_attempt_at", "created_at", "updated_at", "delivered_at", "lease_until"}},
	{"telegram_notification_outbox", []string{"next_attempt_at", "created_at", "updated_at", "delivered_at", "lease_until"}},
	{"delivery_events", []string{"occurred_at", "created_at"}},
}

// migrateQueueTimestampFixedWidth 把历史行重写成 messageTimestamp 的定宽格式。
// 与 migrateMessageReceivedAtFixedWidth 一样只在 SQLite 路径（migrate）里调用。
func (a *App) migrateQueueTimestampFixedWidth(ctx context.Context) error {
	var marker string
	err := a.db.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key=?`, queueTimestampFixedWidthMarker).Scan(&marker)
	if err == nil && marker == "v1" {
		return nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	failed := 0
	for _, spec := range queueTimestampColumns {
		for _, column := range spec.columns {
			remaining, err := a.normalizeQueueTimestampColumn(ctx, spec.table, column)
			if err != nil {
				return err
			}
			failed += remaining
		}
	}
	if failed > 0 {
		// 留着标记不写，下次启动再试：否则这些行会永远停在变宽格式上。
		if a.log != nil {
			a.log.Warn("queue timestamp fixed-width normalization incomplete; retrying on next start", "failed", failed)
		}
		return nil
	}
	now := a.now().UTC().Format(time.RFC3339Nano)
	_, err = a.db.ExecContext(ctx, `INSERT INTO system_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`,
		queueTimestampFixedWidthMarker, "v1", now)
	return err
}

// normalizeQueueTimestampColumn 重写单列，返回无法解析、留给下次重试的行数。
// 表名/列名全部来自 queueTimestampColumns 常量，不拼接外部输入。
func (a *App) normalizeQueueTimestampColumn(ctx context.Context, table, column string) (int, error) {
	wanted := strconv.Itoa(len(messageTimestampLayout))
	rows, err := a.db.QueryContext(ctx, `SELECT id,`+column+` FROM `+table+` WHERE `+column+` IS NOT NULL AND `+column+`<>'' AND length(`+column+`)<>`+wanted)
	if err != nil {
		return 0, err
	}
	type pendingTimestamp struct {
		id    string
		value string
	}
	var pending []pendingTimestamp
	for rows.Next() {
		var item pendingTimestamp
		if err := rows.Scan(&item.id, &item.value); err != nil {
			rows.Close()
			return 0, err
		}
		pending = append(pending, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()
	failed := 0
	for _, item := range pending {
		parsed, parseErr := time.Parse(time.RFC3339Nano, item.value)
		if parseErr != nil || parsed.IsZero() {
			if a.log != nil {
				a.log.Warn("skipping unparseable queue timestamp", "table", table, "column", column, "id", item.id, "value", item.value)
			}
			failed++
			continue
		}
		// SQLite 单连接：先收集再更新，边遍历边 UPDATE 会自锁。
		if _, err := a.db.ExecContext(ctx, `UPDATE `+table+` SET `+column+`=? WHERE id=?`, messageTimestamp(parsed), item.id); err != nil {
			return failed, err
		}
	}
	return failed, nil
}
