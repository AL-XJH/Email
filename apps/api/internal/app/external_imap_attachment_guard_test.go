package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

// externalAttachmentRequest 直接调 handler，绕过路由但保留 chi 参数与登录用户。
func externalAttachmentRequest(t *testing.T, a *App, userID, accountID, messageID, partID string, rangeHeader string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/mail/external-accounts/"+accountID+"/attachments/"+messageID+"/"+partID, nil)
	// withChiParam 每次都会新建 RouteContext，连续调用会只剩最后一个参数；
	// 这里一次性把所有参数放进同一个 route context。
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("id", accountID)
	rctx.URLParams.Add("remoteId", messageID)
	rctx.URLParams.Add("partId", partID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	req = req.WithContext(context.WithValue(req.Context(), userContextKey, &User{ID: userID}))
	if rangeHeader != "" {
		req.Header.Set("Range", rangeHeader)
	}
	rec := httptest.NewRecorder()
	a.handleExternalIMAPAttachment(rec, req)
	return rec
}

// 外部导入件的附件 storage_path 来自数据库，打开前必须证明它落在附件目录里：
// 常规附件接口一直有这道检查，外部导入件这边以前直接 os.ReadFile。
func TestExternalIMAPAttachmentRejectsPathOutsideAttachmentsDir(t *testing.T) {
	a, _, _ := newExternalReadSyncTestApp(t)
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	accountID, _, ids := seedExternalReadSyncAccount(t, a, mailbox.ID, user.ID, true, []uint32{101})

	outside := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outside, []byte("TOP-SECRET"), 0o644); err != nil {
		t.Fatal(err)
	}
	attID := newID("att")
	if _, err := a.db.Exec(`INSERT INTO attachments(id,message_id,filename,content_type,size_bytes,storage_path,created_at)
		VALUES(?,?,?,?,?,?,?)`, attID, ids[0], "x.txt", "text/plain", 10, outside, a.now().UTC().Format("2006-01-02T15:04:05Z07:00")); err != nil {
		t.Fatal(err)
	}

	rec := externalAttachmentRequest(t, a, user.ID, accountID, ids[0], attID, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status=%d, want 404 for path outside attachments root", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "TOP-SECRET") {
		t.Fatal("outside file content leaked through external attachment endpoint")
	}
}

// 外部导入件的 raw_path 同样必须过 maildir 根校验。
func TestExternalIMAPRawDownloadRejectsPathOutsideMaildirRoot(t *testing.T) {
	a, _, _ := newExternalReadSyncTestApp(t)
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	accountID, _, ids := seedExternalReadSyncAccount(t, a, mailbox.ID, user.ID, true, []uint32{102})

	outside := filepath.Join(t.TempDir(), "secret.eml")
	if err := os.WriteFile(outside, []byte("TOP-SECRET-EML"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`UPDATE messages SET raw_path=? WHERE id=?`, outside, ids[0]); err != nil {
		t.Fatal(err)
	}
	rec := externalAttachmentRequest(t, a, user.ID, accountID, ids[0], "raw", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status=%d, want 404 for raw path outside maildir root", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "TOP-SECRET-EML") {
		t.Fatal("outside file content leaked through external raw download")
	}
}

// 合法的外部附件要走 ServeContent：Range 请求返回 206，大附件可续传。
func TestExternalIMAPAttachmentSupportsRange(t *testing.T) {
	a, _, _ := newExternalReadSyncTestApp(t)
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	accountID, _, ids := seedExternalReadSyncAccount(t, a, mailbox.ID, user.ID, true, []uint32{103})

	dir := filepath.Join(a.config().DataDir, "attachments", ids[0])
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "hello.txt")
	if err := os.WriteFile(path, []byte("hello world"), 0o644); err != nil {
		t.Fatal(err)
	}
	attID := newID("att")
	if _, err := a.db.Exec(`INSERT INTO attachments(id,message_id,filename,content_type,size_bytes,storage_path,created_at)
		VALUES(?,?,?,?,?,?,?)`, attID, ids[0], "hello.txt", "text/plain", 11, path, a.now().UTC().Format("2006-01-02T15:04:05Z07:00")); err != nil {
		t.Fatal(err)
	}
	rec := externalAttachmentRequest(t, a, user.ID, accountID, ids[0], attID, "bytes=0-4")
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status=%d, want 206 (Range request)", rec.Code)
	}
	if got := rec.Body.String(); got != "hello" {
		t.Fatalf("body=%q, want %q", got, "hello")
	}
	if cr := rec.Header().Get("Content-Range"); !strings.HasPrefix(cr, "bytes 0-4/11") {
		t.Fatalf("Content-Range=%q", cr)
	}
}

// 附件读取的公共路径（maildir 重写 / 规则转发拿原附件）也必须校验 storage_path：
// 脏一行就会被读进待发邮件或重建出来的 eml 里。
func TestAttachmentInputsRejectPathOutsideAttachmentsRoot(t *testing.T) {
	a, _, _ := newExternalReadSyncTestApp(t)
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	_, _, ids := seedExternalReadSyncAccount(t, a, mailbox.ID, user.ID, true, []uint32{105})
	ctx := context.Background()

	outside := filepath.Join(t.TempDir(), "secret.bin")
	if err := os.WriteFile(outside, []byte("TOP-SECRET-BIN"), 0o644); err != nil {
		t.Fatal(err)
	}
	attID := newID("att")
	if _, err := a.db.Exec(`INSERT INTO attachments(id,message_id,filename,content_type,size_bytes,storage_path,created_at)
		VALUES(?,?,?,?,?,?,?)`, attID, ids[0], "x.bin", "application/octet-stream", 10, outside, a.now().UTC().Format("2006-01-02T15:04:05Z07:00")); err != nil {
		t.Fatal(err)
	}
	if _, err := a.attachmentInputsForMessage(ctx, ids[0]); err == nil {
		t.Fatal("attachmentInputsForMessage accepted a path outside the attachments root")
	}
	if _, err := a.attachmentInputsForMessageRaw(ctx, ids[0]); err == nil {
		t.Fatal("attachmentInputsForMessageRaw accepted a path outside the attachments root")
	}

	// 正常路径仍然读得到，避免守卫把合法附件一起拦掉。
	dir := filepath.Join(a.config().DataDir, "attachments", ids[0])
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "ok.txt")
	if err := os.WriteFile(path, []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`UPDATE attachments SET storage_path=? WHERE id=?`, path, attID); err != nil {
		t.Fatal(err)
	}
	inputs, err := a.attachmentInputsForMessage(ctx, ids[0])
	if err != nil || len(inputs) != 1 || inputs[0].Filename != "x.bin" {
		t.Fatalf("valid attachment inputs=%+v err=%v", inputs, err)
	}
}

// 合法的 raw 下载同样要支持 Range。
func TestExternalIMAPRawDownloadSupportsRange(t *testing.T) {
	a, _, _ := newExternalReadSyncTestApp(t)
	user, mailbox := defaultAdminUserAndMailbox(t, a)
	accountID, folderID, ids := seedExternalReadSyncAccount(t, a, mailbox.ID, user.ID, true, []uint32{104})
	_ = folderID

	root := a.config().MaildirRoot
	path := filepath.Join(root, "example.test", "admin", "Maildir", "cur", "raw.eml")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("From: a@example.test\r\nSubject: raw\r\n\r\nbody"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`UPDATE messages SET raw_path=? WHERE id=?`, path, ids[0]); err != nil {
		t.Fatal(err)
	}
	rec := externalAttachmentRequest(t, a, user.ID, accountID, ids[0], "raw", "bytes=0-9")
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status=%d, want 206 (Range request)", rec.Code)
	}
	if got := rec.Body.String(); got != "From: a@ex" {
		t.Fatalf("body=%q", got)
	}
}
