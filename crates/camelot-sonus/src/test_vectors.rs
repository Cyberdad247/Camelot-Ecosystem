// SPDX-License-Identifier: MIT
//! Shared Rust/Go parity vectors for the 56-bit SAC frame.
//!
//! The file is read from `01_KERNEL/sonus/testdata/sac_frames.txt` so the Rust
//! and Go decoders are tested against one source of truth.

use crate::golay::{Golay24, G, GolayError};
use crate::sac_frame::{DecodedFrame, SacError, SacFrame, FRAME_BYTES};
use std::vec::Vec;

fn parse_frame(hex: &str) -> [u8; FRAME_BYTES] {
    let v = u64::from_str_radix(hex.trim_start_matches("0x"), 16).expect("hex frame");
    let le = v.to_le_bytes();
    let mut out = [0u8; FRAME_BYTES];
    out.copy_from_slice(&le[..FRAME_BYTES]);
    out
}

#[test]
fn golay_generator_is_self_dual_with_min_distance_8() {
    // Every pair of generator rows is orthogonal: G * G^T = 0.
    for i in 0..12 {
        for j in 0..12 {
            assert_eq!((G[i] & G[j]).count_ones() % 2, 0, "rows {i},{j}");
        }
    }
    // All 4096 codewords are distinct and have weight 0 or >= 8.
    let mut seen = [false; 4096];
    for info in 0u32..4096 {
        let cw = Golay24::encode(info as u16);
        let weight = cw.count_ones();
        assert_eq!(weight % 2, 0, "even weight");
        assert!(weight == 0 || weight >= 8, "info {info:#x} weight {weight}");
        seen[(cw & 0xFFF) as usize] = true;
    }
    assert!(seen.iter().all(|&s| s));
}

#[test]
fn golay_repairs_1_to_3_and_rejects_4_bit_errors() {
    let cw = Golay24::encode(0xABC);
    for i in 0..24 {
        let d = Golay24::decode(cw ^ (1 << i)).unwrap();
        assert_eq!((d.info, d.repairs), (0xABC, 1));
    }
    for i in 0..24 {
        for j in (i + 1)..24 {
            let d = Golay24::decode(cw ^ (1 << i) ^ (1 << j)).unwrap();
            assert_eq!((d.info, d.repairs), (0xABC, 2));
        }
    }
    for i in 0..24 {
        for j in (i + 1)..24 {
            for k in (j + 1)..24 {
                let d = Golay24::decode(cw ^ (1 << i) ^ (1 << j) ^ (1 << k)).unwrap();
                assert_eq!((d.info, d.repairs), (0xABC, 3));
            }
        }
    }
    let _: Option<GolayError> = None;
}

#[test]
fn golay_rejects_every_4_bit_error_pattern() {
    // Extended Golay has distance 8: every 4-bit error must be rejected.
    for i in 0..24 {
        for j in (i + 1)..24 {
            for k in (j + 1)..24 {
                for l in (k + 1)..24 {
                    let b = (1 << i) ^ (1 << j) ^ (1 << k) ^ (1 << l);
                    let cw = Golay24::encode(0x5A5);
                    assert_eq!(
                        Golay24::decode(cw ^ b),
                        Err(GolayError::Uncorrectable),
                        "mask {b:#x}"
                    );
                }
            }
        }
    }
}

#[test]
fn sac_frame_rejects_reserved_flags() {
    let mut frame = SacFrame::encode(0x123456);
    let before = frame;
    // Bits 48..=55 live in byte 6.
    frame[6] = 0x01;
    assert_eq!(
        SacFrame::decode(&frame),
        Err(SacError::ReservedBitsSet(0x01))
    );
    frame[6] = 0xA5;
    assert_eq!(
        SacFrame::decode(&frame),
        Err(SacError::ReservedBitsSet(0xA5))
    );
    // Unmodified frame stays clean.
    assert_eq!(
        SacFrame::decode(&before),
        Ok(DecodedFrame {
            payload: 0x123456,
            repairs: 0
        })
    );
}

#[test]
fn sac_frame_matches_shared_vectors() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../01_KERNEL/sonus/testdata/sac_frames.txt"
    );
    let text = std::fs::read_to_string(path).expect("shared vector file");
    let mut count = 0usize;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let parts: Vec<&str> = line.split_whitespace().collect();
        let frame = parse_frame(parts[1]);
        match parts[0] {
            "OK" => {
                let payload = u32::from_str_radix(parts[2], 16).expect("payload");
                let repairs: u8 = parts[3].parse().expect("repairs");
                assert_eq!(
                    SacFrame::decode(&frame),
                    Ok(DecodedFrame { payload, repairs }),
                    "line: {line}"
                );
            }
            "RESERVED" => {
                let flags = u8::from_str_radix(parts[2], 16).expect("flags");
                assert_eq!(
                    SacFrame::decode(&frame),
                    Err(SacError::ReservedBitsSet(flags)),
                    "line: {line}"
                );
            }
            "UNCORRECTABLE" => {
                let word: u8 = parts[2].parse().expect("word");
                assert_eq!(
                    SacFrame::decode(&frame),
                    Err(SacError::Uncorrectable { word }),
                    "line: {line}"
                );
            }
            other => panic!("unknown vector kind {other}"),
        }
        count += 1;
    }
    assert!(count >= 8, "expected shared vectors, found {count}");
}
