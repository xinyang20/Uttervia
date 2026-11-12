//! Live replacement of this dictation's text in a writable macOS accessibility field.
//! Unsupported fields keep using the floating preview and normal final output.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct TextRange {
    location: usize,
    length: usize,
}

#[derive(Debug)]
struct InsertionState {
    expected_value: Vec<u16>,
    range: TextRange,
    text: String,
}

impl InsertionState {
    fn capture(value: Vec<u16>, selection: TextRange) -> Result<Self, String> {
        if selection.length != 0 {
            return Err("Live dictation requires a caret without selected text".into());
        }
        if selection.location > value.len() {
            return Err("The input caret is outside the readable text".into());
        }
        Ok(Self {
            expected_value: value,
            range: selection,
            text: String::new(),
        })
    }

    fn caret(&self) -> TextRange {
        TextRange {
            location: self.range.location + self.range.length,
            length: 0,
        }
    }

    fn next_value(&self, text: &str) -> Vec<u16> {
        let mut value = self.expected_value[..self.range.location].to_vec();
        value.extend(text.encode_utf16());
        value.extend_from_slice(&self.expected_value[self.range.location + self.range.length..]);
        value
    }

    fn commit(&mut self, text: &str, value: Vec<u16>) {
        self.range.length = text.encode_utf16().count();
        self.text = text.to_string();
        self.expected_value = value;
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{InsertionState, TextRange};
    use std::ffi::c_void;
    use std::ptr;

    type CfRef = *const c_void;
    const AX_SUCCESS: i32 = 0;
    const AX_CF_RANGE: i32 = 4;
    const UTF8: u32 = 0x0800_0100;

    #[derive(Clone, Copy)]
    #[repr(C)]
    struct CfRange {
        location: isize,
        length: isize,
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> u8;
        fn AXUIElementCreateSystemWide() -> CfRef;
        fn AXUIElementGetTypeID() -> usize;
        fn AXUIElementCopyAttributeValue(
            element: CfRef,
            attribute: CfRef,
            value: *mut CfRef,
        ) -> i32;
        fn AXUIElementIsAttributeSettable(
            element: CfRef,
            attribute: CfRef,
            settable: *mut u8,
        ) -> i32;
        fn AXUIElementSetAttributeValue(element: CfRef, attribute: CfRef, value: CfRef) -> i32;
        fn AXValueGetTypeID() -> usize;
        fn AXValueCreate(value_type: i32, value: *const c_void) -> CfRef;
        fn AXValueGetValue(value: CfRef, value_type: i32, result: *mut c_void) -> u8;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(value: CfRef);
        fn CFEqual(left: CfRef, right: CfRef) -> u8;
        fn CFGetTypeID(value: CfRef) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFStringGetLength(value: CfRef) -> isize;
        fn CFStringGetCharacters(value: CfRef, range: CfRange, buffer: *mut u16);
        fn CFStringCreateWithBytes(
            allocator: CfRef,
            bytes: *const u8,
            length: isize,
            encoding: u32,
            external: u8,
        ) -> CfRef;
    }

    /// Owns the +1 reference returned by a Core Foundation Create/Copy function.
    struct OwnedCf(CfRef);

    impl OwnedCf {
        fn created(value: CfRef) -> Result<Self, String> {
            if value.is_null() {
                Err("Could not create an accessibility value".into())
            } else {
                Ok(Self(value))
            }
        }
    }

    impl Drop for OwnedCf {
        fn drop(&mut self) {
            unsafe { CFRelease(self.0) }
        }
    }

    /// Retains the original focused control without reading its contents.
    pub struct SelectionAnchor {
        system: OwnedCf,
        field: OwnedCf,
    }
    unsafe impl Send for SelectionAnchor {}
    impl SelectionAnchor {
        pub fn capture() -> Option<Self> {
            let system = OwnedCf::created(unsafe { AXUIElementCreateSystemWide() }).ok()?;
            let field = focused_field(&system).ok()?;
            if copy_attribute(&field, "AXSubrole")
                .ok()
                .and_then(|v| cf_string(&v).ok())
                .as_deref()
                == Some("AXSecureTextField")
            {
                return None;
            }
            Some(Self { system, field })
        }
        pub fn selected_text(&self) -> Option<String> {
            let focused = focused_field(&self.system).ok()?;
            if unsafe { CFEqual(focused.0, self.field.0) } == 0 {
                return None;
            }
            let value = cf_string(&copy_attribute(&self.field, "AXSelectedText").ok()?).ok()?;
            (!value.trim().is_empty()).then_some(value)
        }
    }

    pub struct LiveDictationOutput {
        system: OwnedCf,
        field: OwnedCf,
        state: InsertionState,
        active: bool,
    }

    // These retained CF/AX references may move between worker threads. Access is serial:
    // capture creates one owner, and every AX mutation requires &mut self (or a caller's Mutex).
    // The object is intentionally not Sync and never sends text to a newly focused field.
    unsafe impl Send for LiveDictationOutput {}

    impl LiveDictationOutput {
        pub fn capture() -> Result<Self, String> {
            if unsafe { AXIsProcessTrusted() } == 0 {
                return Err("Accessibility permission is required for live dictation".into());
            }
            let system = OwnedCf::created(unsafe { AXUIElementCreateSystemWide() })?;
            let field = focused_field(&system)?;
            if let Ok(subrole) = copy_attribute(&field, "AXSubrole") {
                if cf_string(&subrole)? == "AXSecureTextField" {
                    return Err("Live dictation is unavailable in password fields".into());
                }
            }
            for name in ["AXSelectedTextRange", "AXSelectedText"] {
                let attribute = make_string(name)?;
                let mut settable = 0;
                if unsafe { AXUIElementIsAttributeSettable(field.0, attribute.0, &mut settable) }
                    != AX_SUCCESS
                    || settable == 0
                {
                    return Err("This input does not support live text replacement".into());
                }
            }
            let value = field_value(&field)?;
            let selection = selected_range(&field)?;
            Ok(Self {
                system,
                field,
                state: InsertionState::capture(value, selection)?,
                active: true,
            })
        }

        /// Replace only the text inserted by this session. An error permanently pauses live
        /// output. Previously written partial text remains in its original field.
        pub fn update(&mut self, text: &str) -> Result<(), String> {
            if !self.active {
                return Err("Live dictation has stopped for this input".into());
            }
            let result = self.update_active(text);
            if result.is_err() {
                self.active = false;
            }
            result
        }

        pub fn has_inserted(&self) -> bool {
            !self.state.text.is_empty()
        }

        pub fn inserted_text(&self) -> &str {
            &self.state.text
        }

        fn update_active(&mut self, text: &str) -> Result<(), String> {
            let current = focused_field(&self.system)?;
            if unsafe { CFEqual(current.0, self.field.0) } == 0 {
                return Err("The focused input changed; live dictation stopped".into());
            }
            if field_value(&self.field)? != self.state.expected_value
                || selected_range(&self.field)? != self.state.caret()
            {
                return Err("The input was edited; live dictation stopped".into());
            }
            if text == self.state.text {
                return Ok(());
            }
            let next_value = self.state.next_value(text);
            let replacement = make_string(text)?;
            let attribute = make_string("AXSelectedText")?;
            set_selected_range(&self.field, self.state.range)?;
            if unsafe { AXUIElementSetAttributeValue(self.field.0, attribute.0, replacement.0) }
                != AX_SUCCESS
            {
                let _ = set_selected_range(&self.field, self.state.caret());
                return Err("The input rejected live text replacement".into());
            }
            // The selected-text write has already succeeded. Do not report a failure after
            // this point, or the caller might insert the same text a second time.
            self.state.commit(text, next_value);
            if set_selected_range(&self.field, self.state.caret()).is_err() {
                self.active = false;
            }
            Ok(())
        }
    }

    fn copy_attribute(element: &OwnedCf, name: &str) -> Result<OwnedCf, String> {
        let attribute = make_string(name)?;
        let mut value = ptr::null();
        let status = unsafe { AXUIElementCopyAttributeValue(element.0, attribute.0, &mut value) };
        if status != AX_SUCCESS || value.is_null() {
            return Err("The input does not expose the required accessibility information".into());
        }
        Ok(OwnedCf(value))
    }

    fn focused_field(system: &OwnedCf) -> Result<OwnedCf, String> {
        let value = copy_attribute(system, "AXFocusedUIElement")?;
        if unsafe { CFGetTypeID(value.0) } != unsafe { AXUIElementGetTypeID() } {
            return Err("There is no accessible focused text input".into());
        }
        Ok(value)
    }

    fn cf_utf16(value: &OwnedCf) -> Result<Vec<u16>, String> {
        if unsafe { CFGetTypeID(value.0) } != unsafe { CFStringGetTypeID() } {
            return Err("The input does not expose readable text".into());
        }
        let length = unsafe { CFStringGetLength(value.0) };
        let mut buffer = vec![0; length as usize];
        if length > 0 {
            unsafe {
                CFStringGetCharacters(
                    value.0,
                    CfRange {
                        location: 0,
                        length,
                    },
                    buffer.as_mut_ptr(),
                );
            }
        }
        Ok(buffer)
    }

    fn cf_string(value: &OwnedCf) -> Result<String, String> {
        String::from_utf16(&cf_utf16(value)?).map_err(|_| "The input text is unreadable".into())
    }

    fn field_value(field: &OwnedCf) -> Result<Vec<u16>, String> {
        cf_utf16(&copy_attribute(field, "AXValue")?)
    }

    fn selected_range(field: &OwnedCf) -> Result<TextRange, String> {
        let value = copy_attribute(field, "AXSelectedTextRange")?;
        let mut range = CfRange {
            location: 0,
            length: 0,
        };
        if unsafe { CFGetTypeID(value.0) } != unsafe { AXValueGetTypeID() }
            || unsafe { AXValueGetValue(value.0, AX_CF_RANGE, (&mut range as *mut CfRange).cast()) }
                == 0
            || range.location < 0
            || range.length < 0
        {
            return Err("The input does not expose a usable text selection".into());
        }
        Ok(TextRange {
            location: range.location as usize,
            length: range.length as usize,
        })
    }

    fn set_selected_range(field: &OwnedCf, range: TextRange) -> Result<(), String> {
        let range = CfRange {
            location: range.location as isize,
            length: range.length as isize,
        };
        let value = OwnedCf::created(unsafe {
            AXValueCreate(AX_CF_RANGE, (&range as *const CfRange).cast())
        })?;
        let attribute = make_string("AXSelectedTextRange")?;
        if unsafe { AXUIElementSetAttributeValue(field.0, attribute.0, value.0) } == AX_SUCCESS {
            Ok(())
        } else {
            Err("The input rejected the live text selection".into())
        }
    }

    fn make_string(text: &str) -> Result<OwnedCf, String> {
        OwnedCf::created(unsafe {
            CFStringCreateWithBytes(ptr::null(), text.as_ptr(), text.len() as isize, UTF8, 0)
        })
    }
}

#[cfg(target_os = "macos")]
pub use platform::{LiveDictationOutput, SelectionAnchor};

#[cfg(not(target_os = "macos"))]
pub struct SelectionAnchor;

#[cfg(not(target_os = "macos"))]
impl SelectionAnchor {
    pub fn capture() -> Option<Self> {
        Some(Self)
    }
    pub fn selected_text(&self) -> Option<String> {
        crate::selection::capture_selected_text()
    }
}

#[cfg(not(target_os = "macos"))]
pub struct LiveDictationOutput;

#[cfg(not(target_os = "macos"))]
impl LiveDictationOutput {
    pub fn capture() -> Result<Self, String> {
        Err("Live dictation is currently available on macOS only".into())
    }

    pub fn update(&mut self, _text: &str) -> Result<(), String> {
        Err("Live dictation is currently available on macOS only".into())
    }

    pub fn has_inserted(&self) -> bool {
        false
    }

    pub fn inserted_text(&self) -> &str {
        ""
    }
}

#[cfg(test)]
mod tests {
    use super::{InsertionState, TextRange};

    fn state(text: &str, location: usize) -> InsertionState {
        InsertionState::capture(
            text.encode_utf16().collect(),
            TextRange {
                location,
                length: 0,
            },
        )
        .unwrap()
    }

    #[test]
    fn replaces_its_own_partial_without_touching_surrounding_chinese() {
        let mut input = state("前文后文", 2);
        let value = input.next_value("明天三点");
        input.commit("明天三点", value);
        assert_eq!(
            input.caret(),
            TextRange {
                location: 6,
                length: 0
            }
        );
        assert_eq!(
            String::from_utf16(&input.next_value("明天四点")).unwrap(),
            "前文明天四点后文"
        );
    }

    #[test]
    fn uses_utf16_offsets_for_emoji_and_mixed_text() {
        let mut input = state("😀后文", 2);
        let value = input.next_value("中文🚀API");
        input.commit("中文🚀API", value);
        assert_eq!(input.range.length, 7);
        assert_eq!(input.caret().location, 9);
        assert_eq!(
            String::from_utf16(&input.next_value("新🙂")).unwrap(),
            "😀新🙂后文"
        );
    }

    #[test]
    fn empty_update_removes_only_the_inserted_partial() {
        let mut input = state("前后", 1);
        let value = input.next_value("partial🙂");
        input.commit("partial🙂", value);
        let value = input.next_value("");
        input.commit("", value);
        assert_eq!(String::from_utf16(&input.expected_value).unwrap(), "前后");
        assert_eq!(
            input.caret(),
            TextRange {
                location: 1,
                length: 0
            }
        );
    }

    #[test]
    fn selected_text_is_not_eligible_for_live_replacement() {
        assert!(InsertionState::capture(
            "选中文字".encode_utf16().collect(),
            TextRange {
                location: 0,
                length: 2
            },
        )
        .is_err());
    }
}
