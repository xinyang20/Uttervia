use super::{SttConfig, SttProvider, TranscriptEvent};
use crate::{
    error::AppError, local_models::LocalModels, storage::DictionaryEntry, term_match::PublicTerms,
};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, watch};

const PROMPT_WORD_LIMIT: usize = 40;

fn recognition_prompt(
    entries: &[DictionaryEntry],
    public: &PublicTerms,
    preview: Option<&str>,
) -> String {
    let public_words = preview
        .map(|text| crate::term_match::relevant_public_words(text, public, 10))
        .unwrap_or_default();
    let personal_limit = PROMPT_WORD_LIMIT - public_words.len();
    let personal_words = if entries.len() <= personal_limit {
        entries
            .iter()
            .map(|entry| entry.word.clone())
            .collect::<Vec<_>>()
    } else {
        crate::term_match::relevant_words(preview.unwrap_or_default(), entries, personal_limit)
    };
    let mut seen = std::collections::HashSet::new();
    personal_words
        .into_iter()
        .chain(public_words)
        .filter(|word| seen.insert(word.clone()))
        .collect::<Vec<_>>()
        .join(", ")
}

fn needs_final_recognition(
    processed_bytes: usize,
    audio_bytes: usize,
    preview_prompt: &str,
    final_prompt: &str,
) -> bool {
    processed_bytes != audio_bytes || preview_prompt != final_prompt
}

/// Close a segment at the quietest sustained pause near its end. This limits how much
/// audio a preview can ask the offline model to decode again.
fn segment_boundary(pcm: &[u8], rate: usize) -> Option<usize> {
    let frame = (rate / 50).max(1) * 2;
    let start = rate * 2 * 8;
    let end = rate * 2 * 12;
    if pcm.len() < end {
        return None;
    }
    let energy: Vec<u64> = pcm[start..end]
        .chunks_exact(frame)
        .map(|chunk| {
            chunk
                .chunks_exact(2)
                .map(|p| i16::from_le_bytes([p[0], p[1]]).unsigned_abs() as u64)
                .sum()
        })
        .collect();
    let pause_frames = 20;
    energy
        .windows(pause_frames)
        .enumerate()
        .min_by_key(|(_, window)| window.iter().sum::<u64>())
        .map(|(i, _)| start + (i + pause_frames / 2) * frame)
}

fn append_segment(full: &str, text: &str) -> String {
    let text = text.trim();
    if full.ends_with(|c: char| c.is_ascii_alphanumeric())
        && text.starts_with(|c: char| c.is_ascii_alphanumeric())
    {
        format!("{full} {text}")
    } else {
        format!("{full}{text}")
    }
}

pub struct LocalSttProvider {
    models: LocalModels,
    entries: Vec<DictionaryEntry>,
    public: Arc<PublicTerms>,
    audio: Arc<Mutex<Vec<u8>>>,
    stop: Option<watch::Sender<bool>>,
    events: Option<mpsc::UnboundedReceiver<TranscriptEvent>>,
    task: Option<tokio::task::JoinHandle<Result<Option<String>, String>>>,
}

impl LocalSttProvider {
    pub fn new(
        models: LocalModels,
        entries: Vec<DictionaryEntry>,
        public: Arc<PublicTerms>,
    ) -> Self {
        Self {
            models,
            entries,
            public,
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
        let public = self.public.clone();
        let preview_prompt = recognition_prompt(&entries, &public, None);
        self.task = Some(tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(1200));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut confirmed = String::new();
            let mut previous = String::new();
            let mut offset = 0;
            let mut processed = 0;
            let mut activity = super::audio_activity::AudioActivity::default();
            let mut checked = 0;
            loop {
                let mut finalizing = *stopping.borrow();
                if !finalizing {
                    tokio::select! { biased;
                        _ = stopping.changed() => finalizing = true,
                        _ = ticker.tick() => {}
                    }
                }
                let (pcm, boundary, total) = {
                    let buffer = audio.lock().unwrap_or_else(|e| e.into_inner());
                    activity.push(&buffer[checked..], rate);
                    checked = buffer.len();
                    let remaining = &buffer[offset..];
                    let boundary = segment_boundary(remaining, rate as usize);
                    let end = boundary.unwrap_or(remaining.len());
                    (remaining[..end].to_vec(), boundary, buffer.len())
                };
                if !activity.detected() || pcm.is_empty() {
                    if finalizing {
                        return Ok((!confirmed.is_empty()).then_some(confirmed));
                    }
                    continue;
                }
                let context = if finalizing || boundary.is_some() {
                    recognition_prompt(&entries, &public, Some(&previous))
                } else {
                    preview_prompt.clone()
                };
                if boundary.is_none()
                    && processed == total
                    && (!finalizing
                        || !needs_final_recognition(processed, total, &preview_prompt, &context))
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
                let inference =
                    models.transcribe_with_prompt(wav, language.as_deref(), Some(&context));
                let text = if !finalizing && boundary.is_none() {
                    tokio::select! { biased;
                        _ = stopping.changed() => continue,
                        result = inference => result,
                    }
                } else {
                    inference.await
                };
                let text = match text {
                    Ok(text) => text,
                    Err(error) => {
                        let message = if confirmed.is_empty() {
                            error
                        } else {
                            format!("{error}。已确认的部分文字：{confirmed}")
                        };
                        let _ = sender.send(TranscriptEvent::Error {
                            message: message.clone(),
                        });
                        return Err(message);
                    }
                };
                let complete = append_segment(&confirmed, &text);
                if !complete.is_empty() && complete != previous {
                    let _ = sender.send(TranscriptEvent::Partial {
                        text: complete.clone(),
                    });
                }
                previous = complete;
                processed = offset + pcm.len();
                if boundary.is_some() {
                    offset = processed;
                    confirmed = previous.clone();
                } else if finalizing {
                    return Ok((!previous.is_empty()).then_some(previous));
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
                usage_weight: 0,
                id,
                word: format!("term{id}"),
                pronunciation: None,
            })
            .collect();
        assert_eq!(
            recognition_prompt(&entries[..2], &PublicTerms::default(), None),
            "term1, term2"
        );
        let preview = recognition_prompt(&entries, &PublicTerms::default(), None);
        let preview: Vec<_> = preview.split(", ").collect();
        assert_eq!(preview.len(), 40);
        assert_eq!(preview[0], "term41");
        assert!(!preview.contains(&"term1"));
        let mut weighted = entries.clone();
        weighted[0].usage_weight = 20;
        assert!(recognition_prompt(&weighted, &PublicTerms::default(), None).starts_with("term1, "));
        let final_prompt = recognition_prompt(&entries, &PublicTerms::default(), Some("term1"));
        let final_words: Vec<_> = final_prompt.split(", ").collect();
        assert_eq!(final_words.len(), 40);
        assert_eq!(&final_words[..2], &["term1", "term41"]);
    }
    #[test]
    fn changed_final_prompt_requires_recognition_even_without_new_audio() {
        let public = PublicTerms::new(vec![DictionaryEntry {
            usage_weight: 0,
            id: -1,
            word: "Gemma".into(),
            pronunciation: Some("杰玛".into()),
        }]);
        let preview = recognition_prompt(&[], &public, None);
        let final_prompt = recognition_prompt(&[], &public, Some("杰玛"));
        assert!(preview.is_empty());
        assert_eq!(final_prompt, "Gemma");
        assert!(needs_final_recognition(
            32000,
            32000,
            &preview,
            &final_prompt
        ));
        assert!(!needs_final_recognition(32000, 32000, &preview, &preview));
        let personal: Vec<_> = (1..=40)
            .map(|id| DictionaryEntry {
                usage_weight: 0,
                id,
                word: format!("term{id}"),
                pronunciation: None,
            })
            .collect();
        let prompt = recognition_prompt(&personal, &public, Some("term1 杰玛"));
        assert_eq!(prompt.split(", ").count(), 40);
        assert!(prompt.starts_with("term1, "));
        assert!(prompt.ends_with("Gemma"));
    }
}
