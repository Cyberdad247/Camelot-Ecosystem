// SPDX-License-Identifier: MIT
//! WASM pill wrapper for `camelot-sonus`.
//!
//! Exported C ABI (works under wasm32-wasip1 and native cdylib):
//! * `camelot_sac_encode(payload: u32, out: *mut u8) -> i32`
//! * `camelot_sac_decode(frame: *const u8, out_payload: *mut u32) -> i32`
//!
//! Status: 0 ok, -1 null pointer, -2 reserved flags set,
//! -3 word A uncorrectable, -4 word B uncorrectable.

#![no_std]

use camelot_sonus::{FRAME_BYTES, SacError, SacFrame};

pub const FFI_OK: i32 = 0;
pub const FFI_NULL_POINTER: i32 = -1;
pub const FFI_RESERVED_BITS: i32 = -2;
pub const FFI_UNCORRECTABLE_A: i32 = -3;
pub const FFI_UNCORRECTABLE_B: i32 = -4;

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_info: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[cfg(all(not(target_arch = "wasm32"), not(test)))]
#[panic_handler]
fn panic(_info: &core::panic::PanicInfo) -> ! {
    loop {}
}

/// Encode a 24-bit payload into 7 frame bytes. `out` must hold 7 bytes.
///
/// # Safety
/// `out` must be a valid writable pointer to at least 7 bytes.
#[no_mangle]
pub unsafe extern "C" fn camelot_sac_encode(payload: u32, out: *mut u8) -> i32 {
    if out.is_null() {
        return FFI_NULL_POINTER;
    }
    let frame = SacFrame::encode(payload);
    let mut i = 0;
    while i < FRAME_BYTES {
        // SAFETY: caller guarantees `out` has 7 writable bytes.
        unsafe {
            *out.add(i) = frame[i];
        }
        i += 1;
    }
    FFI_OK
}

/// Decode 7 frame bytes into a 24-bit payload written to `out_payload`.
///
/// # Safety
/// `frame` must point to 7 readable bytes; `out_payload` must be writable.
#[no_mangle]
pub unsafe extern "C" fn camelot_sac_decode(frame: *const u8, out_payload: *mut u32) -> i32 {
    if frame.is_null() || out_payload.is_null() {
        return FFI_NULL_POINTER;
    }
    let mut buf = [0u8; FRAME_BYTES];
    let mut i = 0;
    while i < FRAME_BYTES {
        // SAFETY: caller guarantees `frame` has 7 readable bytes.
        buf[i] = unsafe { *frame.add(i) };
        i += 1;
    }
    match SacFrame::decode(&buf) {
        Ok(decoded) => {
            // SAFETY: caller guarantees `out_payload` is writable.
            unsafe {
                *out_payload = decoded.payload;
            }
            FFI_OK
        }
        Err(SacError::ReservedBitsSet(_)) => FFI_RESERVED_BITS,
        Err(SacError::Uncorrectable { word: 0 }) => FFI_UNCORRECTABLE_A,
        Err(SacError::Uncorrectable { word: _ }) => FFI_UNCORRECTABLE_B,
    }
}
