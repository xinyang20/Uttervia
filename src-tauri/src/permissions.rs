use serde::Serialize;
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MicrophonePermission {
    NotDetermined,
    Restricted,
    Denied,
    Authorized,
    Unknown,
    Unsupported,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoicePermissions {
    pub required: bool,
    pub microphone: MicrophonePermission,
    pub accessibility: bool,
    pub allowed: bool,
}
impl VoicePermissions {
    fn new(required: bool, microphone: MicrophonePermission, accessibility: bool) -> Self {
        let allowed =
            !required || (microphone == MicrophonePermission::Authorized && accessibility);
        Self {
            required,
            microphone,
            accessibility,
            allowed,
        }
    }
}

#[tauri::command]
pub fn check_voice_permissions() -> VoicePermissions {
    VoicePermissions::new(
        cfg!(target_os = "macos"),
        microphone_status(),
        crate::pipeline::is_accessibility_trusted(),
    )
}

/// Check at the native entry point so shortcuts, tray and other windows cannot
/// bypass the UI. Merely checking must never request permission or record audio.
pub fn ensure_voice_permissions(app: &tauri::AppHandle) -> Result<(), String> {
    let status = check_voice_permissions();
    if status.allowed {
        return Ok(());
    }
    let _ = app.emit("permissions:blocked", &status);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    Err("请先在 Speakmore 主窗口授权麦克风和辅助功能，再使用语音输入。 / Authorize Microphone and Accessibility in Speakmore before starting voice input.".into())
}

#[cfg(target_os = "macos")]
fn from_raw(raw: isize) -> MicrophonePermission {
    match raw {
        0 => MicrophonePermission::NotDetermined,
        1 => MicrophonePermission::Restricted,
        2 => MicrophonePermission::Denied,
        3 => MicrophonePermission::Authorized,
        _ => MicrophonePermission::Unknown,
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::runtime::AnyObject;
    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {
        pub static AVMediaTypeAudio: *const AnyObject;
    }
}

fn microphone_status() -> MicrophonePermission {
    #[cfg(target_os = "macos")]
    {
        use objc2::{msg_send, runtime::AnyClass};
        objc2::rc::autoreleasepool(|_| {
            let Some(class) = AnyClass::get("AVCaptureDevice") else {
                return MicrophonePermission::Unknown;
            };
            let raw: isize =
                unsafe { msg_send![class, authorizationStatusForMediaType: mac::AVMediaTypeAudio] };
            from_raw(raw)
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        MicrophonePermission::Unsupported
    }
}

#[tauri::command]
pub async fn request_microphone_permission() -> Result<VoicePermissions, String> {
    #[cfg(target_os = "macos")]
    tokio::task::spawn_blocking(|| -> Result<(), String> {
        use objc2::{msg_send, runtime::{AnyClass, Bool}};
        if microphone_status() == MicrophonePermission::NotDetermined {
            let class = AnyClass::get("AVCaptureDevice").ok_or("Microphone authorization unavailable")?;
            let (tx, rx) = std::sync::mpsc::channel();
            let block = block2::RcBlock::new(move |_granted: Bool| { let _ = tx.send(()); });
            let _: () = unsafe { msg_send![class, requestAccessForMediaType: mac::AVMediaTypeAudio completionHandler: &*block] };
            rx.recv_timeout(std::time::Duration::from_secs(60)).map_err(|e| e.to_string())?;
        } else if microphone_status() != MicrophonePermission::Authorized {
            std::process::Command::new("/usr/bin/open")
                .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
                .spawn().map_err(|e| e.to_string())?;
        }
        Ok(())
    }).await.map_err(|e| e.to_string())??;
    Ok(check_voice_permissions())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_actual_permissions_are_required_even_for_copy_only() {
        for microphone in [
            MicrophonePermission::NotDetermined,
            MicrophonePermission::Denied,
            MicrophonePermission::Restricted,
            MicrophonePermission::Unknown,
        ] {
            assert!(!VoicePermissions::new(true, microphone, true).allowed);
        }
        assert!(!VoicePermissions::new(true, MicrophonePermission::Authorized, false).allowed);
        assert!(VoicePermissions::new(true, MicrophonePermission::Authorized, true).allowed);
        assert!(VoicePermissions::new(false, MicrophonePermission::Unsupported, false).allowed);
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn maps_native_status_without_assuming_unknown_is_granted() {
        assert_eq!(from_raw(0), MicrophonePermission::NotDetermined);
        assert_eq!(from_raw(1), MicrophonePermission::Restricted);
        assert_eq!(from_raw(2), MicrophonePermission::Denied);
        assert_eq!(from_raw(3), MicrophonePermission::Authorized);
        assert_eq!(from_raw(4), MicrophonePermission::Unknown);
    }
}
