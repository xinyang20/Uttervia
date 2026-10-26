//! Text chat and file transcription compatible with common OpenAI clients.
use crate::local_models::LocalModels;
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::convert::Infallible;
use std::time::Duration;

pub fn router(models: LocalModels) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/v1/models", get(list_models))
        .route("/v1/audio/transcriptions", post(transcribe))
        .route("/v1/chat/completions", post(chat))
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .with_state(models)
}

fn failure(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error":{"message":message.into(),"type":"invalid_request_error","code":status.as_u16()}}))).into_response()
}

fn authorize(headers: &HeaderMap, models: &LocalModels) -> Result<(), Response> {
    let key = models.config().api_key;
    if key.is_empty()
        || headers.get("authorization").and_then(|v| v.to_str().ok())
            != Some(format!("Bearer {key}").as_str())
    {
        return Err(failure(
            StatusCode::UNAUTHORIZED,
            "需要本机 API 的 Bearer 密钥",
        ));
    }
    Ok(())
}

async fn health() -> Json<Value> {
    Json(json!({"status":"ok","service":"speakmore","version":"0.0.1"}))
}

fn asr_id(models: &LocalModels) -> String {
    let config = models.config();
    if config.asr_engine == "fun-asr-nano" {
        "fun-asr-nano".into()
    } else if config.asr_model_path.contains("0.6B") || config.asr_model_path.contains("0.6b") {
        "qwen3-asr-0.6b".into()
    } else {
        "qwen3-asr-1.7b".into()
    }
}

async fn list_models(State(models): State<LocalModels>, headers: HeaderMap) -> Response {
    if let Err(response) = authorize(&headers, &models) {
        return response;
    }
    let config = models.config();
    let mut data = Vec::new();
    if !config.asr_model_path.is_empty() {
        data.push(json!({"id":asr_id(&models),"object":"model","created":0,"owned_by":"local","task":"transcription"}));
    }
    if !config.polish_model_dir.is_empty() {
        data.push(json!({"id":"gemma4-e2b","object":"model","created":0,"owned_by":"local","task":"chat"}));
    }
    Json(json!({"object":"list","data":data})).into_response()
}

async fn transcribe(
    State(models): State<LocalModels>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Response {
    if let Err(response) = authorize(&headers, &models) {
        return response;
    }
    let mut audio = None;
    let mut language = None;
    let mut model = None;
    let mut format = "json".to_string();
    let mut prompt = None;
    loop {
        let field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => return failure(StatusCode::BAD_REQUEST, error.to_string()),
        };
        let name = field.name().unwrap_or_default().to_string();
        if name == "file" {
            match field.bytes().await {
                Ok(bytes) => audio = Some(bytes.to_vec()),
                Err(e) => return failure(StatusCode::BAD_REQUEST, e.to_string()),
            }
        } else {
            let value = match field.text().await {
                Ok(text) => text,
                Err(e) => return failure(StatusCode::BAD_REQUEST, e.to_string()),
            };
            match name.as_str() {
                "language" => language = Some(value),
                "model" => model = Some(value),
                "response_format" => format = value,
                "prompt" => prompt = Some(value),
                _ => {}
            }
        }
    }
    if model
        .as_deref()
        .is_some_and(|m| m != asr_id(&models) && m != "local-asr")
    {
        return failure(
            StatusCode::NOT_FOUND,
            "该识别模型未选中，请在 Speakmore 设置中切换模型",
        );
    }
    if !matches!(format.as_str(), "json" | "text") {
        return failure(
            StatusCode::BAD_REQUEST,
            "当前支持 response_format=json 或 text",
        );
    }
    let Some(audio) = audio else {
        return failure(StatusCode::BAD_REQUEST, "缺少 file 音频字段");
    };
    match models
        .transcribe_with_prompt(audio, language.as_deref(), prompt.as_deref())
        .await
    {
        Ok(text) if format == "text" => text.into_response(),
        Ok(text) => Json(json!({"text":text})).into_response(),
        Err(error) => failure(StatusCode::INTERNAL_SERVER_ERROR, error),
    }
}

async fn chat(
    State(models): State<LocalModels>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(response) = authorize(&headers, &models) {
        return response;
    }
    if body["model"].as_str().is_some_and(|m| m != "gemma4-e2b") {
        return failure(StatusCode::NOT_FOUND, "当前聊天模型为 gemma4-e2b");
    }
    let Some(messages) = body["messages"].as_array() else {
        return failure(StatusCode::BAD_REQUEST, "messages 必须是消息数组");
    };
    if messages.is_empty()
        || messages.iter().any(|m| {
            !matches!(m["role"].as_str(), Some("system" | "user" | "assistant"))
                || !m["content"].is_string()
        })
    {
        return failure(
            StatusCode::BAD_REQUEST,
            "当前接口支持非空的 system/user/assistant 纯文本消息",
        );
    }
    let messages = Value::Array(messages.clone());
    let max_tokens = body["max_completion_tokens"]
        .as_u64()
        .or_else(|| body["max_tokens"].as_u64())
        .unwrap_or(1024)
        .clamp(1, 4096) as u32;
    let temperature = body["temperature"].as_f64().unwrap_or(0.0);
    if !(0.0..=2.0).contains(&temperature) {
        return failure(StatusCode::BAD_REQUEST, "temperature 必须在 0 到 2 之间");
    }
    let id = format!("chatcmpl-{}", uuid::Uuid::new_v4());
    let created = chrono::Utc::now().timestamp();
    if body["stream"].as_bool().unwrap_or(false) {
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel::<String>();
        tokio::spawn(async move {
            let _ = sender.send(json!({"id":id,"object":"chat.completion.chunk","created":created,"model":"gemma4-e2b","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}).to_string());
            let chunk_sender = sender.clone();
            let chunk_id = id.clone();
            let callback = move |text: &str| {
                let _ = chunk_sender.send(json!({"id":chunk_id,"object":"chat.completion.chunk","created":created,"model":"gemma4-e2b","choices":[{"index":0,"delta":{"content":text},"finish_reason":null}]}).to_string());
            };
            match models
                .chat(messages, max_tokens, temperature, Some(&callback))
                .await
            {
                Ok(result) => {
                    let _ = sender.send(json!({"id":id,"object":"chat.completion.chunk","created":created,"model":"gemma4-e2b","choices":[{"index":0,"delta":{},"finish_reason":result["finish_reason"].as_str().unwrap_or("stop")}]}).to_string());
                }
                Err(error) => {
                    let _ = sender
                        .send(json!({"error":{"message":error,"type":"server_error"}}).to_string());
                }
            }
            let _ = sender.send("[DONE]".into());
        });
        let stream = futures_util::stream::unfold(receiver, |mut receiver| async move {
            receiver
                .recv()
                .await
                .map(|data| (Ok::<_, Infallible>(Event::default().data(data)), receiver))
        });
        return Sse::new(stream)
            .keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
            .into_response();
    }
    match models.chat(messages,max_tokens,temperature,None).await {
        Ok(result) => Json(json!({
            "id":id,"object":"chat.completion","created":created,"model":"gemma4-e2b",
            "choices":[{"index":0,"message":{"role":"assistant","content":result["text"]},"finish_reason":result["finish_reason"].as_str().unwrap_or("stop")}],
            "usage":{"prompt_tokens":result["prompt_tokens"].as_u64().unwrap_or(0),"completion_tokens":result["generation_tokens"].as_u64().unwrap_or(0),"total_tokens":result["prompt_tokens"].as_u64().unwrap_or(0)+result["generation_tokens"].as_u64().unwrap_or(0)}
        })).into_response(),
        Err(error) => failure(StatusCode::INTERNAL_SERVER_ERROR,error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn api_requires_the_speakmore_key_instead_of_any_bearer_value() {
        let models = LocalModels::new(
            "/tmp/unused-runtime".into(),
            "/tmp/unused-engines".into(),
            "/tmp".into(),
        );
        let mut config = models.config();
        config.api_key = "test-key".into();
        models.configure(config);
        let mut headers = HeaderMap::new();
        assert!(authorize(&headers, &models).is_err());
        headers.insert("authorization", "Bearer test-key".parse().unwrap());
        assert!(authorize(&headers, &models).is_ok());
    }
}
