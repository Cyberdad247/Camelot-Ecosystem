// SPDX-License-Identifier: MIT
//! Regenerate the shared Rust/Go SAC frame vectors.
//! Run: `cargo run -p camelot-sonus --example gen_vectors`

use camelot_sonus::sac_frame::{SacFrame, FRAME_BYTES};
use camelot_sonus::Golay24;

fn frame_hex(bytes: &[u8; FRAME_BYTES]) -> String {
    let mut buf = [0u8; 8];
    buf[..FRAME_BYTES].copy_from_slice(bytes);
    format!("{:014X}", u64::from_le_bytes(buf))
}

fn word_at(payload: u32, which: u8) -> u32 {
    let info = if which == 0 {
        payload & 0xFFF
    } else {
        (payload >> 12) & 0xFFF
    };
    Golay24::encode(info as u16)
}

fn with_bits(payload: u32, flips: &[(u8, u8)]) -> String {
    let mut words = [word_at(payload, 0), word_at(payload, 1)];
    for &(w, bit) in flips {
        words[w as usize] ^= 1 << bit;
    }
    let v: u64 = words[0] as u64 | ((words[1] as u64) << 24);
    format!("{:014X}", v)
}

fn main() {
    println!("# SAC voice frame parity vectors (Rust + Go).");
    println!("# OK <frame56_hex> <payload24_hex> <repairs>");
    println!("# RESERVED <frame56_hex> <flags_hex>");
    println!("# UNCORRECTABLE <frame56_hex> <word>");
    println!("# Frame hex is the 56-bit value; little-endian byte order: bit k = byte[k/8]>>(k%8).");

    for payload in [0x000000u32, 0xFFFFFF, 0x123456, 0xABC123, 0x000FFF] {
        println!("OK {} {:06X} 0", frame_hex(&SacFrame::encode(payload)), payload);
    }
    println!("OK {} 123456 1", with_bits(0x123456, &[(0, 0)]));
    println!("OK {} 123456 2", with_bits(0x123456, &[(0, 3), (0, 20)]));
    println!(
        "OK {} 123456 3",
        with_bits(0x123456, &[(0, 0), (0, 23), (1, 6)])
    );
    println!(
        "UNCORRECTABLE {} 0",
        with_bits(0x123456, &[(0, 0), (0, 1), (0, 2), (0, 3)])
    );

    let valid = u64::from_le_bytes({
        let mut b = [0u8; 8];
        b[..FRAME_BYTES].copy_from_slice(&SacFrame::encode(0x123456));
        b
    });
    println!("RESERVED {:014X} 01", valid | (0x01u64 << 48));
    println!("RESERVED {:014X} A5", valid | (0xA5u64 << 48));
}
