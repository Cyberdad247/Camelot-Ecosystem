// SPDX-License-Identifier: MIT
// Command camelot-doctor runs read-only production checks:
//   - required contract files exist under the repo root
//   - optional service health URLs answer HTTP 2xx
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// RequiredFiles are contract files that must exist for a healthy checkout.
var RequiredFiles = []string{
	"camelot-dag-bootstrap.toml",
	"CONTRACTS.lock",
	"crates/camelot-sonus/src/golay.rs",
	"crates/camelot-sonus/src/sac_frame.rs",
	"crates/camelot-sonus-pill/src/lib.rs",
	"01_KERNEL/sonus/sac_frame.go",
	"01_KERNEL/sentinel/lease_validator.go",
	"01_KERNEL/sentinel/agent_armor.go",
	"01_KERNEL/bifrost/ffi_gate.go",
	"01_KERNEL/sentinel/revocation_store.go",
	"01_KERNEL/bifrost/ratelimit.go",
	"cmd/s26-voice-orb/reuseport_linux.go",
	"cmd/s26-voice-orb/reuseport_other.go",
	"systemd/camelot-vps.slice",
	"systemd/camelot-doctor.timer",
	".github/workflows/go-race.yml",
	"cmd/camelot-loadtest/main.go",
}

// CheckResult is one doctor check outcome.
type CheckResult struct {
	Name   string
	OK     bool
	Detail string
}

// CheckFiles verifies every required file exists under root.
func CheckFiles(root string) []CheckResult {
	out := make([]CheckResult, 0, len(RequiredFiles))
	for _, rel := range RequiredFiles {
		p := filepath.Join(root, filepath.FromSlash(rel))
		info, err := os.Stat(p)
		if err != nil || info.IsDir() {
			out = append(out, CheckResult{Name: "file:" + rel, OK: false, Detail: "missing"})
			continue
		}
		out = append(out, CheckResult{Name: "file:" + rel, OK: true, Detail: "present"})
	}
	return out
}

// CheckHealth GETs each URL and expects HTTP 2xx.
func CheckHealth(ctx context.Context, client *http.Client, urls []string) []CheckResult {
	out := make([]CheckResult, 0, len(urls))
	for _, u := range urls {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			out = append(out, CheckResult{Name: "health:" + u, OK: false, Detail: err.Error()})
			continue
		}
		resp, err := client.Do(req)
		if err != nil {
			out = append(out, CheckResult{Name: "health:" + u, OK: false, Detail: err.Error()})
			continue
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		resp.Body.Close()
		ok := resp.StatusCode >= 200 && resp.StatusCode < 300
		out = append(out, CheckResult{Name: "health:" + u, OK: ok, Detail: fmt.Sprintf("HTTP %d", resp.StatusCode)})
	}
	return out
}

func main() {
	root := flag.String("root", ".", "repository root")
	health := flag.String("health", "", "comma-separated health URLs (optional)")
	flag.Parse()

	var results []CheckResult
	results = append(results, CheckFiles(*root)...)
	if *health != "" {
		var urls []string
		for _, u := range strings.Split(*health, ",") {
			if u = strings.TrimSpace(u); u != "" {
				urls = append(urls, u)
			}
		}
		client := &http.Client{Timeout: 5 * time.Second}
		results = append(results, CheckHealth(context.Background(), client, urls)...)
	}

	failed := 0
	for _, r := range results {
		status := "OK  "
		if !r.OK {
			status = "FAIL"
			failed++
		}
		fmt.Printf("%s %s (%s)\n", status, r.Name, r.Detail)
	}
	if failed > 0 {
		fmt.Printf("camelot-doctor: %d check(s) failed\n", failed)
		os.Exit(1)
	}
	fmt.Printf("camelot-doctor: %d check(s) passed\n", len(results))
}
