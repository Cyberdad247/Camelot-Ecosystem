// SPDX-License-Identifier: MIT
// Command camelot-loadtest is a small stdlib load probe for the router and
// the voice orb. It has no external dependency.
//
// HTTP mode:
//
//	go run ./cmd/camelot-loadtest -http http://127.0.0.1:4433/health -duration 5s -concurrency 16
//	go run ./cmd/camelot-loadtest -http http://127.0.0.1:4433/ffi/echo -method POST \
//	  -header "X-Camelot-Knight: SIR_HEIMDALL" -header "X-Camelot-Capability: bifrost:route"
//
// UDP mode (sends a 7-byte all-zero SAC frame, which is a valid codeword):
//
//	go run ./cmd/camelot-loadtest -udp 127.0.0.1:40000 -duration 5s -concurrency 4
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

// maxLatencySamples caps per-run latency storage so a long run stays bounded.
const maxLatencySamples = 200_000

type multiFlag []string

func (m *multiFlag) String() string { return strings.Join(*m, ", ") }
func (m *multiFlag) Set(v string) error {
	*m = append(*m, v)
	return nil
}

type result struct {
	total     int
	errors    int
	statuses  map[int]int
	latencies []time.Duration
	mu        sync.Mutex
}

func (r *result) record(status int, lat time.Duration) {
	r.mu.Lock()
	r.total++
	r.statuses[status]++
	if len(r.latencies) < maxLatencySamples {
		r.latencies = append(r.latencies, lat)
	}
	r.mu.Unlock()
}

func (r *result) recordError() {
	r.mu.Lock()
	r.errors++
	r.mu.Unlock()
}

func (r *result) merge(other *result) {
	r.mu.Lock()
	r.total += other.total
	r.errors += other.errors
	for k, v := range other.statuses {
		r.statuses[k] += v
	}
	r.latencies = append(r.latencies, other.latencies...)
	r.mu.Unlock()
}

// percentile returns the p-th percentile (0..1) of sorted durations.
func percentile(sorted []time.Duration, p float64) time.Duration {
	if len(sorted) == 0 {
		return 0
	}
	if p < 0 {
		p = 0
	}
	if p > 1 {
		p = 1
	}
	idx := int(float64(len(sorted)-1) * p)
	return sorted[idx]
}

func runHTTP(ctx context.Context, client *http.Client, method, url string, headers []string, concurrency int) *result {
	all := &result{statuses: map[int]int{}}
	var wg sync.WaitGroup
	for i := 0; i < concurrency; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			local := &result{statuses: map[int]int{}}
			for {
				if ctx.Err() != nil {
					break
				}
				req, err := http.NewRequestWithContext(ctx, method, url, nil)
				if err != nil {
					local.recordError()
					break
				}
				for _, h := range headers {
					if k, v, ok := strings.Cut(h, ":"); ok {
						req.Header.Add(strings.TrimSpace(k), strings.TrimSpace(v))
					}
				}
				start := time.Now()
				resp, err := client.Do(req)
				lat := time.Since(start)
				if err != nil {
					if ctx.Err() != nil {
						break
					}
					local.recordError()
					continue
				}
				_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
				resp.Body.Close()
				local.record(resp.StatusCode, lat)
			}
			all.merge(local)
		}()
	}
	wg.Wait()
	return all
}

func runUDP(ctx context.Context, addr string, concurrency int) (sent int, received int, errs int) {
	// One 7-byte all-zero SAC frame: message 0 is a valid Golay codeword and the
	// reserved bits are zero, so the orb echoes the same 7 bytes.
	frame := make([]byte, 7)
	buf := make([]byte, 64)
	var wg sync.WaitGroup
	var mu sync.Mutex
	for i := 0; i < concurrency; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			conn, err := net.Dial("udp", addr)
			if err != nil {
				mu.Lock()
				errs++
				mu.Unlock()
				return
			}
			defer conn.Close()
			for {
				if ctx.Err() != nil {
					return
				}
				_ = conn.SetDeadline(time.Now().Add(time.Second))
				if _, err := conn.Write(frame); err != nil {
					if ctx.Err() != nil {
						return
					}
					mu.Lock()
					errs++
					mu.Unlock()
					continue
				}
				mu.Lock()
				sent++
				mu.Unlock()
				n, err := conn.Read(buf)
				mu.Lock()
				if err != nil {
					var ne net.Error
					if !errors.As(err, &ne) || !ne.Timeout() {
						errs++
					}
				} else if n == len(frame) {
					received++
				} else {
					errs++
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return sent, received, errs
}

func main() {
	httpURL := flag.String("http", "", "HTTP URL to probe")
	udpAddr := flag.String("udp", "", "UDP address to probe (SAC echo)")
	method := flag.String("method", "GET", "HTTP method")
	duration := flag.Duration("duration", 5*time.Second, "run duration")
	concurrency := flag.Int("concurrency", 8, "parallel workers")
	timeout := flag.Duration("timeout", 3*time.Second, "per-request timeout")
	var headers multiFlag
	flag.Var(&headers, "header", "HTTP header \"Name: Value\" (repeatable)")
	flag.Parse()

	if (*httpURL == "") == (*udpAddr == "") {
		fmt.Fprintln(os.Stderr, "camelot-loadtest: pass exactly one of -http or -udp")
		os.Exit(2)
	}
	if *concurrency < 1 {
		*concurrency = 1
	}
	if *duration <= 0 {
		*duration = 5 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), *duration)
	defer cancel()

	if *udpAddr != "" {
		start := time.Now()
		sent, received, errs := runUDP(ctx, *udpAddr, *concurrency)
		elapsed := time.Since(start).Seconds()
		loss := 0.0
		if sent > 0 {
			loss = 100 * float64(sent-received) / float64(sent)
		}
		fmt.Printf("mode=udp addr=%s duration=%.2fs workers=%d sent=%d received=%d errors=%d loss_pct=%.2f\n",
			*udpAddr, elapsed, *concurrency, sent, received, errs, loss)
		if sent == 0 {
			os.Exit(1)
		}
		return
	}

	client := &http.Client{
		Timeout: *timeout,
		Transport: &http.Transport{
			MaxIdleConns:        *concurrency * 2,
			MaxIdleConnsPerHost: *concurrency * 2,
			IdleConnTimeout:     30 * time.Second,
		},
	}
	start := time.Now()
	res := runHTTP(ctx, client, *method, *httpURL, headers, *concurrency)
	elapsed := time.Since(start).Seconds()
	sort.Slice(res.latencies, func(i, j int) bool { return res.latencies[i] < res.latencies[j] })
	rps := 0.0
	if elapsed > 0 {
		rps = float64(res.total) / elapsed
	}
	maxLat := time.Duration(0)
	if len(res.latencies) > 0 {
		maxLat = res.latencies[len(res.latencies)-1]
	}
	fmt.Printf("mode=http method=%s url=%s duration=%.2fs workers=%d total=%d errors=%d rps=%.1f\n",
		*method, *httpURL, elapsed, *concurrency, res.total, res.errors, rps)
	fmt.Printf("latency_ms p50=%.2f p95=%.2f p99=%.2f max=%.2f samples=%d\n",
		float64(percentile(res.latencies, 0.50))/float64(time.Millisecond),
		float64(percentile(res.latencies, 0.95))/float64(time.Millisecond),
		float64(percentile(res.latencies, 0.99))/float64(time.Millisecond),
		float64(maxLat)/float64(time.Millisecond), len(res.latencies))
	statuses := make([]int, 0, len(res.statuses))
	for code := range res.statuses {
		statuses = append(statuses, code)
	}
	sort.Ints(statuses)
	for _, code := range statuses {
		fmt.Printf("status_%d=%d\n", code, res.statuses[code])
	}
	if res.total == 0 {
		os.Exit(1)
	}
}
