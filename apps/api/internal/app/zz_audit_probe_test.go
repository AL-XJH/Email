package app
import ("testing";"fmt";"time")
func TestAuditProbeCRLFSubject(t *testing.T){b,err:=BuildMIME(MIMEMessage{From:"a@audit.test",To:[]string{"b@audit.test"},Subject:"crlf-subj\r\nBcc: victim@evil.test\r\nX-Inj: 1",Text:"t",Date:time.Now()});if err!=nil{t.Fatal(err)};fmt.Printf("%q\n",string(b[:400]))}
