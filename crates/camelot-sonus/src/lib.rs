// SPDX-License-Identifier: MIT
//! Sonus SAC voice-frame codec.
//!
//! The 56-bit SAC frame carries two extended Golay(24,12,8) protected 12-bit
//! payload words (bits `0..=47`) and 8 reserved flag bits (bits `48..=55`).
//!
//! * Up to 3 bit errors in a codeword are repaired.
//! * A 4-bit error is rejected (`SacError::Uncorrectable`).
//! * Any non-zero reserved flag bit is rejected (`SacError::ReservedBitsSet`).
//!
//! No heap, no threads, no external crates: the decode table is built at compile
//! time so the crate stays tiny when linked into a WASM pill
//! (see `crates/camelot-sonus-pill`).

#![no_std]

#[cfg(test)]
extern crate std;

pub mod golay;
pub mod sac_frame;

pub use golay::{GolayError, Golay24};
pub use sac_frame::{DecodedFrame, FRAME_BYTES, RESERVED_BIT_RANGE, SacError, SacFrame};

#[cfg(test)]
mod test_vectors;
