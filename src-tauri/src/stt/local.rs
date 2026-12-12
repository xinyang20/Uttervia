use super::{audio_activity::segment_has_activity, SttConfig, SttProvider, TranscriptEvent};
use crate::{
    error::AppError,
    local_models::LocalModels,
    storage::DictionaryEntry,
    term_match::{PublicTerms, PROMPT_WORD_LIMIT},
};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, watch};

fn recognition_prompt(
    entries: &[DictionaryEntry],
    public: &PublicTerms,
    preview: Option<&str>,
) -> String {
    let Some(text) = preview.filter(|text| !text.trim().is_empty()) else {
        return String::new();
    };
    let public_words = crate::term_match::relevant_public_words(text, public, 10);
    let personal_words =
        crate::term_match::relevant_words(text, entries, PROMPT_WORD_LIMIT - public_words.len());
    let mut seen = std::collections::HashSet::new();
    personal_words
        .into_iter()
        .chain(public_words)
        .filter(|word| seen.insert(word.clone()))
        .collect::<Vec<_>>()
        .join(", ")
}

fn echoes_prompt(text: &str, prompt: &str) -> bool {
    if prompt.is_empty() {
        return false;
    }
    // Qwen can return its entire prompt followed by "(language: zh)", even
    // changing the list separators to Chinese commas. Retry the same audio
    // without context instead of deleting words the speaker may really have said.
    let normalized = |s: &str| {
        s.chars()
            .filter(|c| !c.is_whitespace())
            .map(|c| match c {
                '，' | '、' => ',',
                '（' => '(',
                '：' => ':',
                _ => c,
            })
            .flat_map(char::to_lowercase)
            .collect::<String>()
    };
    let output = normalized(text);
    output.contains("(language:") || (prompt.contains(", ") && output.contains(&normalized(prompt)))
}

async fn recognize_segment(
    models: &LocalModels,
    pcm: &[u8],
    rate: u32,
    language: Option<&str>,
    prompt: &str,
) -> Result<String, String> {
    // Activity from earlier segments must not open the gate for a silent tail.
    if !segment_has_activity(pcm, rate) {
        return Ok(String::new());
    }
    let wav = || super::whisper_compat::WhisperCompatProvider::build_wav(pcm, rate);
    if !prompt.is_empty() {
        let text = models
            .transcribe_with_prompt(wav(), language, Some(prompt))
            .await?;
        if !echoes_prompt(&text, prompt) {
            return Ok(text);
        }
    }
    models.transcribe(wav(), language).await
}

fn preview_due(pcm: &[u8], processed: usize, rate: u32) -> bool {
    // Re-decoding the same speech plus a longer pause can alternate between
    // spellings. Leave the last preview in place until more audio is audible.
    pcm.len() >= rate as usize * 2
        && (processed == 0 || segment_has_activity(&pcm[processed..], rate))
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

#[derive(Default)]
struct Transcript {
    confirmed: String,
    preview: String,
    displayed: String,
}

impl Transcript {
    fn finish_segment(&mut self, text: &str) {
        self.confirmed = append_segment(&self.confirmed, text);
        self.preview.clear();
        // The previous preview may extend past the cut. Keep it visible until
        // the remaining audio has been decoded, without committing its tail.
    }

    fn update_preview(&mut self, text: String) -> Option<String> {
        self.preview = text;
        let complete = append_segment(&self.confirmed, &self.preview);
        // The model often changes punctuation at the cut. A temporary prefix
        // is still a rollback even if those punctuation marks have changed.
        let content = |c: &char| {
            !c.is_whitespace() && !matches!(c, '。' | '，' | '！' | '？' | '.' | ',' | '!' | '?')
        };
        let mut visible = self.displayed.chars().filter(content);
        if self.preview.is_empty()
            || complete
                .chars()
                .filter(content)
                .all(|c| visible.next() == Some(c))
        {
            return None;
        }
        self.displayed.clone_from(&complete);
        Some(complete)
    }

    fn result(self) -> Option<String> {
        let text = append_segment(&self.confirmed, &self.preview);
        (!text.is_empty()).then_some(text)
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
        self.task = Some(tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(1200));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut transcript = Transcript::default();
            let mut offset = 0;
            let mut processed = 0;
            loop {
                let mut finalizing = *stopping.borrow();
                if !finalizing {
                    tokio::select! { biased;
                        _ = stopping.changed() => finalizing = true,
                        _ = ticker.tick() => {}
                    }
                }
                let (pcm, boundary) = {
                    let buffer = audio.lock().unwrap_or_else(|e| e.into_inner());
                    let remaining = &buffer[offset..];
                    let boundary = segment_boundary(remaining, rate as usize);
                    let end = boundary.unwrap_or(remaining.len());
                    (remaining[..end].to_vec(), boundary)
                };
                let closing = finalizing || boundary.is_some();
                if !closing && !preview_due(&pcm, processed - offset, rate) {
                    continue;
                }
                let end = offset + pcm.len();
                // Never seed previews with dictionary entries, or a cut with
                // words from a preview that included audio beyond that cut.
                let evidence = (closing && processed <= end).then_some(transcript.preview.as_str());
                let context = recognition_prompt(&entries, &public, evidence);
                if boundary.is_none() && processed == end && context.is_empty() {
                    if finalizing {
                        return Ok(transcript.result());
                    }
                    continue;
                }
                let inference =
                    recognize_segment(&models, &pcm, rate, language.as_deref(), &context);
                let text = if !closing {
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
                        let message = if transcript.confirmed.is_empty() {
                            error
                        } else {
                            format!("{error}。已确认的部分文字：{}", transcript.confirmed)
                        };
                        let _ = sender.send(TranscriptEvent::Error {
                            message: message.clone(),
                        });
                        return Err(message);
                    }
                };
                processed = end;
                if boundary.is_some() {
                    offset = end;
                    transcript.finish_segment(&text);
                    ticker.reset_immediately();
                } else if finalizing {
                    transcript.finish_segment(&text);
                    return Ok(transcript.result());
                } else if let Some(text) = transcript.update_preview(text) {
                    let _ = sender.send(TranscriptEvent::Partial { text });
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
    fn prompts_require_evidence_for_small_and_large_dictionaries() {
        let entries: Vec<_> = (1..=41)
            .map(|id| DictionaryEntry {
                usage_weight: 0,
                id,
                word: format!("term{id}"),
                pronunciation: None,
            })
            .collect();
        for dict in [&entries[..2], &entries[..]] {
            let public = PublicTerms::default();
            assert!(recognition_prompt(dict, &public, None).is_empty());
            assert!(recognition_prompt(dict, &public, Some("今天有空吗")).is_empty());
            assert_eq!(recognition_prompt(dict, &public, Some("term1")), "term1");
        }
    }
    #[test]
    fn final_prompt_only_combines_matching_personal_and_public_words() {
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
        let personal: Vec<_> = (1..=40)
            .map(|id| DictionaryEntry {
                usage_weight: 0,
                id,
                word: format!("term{id}"),
                pronunciation: None,
            })
            .collect();
        let prompt = recognition_prompt(&personal, &public, Some("term1 杰玛"));
        assert_eq!(prompt, "term1, Gemma");
        let all = personal
            .iter()
            .map(|entry| entry.word.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let prompt = recognition_prompt(&personal, &public, Some(&format!("{all} 杰玛")));
        assert_eq!(prompt.split(", ").count(), PROMPT_WORD_LIMIT);
        assert!(prompt.ends_with("Gemma"));
    }

    #[test]
    fn detects_prompt_leakage_but_keeps_an_ordinary_spoken_term() {
        assert!(echoes_prompt(
            "向量检索，Gemma (language: zh)",
            "向量检索, Gemma"
        ));
        assert!(echoes_prompt("前一句。向量检索、Gemma", "向量检索, Gemma"));
        assert!(echoes_prompt("Gemma (language: zh)", "Gemma"));
        assert!(!echoes_prompt("我们试试 Gemma", "Gemma"));
        assert!(!echoes_prompt("调用 OpenAI API", "OpenAI, API"));
        assert!(!echoes_prompt("Gemma", ""));
    }

    #[test]
    fn silent_segments_do_not_inherit_activity_from_earlier_speech() {
        let mut pcm: Vec<u8> = (0..16000)
            .flat_map(|i| {
                let level = if i < 8000 { 500i16 } else { 160i16 };
                (if i % 2 == 0 { level } else { -level }).to_le_bytes()
            })
            .collect();
        pcm.resize(14 * 32000, 0);
        let cut = segment_boundary(&pcm, 16000).unwrap();
        assert!(segment_has_activity(&pcm[..cut], 16000));
        assert!(!segment_has_activity(&pcm[cut..], 16000));
    }

    #[test]
    fn pause_does_not_rewrite_the_last_phrase_and_speech_resumes_previews() {
        let mut pcm = vec![0u8; 2 * 32000];
        let processed = 32000;
        assert!(!preview_due(&pcm, processed, 16000));
        pcm.extend(
            (0..1920).flat_map(|i| (if i % 2 == 0 { 200i16 } else { -200i16 }).to_le_bytes()),
        );
        assert!(preview_due(&pcm, processed, 16000));
    }

    #[test]
    fn segment_rollover_keeps_the_visible_tail_until_its_replacement_is_ready() {
        let mut transcript = Transcript::default();
        let preview = "检查预算。你好，我是小李。";
        assert_eq!(
            transcript.update_preview(preview.into()).as_deref(),
            Some(preview)
        );
        transcript.finish_segment("检查预算。");
        assert!(transcript.preview.is_empty());
        assert_eq!(transcript.displayed, preview);
        assert_eq!(transcript.update_preview(String::new()), None);
        assert_eq!(transcript.update_preview("你好。".into()), None);
        assert_eq!(transcript.update_preview("你好我是。".into()), None);
        assert_eq!(transcript.displayed, preview);
        let next = "检查预算。你好，我是小李。接下来";
        assert_eq!(
            transcript
                .update_preview("你好，我是小李。接下来".into())
                .as_deref(),
            Some(next)
        );
        assert_eq!(transcript.result().as_deref(), Some(next));
    }

    #[test]
    fn shorter_corrections_and_final_results_are_not_frozen_by_the_preview() {
        let mut transcript = Transcript::default();
        transcript.update_preview("please review this draft".into());
        assert_eq!(transcript.update_preview("please review.".into()), None);
        assert_eq!(
            transcript.update_preview("please revise".into()).as_deref(),
            Some("please revise")
        );
        transcript.finish_segment("please");
        assert_eq!(transcript.result().as_deref(), Some("please"));
    }

    #[test]
    fn spelling_updates_keep_symbols_in_technical_names() {
        let mut transcript = Transcript::default();
        transcript.update_preview("用 C。".into());
        assert_eq!(
            transcript.update_preview("用 C++。".into()).as_deref(),
            Some("用 C++。")
        );
        assert_eq!(
            transcript.update_preview("用 C#。".into()).as_deref(),
            Some("用 C#。")
        );
    }
}
