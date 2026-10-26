use crate::error::AppError;

use super::{SttConfig, SttProvider, TranscriptEvent};

pub const APPLE_SPEECH_PROVIDER: &str = "apple-speech";

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleSpeechAvailability {
    pub platform_supported: bool,
    pub authorization_status: AppleSpeechAuthorizationStatus,
    pub locale: Option<String>,
    pub recognizer_available: Option<bool>,
    pub ready: bool,
    pub issue_code: Option<String>,
    pub issue_message: Option<String>,
}

impl AppleSpeechAvailability {
    pub fn from_parts(
        platform_supported: bool,
        authorization_status: AppleSpeechAuthorizationStatus,
        locale: Option<String>,
        recognizer_available: Option<bool>,
    ) -> Self {
        let (ready, issue_code, issue_message) = if !platform_supported {
            (
                false,
                Some("unsupported_platform".to_string()),
                Some("Apple Speech is only available on macOS".to_string()),
            )
        } else {
            match authorization_status {
                AppleSpeechAuthorizationStatus::Authorized => match recognizer_available {
                    Some(true) => (true, None, None),
                    Some(false) => (
                        false,
                        Some("speech_language_unavailable".to_string()),
                        Some(
                            "Apple Speech is not currently available for this language".to_string(),
                        ),
                    ),
                    None => (
                        false,
                        Some("speech_recognizer_unavailable".to_string()),
                        Some(
                            "Apple Speech recognizer availability could not be checked".to_string(),
                        ),
                    ),
                },
                AppleSpeechAuthorizationStatus::NotDetermined => (
                    false,
                    Some("speech_permission_not_determined".to_string()),
                    Some("Speech Recognition permission has not been requested".to_string()),
                ),
                AppleSpeechAuthorizationStatus::Denied => (
                    false,
                    Some("speech_permission_denied".to_string()),
                    Some("Speech Recognition permission is denied for Speakmore".to_string()),
                ),
                AppleSpeechAuthorizationStatus::Restricted => (
                    false,
                    Some("speech_permission_restricted".to_string()),
                    Some("Speech Recognition is restricted on this Mac".to_string()),
                ),
                AppleSpeechAuthorizationStatus::Unsupported => (
                    false,
                    Some("unsupported_platform".to_string()),
                    Some("Apple Speech is only available on macOS".to_string()),
                ),
                AppleSpeechAuthorizationStatus::Unknown => (
                    false,
                    Some("speech_permission_unknown".to_string()),
                    Some("Speech Recognition permission status is unknown".to_string()),
                ),
            }
        };

        Self {
            platform_supported,
            authorization_status,
            locale,
            recognizer_available,
            ready,
            issue_code,
            issue_message,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AppleSpeechAuthorizationStatus {
    Unsupported,
    NotDetermined,
    Denied,
    Restricted,
    Authorized,
    Unknown,
}

impl AppleSpeechAuthorizationStatus {
    pub fn from_macos_raw(status: i64) -> Self {
        match status {
            0 => Self::NotDetermined,
            1 => Self::Denied,
            2 => Self::Restricted,
            3 => Self::Authorized,
            _ => Self::Unknown,
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use anyhow::{anyhow, bail, Context, Result};
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use tokio::sync::{mpsc as async_mpsc, oneshot};

    use super::{
        AppError, AppleSpeechAuthorizationStatus, AppleSpeechAvailability, SttConfig, SttProvider,
        TranscriptEvent,
    };

    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {}

    const RECOGNITION_WAIT: Duration = Duration::from_secs(20);
    const AUTHORIZATION_WAIT: Duration = Duration::from_secs(30);
    const AVAILABILITY_WAIT: Duration = Duration::from_secs(3);
    const AVAILABILITY_POLL: Duration = Duration::from_millis(100);

    enum AudioCommand {
        Append(Vec<u8>),
        Finish,
        Cancel,
    }

    struct StreamingSession {
        commands: mpsc::Sender<AudioCommand>,
        events: async_mpsc::UnboundedReceiver<TranscriptEvent>,
        completion: Option<oneshot::Receiver<Result<Option<String>, String>>>,
    }

    impl Drop for StreamingSession {
        fn drop(&mut self) {
            let _ = self.commands.send(AudioCommand::Cancel);
        }
    }

    pub struct AppleSpeechProvider {
        session: Option<StreamingSession>,
    }

    impl Default for AppleSpeechProvider {
        fn default() -> Self {
            Self::new()
        }
    }

    impl AppleSpeechProvider {
        pub fn new() -> Self {
            Self { session: None }
        }
    }

    #[async_trait::async_trait]
    impl SttProvider for AppleSpeechProvider {
        async fn connect(&mut self, config: &SttConfig) -> Result<(), AppError> {
            self.session = None;
            let config = config.clone();
            let (commands, command_rx) = mpsc::channel();
            let (event_tx, events) = async_mpsc::unbounded_channel();
            let (ready_tx, ready_rx) = oneshot::channel();
            let (complete_tx, completion) = oneshot::channel();
            std::thread::Builder::new()
                .name("speakmore-apple-speech".to_string())
                .spawn(move || {
                    let mut ready = Some(ready_tx);
                    // Native objects never leave this thread; callbacks send owned Rust strings.
                    let result = autoreleasepool(|_| {
                        recognize_stream(config, command_rx, &event_tx, &mut ready)
                    })
                    .map_err(|error| format!("{error:#}"));
                    if let Some(ready) = ready {
                        let error = result.as_ref().err().cloned().unwrap_or_else(|| {
                            "Apple Speech stopped before becoming ready".to_string()
                        });
                        let _ = ready.send(Err(error));
                    }
                    let _ = complete_tx.send(result);
                })
                .map_err(|error| {
                    AppError::Config(format!("Apple Speech worker failed: {error}"))
                })?;
            self.session = Some(StreamingSession {
                commands,
                events,
                completion: Some(completion),
            });
            match ready_rx.await {
                Ok(Ok(())) => Ok(()),
                result => {
                    self.session = None;
                    let message = match result {
                        Ok(Err(message)) => message,
                        Err(error) => format!("Apple Speech worker closed: {error}"),
                        Ok(Ok(())) => unreachable!(),
                    };
                    Err(AppError::Config(message))
                }
            }
        }

        async fn send_audio(&mut self, chunk: &[u8]) -> Result<(), AppError> {
            if chunk.is_empty() {
                return Ok(());
            }
            let session = self
                .session
                .as_ref()
                .ok_or_else(|| AppError::Config("Apple Speech is not connected".to_string()))?;
            session
                .commands
                .send(AudioCommand::Append(chunk.to_vec()))
                .map_err(|_| {
                    AppError::Config("Apple Speech recognition session has ended".to_string())
                })
        }

        async fn recv_transcript(&mut self) -> Result<Option<TranscriptEvent>, AppError> {
            match self.session.as_mut() {
                Some(session) => Ok(session.events.recv().await),
                None => Ok(None),
            }
        }

        async fn disconnect(&mut self) -> Result<Option<String>, AppError> {
            let Some(mut session) = self.session.take() else {
                return Ok(None);
            };
            let _ = session.commands.send(AudioCommand::Finish);
            let Some(completion) = session.completion.take() else {
                return Ok(None);
            };
            completion
                .await
                .map_err(|error| AppError::Config(format!("Apple Speech worker closed: {error}")))?
                .map_err(AppError::Config)
        }

        fn name(&self) -> &str {
            "Apple Speech"
        }
    }

    /// A +1 Objective-C object owned entirely by the native worker thread.
    struct NativeObject(*mut AnyObject);

    impl NativeObject {
        fn new(pointer: *mut AnyObject, label: &str) -> Result<Self> {
            if pointer.is_null() {
                bail!("Apple Speech could not create {label}");
            }
            Ok(Self(pointer))
        }
    }

    impl Drop for NativeObject {
        fn drop(&mut self) {
            unsafe {
                let _: () = msg_send![self.0, release];
            }
        }
    }

    struct RecognitionTask(NativeObject);

    impl Drop for RecognitionTask {
        fn drop(&mut self) {
            unsafe {
                let _: () = msg_send![self.0 .0, cancel];
            }
        }
    }

    struct NativeRecognition {
        // Cancel the task before releasing its callback and request.
        _task: RecognitionTask,
        _callback: RcBlock<dyn Fn(*mut AnyObject, *mut AnyObject)>,
        request: NativeObject,
    }

    impl NativeRecognition {
        fn new(
            recognizer: *mut AnyObject,
            generation: u64,
            outcomes: mpsc::Sender<(u64, RecognitionOutcome)>,
        ) -> Result<Self> {
            let request_class = AnyClass::get("SFSpeechAudioBufferRecognitionRequest")
                .ok_or_else(|| anyhow!("SFSpeechAudioBufferRecognitionRequest is unavailable"))?;
            let request = NativeObject::new(
                unsafe {
                    let alloc: *mut AnyObject = msg_send![request_class, alloc];
                    msg_send![alloc, init]
                },
                "audio-buffer request",
            )?;
            unsafe {
                let _: () = msg_send![request.0, setShouldReportPartialResults: Bool::new(true)];
                // Apple's service route remains available when local Chinese resources aren't.
                let _: () = msg_send![request.0, setRequiresOnDeviceRecognition: Bool::new(false)];
            }
            let callback = RcBlock::new(move |result: *mut AnyObject, error: *mut AnyObject| {
                let _ = outcomes.send((generation, build_outcome(result, error)));
            });
            let task_pointer: *mut AnyObject = unsafe {
                msg_send![recognizer,
                    recognitionTaskWithRequest: request.0,
                    resultHandler: &*callback
                ]
            };
            let task_pointer = if task_pointer.is_null() {
                task_pointer
            } else {
                unsafe { msg_send![task_pointer, retain] }
            };
            Ok(Self {
                _task: RecognitionTask(NativeObject::new(task_pointer, "recognition task")?),
                _callback: callback,
                request,
            })
        }
    }

    #[derive(Default)]
    struct TranscriptAccumulator {
        completed: String,
        current: String,
    }

    impl TranscriptAccumulator {
        fn update(&mut self, text: String) -> String {
            self.current = text;
            self.text()
        }

        fn finish_segment(&mut self, text: String) -> String {
            self.current = text;
            self.completed = self.text();
            self.current.clear();
            self.completed.clone()
        }

        fn text(&self) -> String {
            let previous = self.completed.trim();
            let current = self.current.trim();
            if previous.is_empty() {
                return current.to_string();
            }
            if current.is_empty() {
                return previous.to_string();
            }
            let separator = if previous.ends_with(|c: char| c.is_ascii())
                && current.starts_with(|c: char| c.is_ascii())
            {
                " "
            } else {
                ""
            };
            format!("{previous}{separator}{current}")
        }
    }

    fn recognize_stream(
        config: SttConfig,
        commands: mpsc::Receiver<AudioCommand>,
        events: &async_mpsc::UnboundedSender<TranscriptEvent>,
        ready: &mut Option<oneshot::Sender<Result<(), String>>>,
    ) -> Result<Option<String>> {
        ensure_authorized()?;
        let locale = apple_locale_for_language(config.language.as_deref());
        let recognizer = NativeObject::new(create_recognizer(locale.as_deref())?, "recognizer")?;
        wait_until_available(recognizer.0)?;
        let supports_on_device: Bool =
            unsafe { msg_send![recognizer.0, supportsOnDeviceRecognition] };
        tracing::info!(
            locale = locale.as_deref().unwrap_or("system"),
            supports_on_device = supports_on_device.as_bool(),
            requires_on_device = false,
            "Apple Speech streaming session started"
        );
        let format = create_audio_format(config.sample_rate)?;
        let (outcome_tx, outcomes) = mpsc::channel();
        let mut generation = 0;
        let mut recognition = Some(NativeRecognition::new(
            recognizer.0,
            generation,
            outcome_tx.clone(),
        )?);
        if let Some(ready) = ready.take() {
            let _ = ready.send(Ok(()));
        }

        let mut transcript = TranscriptAccumulator::default();
        let mut finishing_since = None;
        loop {
            while let Ok((outcome_generation, outcome)) = outcomes.try_recv() {
                // Cancelling an already-completed task may enqueue one last callback.
                if outcome_generation != generation || recognition.is_none() {
                    continue;
                }
                match outcome {
                    RecognitionOutcome::Partial(text) => {
                        let _ = events.send(TranscriptEvent::Partial {
                            text: transcript.update(text),
                        });
                    }
                    RecognitionOutcome::Final(text) => {
                        let _ = events.send(TranscriptEvent::Partial {
                            text: transcript.finish_segment(text),
                        });
                        recognition = None;
                    }
                    RecognitionOutcome::Failed(message) => {
                        let _ = events.send(TranscriptEvent::Error {
                            message: message.clone(),
                        });
                        bail!("Apple Speech failed: {message}");
                    }
                    RecognitionOutcome::Pending => {}
                }
            }
            if let Some(since) = finishing_since {
                if recognition.is_none() {
                    let text = transcript.text();
                    return Ok((!text.is_empty()).then_some(text));
                }
                if Instant::now().duration_since(since) >= RECOGNITION_WAIT {
                    bail!("Apple Speech timed out waiting for the final recognition result");
                }
            }
            match commands.recv_timeout(Duration::from_millis(20)) {
                Ok(AudioCommand::Append(pcm)) => {
                    if finishing_since.is_some() {
                        bail!("Apple Speech received audio after endAudio");
                    }
                    if recognition.is_none() {
                        generation += 1;
                        recognition = Some(NativeRecognition::new(
                            recognizer.0,
                            generation,
                            outcome_tx.clone(),
                        )?);
                    }
                    let request = recognition.as_ref().unwrap().request.0;
                    autoreleasepool(|_| append_pcm(request, format.0, &pcm))?;
                }
                Ok(AudioCommand::Finish) => {
                    if let Some(recognition) = &recognition {
                        unsafe {
                            let _: () = msg_send![recognition.request.0, endAudio];
                        }
                    }
                    finishing_since = Some(Instant::now());
                }
                Ok(AudioCommand::Cancel) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Ok(None)
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }

    fn create_audio_format(sample_rate: u32) -> Result<NativeObject> {
        let cls =
            AnyClass::get("AVAudioFormat").ok_or_else(|| anyhow!("AVAudioFormat unavailable"))?;
        NativeObject::new(
            unsafe {
                let alloc: *mut AnyObject = msg_send![cls, alloc];
                // AVAudioPCMFormatFloat32 = 1, non-interleaved mono.
                msg_send![alloc,
                    initWithCommonFormat: 1usize,
                    sampleRate: sample_rate as f64,
                    channels: 1u32,
                    interleaved: Bool::new(false)
                ]
            },
            "mono PCM format",
        )
    }

    fn pcm_samples(pcm: &[u8]) -> Vec<f32> {
        pcm.chunks_exact(2)
            .map(|bytes| i16::from_le_bytes([bytes[0], bytes[1]]) as f32 / 32768.0)
            .collect()
    }

    fn append_pcm(request: *mut AnyObject, format: *mut AnyObject, pcm: &[u8]) -> Result<()> {
        let samples = pcm_samples(pcm);
        if samples.is_empty() {
            return Ok(());
        }
        let cls = AnyClass::get("AVAudioPCMBuffer")
            .ok_or_else(|| anyhow!("AVAudioPCMBuffer unavailable"))?;
        let buffer = NativeObject::new(
            unsafe {
                let alloc: *mut AnyObject = msg_send![cls, alloc];
                msg_send![alloc, initWithPCMFormat: format, frameCapacity: samples.len() as u32]
            },
            "PCM buffer",
        )?;
        unsafe {
            let _: () = msg_send![buffer.0, setFrameLength: samples.len() as u32];
            let channels: *mut *mut f32 = msg_send![buffer.0, floatChannelData];
            if channels.is_null() || (*channels).is_null() {
                bail!("Apple Speech PCM buffer has no channel data");
            }
            std::ptr::copy_nonoverlapping(samples.as_ptr(), *channels, samples.len());
            let _: () = msg_send![request, appendAudioPCMBuffer: buffer.0];
        }
        Ok(())
    }

    pub fn is_available_on_current_platform() -> bool {
        true
    }

    pub fn apple_speech_availability(language: Option<&str>) -> AppleSpeechAvailability {
        let locale = apple_locale_for_language(language);
        let authorization_status =
            current_authorization_status().unwrap_or(AppleSpeechAuthorizationStatus::Unknown);
        let recognizer_available =
            if authorization_status == AppleSpeechAuthorizationStatus::Authorized {
                autoreleasepool(|_| recognizer_available(locale.as_deref())).ok()
            } else {
                None
            };
        AppleSpeechAvailability::from_parts(
            true,
            authorization_status,
            locale,
            recognizer_available,
        )
    }

    pub fn request_apple_speech_authorization() -> Result<AppleSpeechAuthorizationStatus, AppError>
    {
        request_authorization_blocking().map_err(|error| AppError::Config(error.to_string()))
    }

    fn current_authorization_status() -> Result<AppleSpeechAuthorizationStatus> {
        let cls = speech_recognizer_class()?;
        let status: i64 = unsafe { msg_send![cls, authorizationStatus] };
        Ok(AppleSpeechAuthorizationStatus::from_macos_raw(status))
    }

    fn request_authorization_blocking() -> Result<AppleSpeechAuthorizationStatus> {
        let cls = speech_recognizer_class()?;
        let status = current_authorization_status()?;
        match status {
            AppleSpeechAuthorizationStatus::Authorized => return Ok(status),
            AppleSpeechAuthorizationStatus::Denied => {
                bail!("Speech Recognition permission is denied for Speakmore")
            }
            AppleSpeechAuthorizationStatus::Restricted => {
                bail!("Speech Recognition is restricted on this Mac")
            }
            AppleSpeechAuthorizationStatus::NotDetermined => {}
            AppleSpeechAuthorizationStatus::Unknown => {
                bail!("Unknown Speech Recognition authorization status")
            }
            AppleSpeechAuthorizationStatus::Unsupported => {
                bail!("Apple Speech is only available on macOS")
            }
        }
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |granted_status: i64| {
            let _ = tx.send(AppleSpeechAuthorizationStatus::from_macos_raw(
                granted_status,
            ));
        });
        let _: () = unsafe { msg_send![cls, requestAuthorization: &*block] };
        match rx.recv_timeout(AUTHORIZATION_WAIT) {
            Ok(AppleSpeechAuthorizationStatus::Authorized) => {
                Ok(AppleSpeechAuthorizationStatus::Authorized)
            }
            Ok(other) => bail!("Speech Recognition was not authorized, status: {other:?}"),
            Err(error) => bail!("Timed out waiting for Speech Recognition authorization: {error}"),
        }
    }

    fn ensure_authorized() -> Result<()> {
        request_authorization_blocking().map(|_| ())
    }

    fn wait_until_available(recognizer: *mut AnyObject) -> Result<()> {
        let deadline = Instant::now() + AVAILABILITY_WAIT;
        loop {
            let available: Bool = unsafe { msg_send![recognizer, isAvailable] };
            if available.as_bool() {
                return Ok(());
            }
            if Instant::now() >= deadline {
                bail!("Apple Speech is not currently available for this language");
            }
            std::thread::sleep(AVAILABILITY_POLL);
        }
    }

    fn recognizer_available(locale: Option<&str>) -> Result<bool> {
        let recognizer = NativeObject::new(create_recognizer(locale)?, "recognizer")?;
        let available: Bool = unsafe { msg_send![recognizer.0, isAvailable] };
        Ok(available.as_bool())
    }

    enum RecognitionOutcome {
        Pending,
        Partial(String),
        Final(String),
        Failed(String),
    }

    fn build_outcome(result: *mut AnyObject, error: *mut AnyObject) -> RecognitionOutcome {
        let mut partial = None;
        if !result.is_null() {
            let transcription: *mut AnyObject = unsafe { msg_send![result, bestTranscription] };
            let formatted: *mut AnyObject = if transcription.is_null() {
                std::ptr::null_mut()
            } else {
                unsafe { msg_send![transcription, formattedString] }
            };
            let text = ns_string_to_rust(formatted);
            let is_final: Bool = unsafe { msg_send![result, isFinal] };
            if is_final.as_bool() {
                return RecognitionOutcome::Final(text);
            }
            if !text.is_empty() {
                partial = Some(text);
            }
        }
        if !error.is_null() {
            RecognitionOutcome::Failed(ns_error_description(error))
        } else if let Some(text) = partial {
            RecognitionOutcome::Partial(text)
        } else {
            RecognitionOutcome::Pending
        }
    }

    fn speech_recognizer_class() -> Result<&'static AnyClass> {
        AnyClass::get("SFSpeechRecognizer")
            .ok_or_else(|| anyhow!("SFSpeechRecognizer requires macOS Speech.framework"))
    }

    fn create_recognizer(locale: Option<&str>) -> Result<*mut AnyObject> {
        let cls = speech_recognizer_class()?;
        let recognizer: *mut AnyObject = match locale.and_then(ns_locale) {
            Some(ns_locale) => unsafe {
                let alloc: *mut AnyObject = msg_send![cls, alloc];
                msg_send![alloc, initWithLocale: ns_locale]
            },
            None => unsafe {
                let alloc: *mut AnyObject = msg_send![cls, alloc];
                msg_send![alloc, init]
            },
        };
        if recognizer.is_null() {
            bail!("Apple Speech recognizer could not be created for this language");
        }
        Ok(recognizer)
    }

    fn ns_locale(identifier: &str) -> Option<*mut AnyObject> {
        let ns_id = ns_string_from_str(identifier).ok()?;
        let cls = AnyClass::get("NSLocale")?;
        let locale: *mut AnyObject = unsafe { msg_send![cls, localeWithLocaleIdentifier: ns_id] };
        (!locale.is_null()).then_some(locale)
    }

    pub fn apple_locale_for_language(language: Option<&str>) -> Option<String> {
        let locale = match language.unwrap_or_default().trim() {
            "" | "multi" | "auto" | "zh" | "zh-CN" | "cmn-Hans-CN" => "zh-CN",
            "zh-TW" | "cmn-Hant-TW" => "zh-TW",
            "en" | "en-US" => "en-US",
            "ja" | "ja-JP" => "ja-JP",
            "ko" | "ko-KR" => "ko-KR",
            "fr" | "fr-FR" => "fr-FR",
            "de" | "de-DE" => "de-DE",
            "es" | "es-ES" => "es-ES",
            "it" | "it-IT" => "it-IT",
            "pt" | "pt-BR" => "pt-BR",
            "ru" | "ru-RU" => "ru-RU",
            "ar" | "ar-SA" => "ar-SA",
            "vi" | "vi-VN" => "vi-VN",
            "th" | "th-TH" => "th-TH",
            "hi" | "hi-IN" => "hi-IN",
            _ => return None,
        };
        Some(locale.to_string())
    }

    fn ns_string_from_str(value: &str) -> Result<*mut AnyObject> {
        let c = std::ffi::CString::new(value).context("string contains NUL")?;
        let cls =
            AnyClass::get("NSString").ok_or_else(|| anyhow!("NSString class is unavailable"))?;
        let ns: *mut AnyObject = unsafe { msg_send![cls, stringWithUTF8String: c.as_ptr()] };
        if ns.is_null() {
            bail!("could not create NSString");
        }
        Ok(ns)
    }

    fn ns_string_to_rust(ns: *mut AnyObject) -> String {
        if ns.is_null() {
            return String::new();
        }
        let pointer: *const std::os::raw::c_char = unsafe { msg_send![ns, UTF8String] };
        if pointer.is_null() {
            return String::new();
        }
        unsafe { std::ffi::CStr::from_ptr(pointer) }
            .to_string_lossy()
            .into_owned()
    }

    fn ns_error_description(error: *mut AnyObject) -> String {
        let description: *mut AnyObject = unsafe { msg_send![error, localizedDescription] };
        let domain: *mut AnyObject = unsafe { msg_send![error, domain] };
        let code: isize = unsafe { msg_send![error, code] };
        format!(
            "{} (domain={}, code={code})",
            ns_string_to_rust(description),
            ns_string_to_rust(domain)
        )
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[tokio::test]
        async fn disconnect_without_a_session_does_not_request_authorization() {
            assert_eq!(AppleSpeechProvider::new().disconnect().await.unwrap(), None);
        }

        #[test]
        fn maps_chinese_first_default_and_explicit_english_locale() {
            for language in [None, Some(""), Some("multi"), Some("auto"), Some("zh")] {
                assert_eq!(
                    apple_locale_for_language(language).as_deref(),
                    Some("zh-CN")
                );
            }
            assert_eq!(
                apple_locale_for_language(Some("en")).as_deref(),
                Some("en-US")
            );
        }

        #[test]
        fn converts_pipeline_signed_little_endian_pcm_to_float_samples() {
            let bytes = [i16::MIN, 0, i16::MAX]
                .into_iter()
                .flat_map(i16::to_le_bytes)
                .collect::<Vec<_>>();
            assert_eq!(pcm_samples(&bytes), vec![-1.0, 0.0, 32767.0 / 32768.0]);
        }

        #[test]
        fn early_final_keeps_previous_sentences_while_next_result_is_revised() {
            let mut transcript = TranscriptAccumulator::default();
            assert_eq!(transcript.update("你好，我是".to_string()), "你好，我是");
            assert_eq!(
                transcript.finish_segment("你好，我是某某某。".to_string()),
                "你好，我是某某某。"
            );
            assert_eq!(
                transcript.update("接下来我需要".to_string()),
                "你好，我是某某某。接下来我需要"
            );
            assert_eq!(
                transcript.update("接下来我需要你完成一些任务，可以吗？".to_string()),
                "你好，我是某某某。接下来我需要你完成一些任务，可以吗？"
            );
            transcript.finish_segment("接下来我需要你完成一些任务，可以吗？".to_string());
            assert_eq!(
                transcript.text(),
                "你好，我是某某某。接下来我需要你完成一些任务，可以吗？"
            );
        }

        #[test]
        fn english_task_rollover_separates_sentences_without_duplicating_partials() {
            let mut transcript = TranscriptAccumulator::default();
            transcript.update("Hello".to_string());
            transcript.finish_segment("Hello, I am John.".to_string());
            transcript.update("Please".to_string());
            assert_eq!(
                transcript.finish_segment("Please finish these tasks.".to_string()),
                "Hello, I am John. Please finish these tasks."
            );
        }

        #[test]
        fn native_pcm_format_and_buffer_support_pipeline_audio() {
            autoreleasepool(|_| {
                let format = create_audio_format(16_000).unwrap();
                let cls = AnyClass::get("SFSpeechAudioBufferRecognitionRequest").unwrap();
                let pointer: *mut AnyObject = unsafe {
                    let alloc: *mut AnyObject = msg_send![cls, alloc];
                    msg_send![alloc, init]
                };
                let request = NativeObject::new(pointer, "test request").unwrap();
                append_pcm(request.0, format.0, &[0; 640]).unwrap();
                unsafe {
                    let _: () = msg_send![request.0, endAudio];
                }
            });
        }

        #[test]
        fn recognition_error_keeps_native_domain_and_code() {
            autoreleasepool(|_| {
                let class = AnyClass::get("NSError").unwrap();
                let domain = ns_string_from_str("kAFAssistantErrorDomain").unwrap();
                let error: *mut AnyObject = unsafe {
                    msg_send![class, errorWithDomain: domain, code: 1101isize, userInfo: std::ptr::null_mut::<AnyObject>()]
                };
                let description = ns_error_description(error);
                assert!(description.contains("domain=kAFAssistantErrorDomain"));
                assert!(description.contains("code=1101"));
            });
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::{
        AppError, AppleSpeechAuthorizationStatus, AppleSpeechAvailability, SttConfig, SttProvider,
        TranscriptEvent,
    };

    pub struct AppleSpeechProvider;

    impl Default for AppleSpeechProvider {
        fn default() -> Self {
            Self::new()
        }
    }

    impl AppleSpeechProvider {
        pub fn new() -> Self {
            Self
        }
    }

    #[async_trait::async_trait]
    impl SttProvider for AppleSpeechProvider {
        async fn connect(&mut self, _config: &SttConfig) -> Result<(), AppError> {
            Err(AppError::Config(
                "Apple Speech is only available on macOS".to_string(),
            ))
        }

        async fn send_audio(&mut self, _chunk: &[u8]) -> Result<(), AppError> {
            Ok(())
        }

        async fn recv_transcript(&mut self) -> Result<Option<TranscriptEvent>, AppError> {
            Ok(None)
        }

        async fn disconnect(&mut self) -> Result<Option<String>, AppError> {
            Ok(None)
        }

        fn name(&self) -> &str {
            "Apple Speech"
        }
    }

    pub fn is_available_on_current_platform() -> bool {
        false
    }

    pub fn apple_speech_availability(_language: Option<&str>) -> AppleSpeechAvailability {
        AppleSpeechAvailability::from_parts(
            false,
            AppleSpeechAuthorizationStatus::Unsupported,
            None,
            None,
        )
    }

    pub fn request_apple_speech_authorization() -> Result<AppleSpeechAuthorizationStatus, AppError>
    {
        Ok(AppleSpeechAuthorizationStatus::Unsupported)
    }
}

pub use platform::{
    apple_speech_availability, is_available_on_current_platform,
    request_apple_speech_authorization, AppleSpeechProvider,
};

/// Developer-only native diagnostic. Called from the app process so it uses the app's
/// Speech permission, rather than the separate identity of a Cargo test executable.
#[cfg(debug_assertions)]
pub async fn probe_pcm_file(
    path: String,
    language: Option<String>,
) -> Result<serde_json::Value, AppError> {
    let pcm = std::fs::read(&path)
        .map_err(|error| AppError::Config(format!("Read probe PCM {path}: {error}")))?;
    if pcm.is_empty() {
        return Err(AppError::Config("Probe PCM file is empty".to_string()));
    }
    let mut provider = AppleSpeechProvider::new();
    let config = SttConfig {
        language: language.clone(),
        sample_rate: 16_000,
        ..Default::default()
    };
    provider.connect(&config).await?;
    let started = std::time::Instant::now();
    let mut next_chunk = tokio::time::Instant::now();
    let mut offset = 0;
    let mut partials = Vec::new();
    while offset < pcm.len() {
        tokio::select! {
            _ = tokio::time::sleep_until(next_chunk) => {
                let end = (offset + 3200).min(pcm.len()); // 100 ms, 16 kHz, mono PCM16
                provider.send_audio(&pcm[offset..end]).await?;
                offset = end;
                next_chunk += std::time::Duration::from_millis(100);
            }
            event = provider.recv_transcript() => {
                match event? {
                    Some(TranscriptEvent::Partial { text }) => {
                        let item = serde_json::json!({ "elapsed_ms": started.elapsed().as_millis(), "text": text });
                        tracing::info!(event = %item, "Apple Speech probe partial");
                        partials.push(item);
                    }
                    Some(TranscriptEvent::Error { message }) => return Err(AppError::Config(message)),
                    None => return Err(AppError::Config("Probe recognition session closed before end of audio".to_string())),
                    _ => {}
                }
            }
        }
    }
    let end_audio_ms = started.elapsed().as_millis();
    let final_text = provider.disconnect().await?;
    let report = serde_json::json!({
        "language": language,
        "sample_rate": 16000,
        "audio_bytes": pcm.len(),
        "partial_count_before_end": partials.len(),
        "partials": partials,
        "end_audio_ms": end_audio_ms,
        "finished_ms": started.elapsed().as_millis(),
        "final_text": final_text,
    });
    tracing::info!(report = %report, "Apple Speech PCM probe completed");
    Ok(report)
}

#[cfg(test)]
mod availability_tests {
    use super::*;

    #[test]
    fn apple_speech_authorization_status_maps_macos_raw_values() {
        assert_eq!(
            AppleSpeechAuthorizationStatus::from_macos_raw(0),
            AppleSpeechAuthorizationStatus::NotDetermined
        );
        assert_eq!(
            AppleSpeechAuthorizationStatus::from_macos_raw(1),
            AppleSpeechAuthorizationStatus::Denied
        );
        assert_eq!(
            AppleSpeechAuthorizationStatus::from_macos_raw(2),
            AppleSpeechAuthorizationStatus::Restricted
        );
        assert_eq!(
            AppleSpeechAuthorizationStatus::from_macos_raw(3),
            AppleSpeechAuthorizationStatus::Authorized
        );
        assert_eq!(
            AppleSpeechAuthorizationStatus::from_macos_raw(99),
            AppleSpeechAuthorizationStatus::Unknown
        );
    }

    #[test]
    fn apple_speech_availability_requires_authorized_and_available_recognizer() {
        let denied = AppleSpeechAvailability::from_parts(
            true,
            AppleSpeechAuthorizationStatus::Denied,
            Some("en-US".to_string()),
            None,
        );
        assert!(!denied.ready);
        assert_eq!(
            denied.issue_code.as_deref(),
            Some("speech_permission_denied")
        );

        let unavailable_language = AppleSpeechAvailability::from_parts(
            true,
            AppleSpeechAuthorizationStatus::Authorized,
            Some("zz-ZZ".to_string()),
            Some(false),
        );
        assert!(!unavailable_language.ready);
        assert_eq!(
            unavailable_language.issue_code.as_deref(),
            Some("speech_language_unavailable")
        );

        let ready = AppleSpeechAvailability::from_parts(
            true,
            AppleSpeechAuthorizationStatus::Authorized,
            Some("en-US".to_string()),
            Some(true),
        );
        assert!(ready.ready);
        assert_eq!(ready.issue_code, None);
    }
}
