// SPDX-License-Identifier: MIT
package sentinel

import (
	"bufio"
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

// fakeRedis speaks enough RESP for AUTH/SET/EXISTS.
func fakeRedis(t *testing.T) (string, func()) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	done := make(chan struct{})
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				close(done)
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				r := bufio.NewReader(c)
				keys := map[string]bool{}
				for {
					args, err := readArray(r)
					if err != nil {
						return
					}
					if len(args) == 0 {
						continue
					}
					switch strings.ToUpper(args[0]) {
					case "AUTH":
						_, _ = c.Write([]byte("+OK\r\n"))
					case "SET":
						if len(args) >= 2 {
							keys[args[1]] = true
						}
						_, _ = c.Write([]byte("+OK\r\n"))
					case "EXISTS":
						if len(args) >= 2 && keys[args[1]] {
							_, _ = c.Write([]byte(":1\r\n"))
						} else {
							_, _ = c.Write([]byte(":0\r\n"))
						}
					default:
						_, _ = c.Write([]byte("-ERR unknown command\r\n"))
					}
				}
			}(conn)
		}
	}()
	return ln.Addr().String(), func() { _ = ln.Close(); <-done }
}

func readArray(r *bufio.Reader) ([]string, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return nil, err
	}
	line = strings.TrimRight(line, "\r\n")
	if len(line) == 0 || line[0] != '*' {
		return nil, errors.New("not an array")
	}
	n := 0
	for _, ch := range line[1:] {
		n = n*10 + int(ch-'0')
	}
	out := make([]string, 0, n)
	for i := 0; i < n; i++ {
		hdr, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		hdr = strings.TrimRight(hdr, "\r\n")
		size := 0
		for _, ch := range hdr[1:] {
			size = size*10 + int(ch-'0')
		}
		buf := make([]byte, size+2)
		total := 0
		for total < len(buf) {
			k, err := r.Read(buf[total:])
			total += k
			if err != nil {
				return nil, err
			}
		}
		out = append(out, string(buf[:size]))
	}
	return out, nil
}

func TestRedisRevocationStore(t *testing.T) {
	addr, stop := fakeRedis(t)
	defer stop()

	store := NewRedisRevocationStore(addr, "pw")
	if store.Prefix != "camelot:lease:revoked:" {
		t.Fatalf("prefix: %q", store.Prefix)
	}
	ok, err := store.IsRevoked("lease-9")
	if err != nil || ok {
		t.Fatalf("fresh lease: ok=%v err=%v", ok, err)
	}
	if err := store.Revoke("lease-9", time.Now().Add(time.Minute)); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	ok, err = store.IsRevoked("lease-9")
	if err != nil || !ok {
		t.Fatalf("revoked lease: ok=%v err=%v", ok, err)
	}
}

func TestRedisRevocationUnavailableIsReported(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()

	store := NewRedisRevocationStore(addr, "")
	store.DialTimeout = 150 * time.Millisecond
	store.IOTimeout = 150 * time.Millisecond
	if _, err := store.IsRevoked("x"); err == nil {
		t.Fatal("dead redis must return an error")
	}

	now := time.Unix(1_800_000_000, 0)
	v := NewLeaseValidator([]byte("test-key"))
	v.SetClock(func() time.Time { return now })
	v.SetRevocationStore(store)
	tok, err := v.Issue(testLease(now))
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	if _, err := v.Validate(tok); !errors.Is(err, ErrRevocationUnavailable) {
		t.Fatalf("want revocation unavailable, got %v", err)
	}
}

func TestParseRedisAddr(t *testing.T) {
	cases := map[string]string{
		"127.0.0.1:6379":           "127.0.0.1:6379",
		"redis://127.0.0.1:6379/0": "127.0.0.1:6379",
		"redis://:pw@host:6380/1":  "host:6380",
	}
	for in, want := range cases {
		if got := ParseRedisAddr(in); got != want {
			t.Errorf("ParseRedisAddr(%q) = %q, want %q", in, got, want)
		}
	}
}
