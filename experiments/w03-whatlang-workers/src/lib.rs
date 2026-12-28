const MAX_INPUT_BYTES: usize = 16_384;

fn detect_text(text: &str) -> u64 {
    let Some(info) = whatlang::detect(text) else {
        return 0;
    };

    let code = info.lang().code().as_bytes();
    if code.len() != 3 {
        return 0;
    }

    let code_bits = (code[0] as u64)
        | ((code[1] as u64) << 8)
        | ((code[2] as u64) << 16);
    let confidence = (info.confidence().clamp(0.0, 1.0) * 65_535.0).round() as u64;
    let reliable = u64::from(info.is_reliable());

    code_bits | (confidence << 24) | (reliable << 40)
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buffer = vec![0_u8; len].into_boxed_slice();
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(pointer: *mut u8, len: usize) {
    if pointer.is_null() || len == 0 {
        return;
    }
    let slice = std::ptr::slice_from_raw_parts_mut(pointer, len);
    drop(unsafe { Box::from_raw(slice) });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn detect(pointer: *const u8, len: usize) -> u64 {
    if pointer.is_null() || len == 0 || len > MAX_INPUT_BYTES {
        return 0;
    }

    let bytes = unsafe { std::slice::from_raw_parts(pointer, len) };
    let Ok(text) = std::str::from_utf8(bytes) else {
        return 0;
    };

    detect_text(text)
}

#[cfg(test)]
mod tests {
    use super::detect_text;

    #[test]
    fn detects_english_and_packs_confidence() {
        let packed = detect_text(
            "This is a longer English sentence used to verify the language identification binding.",
        );
        let code = packed & 0x00ff_ffff;
        let decoded = String::from_utf8(vec![
            (code & 0xff) as u8,
            ((code >> 8) & 0xff) as u8,
            ((code >> 16) & 0xff) as u8,
        ])
        .expect("language code must be ASCII");
        assert_eq!(decoded, "eng");
        assert!(((packed >> 24) & 0xffff) > 0);
    }
}
