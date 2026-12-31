// SPDX-License-Identifier: MIT
package sonus

import (
	"bufio"
	"errors"
	"os"
	"strconv"
	"strings"
	"testing"
)

func TestSharedVectors(t *testing.T) {
	f, err := os.Open("testdata/sac_frames.txt")
	if err != nil {
		t.Fatalf("open shared vectors: %v", err)
	}
	defer f.Close()

	count := 0
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		parts := strings.Fields(line)
		v, err := strconv.ParseUint(parts[1], 16, 64)
		if err != nil {
			t.Fatalf("bad frame hex %q: %v", parts[1], err)
		}
		var frame [FrameBytes]byte
		for i := 0; i < FrameBytes; i++ {
			frame[i] = byte(v >> uint(8*i))
		}
		got, err := Decode(frame)
		switch parts[0] {
		case "OK":
			payload, _ := strconv.ParseUint(parts[2], 16, 32)
			repairs, _ := strconv.Atoi(parts[3])
			if err != nil {
				t.Fatalf("line %q: unexpected error %v", line, err)
			}
			if got.Payload != uint32(payload) || int(got.Repairs) != repairs {
				t.Fatalf("line %q: got payload=%06X repairs=%d", line, got.Payload, got.Repairs)
			}
		case "RESERVED":
			flags, _ := strconv.ParseUint(parts[2], 16, 8)
			var fe *FrameError
			if !errors.As(err, &fe) || fe.Kind != KindReservedBitsSet || fe.Flags != uint8(flags) {
				t.Fatalf("line %q: want reserved flags %02X, got %v", line, flags, err)
			}
		case "UNCORRECTABLE":
			word, _ := strconv.Atoi(parts[2])
			var fe *FrameError
			if !errors.As(err, &fe) || fe.Kind != KindUncorrectable || fe.Word != word {
				t.Fatalf("line %q: want uncorrectable word %d, got %v", line, word, err)
			}
		default:
			t.Fatalf("unknown vector kind %q", parts[0])
		}
		count++
	}
	if err := sc.Err(); err != nil {
		t.Fatalf("scan: %v", err)
	}
	if count < 8 {
		t.Fatalf("expected shared vectors, found %d", count)
	}
}

func TestReservedBitsLocked(t *testing.T) {
	frame := Encode(0x123456)
	if _, err := Decode(frame); err != nil {
		t.Fatalf("clean frame rejected: %v", err)
	}
	for _, flags := range []uint8{0x01, 0x80, 0xFF} {
		bad := frame
		bad[6] = flags
		_, err := Decode(bad)
		var fe *FrameError
		if !errors.As(err, &fe) || fe.Kind != KindReservedBitsSet || fe.Flags != flags {
			t.Fatalf("flags %02X: want reserved error, got %v", flags, err)
		}
	}
}

func TestEncodeDecodeRoundTrip(t *testing.T) {
	for _, p := range []uint32{0x000000, 0xFFFFFF, 0x123456, 0xABC123, 0x0F0F0F} {
		got, err := Decode(Encode(p))
		if err != nil {
			t.Fatalf("payload %06X: %v", p, err)
		}
		if got.Payload != p || got.Repairs != 0 {
			t.Fatalf("payload %06X: got %+v", p, got)
		}
	}
}

func TestFourBitErrorRejected(t *testing.T) {
	cw := GolayEncode(0x5A5)
	for i := 0; i < 24; i++ {
		for j := i + 1; j < 24; j++ {
			for k := j + 1; k < 24; k++ {
				for l := k + 1; l < 24; l++ {
					mask := uint32(1<<i | 1<<j | 1<<k | 1<<l)
					if _, _, ok := GolayDecode(cw ^ mask); ok {
						t.Fatalf("4-bit mask %#x was accepted", mask)
					}
				}
			}
		}
	}
}
