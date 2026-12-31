// SPDX-License-Identifier: MIT
//! 56-bit SAC voice frame.
//!
//! Bit layout (little-endian bit numbering inside 7 bytes):
//! * bits `0..=23`  : Golay codeword A (payload bits 0..=11)
//! * bits `24..=47` : Golay codeword B (payload bits 12..=23)
//! * bits `48..=55` : reserved flags, MUST be zero (locked)

use crate::golay::{Golay24, GolayError};

pub const FRAME_BYTES: usize = 7;

/// Reserved flag bit range, inclusive. Locked across Rust and Go decoders.
pub const RESERVED_BIT_RANGE: (u8, u8) = (48, 55);

const RESERVED_MASK: u64 = 0xFFu64 << 48;
const WORD_MASK: u32 = 0xFF_FFFF;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DecodedFrame {
    /// 24-bit payload: low 12 bits from word A, high 12 bits from word B.
    pub payload: u32,
    /// Total repaired bit errors across both words (0..=6).
    pub repairs: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SacError {
    /// Reserved flags (bits 48..=55) were non-zero. Contains the flag byte.
    ReservedBitsSet(u8),
    /// A word had no codeword within Hamming distance 3 (e.g. 4-bit error).
    Uncorrectable { word: u8 },
}

impl From<GolayError> for SacError {
    fn from(_: GolayError) -> Self {
        SacError::Uncorrectable { word: 0 }
    }
}

pub struct SacFrame;

impl SacFrame {
    /// Build a SAC frame from a 24-bit payload. Reserved bits are zero.
    pub fn encode(payload: u32) -> [u8; FRAME_BYTES] {
        let a = Golay24::encode((payload & 0xFFF) as u16);
        let b = Golay24::encode(((payload >> 12) & 0xFFF) as u16);
        let v: u64 = (a as u64) | ((b as u64) << 24);
        v.to_le_bytes()[..FRAME_BYTES].try_into().unwrap()
    }

    /// Decode a SAC frame. Rejects reserved flags and uncorrectable words.
    pub fn decode(bytes: &[u8; FRAME_BYTES]) -> Result<DecodedFrame, SacError> {
        let mut buf = [0u8; 8];
        buf[..FRAME_BYTES].copy_from_slice(bytes);
        let v = u64::from_le_bytes(buf);

        let flags = ((v & RESERVED_MASK) >> 48) as u8;
        if flags != 0 {
            return Err(SacError::ReservedBitsSet(flags));
        }

        let wa = (v as u32) & WORD_MASK;
        let wb = ((v >> 24) as u32) & WORD_MASK;

        let da = Golay24::decode(wa).map_err(|_| SacError::Uncorrectable { word: 0 })?;
        let db = Golay24::decode(wb).map_err(|_| SacError::Uncorrectable { word: 1 })?;

        Ok(DecodedFrame {
            payload: u32::from(da.info) | (u32::from(db.info) << 12),
            repairs: da.repairs + db.repairs,
        })
    }
}
