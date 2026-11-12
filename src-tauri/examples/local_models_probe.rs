//! Replay local audio using the desktop runtime and caller-selected weights.
use serde_json::json;
use std::{path::PathBuf, time::Instant};
use uttervia_lib::{
    local_models::{LocalModels, LocalModelsConfig},
    stt::{SttConfig, SttProvider, TranscriptEvent},
};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if !(args.len() == 4
        || (args.len() == 5 && matches!(args[4].as_str(), "--replay" | "--prepare-writing")))
    {
        return Err(
            "Usage: local_models_probe CONFIG.json AUDIO.wav APP_OR_PROJECT_DIR [--replay|--prepare-writing]".into(),
        );
    }
    let config: LocalModelsConfig = serde_json::from_slice(&std::fs::read(&args[1])?)?;
    let root = PathBuf::from(&args[3]);
    let resources = root.join("Contents/Resources");
    let scratch = tempfile::tempdir()?;
    // Use the same isolated app-data folder for a cold install and an offline restart.
    let app_data = std::env::var_os("UTTERVIA_PROBE_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| scratch.path().to_owned());
    let models = if resources.join("runtime/worker.py").is_file() {
        LocalModels::new(
            resources.join("runtime"),
            resources.join("engines"),
            app_data,
        )
    } else {
        LocalModels::new(
            root.join("runtime"),
            root.join("work/runtime"),
            root.join("work/local-probe"),
        )
    };
    models.configure(config.clone());
    let result = if args.get(4).is_some_and(|v| v == "--prepare-writing") {
        models
            .prepare_writing_runtime()
            .await
            .map(|_| println!("{}", json!(models.writing_status())))
    } else if args.len() == 5 {
        let wav = std::fs::read(&args[2])?;
        replay(&models, &wav_pcm(&wav)?)
            .await
            .map(|v| println!("{v}"))
    } else {
        run(&models, &config, &args[2]).await
    };
    models.shutdown().await;
    result.map_err(Into::into)
}

async fn run(models: &LocalModels, config: &LocalModelsConfig, audio: &str) -> Result<(), String> {
    models.load_all().await?;
    let wav = std::fs::read(audio).map_err(|e| e.to_string())?;
    let started = Instant::now();
    let raw = models.transcribe(wav.clone(), Some("zh")).await?;
    if !raw.contains("你好") || !raw.contains("可以吗") {
        return Err(format!("Incomplete transcription: {raw}"));
    }
    let asr_ms = started.elapsed().as_millis();
    let started = Instant::now();
    let polish = models.chat(json!([{"role":"system","content":include_str!("../../runtime/polish_prompt.txt")},{"role":"user","content":format!("<transcription>{raw}</transcription>")}]), 512, 0.0, None).await?;
    let polished = polish["text"].as_str().ok_or("Missing polished text")?;
    if !polished.contains("你好") || !polished.contains("可以吗") {
        return Err(format!("Incomplete polish: {polished}"));
    }
    let polish_ms = started.elapsed().as_millis();
    let chunks = std::sync::Mutex::new(String::new());
    let append = |text: &str| chunks.lock().unwrap().push_str(text);
    let chat = models
        .chat(
            json!([{"role":"user","content":"只输出数字：2加2等于几？"}]),
            32,
            0.0,
            Some(&append),
        )
        .await?;
    if !chat["text"]
        .as_str()
        .is_some_and(|s| s.contains('4') && s == *chunks.lock().unwrap())
    {
        return Err("Invalid streamed answer".into());
    }
    let stream = replay(models, &wav_pcm(&wav)?).await?;
    let final_text = stream["final_text"].as_str().unwrap_or_default();
    if !final_text.contains("你好") || !final_text.contains("可以吗") {
        return Err("Missing sentence in streaming output".into());
    }
    println!(
        "{}",
        json!({"asr_engine":config.asr_engine,"asr_ms":asr_ms,"polish_ms":polish_ms,"polished":polished,"streamed_answer":chat["text"],"streaming":stream})
    );
    Ok(())
}

async fn replay(models: &LocalModels, pcm: &[u8]) -> Result<serde_json::Value, String> {
    let mut provider = uttervia_lib::stt::local::LocalSttProvider::new(
        models.clone(),
        Vec::new(),
        Default::default(),
    );
    provider
        .connect(&SttConfig {
            language: Some("zh".into()),
            ..Default::default()
        })
        .await
        .map_err(|e| e.to_string())?;
    let mut ticker = tokio::time::interval(std::time::Duration::from_millis(100));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut offset = 0;
    let mut partial_count = 0;
    let started = Instant::now();
    let mut first_partial_ms = None;
    while offset < pcm.len() {
        tokio::select! {
            _=ticker.tick()=>{
                let end=(offset+3200).min(pcm.len());
                provider.send_audio(&pcm[offset..end]).await.map_err(|e|e.to_string())?;
                offset=end;
            }
            event=provider.recv_transcript()=> {
                match event.map_err(|e|e.to_string())? {
                    Some(TranscriptEvent::Partial{text}) if !text.is_empty()=>{
                        partial_count+=1;
                        first_partial_ms.get_or_insert(started.elapsed().as_millis());
                    }
                    Some(TranscriptEvent::Error{message})=>return Err(message),
                    _=>{}
                }
            }
        }
    }
    let end_audio_ms = started.elapsed().as_millis();
    let final_text = provider
        .disconnect()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("empty streaming final")?;
    Ok(
        json!({"audio_seconds":pcm.len() as f64/32000.0,"first_partial_ms":first_partial_ms,"partial_updates":partial_count,"stop_to_final_ms":started.elapsed().as_millis()-end_audio_ms,"final_text":final_text}),
    )
}

fn wav_pcm(wav: &[u8]) -> Result<Vec<u8>, String> {
    if wav.get(..4) != Some(b"RIFF") || wav.get(8..12) != Some(b"WAVE") {
        return Err("test audio must be RIFF/WAVE".into());
    }
    let mut at = 12;
    while at + 8 <= wav.len() {
        let size = u32::from_le_bytes(wav[at + 4..at + 8].try_into().unwrap()) as usize;
        if at + 8 + size > wav.len() {
            return Err("truncated WAV".into());
        }
        if &wav[at..at + 4] == b"data" {
            return Ok(wav[at + 8..at + 8 + size].to_vec());
        }
        at += 8 + size + (size % 2);
    }
    Err("WAV missing data".into())
}
