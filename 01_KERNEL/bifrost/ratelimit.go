// SPDX-License-Identifier: MIT
package bifrost

import (
	"sync"
	"time"
)

// RateLimiter is a token bucket per Knight. A bucket refills at rps tokens per
// second up to burst tokens. An rps <= 0 disables limiting.
type RateLimiter struct {
	mu         sync.Mutex
	rps        float64
	burst      float64
	now        func() time.Time
	buckets    map[string]*tokenBucket
	maxBuckets int
	idleTTL    time.Duration
}

type tokenBucket struct {
	tokens float64
	last   time.Time
}

// DefaultRateLimitBucketCap bounds the per-Knight map so a flood of fake
// Knight IDs cannot grow memory without limit.
const DefaultRateLimitBucketCap = 4096

func NewRateLimiter(rps float64, burst int) *RateLimiter {
	if burst <= 0 {
		burst = 1
	}
	return &RateLimiter{
		rps:        rps,
		burst:      float64(burst),
		now:        time.Now,
		buckets:    map[string]*tokenBucket{},
		maxBuckets: DefaultRateLimitBucketCap,
		idleTTL:    10 * time.Minute,
	}
}

// SetClock overrides the time source (tests).
func (l *RateLimiter) SetClock(now func() time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if now == nil {
		now = time.Now
	}
	l.now = now
}

// Allow reports whether key may take one request now.
func (l *RateLimiter) Allow(key string) bool {
	if l == nil || l.rps <= 0 {
		return true
	}
	if key == "" {
		key = "anonymous"
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	b, ok := l.buckets[key]
	if !ok {
		l.pruneLocked(now)
		b = &tokenBucket{tokens: l.burst, last: now}
		l.buckets[key] = b
	}
	elapsed := now.Sub(b.last).Seconds()
	if elapsed > 0 {
		b.tokens += elapsed * l.rps
		if b.tokens > l.burst {
			b.tokens = l.burst
		}
		b.last = now
	}
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func (l *RateLimiter) pruneLocked(now time.Time) {
	if len(l.buckets) < l.maxBuckets {
		return
	}
	for k, b := range l.buckets {
		if now.Sub(b.last) > l.idleTTL {
			delete(l.buckets, k)
		}
	}
	// Still full: drop entries until there is room for one new bucket.
	for len(l.buckets) >= l.maxBuckets {
		var oldestKey string
		var oldest time.Time
		first := true
		for k, b := range l.buckets {
			if first || b.last.Before(oldest) {
				oldestKey, oldest, first = k, b.last, false
			}
		}
		delete(l.buckets, oldestKey)
	}
}

// BucketCount returns the current number of tracked Knights (tests).
func (l *RateLimiter) BucketCount() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.buckets)
}
