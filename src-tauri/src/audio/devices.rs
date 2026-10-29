use anyhow::{anyhow, Result};
use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};

/// Persist the backend's stable device UID, never its position or display name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioInputDevice {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioInputDevices {
    pub devices: Vec<AudioInputDevice>,
    pub default_device: Option<AudioInputDevice>,
}

fn describe(device: &cpal::Device) -> Result<AudioInputDevice> {
    Ok(AudioInputDevice {
        id: device.id()?.to_string(),
        name: device.description()?.name().to_string(),
    })
}

pub fn list_input_devices() -> Result<AudioInputDevices> {
    let host = cpal::default_host();
    let default_device = host
        .default_input_device()
        .and_then(|device| describe(&device).ok());
    let mut devices = Vec::new();
    for device in host.input_devices()? {
        match describe(&device) {
            Ok(description) => devices.push(description),
            Err(error) => tracing::warn!("Cannot describe audio input: {error}"),
        }
    }
    Ok(AudioInputDevices {
        devices,
        default_device,
    })
}

#[tauri::command]
pub async fn get_audio_input_devices() -> Result<AudioInputDevices, String> {
    tokio::task::spawn_blocking(list_input_devices)
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

fn select_input<T>(
    selected: Option<&AudioInputDevice>,
    default: impl FnOnce() -> Option<T>,
    inputs: impl FnOnce() -> Result<Vec<(String, T)>>,
) -> Result<T> {
    match selected {
        None => default().ok_or_else(|| anyhow!("No input device available")),
        Some(selected) => inputs()?
            .into_iter()
            .find(|(id, _)| *id == selected.id)
            .map(|(_, device)| device)
            .ok_or_else(|| anyhow!(
                "Selected microphone unavailable: {}. Reconnect it or choose another microphone in Settings > General.",
                selected.name
            )),
    }
}

/// Opens only a recording device. Never changes a system default or opens an output stream.
/// A missing fixed device must not silently switch to another microphone.
pub fn resolve_input_device(selected: Option<&AudioInputDevice>) -> Result<cpal::Device> {
    let host = cpal::default_host();
    select_input(
        selected,
        || host.default_input_device(),
        || {
            Ok(host
                .input_devices()?
                .filter_map(|device| device.id().ok().map(|id| (id.to_string(), device)))
                .collect())
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_input_ignores_system_default_and_same_name_devices() {
        let selected = AudioInputDevice {
            id: "coreaudio:usb-2".into(),
            name: "USB microphone".into(),
        };
        let device = select_input(
            Some(&selected),
            || panic!("Fixed selection must not consult the system default"),
            || {
                Ok(vec![
                    ("coreaudio:usb-1".into(), 1),
                    ("coreaudio:usb-2".into(), 2),
                ])
            },
        )
        .unwrap();
        assert_eq!(device, 2);
    }

    #[test]
    fn disconnected_fixed_input_fails_without_falling_back() {
        let selected = AudioInputDevice {
            id: "coreaudio:missing".into(),
            name: "My microphone".into(),
        };
        let error = select_input(
            Some(&selected),
            || panic!("Missing selection must not fall back"),
            || Ok(vec![("coreaudio:other".into(), 1)]),
        )
        .unwrap_err();
        assert!(error
            .to_string()
            .contains("Selected microphone unavailable: My microphone"));
    }

    #[test]
    fn system_mode_resolves_default_for_each_recording() {
        for default in [1, 2] {
            assert_eq!(
                select_input(None, || Some(default), || panic!("No enumeration needed")).unwrap(),
                default
            );
        }
        assert!(select_input::<u8>(None, || None, || panic!("No enumeration needed")).is_err());
    }

    #[test]
    fn preference_survives_config_round_trip_and_old_configs_use_system_default() {
        let old: crate::storage::AppConfig = serde_json::from_str("{}").unwrap();
        assert!(old.audio_input_device.is_none());
        let mut config = old;
        config.audio_input_device = Some(AudioInputDevice {
            id: "coreaudio:usb-2".into(),
            name: "USB microphone".into(),
        });
        let restored: crate::storage::AppConfig =
            serde_json::from_str(&serde_json::to_string(&config).unwrap()).unwrap();
        assert_eq!(restored.audio_input_device, config.audio_input_device);
    }
}
