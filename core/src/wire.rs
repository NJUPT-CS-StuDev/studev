//! Every returned buffer starts with its payload length (u32 little-endian).
//! Input has the same prefix, containing only the JSON length, then optional file bytes.
#[cfg(feature = "documents")]
use std::ptr::null_mut;

#[cfg(feature = "documents")]
#[no_mangle]
pub extern "C" fn studev_alloc(len: u32) -> *mut u8 {
    if !(4..=40 * 1024 * 1024).contains(&len) {
        return null_mut();
    }
    Box::into_raw(vec![0u8; len as usize].into_boxed_slice()).cast()
}

/// # Safety
/// The pointer must have been returned by studev_alloc or studev_run and
/// must be passed back once, with the exact allocation size.
#[cfg(feature = "documents")]
#[no_mangle]
pub unsafe extern "C" fn studev_free(ptr: *mut u8, len: u32) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
            ptr,
            len as usize,
        )))
    }
}

/// # Safety
/// The input buffer must be readable for len bytes for the duration of this call.
#[cfg(feature = "documents")]
#[no_mangle]
pub unsafe extern "C" fn studev_run(ptr: *const u8, len: u32) -> *mut u8 {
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

/// Numerical queries use a flat, aligned buffer. The caller owns it across calls.
/// # Safety
/// Return a valid, writable buffer of exactly len i32 words to studev_drop_words.
#[no_mangle]
pub extern "C" fn studev_words(len: u32) -> *mut i32 {
    if !(1..=4_000_000).contains(&len) {
        return std::ptr::null_mut();
    }
    Box::into_raw(vec![0i32; len as usize].into_boxed_slice()).cast()
}

/// # Safety
/// ptr and len must come from one outstanding studev_words allocation.
#[no_mangle]
pub unsafe extern "C" fn studev_drop_words(ptr: *mut i32, len: u32) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
            ptr,
            len as usize,
        )));
    }
}

macro_rules! query {
    ($name:ident, $compute:path) => {
        /// # Safety
        /// ptr points to len aligned, exclusively writable words for this call.
        #[no_mangle]
        pub unsafe extern "C" fn $name(ptr: *mut i32, len: u32) -> i32 {
            if ptr.is_null() || !(1..=4_000_000).contains(&len) {
                return 0;
            }
            let words = std::slice::from_raw_parts_mut(ptr, len as usize);
            $compute(words).is_some() as i32
        }
    };
}
query!(studev_rooms, crate::rooms::batch);
query!(studev_calendar, crate::teaching::calendar);
query!(studev_term_grid, crate::term::grid);
query!(studev_lessons, crate::teaching::lessons);
query!(studev_layers, crate::layers::arrange);
query!(studev_calendar_layers, crate::layers::calendar);
query!(studev_class_exam, crate::exams::class_key);
query!(studev_exam_agenda, crate::exams::agenda);
query!(studev_slots, crate::planning::query);
query!(studev_visits, crate::changes::visits);
query!(studev_history, crate::changes::history);
query!(studev_reminders, crate::changes::reminders);
query!(studev_mornings, crate::mornings::evaluate);
query!(studev_run_scope, crate::mornings::scope);
query!(studev_run_window, crate::mornings::window);
query!(studev_hours, crate::hours::evaluate);
query!(studev_room_info, crate::rooms::describe);
query!(studev_place_scores, crate::places::scores);
query!(studev_week_frame, crate::week::frame);
query!(studev_week_axis, crate::week::axis);
query!(studev_tones, crate::tones::assign);
