use super::{SttConfig, SttProvider, TranscriptEvent};
use crate::{error::AppError, local_models::LocalModels, storage::DictionaryEntry};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, watch};

const PROMPT_WORD_LIMIT: usize = 40;

fn recognition_prompt(entries: &[DictionaryEntry], preview: Option<&str>) -> String {
    if entries.len() <= PROMPT_WORD_LIMIT {
        entries
            .iter()
            .map(|entry| entry.word.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    } else {
        crate::term_match::relevant_words(preview.unwrap_or_default(), entries, PROMPT_WORD_LIMIT)
            .join(", ")
    }
}

pub struct LocalSttProvider {
    models: LocalModels,
    entries: Vec<DictionaryEntry>,
    audio: Arc<Mutex<Vec<u8>>>,
    stop: Option<watch::Sender<bool>>,
    events: Option<mpsc::UnboundedReceiver<TranscriptEvent>>,
    task: Option<tokio::task::JoinHandle<Result<Option<String>, String>>>,
}

impl LocalSttProvider {
    pub fn new(models: LocalModels, entries: Vec<DictionaryEntry>) -> Self {
        Self {
            models,
            entries,
            audio: Arc::new(Mutex::new(Vec::new())),
            stop: None,
            events: None,
            task: None,
        }
    }
}

impl Drop for LocalSttProvider {
    fn drop(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

#[async_trait::async_trait]
impl SttProvider for LocalSttProvider {
    async fn connect(&mut self, config: &SttConfig) -> Result<(), AppError> {
        self.models.ensure_asr().await.map_err(AppError::Config)?;
        self.audio.lock().unwrap_or_else(|e| e.into_inner()).clear();
        let (sender, events) = mpsc::unbounded_channel();
        let (stop, mut stopping) = watch::channel(false);
        self.stop = Some(stop);
        self.events = Some(events);
        let models = self.models.clone();
        let audio = self.audio.clone();
        let language = config.language.clone();
        let rate = config.sample_rate;
        let entries = self.entries.clone();
        let preview_prompt = recognition_prompt(&entries, None);
        self.task = Some(tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(1200));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut processed_bytes = 0;
            let mut previous = String::new();
            let mut activity = super::audio_activity::AudioActivity::default();
            let mut checked_bytes = 0;
            loop {
                let finalizing = tokio::select! {
                    _ = ticker.tick() => false,
                    _ = stopping.changed() => true,
                };
                let pcm = audio.lock().unwrap_or_else(|e| e.into_inner()).clone();
                activity.push(&pcm[checked_bytes..], rate);
                checked_bytes = pcm.len();
                if !activity.detected() {
                    if finalizing {
                        return Ok(None);
                    }
                    continue;
                }
                if pcm.is_empty()
                    || (pcm.len() == processed_bytes
                        && (!finalizing || entries.len() <= PROMPT_WORD_LIMIT))
                {
                    if finalizing {
                        return Ok((!previous.is_empty()).then_some(previous));
                    }
                    continue;
                }
                if !finalizing && pcm.len() < rate as usize * 2 {
                    continue;
                }
                let wav = super::whisper_compat::WhisperCompatProvider::build_wav(&pcm, rate);
                let context = if finalizing {
                    recognition_prompt(&entries, Some(&previous))
                } else {
                    preview_prompt.clone()
                };
                let text = match models
                    .transcribe_with_prompt(wav, language.as_deref(), Some(&context))
                    .await
                {
                    Ok(text) => text,
                    Err(error) => {
                        let _ = sender.send(TranscriptEvent::Error {
                            message: error.clone(),
                        });
                        return Err(error);
                    }
                };
                processed_bytes = pcm.len();
                if !text.is_empty() && text != previous {
                    let _ = sender.send(TranscriptEvent::Partial { text: text.clone() });
                }
                previous = text;
                if finalizing {
                    return Ok((!previous.is_empty()).then_some(previous));
                }
                // A stop signal that arrived during inference must not wait for another change.
                if *stopping.borrow() {
                    let pcm = audio.lock().unwrap_or_else(|e| e.into_inner()).clone();
                    if pcm.len() == processed_bytes && entries.len() <= PROMPT_WORD_LIMIT {
                        return Ok((!previous.is_empty()).then_some(previous));
                    }
                    let wav = super::whisper_compat::WhisperCompatProvider::build_wav(&pcm, rate);
                    let context = recognition_prompt(&entries, Some(&previous));
                    let text = models
                        .transcribe_with_prompt(wav, language.as_deref(), Some(&context))
                        .await?;
                    return Ok((!text.is_empty()).then_some(text));
                }
            }
        }));
        Ok(())
    }

    async fn send_audio(&mut self, chunk: &[u8]) -> Result<(), AppError> {
        self.audio
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .extend_from_slice(chunk);
        Ok(())
    }

    async fn recv_transcript(&mut self) -> Result<Option<TranscriptEvent>, AppError> {
        match self.events.as_mut() {
            Some(events) => Ok(events.recv().await),
            None => std::future::pending().await,
        }
    }

    async fn disconnect(&mut self) -> Result<Option<String>, AppError> {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(true);
        }
        match self.task.take() {
            Some(task) => task
                .await
                .map_err(|e| AppError::Config(e.to_string()))?
                .map_err(AppError::Config),
            None => Ok(None),
        }
    }

    fn name(&self) -> &str {
        "Uttervia Local ASR"
    }
    fn recording_limit_override_seconds(&self) -> Option<u32> {
        Some(60)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompts_preserve_small_dictionaries_and_select_relevant_final_terms() {
        let entries: Vec<_> = (1..=41)
            .map(|id| DictionaryEntry {
                id,
                word: format!("term{id}"),
                pronunciation: None,
            })
            .collect();
        assert_eq!(recognition_prompt(&entries[..2], None), "term1, term2");
        let preview = recognition_prompt(&entries, None);
        let preview: Vec<_> = preview.split(", ").collect();
        assert_eq!(preview.len(), 40);
        assert_eq!(preview[0], "term41");
        assert!(!preview.contains(&"term1"));
        let final_prompt = recognition_prompt(&entries, Some("term1"));
        let final_words: Vec<_> = final_prompt.split(", ").collect();
        assert_eq!(final_words.len(), 40);
        assert_eq!(&final_words[..2], &["term1", "term41"]);
    }
}
