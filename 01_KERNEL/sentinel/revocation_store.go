// SPDX-License-Identifier: MIT
package sentinel

import (
	"bufio"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DefaultMaxRevocations caps the in-memory revocation map. Entries also expire
// at their lease expiry.
const DefaultMaxRevocations = 100_000

// MemoryRevocationStore is a bounded, expiry-aware local revocation store.
// It works for one process; multiple router replicas need RedisRevocationStore
// or another shared RevocationStore.
type MemoryRevocationStore struct {
	mu      sync.Mutex
	entries map[string]time.Time
	max     int
	now     func() time.Time
}

func NewMemoryRevocationStore(max int) *MemoryRevocationStore {
	if max <= 0 {
		max = DefaultMaxRevocations
	}
	return &MemoryRevocationStore{
		entries: map[string]time.Time{},
		max:     max,
		now:     time.Now,
	}
}

// SetClock overrides the time source used to prune expired entries.
func (s *MemoryRevocationStore) SetClock(now func() time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if now == nil {
		now = time.Now
	}
	s.now = now
}

func (s *MemoryRevocationStore) pruneLocked(now time.Time) {
	for id, exp := range s.entries {
		if !exp.After(now) {
			delete(s.entries, id)
		}
	}
}

func (s *MemoryRevocationStore) evictLocked() {
	for len(s.entries) > s.max {
		var oldestID string
		var oldest time.Time
		first := true
		for id, exp := range s.entries {
			if first || exp.Before(oldest) {
				oldestID, oldest, first = id, exp, false
			}
		}
		delete(s.entries, oldestID)
	}
}

func (s *MemoryRevocationStore) Revoke(id string, expiresAt time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.pruneLocked(now)
	if !expiresAt.After(now) {
		// The lease is already expired; it cannot pass Validate anyway.
		return nil
	}
	s.entries[id] = expiresAt
	s.evictLocked()
	return nil
}

func (s *MemoryRevocationStore) IsRevoked(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked(s.now())
	_, ok := s.entries[id]
	return ok, nil
}

// Len returns the number of live revocation entries (used by tests).
func (s *MemoryRevocationStore) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked(s.now())
	return len(s.entries)
}

// RedisRevocationStore shares lease revocations across router replicas.
// It uses a small stdlib RESP client (no external dependency) and keeps one
// connection that is reopened on error.
type RedisRevocationStore struct {
	Addr        string
	Password    string
	Prefix      string
	DialTimeout time.Duration
	IOTimeout   time.Duration

	mu   sync.Mutex
	conn net.Conn
	r    *bufio.Reader
	w    *bufio.Writer
}

// NewRedisRevocationStore creates a shared revocation store. addr is
// host:port (for example "127.0.0.1:6379"). password may be empty.
func NewRedisRevocationStore(addr, password string) *RedisRevocationStore {
	return &RedisRevocationStore{
		Addr:        addr,
		Password:    password,
		Prefix:      "camelot:lease:revoked:",
		DialTimeout: time.Second,
		IOTimeout:   time.Second,
	}
}

// ParseRedisAddr extracts host:port from a redis:// URL or returns the raw
// value when it is already host:port.
func ParseRedisAddr(raw string) string {
	raw = strings.TrimSpace(raw)
	raw = strings.TrimPrefix(raw, "redis://")
	if i := strings.IndexAny(raw, "/?"); i >= 0 {
		raw = raw[:i]
	}
	if i := strings.LastIndex(raw, "@"); i >= 0 {
		raw = raw[i+1:]
	}
	return raw
}

func (s *RedisRevocationStore) key(id string) string {
	prefix := s.Prefix
	if prefix == "" {
		prefix = "camelot:lease:revoked:"
	}
	return prefix + id
}

func (s *RedisRevocationStore) Revoke(id string, expiresAt time.Time) error {
	ttl := int64(time.Until(expiresAt).Seconds())
	if ttl < 1 {
		// Already expired leases are rejected by the expiry check.
		return nil
	}
	_, err := s.do("SET", s.key(id), "1", "EX", strconv.FormatInt(ttl, 10))
	return err
}

func (s *RedisRevocationStore) IsRevoked(id string) (bool, error) {
	reply, err := s.do("EXISTS", s.key(id))
	if err != nil {
		return false, err
	}
	return strings.HasPrefix(reply, ":") && reply != ":0", nil
}

func (s *RedisRevocationStore) do(args ...string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.ensureConnLocked(); err != nil {
		return "", err
	}
	reply, err := s.roundTripLocked(args...)
	if err == nil {
		return reply, nil
	}
	// Reconnect once; a stale pooled connection is common after a restart.
	s.closeLocked()
	if err := s.ensureConnLocked(); err != nil {
		return "", err
	}
	return s.roundTripLocked(args...)
}

func (s *RedisRevocationStore) ensureConnLocked() error {
	if s.conn != nil {
		return nil
	}
	if s.Addr == "" {
		return errors.New("sentinel: redis address is empty")
	}
	dialTimeout := s.DialTimeout
	if dialTimeout <= 0 {
		dialTimeout = time.Second
	}
	conn, err := net.DialTimeout("tcp", s.Addr, dialTimeout)
	if err != nil {
		return err
	}
	s.conn = conn
	s.r = bufio.NewReader(conn)
	s.w = bufio.NewWriter(conn)
	if s.Password != "" {
		if _, err := s.roundTripLocked("AUTH", s.Password); err != nil {
			s.closeLocked()
			return err
		}
	}
	return nil
}

func (s *RedisRevocationStore) closeLocked() {
	if s.conn != nil {
		_ = s.conn.Close()
	}
	s.conn, s.r, s.w = nil, nil, nil
}

func (s *RedisRevocationStore) roundTripLocked(args ...string) (string, error) {
	ioTimeout := s.IOTimeout
	if ioTimeout <= 0 {
		ioTimeout = time.Second
	}
	_ = s.conn.SetDeadline(time.Now().Add(ioTimeout))
	if err := writeRESP(s.w, args...); err != nil {
		return "", err
	}
	reply, err := readRESP(s.r)
	if err != nil {
		return "", err
	}
	if strings.HasPrefix(reply, "-") {
		return "", fmt.Errorf("sentinel: redis error: %s", strings.TrimPrefix(reply, "-"))
	}
	return reply, nil
}

func writeRESP(w *bufio.Writer, args ...string) error {
	if _, err := fmt.Fprintf(w, "*%d\r\n", len(args)); err != nil {
		return err
	}
	for _, a := range args {
		if _, err := fmt.Fprintf(w, "$%d\r\n%s\r\n", len(a), a); err != nil {
			return err
		}
	}
	return w.Flush()
}

func readRESP(r *bufio.Reader) (string, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return "", err
	}
	line = strings.TrimRight(line, "\r\n")
	if line == "" {
		return "", errors.New("sentinel: empty redis reply")
	}
	switch line[0] {
	case '+', '-', ':':
		return line, nil
	case '$':
		n, err := strconv.Atoi(line[1:])
		if err != nil {
			return "", errors.New("sentinel: bad bulk length")
		}
		if n < 0 {
			return "", nil
		}
		buf := make([]byte, n+2)
		if _, err := readFull(r, buf); err != nil {
			return "", err
		}
		return string(buf[:n]), nil
	default:
		return "", fmt.Errorf("sentinel: unexpected redis reply %q", line)
	}
}

func readFull(r *bufio.Reader, buf []byte) (int, error) {
	total := 0
	for total < len(buf) {
		n, err := r.Read(buf[total:])
		total += n
		if err != nil {
			return total, err
		}
	}
	return total, nil
}
