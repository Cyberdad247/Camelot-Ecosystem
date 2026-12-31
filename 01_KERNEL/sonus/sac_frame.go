// SPDX-License-Identifier: MIT
// Package sonus decodes the 56-bit SAC voice frame.
//
// Bit layout (little-endian bit numbering inside 7 bytes):
//   - bits 0..23  : Golay(24,12,8) codeword A (payload bits 0..11)
//   - bits 24..47 : Golay(24,12,8) codeword B (payload bits 12..23)
//   - bits 48..55 : reserved flags, MUST be zero (locked)
//
// Parity with crates/camelot-sonus is checked against
// testdata/sac_frames.txt.
package sonus

import (
	"encoding/binary"
	"fmt"
)

const (
	FrameBytes             = 7
	ReservedBitLow         = 48
	ReservedBitHigh        = 55
	reservedMask    uint64 = 0xFF << 48
	wordMask        uint32 = 0xFFFFFF
)

const (
	KindReservedBitsSet = "reserved_bits_set"
	KindUncorrectable   = "uncorrectable"
)

// FrameError reports a rejected SAC frame.
type FrameError struct {
	Kind  string
	Flags uint8
	Word  int
}

func (e *FrameError) Error() string {
	switch e.Kind {
	case KindReservedBitsSet:
		return fmt.Sprintf("sac frame: reserved flags bits 48..55 are locked, got 0x%02X", e.Flags)
	default:
		return fmt.Sprintf("sac frame: word %d is uncorrectable", e.Word)
	}
}

// DecodedFrame is the repaired 24-bit payload.
type DecodedFrame struct {
	Payload uint32
	Repairs uint8
}

// Generator polynomial x^11 + x^10 + x^6 + x^5 + x^4 + x^2 + 1.
const gPoly uint32 = 0xC75

var genRows [12]uint32
var errTable [4096]uint32

func polyMod(p uint32) uint32 {
	for bit := 22; bit >= 11; bit-- {
		if (p>>uint(bit))&1 == 1 {
			p ^= gPoly << uint(bit-11)
		}
	}
	return p & 0x7FF
}

func syndrome(pattern uint32) uint32 {
	var s uint32
	for j := 0; j < 12; j++ {
		if parity(genRows[j]&pattern) != 0 {
			s |= 1 << uint(j)
		}
	}
	return s
}

func parity(v uint32) uint32 {
	v ^= v >> 16
	v ^= v >> 8
	v ^= v >> 4
	v ^= v >> 2
	v ^= v >> 1
	return v & 1
}

func init() {
	for i := 0; i < 12; i++ {
		info := uint32(1) << uint(11+i)
		cw23 := info | polyMod(info)
		p := uint32(0)
		w := cw23
		for w != 0 {
			p ^= w & 1
			w >>= 1
		}
		genRows[i] = cw23 | (p << 23)
	}
	for i := range errTable {
		errTable[i] = ^uint32(0)
	}
	errTable[0] = 0
	for a := 0; a < 24; a++ {
		errTable[syndrome(1<<uint(a))] = 1 << uint(a)
	}
	for a := 0; a < 24; a++ {
		for b := a + 1; b < 24; b++ {
			p := uint32(1<<uint(a)) | uint32(1<<uint(b))
			errTable[syndrome(p)] = p
		}
	}
	for a := 0; a < 24; a++ {
		for b := a + 1; b < 24; b++ {
			for c := b + 1; c < 24; c++ {
				p := uint32(1<<uint(a)) | uint32(1<<uint(b)) | uint32(1<<uint(c))
				errTable[syndrome(p)] = p
			}
		}
	}
}

// GolayEncode encodes a 12-bit message into a 24-bit codeword.
func GolayEncode(info uint16) uint32 {
	var cw uint32
	for i := 0; i < 12; i++ {
		if (uint32(info)>>uint(i))&1 == 1 {
			cw ^= genRows[i]
		}
	}
	return cw
}

// GolayDecode repairs up to 3 bit errors. A 4-bit error is rejected.
func GolayDecode(received uint32) (info uint16, repairs uint8, ok bool) {
	r := received & wordMask
	s := syndrome(r)
	corrected := r
	if s != 0 {
		pattern := errTable[s]
		if pattern == ^uint32(0) {
			return 0, 0, false
		}
		corrected = r ^ pattern
		for w := pattern; w != 0; w &= w - 1 {
			repairs++
		}
	}
	return uint16((corrected >> 11) & 0xFFF), repairs, true
}

// Encode builds a SAC frame from a 24-bit payload. Reserved bits are zero.
func Encode(payload uint32) [FrameBytes]byte {
	a := GolayEncode(uint16(payload & 0xFFF))
	b := GolayEncode(uint16((payload >> 12) & 0xFFF))
	v := uint64(a) | (uint64(b) << 24)
	var out [FrameBytes]byte
	var buf [8]byte
	binary.LittleEndian.PutUint64(buf[:], v)
	copy(out[:], buf[:FrameBytes])
	return out
}

// Decode repairs a SAC frame and returns its 24-bit payload.
func Decode(frame [FrameBytes]byte) (DecodedFrame, error) {
	var buf [8]byte
	copy(buf[:FrameBytes], frame[:])
	v := binary.LittleEndian.Uint64(buf[:])

	if flags := uint8((v & reservedMask) >> 48); flags != 0 {
		return DecodedFrame{}, &FrameError{Kind: KindReservedBitsSet, Flags: flags}
	}
	infoA, repA, ok := GolayDecode(uint32(v) & wordMask)
	if !ok {
		return DecodedFrame{}, &FrameError{Kind: KindUncorrectable, Word: 0}
	}
	infoB, repB, ok := GolayDecode(uint32(v>>24) & wordMask)
	if !ok {
		return DecodedFrame{}, &FrameError{Kind: KindUncorrectable, Word: 1}
	}
	return DecodedFrame{
		Payload: uint32(infoA) | (uint32(infoB) << 12),
		Repairs: repA + repB,
	}, nil
}
