package app

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	imap "github.com/emersion/go-imap/v2"
	smtpserver "github.com/emersion/go-smtp"
)

// 收件人上限是确定性策略上限，必须回 5xx。回 452 会让客户端把一封永远发不
// 出去的信反复重试，前 100 个收件人一直收不到，最后只剩一封延迟退信。
func TestSubmissionRecipientCapIsPermanent(t *testing.T) {
	a := newTestApp(t)
	a.updateConfig(func(cfg *Config) { cfg.SMTPHost = "smtp.example.test" })
	s := submissionEnvelopeSession(t, a)
	for i := 0; i < maxRecipientsPerMessage; i++ {
		if err := s.Rcpt(fmt.Sprintf("person%d@example.test", i), nil); err != nil {
			t.Fatalf("RCPT #%d: %v", i+1, err)
		}
	}
	err := s.Rcpt("overflow@example.test", nil)
	var smtpErr *smtpserver.SMTPError
	if !errors.As(err, &smtpErr) {
		t.Fatalf("101st RCPT error = %v, want SMTPError", err)
	}
	if smtpErr.Code != 552 {
		t.Fatalf("101st RCPT code = %d, want 552 (permanent policy limit)", smtpErr.Code)
	}
	if smtpErr.EnhancedCode != (smtpserver.EnhancedCode{5, 5, 3}) {
		t.Fatalf("101st RCPT enhanced code = %v, want 5.5.3", smtpErr.EnhancedCode)
	}
}

// isUniqueViolation 曾经把 CHECK / NOT NULL / FOREIGN KEY 失败也判成唯一冲突，
// 调用方于是返回「地址已被占用」或把通知静默丢掉。
func TestIsUniqueViolationOnlyMatchesUniqueConstraints(t *testing.T) {
	a := newTestApp(t)
	if _, err := a.db.Exec(`CREATE TABLE fix_unique(v INTEGER UNIQUE, c INTEGER CHECK (c > 0), n TEXT NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`CREATE TABLE fix_fk(id TEXT PRIMARY KEY)`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`CREATE TABLE fix_child(ref TEXT REFERENCES fix_fk(id))`); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`INSERT INTO fix_unique(v,c,n) VALUES(1,1,'x')`); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		stmt string
		want bool
	}{
		{"unique", `INSERT INTO fix_unique(v,c,n) VALUES(1,1,'y')`, true},
		{"check", `INSERT INTO fix_unique(v,c,n) VALUES(2,0,'z')`, false},
		{"not-null", `INSERT INTO fix_unique(v,c,n) VALUES(3,1,NULL)`, false},
		{"foreign-key", `INSERT INTO fix_child(ref) VALUES('missing')`, false},
	}
	for _, tc := range cases {
		_, err := a.db.Exec(tc.stmt)
		if err == nil {
			t.Fatalf("%s: expected constraint failure", tc.name)
		}
		if got := isUniqueViolation(err); got != tc.want {
			t.Fatalf("%s: isUniqueViolation=%v want %v (err=%v)", tc.name, got, tc.want, err)
		}
	}
	if isUniqueViolation(errors.New("constraint failed: CHECK constraint failed: v>0")) {
		t.Fatal("generic 'constraint failed' string must not be treated as a unique violation")
	}
}

// 远端文件夹名直接拼进 Maildir 路径：`../` 段会被写成根外目录，邮件之后既不
// 能从网页移动/删除，也不会被 cleanup 清理。
func TestSanitizeRemoteFolderLocalNameDropsTraversal(t *testing.T) {
	cases := map[string]string{
		"../../../../m08-escape":    "m08-escape",
		"Projects":                  "Projects",
		"[Gmail]/All Mail":          "[Gmail]/All Mail",
		"a/../b":                    "a/b",
		"a/./b":                     "a/b",
		"..":                        "",
		"/":                         "",
		"  spaced  / name ":         "spaced/name",
		"control\x00\x01chars":      "controlchars",
		"windows\\path\\..\\escape": "windows_path_.._escape",
	}
	for input, want := range cases {
		if got := sanitizeRemoteFolderLocalName(input); got != want {
			t.Fatalf("sanitizeRemoteFolderLocalName(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestEnsureMaildirFolderDirsRejectsEscape(t *testing.T) {
	a := newTestApp(t)
	base := t.TempDir()
	if err := a.ensureMaildirFolderDirs(base, filepath.Join(base, "Inbox")); err != nil {
		t.Fatalf("in-root folder rejected: %v", err)
	}
	outside := filepath.Join(filepath.Dir(base), "fix-escape-"+filepath.Base(base))
	if err := a.ensureMaildirFolderDirs(base, outside); err == nil {
		t.Fatal("folder outside the maildir root was accepted")
	}
	if _, err := os.Stat(outside); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("escape directory was created: %v", err)
	}
}

// 远端直连的 BODYSTRUCTURE 不带 Content-ID 时，前端建不出 cid→URL 映射，
// 带 logo/签名的邮件内嵌图永远显示不出来。
func TestRemoteAttachmentPartsKeepContentID(t *testing.T) {
	body := &imap.BodyStructureMultiPart{Subtype: "related", Children: []imap.BodyStructure{
		&imap.BodyStructureSinglePart{Type: "text", Subtype: "html", Size: 10},
		&imap.BodyStructureSinglePart{Type: "image", Subtype: "png", ID: "<logo@example.test>", Size: 5, Encoding: "base64"},
	}}
	parts := externalIMAPAttachmentPartsFromBodyStructure(body)
	if len(parts) != 1 {
		t.Fatalf("parts = %d, want 1 (unnamed inline image with Content-ID)", len(parts))
	}
	if parts[0].ContentID != "logo@example.test" {
		t.Fatalf("ContentID = %q, want logo@example.test", parts[0].ContentID)
	}
	if parts[0].Filename != "attachment.bin" {
		t.Fatalf("Filename = %q, want attachment.bin fallback", parts[0].Filename)
	}

	// 普通正文部件不能被当成附件：没有文件名、没有 Content-ID 的 text/html。
	plain := &imap.BodyStructureMultiPart{Subtype: "alternative", Children: []imap.BodyStructure{
		&imap.BodyStructureSinglePart{Type: "text", Subtype: "plain", Size: 10},
		&imap.BodyStructureSinglePart{Type: "text", Subtype: "html", Size: 10},
	}}
	if got := externalIMAPAttachmentPartsFromBodyStructure(plain); len(got) != 0 {
		t.Fatalf("body parts listed as attachments: %+v", got)
	}
}
