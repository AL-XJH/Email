package app

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	loginRateLimitAccountScope = "account"
	loginRateLimitIPScope      = "ip"

	loginRateLimitAccountFailures = 5
	loginRateLimitIPFailures      = 20
	loginRateLimitWindow          = 15 * time.Minute
	loginRateLimitLockDuration    = 15 * time.Minute
	loginRateLimitRetention       = 24 * time.Hour
)

type loginRateLimitSubject struct {
	scope string
	hash  string
	limit int
}

func loginRateLimitSubjects(account, clientIP string) []loginRateLimitSubject {
	subjects := make([]loginRateLimitSubject, 0, 2)
	if account = normalizeEmail(account); account != "" {
		subjects = append(subjects, loginRateLimitSubject{
			scope: loginRateLimitAccountScope,
			hash:  loginRateLimitHash(loginRateLimitAccountScope, account),
			limit: loginRateLimitAccountFailures,
		})
	}
	clientIP = normalizeLoginClientIP(clientIP)
	subjects = append(subjects, loginRateLimitSubject{
		scope: loginRateLimitIPScope,
		hash:  loginRateLimitHash(loginRateLimitIPScope, clientIP),
		limit: loginRateLimitIPFailures,
	})
	return subjects
}

func normalizeLoginClientIP(remoteAddr string) string {
	remoteAddr = strings.TrimSpace(remoteAddr)
	if host, _, err := net.SplitHostPort(remoteAddr); err == nil {
		remoteAddr = host
	}
	remoteAddr = strings.Trim(remoteAddr, "[]")
	if ip := net.ParseIP(remoteAddr); ip != nil {
		return ip.String()
	}
	if remoteAddr == "" {
		return "unknown"
	}
	return strings.ToLower(remoteAddr)
}

func loginRateLimitHash(scope, value string) string {
	sum := sha256.Sum256([]byte("lanqin-login-rate-limit\x00" + scope + "\x00" + value))
	return hex.EncodeToString(sum[:])
}

func loginRateLimitRef(scope, value string) string {
	hash := loginRateLimitHash(scope, value)
	return hash[:16]
}

func (a *App) checkLoginRateLimit(ctx context.Context, account, clientIP string) (time.Duration, error) {
	now := a.now().UTC()
	var retryAfter time.Duration
	for _, subject := range loginRateLimitSubjects(account, clientIP) {
		var blockedUntilValue string
		err := a.db.QueryRowContext(ctx, `SELECT blocked_until FROM login_rate_limits WHERE scope=? AND subject_hash=?`, subject.scope, subject.hash).Scan(&blockedUntilValue)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return 0, err
		}
		blockedUntil := parseTime(blockedUntilValue)
		if remaining := blockedUntil.Sub(now); remaining > retryAfter {
			retryAfter = remaining
		}
	}
	return retryAfter, nil
}

func (a *App) recordLoginFailure(ctx context.Context, account, clientIP string) (time.Duration, error) {
	now := a.now().UTC()

	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	for _, subject := range loginRateLimitSubjects(account, clientIP) {
		if err := a.upsertLoginFailure(ctx, tx, subject, now); err != nil {
			return 0, err
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM login_rate_limits WHERE updated_at<?`, now.Add(-loginRateLimitRetention).Format(time.RFC3339Nano)); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return a.checkLoginRateLimit(ctx, account, clientIP)
}

func (a *App) upsertLoginFailure(ctx context.Context, tx *sql.Tx, subject loginRateLimitSubject, now time.Time) error {
	nowValue := now.Format(time.RFC3339Nano)
	var count int
	var windowRaw, blockedRaw string
	err := tx.QueryRowContext(ctx, `SELECT failure_count,window_started_at,blocked_until FROM login_rate_limits WHERE scope=? AND subject_hash=?`, subject.scope, subject.hash).
		Scan(&count, &windowRaw, &blockedRaw)
	if errors.Is(err, sql.ErrNoRows) {
		_, err = tx.ExecContext(ctx, `INSERT INTO login_rate_limits(scope,subject_hash,failure_count,window_started_at,blocked_until,updated_at) VALUES(?,?,1,?,'',?)`,
			subject.scope, subject.hash, nowValue, nowValue)
		return err
	}
	if err != nil {
		return err
	}
	// 在 Go 里算窗口与锁定，而不是一条 CASE 语句：原先的 SQL 把「窗口过期」
	// 放在第一条分支，5 次失败落在窗口末尾时锁会延续到窗口之后，而窗口一过期
	// 同一次失败又把这把仍生效的锁清掉——枚举者在锁定期间试一次就能解锁并
	// 重置计数。时间戳是小数位可变的 RFC3339Nano，SQL 里做时间比较也不可靠。
	windowStart := parseTime(windowRaw)
	if windowStart.IsZero() || now.Sub(windowStart) >= loginRateLimitWindow {
		count = 0
		windowStart = now
	}
	count++
	// 已有锁定优先于窗口计时：两个计时器相互独立，窗口到期不代表可以提前放行。
	if blocked := parseTime(blockedRaw); !blocked.After(now) {
		blockedRaw = ""
		if count >= subject.limit {
			blockedRaw = now.Add(loginRateLimitLockDuration).Format(time.RFC3339Nano)
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE login_rate_limits SET failure_count=?,window_started_at=?,blocked_until=?,updated_at=? WHERE scope=? AND subject_hash=?`,
		count, windowStart.Format(time.RFC3339Nano), blockedRaw, nowValue, subject.scope, subject.hash)
	return err
}

func (a *App) clearLoginAccountFailures(ctx context.Context, account string) error {
	account = normalizeEmail(account)
	if account == "" {
		return nil
	}
	_, err := a.db.ExecContext(ctx, `DELETE FROM login_rate_limits WHERE scope=? AND subject_hash=?`,
		loginRateLimitAccountScope, loginRateLimitHash(loginRateLimitAccountScope, account))
	return err
}

func (a *App) auditPasswordStageSuccess(account, clientIP string, twoFactorRequired bool) {
	outcome := "success"
	if twoFactorRequired {
		outcome = "challenge_issued"
	}
	a.auditLoginAttempt("password", outcome, account, clientIP)
}

func respondLoginRateLimited(w http.ResponseWriter, retryAfter time.Duration) {
	seconds := int(math.Ceil(retryAfter.Seconds()))
	if seconds < 1 {
		seconds = 1
	}
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	respondError(w, http.StatusTooManyRequests, "登录尝试过于频繁，请稍后重试")
}

func (a *App) auditLoginAttempt(stage, outcome, account, clientIP string) {
	account = normalizeEmail(account)
	clientIP = normalizeLoginClientIP(clientIP)
	attrs := []any{
		"stage", stage,
		"outcome", outcome,
		"client_ref", loginRateLimitRef(loginRateLimitIPScope, clientIP),
	}
	if account != "" {
		attrs = append(attrs, "account_ref", loginRateLimitRef(loginRateLimitAccountScope, account))
	}
	if outcome == "success" || outcome == "challenge_issued" {
		a.log.Info("authentication audit", attrs...)
		return
	}
	a.log.Warn("authentication audit", attrs...)
}

// errReauthRateLimited 表示改密/关 2FA/绑定 Linux.do 的当前密码或 TOTP
// 已经连续错太多次。这些接口以前完全不限速， stolen session 可以无限猜。
var errReauthRateLimited = errors.New("reauthentication rate limited")

func (a *App) beginReauth(ctx context.Context, email, clientIP string) error {
	retryAfter, err := a.checkLoginRateLimit(ctx, email, clientIP)
	if err != nil {
		return err
	}
	if retryAfter > 0 {
		return errReauthRateLimited
	}
	return nil
}

func (a *App) recordReauthFailure(ctx context.Context, email, clientIP string) error {
	retryAfter, err := a.recordLoginFailure(ctx, email, clientIP)
	if err != nil {
		// 调用方只把 errReauthRateLimited 当回事，其余错误一律走普通 401；
		// 不在这里留日志，写库失败（限流失效）就完全看不见。
		a.log.Warn("failed to record reauthentication failure", "error", err)
		return err
	}
	if retryAfter > 0 {
		return errReauthRateLimited
	}
	return nil
}
