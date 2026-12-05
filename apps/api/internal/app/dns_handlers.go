package app

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

func (a *App) handleDNSRecords(w http.ResponseWriter, r *http.Request) {
	domain, err := a.domainByID(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		respondError(w, http.StatusNotFound, "domain not found")
		return
	}
	respondJSON(w, http.StatusOK, map[string]any{"items": a.dnsRecordsFor(domain)})
}

func (a *App) handleDNSCheck(w http.ResponseWriter, r *http.Request) {
	domain, err := a.domainByID(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		respondError(w, http.StatusNotFound, "domain not found")
		return
	}
	result := a.checkDNS(r.Context(), domain)
	now := a.now().UTC().Format(time.RFC3339Nano)
	_, _ = a.db.ExecContext(r.Context(), `UPDATE domains SET dns_status=?, dns_checked_at=?, updated_at=? WHERE id=?`, result.Status, now, now, domain.ID)
	respondJSON(w, http.StatusOK, result)
}

func (a *App) dnsRecordsFor(d *Domain) []DNSRecord {
	name := strings.TrimSuffix(d.Name, ".")
	host := strings.TrimSuffix(a.config().PublicHostname, ".")
	records := []DNSRecord{
		{Type: "MX", Name: name, Value: fmt.Sprintf("10 %s.", host), TTL: 300},
		{Type: "TXT", Name: name, Value: "v=spf1 mx -all", TTL: 300},
	}
	if !strings.EqualFold(host, name) {
		records = append(records, DNSRecord{Type: "TXT", Name: host, Value: "v=spf1 a -all", TTL: 300})
	}
	return append(records,
		DNSRecord{Type: "TXT", Name: d.DKIMSelector + "._domainkey." + name, Value: "v=DKIM1; k=rsa; p=" + d.DKIMPublicKey, TTL: 300},
		DNSRecord{Type: "TXT", Name: "_dmarc." + name, Value: "v=DMARC1; p=quarantine; rua=mailto:" + a.dmarcReportAddress(d), TTL: 300},
	)
}

// dmarcReportAddress 写一个该域名下真实存在的收件人到 DMARC rua。以前固定写
// postmaster@：这个前缀在保留名单里，用户不能自助申请，也不一定开 catch-all，
// 聚合报告会被全部退掉，管理员永远看不到 DMARC 数据。
func (a *App) dmarcReportAddress(d *Domain) string {
	name := strings.TrimSuffix(d.Name, ".")
	rows, err := a.db.QueryContext(context.Background(), `SELECT address FROM mailboxes WHERE domain_id=? AND status='active' ORDER BY CASE WHEN local_part='postmaster' THEN 0 ELSE 1 END, created_at LIMIT 1`, d.ID)
	if err == nil {
		defer rows.Close()
		if rows.Next() {
			var address string
			if rows.Scan(&address) == nil && strings.TrimSpace(address) != "" {
				return strings.TrimSpace(address)
			}
		}
	}
	return "postmaster@" + name
}

func (a *App) checkDNS(ctx context.Context, d *Domain) DNSCheckResult {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	resolver := net.DefaultResolver
	checks := map[string]DNSCheckStatus{}

	mx, err := resolver.LookupMX(ctx, d.Name)
	if err != nil || len(mx) == 0 {
		checks["mx"] = DNSCheckStatus{OK: false, Message: "未找到 MX 记录"}
	} else {
		found := make([]string, 0, len(mx))
		ok := false
		for _, item := range mx {
			entry := fmt.Sprintf("%d %s", item.Pref, strings.TrimSuffix(item.Host, "."))
			found = append(found, entry)
			if strings.EqualFold(strings.TrimSuffix(item.Host, "."), strings.TrimSuffix(a.config().PublicHostname, ".")) {
				ok = true
			}
		}
		checks["mx"] = DNSCheckStatus{OK: ok, Message: boolMessage(ok, "MX 指向正确", "MX 未指向当前邮件主机"), Found: found}
	}

	heloName := strings.TrimSuffix(a.config().PublicHostname, ".")
	// 本机发信出口：公网主机名解析出的地址。SPF 必须授权它，否则自己发出的
	// 邮件会在接收方 SPF 校验失败——只判断「有没有 SPF 记录」等于没检查。
	hostIPs, _ := resolver.LookupIP(ctx, "ip", heloName)
	lookups := &spfLookup{
		txt: func(c context.Context, name string) ([]string, error) { return resolver.LookupTXT(c, name) },
		mx:  func(c context.Context, name string) ([]*net.MX, error) { return resolver.LookupMX(c, name) },
		ips: func(c context.Context, name string) ([]net.IP, error) { return resolver.LookupIP(c, "ip", name) },
	}

	rootTXT, _ := resolver.LookupTXT(ctx, d.Name)
	checks["spf"] = spfCheckStatus(ctx, lookups, rootTXT, "域名 SPF", heloName, hostIPs)

	heloTXT := rootTXT
	if !strings.EqualFold(strings.TrimSuffix(d.Name, "."), heloName) {
		heloTXT, _ = resolver.LookupTXT(ctx, heloName)
	}
	checks["helo_spf"] = spfCheckStatus(ctx, lookups, heloTXT, "HELO 主机 "+heloName+" 的 SPF", heloName, hostIPs)

	dkimName := d.DKIMSelector + "._domainkey." + d.Name
	dkimTXT, _ := resolver.LookupTXT(ctx, dkimName)
	checks["dkim"] = dkimCheckStatus(dkimTXT, d.DKIMPublicKey)

	dmarcTXT, _ := resolver.LookupTXT(ctx, "_dmarc."+d.Name)
	checks["dmarc"] = dmarcCheckStatus(dmarcTXT)

	status := "ok"
	for _, c := range checks {
		if !c.OK {
			status = "error"
			break
		}
	}
	return DNSCheckResult{Domain: d.Name, Status: status, Checks: checks}
}

// spfLookup 是 SPF 授权检查要用的那三个查询，抽成函数字段好在测试里喂假数据。
// budget 记累计 DNS 查询次数，按 SPF 规范上限 10 次，防止 include 链互相引用时死循环。
type spfLookup struct {
	txt    func(ctx context.Context, name string) ([]string, error)
	mx     func(ctx context.Context, name string) ([]*net.MX, error)
	ips    func(ctx context.Context, name string) ([]net.IP, error)
	budget int
}

const spfLookupLimit = 10

func (s *spfLookup) spend() bool {
	if s == nil {
		return false
	}
	if s.budget >= spfLookupLimit {
		return false
	}
	s.budget++
	return true
}

func spfCheckStatus(ctx context.Context, lookups *spfLookup, records []string, label, heloName string, localIPs []net.IP) DNSCheckStatus {
	found := append([]string{}, records...)
	spfRecords := make([]string, 0, 1)
	for _, item := range records {
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(item)), "v=spf1") {
			spfRecords = append(spfRecords, item)
		}
	}
	if len(spfRecords) == 0 {
		return DNSCheckStatus{OK: false, Message: "未找到" + label + "记录", Found: found}
	}
	if len(spfRecords) > 1 {
		return DNSCheckStatus{OK: false, Message: label + "存在多条记录，会导致 SPF 校验错误", Found: found}
	}
	if len(localIPs) == 0 {
		return DNSCheckStatus{OK: false, Message: label + "记录存在，但无法解析发信主机 " + heloName + " 的地址，无法确认是否授权本机", Found: found}
	}
	authorized, unresolved := spfAuthorizes(ctx, lookups, spfRecords[0], heloName, localIPs)
	if authorized {
		return DNSCheckStatus{OK: true, Message: label + "记录有效，已授权本机发信", Found: found}
	}
	if unresolved {
		return DNSCheckStatus{OK: false, Message: label + "记录未能确认授权本机发信（含无法静态判定的机制，如 ptr/exists/redirect），请人工核对", Found: found}
	}
	return DNSCheckStatus{OK: false, Message: label + "记录没有授权本机发信地址 " + joinIPs(localIPs) + "，发出的邮件会被判为伪造", Found: found}
}

// spfAuthorizes 顺着 include/redirect 链判断本机地址是否被授权。
// 限定符（+ - ~ ?）必须参与判定：`-ip4:1.2.3.4` 的意思是「命中即 Fail」，
// 剥掉限定符只按机制类型判授权，会把一条本该判伪造的记录当成已授权。
// unresolved=true 表示遇到了无法静态求值的机制，结论只能算「不知道」。
func spfAuthorizes(ctx context.Context, lookups *spfLookup, record, domain string, localIPs []net.IP) (bool, bool) {
	unresolved := false
	for _, term := range strings.Fields(record) {
		lower := strings.ToLower(term)
		if strings.HasPrefix(lower, "v=spf1") {
			continue
		}
		qualified := term
		qualifier := byte('+')
		if len(qualified) > 0 && strings.ContainsRune("+-~?", rune(qualified[0])) {
			qualifier = qualified[0]
			qualified = qualified[1:]
		}
		lower = strings.ToLower(qualified)
		matched := false
		evaluated := true
		switch {
		case lower == "all" || strings.HasSuffix(lower, ":all"):
			matched = true
		case strings.HasPrefix(lower, "include:"):
			target := strings.TrimSpace(qualified[len("include:"):])
			if target == "" {
				unresolved = true
				evaluated = false
				break
			}
			if !lookups.spend() {
				unresolved = true
				evaluated = false
				break
			}
			txt, err := lookups.txt(ctx, target)
			if err != nil {
				unresolved = true
				evaluated = false
				break
			}
			for _, item := range txt {
				if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(item)), "v=spf1") {
					continue
				}
				ok, bad := spfAuthorizes(ctx, lookups, item, target, localIPs)
				if ok {
					matched = true
					break
				}
				unresolved = unresolved || bad
			}
		case strings.HasPrefix(lower, "ip4:") || strings.HasPrefix(lower, "ip6:"):
			matched = spfIPMatches(qualified[4:], localIPs)
		case lower == "a" || strings.HasPrefix(lower, "a:") || strings.HasPrefix(lower, "a/"):
			host := domain
			if strings.HasPrefix(lower, "a:") {
				host = qualified[2:]
			}
			if !lookups.spend() {
				unresolved = true
				evaluated = false
				break
			}
			ips, err := lookups.ips(ctx, host)
			if err != nil {
				unresolved = true
				evaluated = false
				break
			}
			matched = spfIPsIntersect(ips, localIPs)
		case lower == "mx" || strings.HasPrefix(lower, "mx:") || strings.HasPrefix(lower, "mx/"):
			host := domain
			if strings.HasPrefix(lower, "mx:") {
				host = qualified[3:]
			}
			if !lookups.spend() {
				unresolved = true
				evaluated = false
				break
			}
			mxs, err := lookups.mx(ctx, host)
			if err != nil {
				unresolved = true
				evaluated = false
				break
			}
			for _, entry := range mxs {
				if !lookups.spend() {
					unresolved = true
					break
				}
				ips, err := lookups.ips(ctx, strings.TrimSuffix(entry.Host, "."))
				if err != nil {
					unresolved = true
					continue
				}
				if spfIPsIntersect(ips, localIPs) {
					matched = true
					break
				}
			}
		case strings.HasPrefix(lower, "redirect="):
			// redirect 没有限定符，命中即等于子记录的结果。
			target := strings.TrimSpace(qualified[len("redirect="):])
			if !lookups.spend() || target == "" {
				unresolved = true
				evaluated = false
				break
			}
			txt, err := lookups.txt(ctx, target)
			if err != nil {
				unresolved = true
				evaluated = false
				break
			}
			for _, item := range txt {
				if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(item)), "v=spf1") {
					continue
				}
				if ok, _ := spfAuthorizes(ctx, lookups, item, target, localIPs); ok {
					matched = true
					break
				}
			}
			if !matched {
				// redirect 未命中按 permerror 处理：结论仍是「不知道」。
				unresolved = true
				evaluated = false
			}
		default:
			// exists:/ptr/exp= 这类机制无法在不查真实解析器的情况下求值。
			unresolved = true
			evaluated = false
		}
		if !evaluated {
			continue
		}
		if !matched {
			continue
		}
		switch qualifier {
		case '+':
			return true, false
		case '-':
			// Fail：明确不授权。继续往后扫只会再把这句话说一遍。
			return false, false
		default:
			// ~ softfail / ? neutral 命中也不是 pass，结论确定：未授权。
			continue
		}
	}
	return false, unresolved
}

func spfIPMatches(entry string, localIPs []net.IP) bool {
	entry = strings.TrimSpace(entry)
	if strings.Contains(entry, "/") {
		_, network, err := net.ParseCIDR(entry)
		if err != nil {
			return false
		}
		for _, ip := range localIPs {
			if network.Contains(ip) {
				return true
			}
		}
		return false
	}
	ip := net.ParseIP(entry)
	if ip == nil {
		return false
	}
	for _, local := range localIPs {
		if local.Equal(ip) {
			return true
		}
	}
	return false
}

func spfIPsIntersect(left, right []net.IP) bool {
	for _, a := range left {
		for _, b := range right {
			if a.Equal(b) {
				return true
			}
		}
	}
	return false
}

func joinIPs(ips []net.IP) string {
	parts := make([]string, 0, len(ips))
	for _, ip := range ips {
		parts = append(parts, ip.String())
	}
	return strings.Join(parts, "、")
}

// dmarcCheckStatus 不只看「有没有 DMARC」：p=none 只收集报告、不拦伪造邮件，
// 等于对外宣称「我知道自己被冒名了」，标成失败让用户改。
func dmarcCheckStatus(records []string) DNSCheckStatus {
	found := append([]string{}, records...)
	for _, item := range records {
		tags := dnsTagValues(item)
		if !strings.EqualFold(tags["v"], "DMARC1") {
			continue
		}
		policy := strings.ToLower(strings.TrimSpace(tags["p"]))
		switch policy {
		case "quarantine", "reject":
			return DNSCheckStatus{OK: true, Message: "DMARC 策略为 p=" + policy, Found: found}
		case "none":
			return DNSCheckStatus{OK: false, Message: "DMARC 策略为 p=none，只收集报告不拦截伪造邮件；建议改为 quarantine 或 reject", Found: found}
		case "":
			return DNSCheckStatus{OK: false, Message: "DMARC 记录缺少 p= 策略", Found: found}
		default:
			return DNSCheckStatus{OK: false, Message: "DMARC 策略 p=" + policy + " 无效", Found: found}
		}
	}
	return DNSCheckStatus{OK: false, Message: "未找到 DMARC 记录", Found: found}
}

func dkimCheckStatus(records []string, publicKey string) DNSCheckStatus {
	found := append([]string{}, records...)
	for _, item := range records {
		tags := dnsTagValues(item)
		if strings.EqualFold(tags["v"], "DKIM1") && tags["p"] == strings.Join(strings.Fields(publicKey), "") {
			return DNSCheckStatus{OK: true, Message: "DKIM 公钥匹配", Found: found}
		}
	}
	if txtContains(records, "v=DKIM1", "", "").OK {
		return DNSCheckStatus{OK: false, Message: "DKIM 记录存在，但公钥与当前域名配置不匹配", Found: found}
	}
	return DNSCheckStatus{OK: false, Message: "未找到 DKIM 记录", Found: found}
}

func dnsTagValues(record string) map[string]string {
	tags := map[string]string{}
	for _, part := range strings.Split(record, ";") {
		key, value, ok := strings.Cut(part, "=")
		if !ok {
			continue
		}
		tags[strings.ToLower(strings.TrimSpace(key))] = strings.Join(strings.Fields(value), "")
	}
	return tags
}

func txtContains(records []string, needle, okMsg, failMsg string) DNSCheckStatus {
	found := append([]string{}, records...)
	for _, item := range records {
		if strings.Contains(strings.ToLower(item), strings.ToLower(needle)) {
			return DNSCheckStatus{OK: true, Message: okMsg, Found: found}
		}
	}
	return DNSCheckStatus{OK: false, Message: failMsg, Found: found}
}

func boolMessage(ok bool, yes, no string) string {
	if ok {
		return yes
	}
	return no
}
