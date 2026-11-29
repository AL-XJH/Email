package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// IMAP clients create Maildir++ folders on disk (`.Projects`). The scan targets
// used to come only from the folders table, so mail moved into such a folder
// never reached the database: invisible in webmail, uncounted in quota.
func TestMaildirScanImportsFoldersCreatedByImapClients(t *testing.T) {
	a, mb, dir := prepareIncrementalMaildirTest(t)
	ctx := context.Background()
	base := filepath.Dir(dir) // .../Maildir

	projects := filepath.Join(base, ".Projects", "cur")
	if err := os.MkdirAll(projects, 0o755); err != nil {
		t.Fatal(err)
	}
	writeIncrementalMaildirMessage(t, projects, "projects-1", "<imap-folder-1@example.test>")

	// A folder that already exists in the table must not be created twice.
	sent := filepath.Join(base, ".Sent", "cur")
	if err := os.MkdirAll(sent, 0o755); err != nil {
		t.Fatal(err)
	}
	writeIncrementalMaildirMessage(t, sent, "sent-1", "<imap-folder-sent@example.test>")

	counts, err := a.syncMaildirOnceDetailed(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if counts.Imported != 2 {
		t.Fatalf("imported = %d, want 2 (counts=%+v)", counts.Imported, counts)
	}
	var folderID string
	if err := a.db.QueryRowContext(ctx, `SELECT id FROM folders WHERE mailbox_id=? AND lower(name)=lower(?)`, mb.ID, "Projects").Scan(&folderID); err != nil {
		t.Fatalf("Projects folder was not created: %v", err)
	}
	var imported int
	if err := a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM messages WHERE mailbox_id=? AND folder_id=? AND message_id=?`, mb.ID, folderID, "<imap-folder-1@example.test>").Scan(&imported); err != nil {
		t.Fatal(err)
	}
	if imported != 1 {
		t.Fatalf("message in IMAP-created folder rows = %d, want 1", imported)
	}
	var sentFolders int
	if err := a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM folders WHERE mailbox_id=? AND lower(name)=lower(?)`, mb.ID, "Sent").Scan(&sentFolders); err != nil {
		t.Fatal(err)
	}
	if sentFolders != 1 {
		t.Fatalf("Sent folder rows = %d, want 1", sentFolders)
	}

	// A second pass must be idempotent: no duplicate folder, no duplicate message.
	if _, err := a.syncMaildirOnceDetailed(ctx); err != nil {
		t.Fatal(err)
	}
	var folders, messages int
	if err := a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM folders WHERE mailbox_id=? AND lower(name)=lower(?)`, mb.ID, "Projects").Scan(&folders); err != nil {
		t.Fatal(err)
	}
	if err := a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM messages WHERE mailbox_id=?`, mb.ID).Scan(&messages); err != nil {
		t.Fatal(err)
	}
	if folders != 1 || messages != 2 {
		t.Fatalf("after second scan folders=%d messages=%d, want 1 and 2", folders, messages)
	}
}

// Dovecot keeps its own bookkeeping next to the maildirs. Those entries must not
// be turned into user folders.
func TestMaildirScanSkipsDovecotBookkeeping(t *testing.T) {
	a, mb, dir := prepareIncrementalMaildirTest(t)
	ctx := context.Background()
	base := filepath.Dir(dir)
	if err := os.MkdirAll(filepath.Join(base, ".dovecot.sieve"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(base, ".subscriptions"), []byte("Sent\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := a.syncMaildirOnceDetailed(ctx); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM folders WHERE mailbox_id=? AND (lower(name) LIKE 'dovecot%' OR lower(name)=lower(?))`, mb.ID, "subscriptions").Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("dovecot bookkeeping became %d folder(s)", count)
	}
}
