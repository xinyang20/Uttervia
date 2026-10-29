//! Enumerate inputs without opening them. Pass --capture <device-id> for a one-second,
//! in-memory capture check. Does not launch models, play audio or persist audio/config.
use cpal::traits::{DeviceTrait, HostTrait};
use uttervia_lib::audio::{devices, AudioCaptureHandle, AudioConfig};

fn defaults() -> (Option<String>, Option<String>) {
    let host = cpal::default_host();
    (
        host.default_input_device()
            .and_then(|d| d.id().ok())
            .map(|id| id.to_string()),
        host.default_output_device()
            .and_then(|d| d.id().ok())
            .map(|id| id.to_string()),
    )
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> anyhow::Result<()> {
    let before = defaults();
    let inputs = devices::list_input_devices()?;
    println!("{}", serde_json::to_string_pretty(&inputs)?);
    println!("System defaults before: {before:?}");
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--capture") {
        let id = args
            .get(1)
            .ok_or_else(|| anyhow::anyhow!("--capture requires a device ID"))?;
        let selected = inputs
            .devices
            .into_iter()
            .find(|device| &device.id == id)
            .ok_or_else(|| anyhow::anyhow!("Selected input is not connected"))?;
        let (mut handle, mut audio) = AudioCaptureHandle::start(AudioConfig {
            input_device: Some(selected),
            ..AudioConfig::default()
        })?;
        let result =
            tokio::time::timeout(std::time::Duration::from_secs(6), handle.wait_until_ready())
                .await;
        if !matches!(result, Ok(Ok(_))) {
            handle.stop();
            anyhow::bail!("Capture startup failed: {result:?}");
        }
        let mut bytes = 0usize;
        let end = tokio::time::sleep(std::time::Duration::from_secs(1));
        tokio::pin!(end);
        loop {
            tokio::select! {
                _ = &mut end => break,
                chunk = audio.recv() => match chunk {
                    Some(chunk) => bytes += chunk.len(),
                    None => break,
                },
            }
        }
        let during = defaults();
        handle.stop();
        drop(audio);
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        let after = defaults();
        println!("Captured {bytes} PCM bytes in memory; discarded.");
        println!("System defaults during: {during:?}");
        println!("System defaults after: {after:?}");
        anyhow::ensure!(
            before == during && before == after,
            "System defaults changed during the check"
        );
        anyhow::ensure!(bytes > 0, "Input did not deliver audio");
        println!("PASS: fixed input delivered audio without changing system input/output.");
    } else {
        anyhow::ensure!(before == defaults(), "Enumeration changed system defaults");
    }
    Ok(())
}
