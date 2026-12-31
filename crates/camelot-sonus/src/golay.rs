// SPDX-License-Identifier: MIT
//! Extended binary Golay(24,12,8) code.
//!
//! Built from the cyclic (23,12,7) Golay generator polynomial with one overall
//! parity bit. The extended code is self-dual, so the generator matrix `G`
//! is also the parity-check matrix `H`.

/// Generator polynomial: x^11 + x^10 + x^6 + x^5 + x^4 + x^2 + 1.
const G_POLY: u32 = 0xC75;

const NONE: u32 = u32::MAX;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GolayError {
    /// The syndrome does not match any error pattern of weight <= 3.
    Uncorrectable,
}

/// Decoded 12-bit payload word plus the number of repaired bit errors (0..=3).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DecodedWord {
    pub info: u16,
    pub repairs: u8,
}

const fn poly_mod(mut p: u32) -> u32 {
    let mut bit: i32 = 22;
    while bit >= 11 {
        if (p >> bit) & 1 == 1 {
            p ^= G_POLY << (bit - 11);
        }
        bit -= 1;
    }
    p & 0x7FF
}

const fn build_g() -> [u32; 12] {
    let mut rows = [0u32; 12];
    let mut i = 0usize;
    while i < 12 {
        let info_bit = 1u32 << (11 + i);
        let rem = poly_mod(info_bit);
        let cw23 = info_bit | rem;
        let parity = cw23.count_ones() & 1;
        rows[i] = cw23 | (parity << 23);
        i += 1;
    }
    rows
}

/// Generator matrix rows. Self-dual code: row `j` is also parity-check row `j`.
pub const G: [u32; 12] = build_g();

const fn syndrome(pattern: u32) -> u32 {
    let mut s = 0u32;
    let mut j = 0usize;
    while j < 12 {
        let p = (G[j] & pattern).count_ones() & 1;
        s |= p << j;
        j += 1;
    }
    s
}

const fn build_table() -> [u32; 4096] {
    let mut t = [NONE; 4096];
    t[0] = 0;
    let mut a = 0usize;
    while a < 24 {
        t[syndrome(1u32 << a) as usize] = 1u32 << a;
        a += 1;
    }
    let mut a = 0usize;
    while a < 24 {
        let mut b = a + 1;
        while b < 24 {
            let p = (1u32 << a) | (1u32 << b);
            t[syndrome(p) as usize] = p;
            b += 1;
        }
        a += 1;
    }
    let mut a = 0usize;
    while a < 24 {
        let mut b = a + 1;
        while b < 24 {
            let mut c = b + 1;
            while c < 24 {
                let p = (1u32 << a) | (1u32 << b) | (1u32 << c);
                t[syndrome(p) as usize] = p;
                c += 1;
            }
            b += 1;
        }
        a += 1;
    }
    t
}

/// Syndrome -> error pattern (weight 0..=3) or `u32::MAX` when uncorrectable.
const TABLE: [u32; 4096] = build_table();

/// Stateless Golay(24,12,8) codec.
pub struct Golay24;

impl Golay24 {
    /// Encode a 12-bit message (low 12 bits used) into a 24-bit codeword.
    pub fn encode(info: u16) -> u32 {
        let mut cw = 0u32;
        let mut i = 0usize;
        while i < 12 {
            if (u32::from(info) >> i) & 1 == 1 {
                cw ^= G[i];
            }
            i += 1;
        }
        cw
    }

    /// Decode a 24-bit codeword, repairing up to 3 bit errors.
    ///
    /// Returns `Err(GolayError::Uncorrectable)` when no codeword lies within
    /// Hamming distance 3 (all 4-bit errors are rejected).
    pub fn decode(received: u32) -> Result<DecodedWord, GolayError> {
        let r = received & 0xFFFFFF;
        let s = syndrome(r);
        let (corrected, repairs) = if s == 0 {
            (r, 0u8)
        } else {
            let pattern = TABLE[s as usize];
            if pattern == NONE {
                return Err(GolayError::Uncorrectable);
            }
            (r ^ pattern, pattern.count_ones() as u8)
        };
        Ok(DecodedWord {
            info: ((corrected >> 11) & 0xFFF) as u16,
            repairs,
        })
    }
}
