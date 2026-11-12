// The webview exposes reduced transparency on supported platforms; macOS also has a glass tint preference.
#[tauri::command]
pub fn system_glass_appearance() -> Option<&'static str> {
    #[cfg(target_os = "macos")]
    {
        use objc2::{
            msg_send,
            rc::autoreleasepool,
            runtime::{AnyClass, AnyObject, Bool},
        };
        autoreleasepool(|_| unsafe {
            let workspace: *mut AnyObject =
                msg_send![AnyClass::get("NSWorkspace")?, sharedWorkspace];
            let reduced: Bool = msg_send![workspace, accessibilityDisplayShouldReduceTransparency];
            if reduced.as_bool() {
                return Some("reduced");
            }
            // Tahoe stores Clear/Tinted in the global defaults. An absent key means Clear.
            let key: *mut AnyObject = msg_send![AnyClass::get("NSString")?, stringWithUTF8String: c"NSGlassDiffusionSetting".as_ptr()];
            let defaults: *mut AnyObject =
                msg_send![AnyClass::get("NSUserDefaults")?, standardUserDefaults];
            let tinted: Bool = msg_send![defaults, boolForKey: key];
            Some(if tinted.as_bool() { "tinted" } else { "clear" })
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}
