package app

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const inlineImageRawMail = `From: Sender <sender@example.test>
To: admin@lanqin.local
Subject: inline logo
MIME-Version: 1.0
Content-Type: multipart/related; boundary="rel-boundary"

--rel-boundary
Content-Type: text/html; charset=utf-8

<html><body><p>Hello inline</p><img src="cid:logo@example.test" alt="logo"><img src="cid:missing@example.test" alt="missing"></body></html>
--rel-boundary
Content-Type: image/png
Content-Transfer-Encoding: base64
Content-ID: <logo@example.test>
Content-Disposition: inline

iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==
--rel-boundary--
`

// 内嵌图（Content-ID）在入库消毒时被整条 <img> 删除，阅读器永远是碎图。
// 读取路径改由附件接口按 cid 映射，所以入库必须保留 cid: 引用。
func TestParseInlineImageKeepsCIDReference(t *testing.T) {
	a := newTestApp(t)
	msg, attachments, err := a.parseMaildirMessage([]byte(inlineImageRawMail), "admin@lanqin.local")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(msg.BodyHTML, `src="cid:logo@example.test"`) {
		t.Fatalf("body html lost cid reference: %q", msg.BodyHTML)
	}
	if len(attachments) != 1 {
		t.Fatalf("attachments=%d, want 1 inline image", len(attachments))
	}
	if attachments[0].ContentID != "logo@example.test" {
		t.Fatalf("content id=%q, want logo@example.test", attachments[0].ContentID)
	}
}

// 阅读器把 cid 映射到附件下载地址时会带 ?inline=1：图片必须以 inline 下发，
// 非图片附件不能借这个参数变成可在本站直接渲染的页面。
func TestInlineAttachmentFlagOnlyServesImagesInline(t *testing.T) {
	a, ctx, mailboxID := invariantFixture(t)
	messageID, _, _ := insertInboxMessage(t, a, ctx, mailboxID, "<inline-att@example.test>", true)
	dir := filepath.Join(a.config().DataDir, "attachments", messageID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := a.now().UTC().Format(time.RFC3339Nano)
	insertAttachment := func(name, contentType string, body []byte) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, body, 0o644); err != nil {
			t.Fatal(err)
		}
		id := newID("att")
		if _, err := a.db.ExecContext(ctx, `INSERT INTO attachments (id,message_id,filename,content_type,size_bytes,storage_path,created_at) VALUES (?,?,?,?,?,?,?)`,
			id, messageID, name, contentType, len(body), path, now); err != nil {
			t.Fatal(err)
		}
		return id
	}
	imageID := insertAttachment("logo.png", "image/png", []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a})
	htmlID := insertAttachment("page.html", "text/html", []byte("<script>alert(1)</script>"))

	var ownerID string
	if err := a.db.QueryRowContext(ctx, `SELECT user_id FROM mailboxes WHERE id=?`, mailboxID).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	user := &User{ID: ownerID}
	fetch := func(id string, inline bool) *httptest.ResponseRecorder {
		target := "/api/mail/attachments/" + id
		if inline {
			target += "?inline=1"
		}
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req = withChiParam(req, "id", id)
		req = req.WithContext(context.WithValue(req.Context(), userContextKey, user))
		rec := httptest.NewRecorder()
		a.handleAttachment(rec, req)
		return rec
	}

	rec := fetch(imageID, true)
	if rec.Code != http.StatusOK {
		t.Fatalf("inline image status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "inline") {
		t.Fatalf("inline image Content-Disposition=%q, want inline", got)
	}
	if got := rec.Header().Get("Content-Security-Policy"); got == "" {
		t.Fatalf("inline image response has no CSP header")
	}
	if got := rec.Header().Get("Content-Type"); got != "image/png" {
		t.Fatalf("inline image Content-Type=%q", got)
	}

	rec = fetch(htmlID, true)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("html attachment inline status=%d, want 404 (不能把附件当同源页面渲染)", rec.Code)
	}
	rec = fetch(htmlID, false)
	if rec.Code != http.StatusOK {
		t.Fatalf("html attachment download status=%d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "attachment") {
		t.Fatalf("download Content-Disposition=%q, want attachment", got)
	}
}

var _ = time.Now

// ?inline=1 以前只看 DB 里发件人声明的 Content-Type：把 HTML/SVG 字节标成
// image/png 就能拿到 200 + inline 处置，只剩浏览器行为在挡。现在必须字节
// 真正符合声明格式才 inline 下发，否则按 404 处理（普通下载不受影响）。
func TestInlineAttachmentRejectsSpoofedImageBytes(t *testing.T) {
	a, ctx, mailboxID := invariantFixture(t)
	messageID, _, _ := insertInboxMessage(t, a, ctx, mailboxID, "<inline-spoof@example.test>", true)
	dir := filepath.Join(a.config().DataDir, "attachments", messageID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := a.now().UTC().Format(time.RFC3339Nano)
	insertAttachment := func(name, contentType string, body []byte) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, body, 0o644); err != nil {
			t.Fatal(err)
		}
		id := newID("att")
		if _, err := a.db.ExecContext(ctx, `INSERT INTO attachments (id,message_id,filename,content_type,size_bytes,storage_path,created_at) VALUES (?,?,?,?,?,?,?)`,
			id, messageID, name, contentType, len(body), path, now); err != nil {
			t.Fatal(err)
		}
		return id
	}
	htmlAsPNG := insertAttachment("fake.png", "image/png", []byte("<!doctype html><script>alert(1)</script>"))
	svgAsGIF := insertAttachment("fake.gif", "image/gif", []byte(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>`))
	// 发件方把真实 JPEG 标成 image/png：字节是真图片，仍应 inline 显示，
	// 只是响应类型按字节识别成 image/jpeg。
	mislabeledJPEG := insertAttachment("photo.png", "image/png", []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 'J', 'F', 'I', 'F'})

	var ownerID string
	if err := a.db.QueryRowContext(ctx, `SELECT user_id FROM mailboxes WHERE id=?`, mailboxID).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	user := &User{ID: ownerID}
	fetch := func(id string, inline bool) *httptest.ResponseRecorder {
		target := "/api/mail/attachments/" + id
		if inline {
			target += "?inline=1"
		}
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req = withChiParam(req, "id", id)
		req = req.WithContext(context.WithValue(req.Context(), userContextKey, user))
		rec := httptest.NewRecorder()
		a.handleAttachment(rec, req)
		return rec
	}
	for _, id := range []string{htmlAsPNG, svgAsGIF} {
		if rec := fetch(id, true); rec.Code != http.StatusNotFound {
			t.Fatalf("spoofed image inline status=%d body=%s, want 404", rec.Code, rec.Body.String())
		}
		rec := fetch(id, false)
		if rec.Code != http.StatusOK {
			t.Fatalf("normal download status=%d, want 200", rec.Code)
		}
		if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "attachment") {
			t.Fatalf("download Content-Disposition=%q, want attachment", got)
		}
	}
	rec := fetch(mislabeledJPEG, true)
	if rec.Code != http.StatusOK {
		t.Fatalf("mislabeled real JPEG inline status=%d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); got != "image/jpeg" {
		t.Fatalf("mislabeled JPEG served as %q, want image/jpeg (type must follow the bytes)", got)
	}
}

// 历史邮件：旧消毒器已经把 cid 引用删掉、attachments 也没有 content_id。
// 启动迁移必须能从 raw MIME 把两者补回来，否则老邮件永远是碎图。
func TestInlineImageMigrationRepairsLegacyRows(t *testing.T) {
	a, ctx, mailboxID := invariantFixture(t)
	messageID, _, _ := insertInboxMessage(t, a, ctx, mailboxID, "<legacy-inline@example.test>", true)
	var rawPath string
	if err := a.db.QueryRowContext(ctx, `SELECT raw_path FROM messages WHERE id=?`, messageID).Scan(&rawPath); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(rawPath, []byte(inlineImageRawMail), 0o644); err != nil {
		t.Fatal(err)
	}
	decoded, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(a.config().DataDir, "attachments", messageID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	storagePath := filepath.Join(dir, "legacy-inline.bin")
	if err := os.WriteFile(storagePath, decoded, 0o644); err != nil {
		t.Fatal(err)
	}
	attID := newID("att")
	now := a.now().UTC().Format(time.RFC3339Nano)
	if _, err := a.db.ExecContext(ctx, `INSERT INTO attachments(id,message_id,filename,content_type,size_bytes,storage_path,created_at)
		VALUES(?,?,?,?,?,?,?)`, attID, messageID, "attachment.bin", "image/png", len(decoded), storagePath, now); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.ExecContext(ctx, `UPDATE messages SET body_html=?,has_attachments=1 WHERE id=?`,
		`<html><body><p>Hello inline</p><img alt="logo"><img alt="missing"></body></html>`, messageID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.ExecContext(ctx, `DELETE FROM system_settings WHERE key=?`, inlineImageMigrationMarker); err != nil {
		t.Fatal(err)
	}

	if err := a.migrateInlineImageContentIDs(ctx); err != nil {
		t.Fatal(err)
	}

	var body, contentID string
	if err := a.db.QueryRowContext(ctx, `SELECT body_html FROM messages WHERE id=?`, messageID).Scan(&body); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(body, `src="cid:logo@example.test"`) {
		t.Fatalf("migration did not restore cid reference: %q", body)
	}
	if err := a.db.QueryRowContext(ctx, `SELECT COALESCE(content_id,'') FROM attachments WHERE id=?`, attID).Scan(&contentID); err != nil {
		t.Fatal(err)
	}
	if contentID != "logo@example.test" {
		t.Fatalf("content_id=%q, want logo@example.test", contentID)
	}
	var marker string
	if err := a.db.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key=?`, inlineImageMigrationMarker).Scan(&marker); err != nil || marker != "v1" {
		t.Fatalf("marker=%q err=%v", marker, err)
	}
	// 第二次执行应直接返回，不重复改写。
	if err := a.migrateInlineImageContentIDs(ctx); err != nil {
		t.Fatal(err)
	}
}

// 详情接口要把 contentId 带出去，阅读器才能建立 cid→附件 URL 的映射。
func TestMessageDetailExposesAttachmentContentID(t *testing.T) {
	a, ctx, mailboxID := invariantFixture(t)
	messageID, _, _ := insertInboxMessage(t, a, ctx, mailboxID, "<detail-inline@example.test>", true)
	dir := filepath.Join(a.config().DataDir, "attachments", messageID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "logo.bin")
	if err := os.WriteFile(path, []byte("png"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.ExecContext(ctx, `INSERT INTO attachments(id,message_id,filename,content_type,size_bytes,storage_path,content_id,created_at)
		VALUES(?,?,?,?,?,?,?,?)`, newID("att"), messageID, "logo.bin", "image/png", 3, path, "logo@example.test", a.now().UTC().Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	detail, err := a.messageByID(ctx, messageID, true)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Attachments) != 1 || detail.Attachments[0].ContentID != "logo@example.test" {
		t.Fatalf("attachments=%+v, want one with content id", detail.Attachments)
	}
}

// 原始文件暂时读不到（挂载未就绪、临时 IO 错误）时不能写「已完成」标记：
// 一旦写下，这批邮件的 cid 引用就永久修不回来了。
func TestInlineImageMigrationDefersMarkerUntilEveryRawFileIsReadable(t *testing.T) {
	a, ctx, mailboxID := invariantFixture(t)
	messageID, _, _ := insertInboxMessage(t, a, ctx, mailboxID, "<deferred-inline@example.test>", true)
	var rawPath string
	if err := a.db.QueryRowContext(ctx, `SELECT raw_path FROM messages WHERE id=?`, messageID).Scan(&rawPath); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.ExecContext(ctx, `UPDATE messages SET has_attachments=1,body_html='<html><body><img alt="logo"></body></html>' WHERE id=?`, messageID); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(rawPath); err != nil {
		t.Fatalf("remove raw: %v", err)
	}
	if _, err := a.db.ExecContext(ctx, `DELETE FROM system_settings WHERE key=?`, inlineImageMigrationMarker); err != nil {
		t.Fatal(err)
	}

	if err := a.migrateInlineImageContentIDs(ctx); err != nil {
		t.Fatalf("first migration: %v", err)
	}
	var markerRows int
	if err := a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM system_settings WHERE key=?`, inlineImageMigrationMarker).Scan(&markerRows); err != nil {
		t.Fatal(err)
	}
	if markerRows != 0 {
		t.Fatalf("marker written while a raw file was unreadable")
	}

	if err := os.WriteFile(rawPath, []byte(inlineImageRawMail), 0o644); err != nil {
		t.Fatalf("restore raw: %v", err)
	}
	if err := a.migrateInlineImageContentIDs(ctx); err != nil {
		t.Fatalf("second migration: %v", err)
	}
	var body, marker string
	if err := a.db.QueryRowContext(ctx, `SELECT body_html FROM messages WHERE id=?`, messageID).Scan(&body); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(body, `src="cid:logo@example.test"`) {
		t.Fatalf("cid reference not restored after retry: %q", body)
	}
	if err := a.db.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key=?`, inlineImageMigrationMarker).Scan(&marker); err != nil || marker != "v1" {
		t.Fatalf("marker=%q err=%v", marker, err)
	}
}
