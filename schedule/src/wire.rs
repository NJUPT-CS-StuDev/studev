//! Every returned buffer starts with its payload length (u32 little-endian).
//! Input has the same prefix, containing only the JSON length, then optional file bytes.
use std::ptr::null_mut;

#[no_mangle]
pub extern "C" fn schedule_alloc(len: u32) -> *mut u8 {
    if !(4..=40 * 1024 * 1024).contains(&len) {
        return null_mut();
    }
    Box::into_raw(vec![0u8; len as usize].into_boxed_slice()).cast()
}

/// # Safety
/// The pointer must have been returned by schedule_alloc or schedule_run and
/// must be passed back once, with the exact allocation size.
#[no_mangle]
pub unsafe extern "C" fn schedule_free(ptr: *mut u8, len: u32) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
            ptr,
            len as usize,
        )))
    }
}

/// # Safety
/// The input buffer must be readable for len bytes for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn schedule_run(ptr: *const u8, len: u32) -> *mut u8 {
    if ptr.is_null() || len < 4 {
        return null_mut();
    }
    let input = std::slice::from_raw_parts(ptr, len as usize);
    let size = u32::from_le_bytes(input[..4].try_into().unwrap()) as usize;
    let Some((request, file)) = input[4..].split_at_checked(size) else {
        return null_mut();
    };
    let result = std::panic::catch_unwind(|| crate::run(request, file))
        .unwrap_or_else(|_| Err("个人文件无法识别，未更改日程。".into()))
        .unwrap_or_else(|error| serde_json::json!({"error":error}));
    let mut bytes = vec![0; 4];
    serde_json::to_writer(&mut bytes, &result).unwrap();
    let len = bytes.len() as u32 - 4;
    bytes[..4].copy_from_slice(&len.to_le_bytes());
    Box::into_raw(bytes.into_boxed_slice()).cast()
}
