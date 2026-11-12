//! Explicit local acceptance tool; paths and credentials come from a caller-owned JSON file.
use serde_json::{json, Value};
use std::{path::PathBuf, time::Instant};
use uttervia_lib::{
    local_models::{LocalModels, LocalModelsConfig},
    stt::{SttConfig, SttProvider, TranscriptEvent},
};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 4 {
        return Err("Usage: local_models_probe CONFIG.json AUDIO.wav PROJECT_DIR".into());
    }
    let config: LocalModelsConfig = serde_json::from_slice(&std::fs::read(&args[1])?)?;
    let root = PathBuf::from(&args[3]);
    let models = LocalModels::new(
        root.join("runtime"),
        root.join("work/runtime"),
        root.join("work/local-probe"),
    );
    models.configure(config.clone());
    let result = run(&models, &config, &args[2]).await;
    models.shutdown().await;
    result.map_err(Into::into)
}

async fn run(models: &LocalModels, config: &LocalModelsConfig, audio: &str) -> Result<(), String> {
    models.load_all().await?;
    let base = format!("http://127.0.0.1:{}", config.api_port);
    let client = reqwest::Client::builder()
        .no_proxy()
        .build()
        .map_err(|e| e.to_string())?;
    let unauth = client
        .get(format!("{base}/v1/models"))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if unauth.status() != 401 {
        return Err("API accepted an unauthenticated models request".into());
    }
    let listed: Value = client
        .get(format!("{base}/v1/models"))
        .bearer_auth(&config.api_key)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    if listed["data"].as_array().map_or(0, |a| a.len()) != 2 {
        return Err("API model list did not contain both selected models".into());
    }
    let wav = std::fs::read(audio).map_err(|e| e.to_string())?;
    let started = Instant::now();
    let part = reqwest::multipart::Part::bytes(wav.clone()).file_name("acceptance.wav");
    let form = reqwest::multipart::Form::new()
        .part("file", part)
        .text("language", "zh");
    let response = client
        .post(format!("{base}/v1/audio/transcriptions"))
        .bearer_auth(&config.api_key)
        .multipart(form)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status();
    let transcription: Value = response.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(transcription.to_string());
    }
    let raw = transcription["text"].as_str().ok_or("missing text")?;
    if !raw.contains("你好") || !raw.contains("任务") || !raw.contains("可以吗") {
        return Err(format!("A sentence was lost: {raw}"));
    }
    let asr_ms = started.elapsed().as_millis();
    let started = Instant::now();
    let polish:Value = client.post(format!("{base}/v1/chat/completions")).bearer_auth(&config.api_key)
        .json(&json!({"model":"gemma4-e2b","messages":[{"role":"system","content":include_str!("../../runtime/polish_prompt.txt")},{"role":"user","content":format!("<transcription>{raw}</transcription>")}],"temperature":0,"max_tokens":512}))
        .send().await.map_err(|e|e.to_string())?.json().await.map_err(|e|e.to_string())?;
    let polished = polish["choices"][0]["message"]["content"]
        .as_str()
        .ok_or_else(|| polish.to_string())?;
    if !polished.contains("你好") || !polished.contains("任务") || !polished.contains("可以吗")
    {
        return Err(format!(
            "Polish lost a sentence or answered the question: {polished}"
        ));
    }
    let polish_ms = started.elapsed().as_millis();
    let stream=client.post(format!("{base}/v1/chat/completions")).bearer_auth(&config.api_key)
        .json(&json!({"model":"gemma4-e2b","messages":[{"role":"user","content":"只输出数字：2加2等于几？"}],"stream":true,"max_tokens":32}))
        .send().await.map_err(|e|e.to_string())?.text().await.map_err(|e|e.to_string())?;
    if !stream.contains("data: [DONE]")
        || !stream.contains("chat.completion.chunk")
        || !stream.contains("4")
    {
        return Err(format!("Invalid SSE stream: {stream}"));
    }
    let pcm = wav_pcm(&wav)?;
    let mut provider = uttervia_lib::stt::local::LocalSttProvider::new(models.clone(), Vec::new(), Default::default());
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
    if partial_count == 0 || !final_text.contains("你好") || !final_text.contains("可以吗") {
        return Err(format!(
            "Streaming did not preserve the full utterance: {final_text}"
        ));
    }
    println!(
        "{}",
        json!({"accepted":true,"asr_engine":config.asr_engine,"api_models":listed["data"],"asr_ms":asr_ms,"raw_text":raw,"polish_ms":polish_ms,"polished_text":polished,"streaming":{"first_partial_ms":first_partial_ms,"partial_count":partial_count,"end_audio_ms":end_audio_ms,"final_ms":started.elapsed().as_millis(),"final_text":final_text},"unauthenticated_status":401,"chat_sse_done":true})
    );
    Ok(())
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
