// SPDX-License-Identifier: MIT
package main

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"camelot/kernel/sonus"
)

func TestOrbHandlePacketRepairsAndRejects(t *testing.T) {
	orb := &Orb{}
	clean := sonus.Encode(0x123456)

	// Clean frame is echoed unchanged.
	reply, err := orb.HandlePacket(clean[:])
	if err != nil {
		t.Fatalf("clean frame: %v", err)
	}
	if string(reply) != string(clean[:]) {
		t.Fatalf("clean reply %x want %x", reply, clean)
	}

	// A 3-bit error (bit 0 of word A) is repaired.
	damaged := clean
	damaged[0] ^= 0x01
	reply, err = orb.HandlePacket(damaged[:])
	if err != nil {
		t.Fatalf("3-bit error: %v", err)
	}
	if string(reply) != string(clean[:]) {
		t.Fatalf("repaired reply %x want %x", reply, clean)
	}

	// A 4-bit error is rejected.
	bad := clean
	bad[0] ^= 0x0F
	if _, err := orb.HandlePacket(bad[:]); err == nil {
		t.Fatal("4-bit error must be rejected")
	}

	// Reserved flag byte (bit 48) is locked.
	reserved := clean
	reserved[6] = 0x01
	if _, err := orb.HandlePacket(reserved[:]); err == nil {
		t.Fatal("reserved flag must be rejected")
	}

	// Wrong length is malformed.
	if _, err := orb.HandlePacket([]byte{1, 2, 3}); err == nil {
		t.Fatal("short packet must be rejected")
	}

	s := orb.Stats()
	if s.Accepted != 2 || s.Repaired != 1 || s.RejectedUncorrectable != 1 || s.RejectedReserved != 1 || s.RejectedMalformed != 1 {
		t.Fatalf("stats: %+v", s)
	}
}

func TestServeConnUDPRoundTrip(t *testing.T) {
	conn, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen udp: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	orb := &Orb{}
	done := make(chan error, 1)
	go func() { done <- ServeConn(ctx, conn, orb) }()

	client, err := net.Dial("udp", conn.LocalAddr().String())
	if err != nil {
		t.Fatalf("dial udp: %v", err)
	}
	defer client.Close()
	_ = client.SetDeadline(time.Now().Add(3 * time.Second))

	clean := sonus.Encode(0xABC123)
	damaged := clean
	damaged[0] ^= 0x01 // repaired on receive
	if _, err := client.Write(damaged[:]); err != nil {
		t.Fatalf("write: %v", err)
	}
	buf := make([]byte, 64)
	n, err := client.Read(buf)
	if err != nil {
		t.Fatalf("read reply: %v", err)
	}
	if string(buf[:n]) != string(clean[:]) {
		t.Fatalf("reply %x want %x", buf[:n], clean)
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("serve: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("ServeConn did not stop on cancel")
	}
}

func TestOrbMultiFramePacket(t *testing.T) {
	orb := &Orb{}
	cleanA := sonus.Encode(0x111111)
	cleanB := sonus.Encode(0x222222)
	bad := cleanB
	bad[0] ^= 0x0F // 4-bit error in word A: uncorrectable

	pkt := append(append([]byte{}, cleanA[:]...), bad[:]...)
	reply, err := orb.HandlePacket(pkt)
	if err != nil {
		t.Fatalf("packet with one good frame: %v", err)
	}
	if string(reply) != string(cleanA[:]) {
		t.Fatalf("reply %x want %x", reply, cleanA[:])
	}

	// A packet of only bad frames returns an error and no reply.
	if _, err := orb.HandlePacket(bad[:]); err == nil {
		t.Fatal("all-bad packet must fail")
	}
	// Too many frames is malformed.
	huge := make([]byte, sonus.FrameBytes*(maxFramesPerPacket+1))
	if _, err := orb.HandlePacket(huge); err == nil {
		t.Fatal("oversized frame count must be malformed")
	}

	s := orb.Stats()
	if s.Accepted != 1 || s.RejectedUncorrectable != 2 || s.RejectedMalformed != 1 {
		t.Fatalf("stats: %+v", s)
	}
}

func TestServeConnWorkers(t *testing.T) {
	conn, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen udp: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	orb := &Orb{}
	done := make(chan error, 1)
	go func() { done <- ServeConnWorkers(ctx, conn, orb, 4) }()

	client, err := net.Dial("udp", conn.LocalAddr().String())
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer client.Close()
	_ = client.SetDeadline(time.Now().Add(3 * time.Second))
	clean := sonus.Encode(0x00BEEF)
	for i := 0; i < 8; i++ {
		if _, err := client.Write(clean[:]); err != nil {
			t.Fatalf("write %d: %v", i, err)
		}
		buf := make([]byte, 64)
		n, err := client.Read(buf)
		if err != nil {
			t.Fatalf("read %d: %v", i, err)
		}
		if string(buf[:n]) != string(clean[:]) {
			t.Fatalf("reply %x want %x", buf[:n], clean)
		}
	}
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("serve: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("ServeConnWorkers did not stop on cancel")
	}
}

func TestOrbMetricsHandler(t *testing.T) {
	orb := &Orb{}
	clean := sonus.Encode(0x123456)
	_, _ = orb.HandlePacket(clean[:])
	rec := httptest.NewRecorder()
	MetricsHandler(orb).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "camelot_voice_orb_accepted_total 1") {
		t.Fatalf("metrics: %d %q", rec.Code, rec.Body.String())
	}

	health := httptest.NewRecorder()
	MetricsHandler(orb).ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/health", nil))
	if health.Code != http.StatusOK {
		t.Fatalf("health code: %d", health.Code)
	}
	body := health.Body.String()
	for _, want := range []string{`"node_id":"s26-voice-orb"`, `"secretsSerialized":false`, `"accepted":1`} {
		if !strings.Contains(body, want) {
			t.Fatalf("health body missing %q: %s", want, body)
		}
	}
}
