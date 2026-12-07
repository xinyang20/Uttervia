//! Writing scenes: structured style options, deterministic text rules, presets and resolution.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::app_detector::types::ContextFamily;
use crate::storage::{AppConfig, CustomScene, FamilySceneAssignment};

pub const SCENE_PRESETS_VERSION: u32 = 1;
/// App rule value meaning "do not use a scene in this app".
pub const NO_SCENE_ID: &str = "none";
const SCENE_REPLACEMENTS_MAX_COUNT: usize = 30;
const SCENE_REPLACEMENT_MAX_CHARS: usize = 200;
const REGEX_SIZE_LIMIT: usize = 1 << 20;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default)]
pub struct SceneStyle {
    /// Empty follows the global polish style.
    pub polish_style: String,
    pub tone: String,
    pub format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct SceneReplacement {
    pub pattern: String,
    pub replacement: String,
    pub regex: bool,
    pub enabled: bool,
}

impl Default for SceneReplacement {
    fn default() -> Self {
        Self {
            pattern: String::new(),
            replacement: String::new(),
            regex: false,
            enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default)]
pub struct SceneFormatting {
    pub drop_trailing_period: bool,
    /// Empty keeps spacing, `add` inserts spaces between Chinese and Latin text, `remove` deletes them.
    pub cjk_spacing: String,
    pub fullwidth_punctuation: bool,
    pub replacements: Vec<SceneReplacement>,
}

impl SceneFormatting {
    pub fn is_noop(&self) -> bool {
        !self.drop_trailing_period
            && self.cjk_spacing.is_empty()
            && !self.fullwidth_punctuation
            && !self.replacements.iter().any(|rule| rule.enabled)
    }
}

fn clean(value: &str, max_chars: usize) -> String {
    value.replace('\0', "").chars().take(max_chars).collect()
}

fn keep_known(value: &str, allowed: &[&str]) -> String {
    let value = value.trim();
    if allowed.contains(&value) {
        value.to_string()
    } else {
        String::new()
    }
}

pub(crate) fn sanitize_scene_options(scene: &mut CustomScene) {
    let style = &mut scene.style;
    style.polish_style = keep_known(
        &style.polish_style,
        &["minimal", "clean", "structured", "professional"],
    );
    style.tone = keep_known(&style.tone, &["casual", "neutral", "formal"]);
    style.format = keep_known(
        &style.format,
        &["paragraph", "line_breaks", "list", "markdown"],
    );
    let formatting = &mut scene.formatting;
    formatting.cjk_spacing = keep_known(&formatting.cjk_spacing, &["add", "remove"]);
    for rule in formatting.replacements.iter_mut() {
        rule.pattern = clean(&rule.pattern, SCENE_REPLACEMENT_MAX_CHARS);
        rule.replacement = clean(&rule.replacement, SCENE_REPLACEMENT_MAX_CHARS);
    }
    formatting
        .replacements
        .retain(|rule| !rule.pattern.is_empty());
    formatting
        .replacements
        .truncate(SCENE_REPLACEMENTS_MAX_COUNT);
}

// ─── Presets ───

struct Preset {
    id: &'static str,
    families: &'static [ContextFamily],
    name: (&'static str, &'static str),
    description: (&'static str, &'static str),
    prompt: (&'static str, &'static str),
    tone: &'static str,
    format: &'static str,
    drop_trailing_period: bool,
}

const PRESETS: &[Preset] = &[
    Preset {
        id: "preset_chat",
        families: &[ContextFamily::WorkChat, ContextFamily::PersonalChat],
        name: ("聊天消息", "Chat messages"),
        description: (
            "微信、飞书、Slack 等即时聊天和社交应用。",
            "WeChat, Slack, Lark and other chat or social apps.",
        ),
        prompt: (
            "像平时发消息一样简短自然，保留说话人的口语和语气；不要加称呼、结尾、标题，也不要改成正式书面语。",
            "Keep it short and natural like a typed message, preserving the speaker's casual voice. No greeting, sign-off, headings, or formal business wording.",
        ),
        tone: "casual",
        format: "line_breaks",
        drop_trailing_period: true,
    },
    Preset {
        id: "preset_email",
        // Not tied to a category: recognized mail and support apps pick it automatically.
        families: &[],
        name: ("邮件", "Email"),
        description: (
            "邮件和客服回复，识别出的邮件应用会自动使用。",
            "Email and customer support replies. Recognized mail apps use it automatically.",
        ),
        prompt: (
            "整理为邮件正文：说到收件人时加上称呼，正文分成简短段落，结尾可以加一句简短问候；不要生成主题，不要承诺原话没有说的内容。",
            "Write an email body: add a greeting when the recipient is spoken, use short paragraphs, and a light closing when appropriate. Do not generate a subject or promise anything not spoken.",
        ),
        tone: "formal",
        format: "paragraph",
        drop_trailing_period: false,
    },
    Preset {
        id: "preset_document",
        families: &[ContextFamily::Document],
        name: ("文档笔记", "Docs and notes"),
        description: (
            "文档、笔记和项目管理工具。",
            "Documents, notes and project management tools.",
        ),
        prompt: (
            "整理为连贯的书面文字；原话列举多项、步骤或进展时使用列表；不要添加标题、摘要或原话没有的内容。",
            "Write coherent prose. Use a list when several items, steps, or updates are spoken. Do not add titles, summaries, or unstated content.",
        ),
        tone: "neutral",
        format: "list",
        drop_trailing_period: false,
    },
    Preset {
        id: "preset_code",
        families: &[
            ContextFamily::PromptOrCode,
            ContextFamily::DeveloperCollaboration,
        ],
        name: ("代码与 AI", "Code and AI"),
        description: (
            "编辑器、AI 对话和代码协作工具。",
            "Editors, AI chats and code collaboration tools.",
        ),
        prompt: (
            "保留代码标识符、文件路径、命令、版本号和英文术语的原始写法；把口述的要求整理清楚，有多条要求时分条列出；不要编写代码，也不要补充原话没有的要求。",
            "Preserve code identifiers, file paths, commands, versions, and technical terms exactly. Make the spoken request clear and list multiple requirements as items. Never write code or add unstated requirements.",
        ),
        tone: "neutral",
        format: "",
        drop_trailing_period: false,
    },
];

fn prefers_chinese(config: &AppConfig) -> bool {
    config.ui_language.trim().is_empty() || config.ui_language.starts_with("zh")
}

fn pick(chinese: bool, value: (&'static str, &'static str)) -> String {
    if chinese { value.0 } else { value.1 }.to_string()
}

fn preset_scene(preset: &Preset, chinese: bool, timestamp: &str) -> CustomScene {
    CustomScene {
        id: preset.id.to_string(),
        name: pick(chinese, preset.name),
        description: pick(chinese, preset.description),
        prompt_template: pick(chinese, preset.prompt),
        created_at: timestamp.to_string(),
        updated_at: timestamp.to_string(),
        preset_id: preset.id.to_string(),
        style: SceneStyle {
            polish_style: String::new(),
            tone: preset.tone.to_string(),
            format: preset.format.to_string(),
        },
        formatting: SceneFormatting {
            drop_trailing_period: preset.drop_trailing_period,
            ..SceneFormatting::default()
        },
    }
}

/// Returns the default scene for a preset id in the configured interface language.
pub fn default_preset_scene(config: &AppConfig, preset_id: &str) -> Option<CustomScene> {
    let preset = PRESETS.iter().find(|preset| preset.id == preset_id)?;
    Some(preset_scene(
        preset,
        prefers_chinese(config),
        &chrono::Utc::now().to_rfc3339(),
    ))
}

fn legacy_system_scene(
    scene_id: &str,
) -> Option<((&'static str, &'static str), Option<ContextFamily>)> {
    // Categories that were merged into others keep the old scene but give it no category.
    Some(match scene_id {
        "system_email" => (("邮件", "Email"), None),
        "system_work_chat" => (("工作聊天", "Work chat"), Some(ContextFamily::WorkChat)),
        "system_personal_chat" => (
            ("个人聊天", "Personal chat"),
            Some(ContextFamily::PersonalChat),
        ),
        "system_document" => (("文档", "Documents"), Some(ContextFamily::Document)),
        "system_project_management" => (("项目管理", "Project management"), None),
        "system_developer_collaboration" => (
            ("开发协作", "Developer collaboration"),
            Some(ContextFamily::DeveloperCollaboration),
        ),
        "system_prompt_or_code" => (
            ("提示词与代码", "Prompts and code"),
            Some(ContextFamily::PromptOrCode),
        ),
        "system_support" => (("客服", "Support"), None),
        "system_social" => (("社交", "Social"), None),
        _ => return None,
    })
}

fn assign_if_free(assignments: &mut Vec<FamilySceneAssignment>, family: ContextFamily, id: &str) {
    if !assignments
        .iter()
        .any(|assignment| assignment.family == family)
    {
        assignments.push(FamilySceneAssignment {
            family,
            scene_id: id.to_string(),
        });
    }
}

/// Adds back preset scenes the user deleted and gives them any app categories that have no scene.
pub(crate) fn restore_missing_presets(config: &mut AppConfig) {
    let chinese = prefers_chinese(config);
    let timestamp = chrono::Utc::now().to_rfc3339();
    for preset in PRESETS {
        if find_scene(config, preset.id).is_none() {
            config
                .custom_scenes
                .push(preset_scene(preset, chinese, &timestamp));
            for family in preset.families {
                assign_if_free(&mut config.family_scene_assignments, *family, preset.id);
            }
        }
    }
}

/// One-time migration from the nine fixed system modes to editable preset scenes.
pub(crate) fn seed_presets(config: &mut AppConfig) {
    if config.scene_presets_version >= SCENE_PRESETS_VERSION {
        return;
    }
    let chinese = prefers_chinese(config);
    let timestamp = chrono::Utc::now().to_rfc3339();
    let mut ids: HashSet<String> = config
        .custom_scenes
        .iter()
        .map(|scene| scene.id.clone())
        .collect();
    config
        .family_scene_assignments
        .retain(|assignment| ids.contains(assignment.scene_id.trim()));

    for item in std::mem::take(&mut config.system_scene_overrides) {
        let Some((label, family)) = legacy_system_scene(item.id.trim()) else {
            continue;
        };
        let prompt = item.prompt_template.trim();
        let id = format!(
            "custom_legacy_{}",
            item.id.trim().trim_start_matches("system_")
        );
        if prompt.is_empty() || !ids.insert(id.clone()) {
            continue;
        }
        let name = if chinese {
            format!("{}（旧版设置）", label.0)
        } else {
            format!("{} (previous)", label.1)
        };
        config.custom_scenes.push(CustomScene {
            id: id.clone(),
            name,
            prompt_template: prompt.to_string(),
            created_at: timestamp.clone(),
            updated_at: timestamp.clone(),
            ..CustomScene::default()
        });
        if let Some(family) = family {
            assign_if_free(&mut config.family_scene_assignments, family, &id);
        }
    }

    restore_missing_presets(config);
    config.active_scene = None;
    config.scene_presets_version = SCENE_PRESETS_VERSION;
}

// ─── Resolution ───

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SceneOrigin {
    Session,
    App,
    Family,
}

impl SceneOrigin {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::App => "app",
            Self::Family => "family",
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum SessionSceneChoice {
    #[default]
    Auto,
    Off,
    Scene(String),
}

impl SessionSceneChoice {
    pub fn parse(value: &str) -> Self {
        match value.trim() {
            "" | "auto" => Self::Auto,
            NO_SCENE_ID => Self::Off,
            id => Self::Scene(id.to_string()),
        }
    }

    pub fn as_value(&self) -> &str {
        match self {
            Self::Auto => "auto",
            Self::Off => "none",
            Self::Scene(id) => id,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedScene {
    pub scene: CustomScene,
    pub origin: SceneOrigin,
}

pub fn find_scene<'a>(config: &'a AppConfig, scene_id: &str) -> Option<&'a CustomScene> {
    let scene_id = scene_id.trim();
    config
        .custom_scenes
        .iter()
        .find(|scene| scene.id == scene_id)
}

/// Scene an app gets from its app rule, then its category, whether or not scenes are turned on.
fn app_scene<'a>(
    config: &'a AppConfig,
    family: ContextFamily,
    mapped_scene_id: Option<&str>,
) -> Option<(&'a CustomScene, SceneOrigin)> {
    if mapped_scene_id.is_some_and(|id| id.trim() == NO_SCENE_ID) {
        return None;
    }
    if let Some(scene) = mapped_scene_id.and_then(|id| find_scene(config, id)) {
        return Some((scene, SceneOrigin::App));
    }
    config
        .family_scene_assignments
        .iter()
        .find(|assignment| assignment.family == family)
        .and_then(|assignment| find_scene(config, &assignment.scene_id))
        .map(|scene| (scene, SceneOrigin::Family))
}

/// Id of the scene [`app_scene`] picks, used to compare an app rule with automatic recognition.
pub fn app_scene_id<'a>(
    config: &'a AppConfig,
    family: ContextFamily,
    mapped_scene_id: Option<&str>,
) -> Option<&'a str> {
    app_scene(config, family, mapped_scene_id).map(|(scene, _)| scene.id.as_str())
}

/// Scene used when the user has not chosen one for this dictation.
pub fn automatic_scene(
    config: &AppConfig,
    family: ContextFamily,
    mapped_scene_id: Option<&str>,
) -> Option<ResolvedScene> {
    if !config.context_adaptation_enabled {
        return None;
    }
    app_scene(config, family, mapped_scene_id).map(|(scene, origin)| ResolvedScene {
        scene: scene.clone(),
        origin,
    })
}

/// Priority: this dictation's choice, then the app rule, then the app category.
pub fn resolve_scene(
    config: &AppConfig,
    family: ContextFamily,
    mapped_scene_id: Option<&str>,
    choice: &SessionSceneChoice,
) -> Option<ResolvedScene> {
    match choice {
        SessionSceneChoice::Off => None,
        SessionSceneChoice::Scene(id) => match find_scene(config, id) {
            Some(scene) => Some(ResolvedScene {
                scene: scene.clone(),
                origin: SceneOrigin::Session,
            }),
            None => automatic_scene(config, family, mapped_scene_id),
        },
        SessionSceneChoice::Auto => automatic_scene(config, family, mapped_scene_id),
    }
}

pub fn effective_polish_style<'a>(global: &'a str, scene: Option<&'a CustomScene>) -> &'a str {
    scene
        .map(|scene| scene.style.polish_style.as_str())
        .filter(|value| !value.is_empty())
        .unwrap_or(global)
}

// ─── Recording state shown in the capsule ───

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSceneView {
    pub enabled: bool,
    pub choice: String,
    pub scene_id: Option<String>,
    pub scene_name: Option<String>,
    pub origin: Option<SceneOrigin>,
    pub auto_scene_name: Option<String>,
    pub app_label: String,
    pub can_remember: bool,
}

pub fn session_view(
    config: &AppConfig,
    context: &crate::app_detector::types::RecordingContext,
) -> SessionSceneView {
    let family = context.profile.family;
    let mapped = context.mapped_scene_id.as_deref();
    let resolved = resolve_scene(config, family, mapped, &context.scene_choice);
    SessionSceneView {
        enabled: config.context_adaptation_enabled,
        choice: context.scene_choice.as_value().to_string(),
        scene_id: resolved.as_ref().map(|item| item.scene.id.clone()),
        scene_name: resolved.as_ref().map(|item| item.scene.name.clone()),
        origin: resolved.as_ref().map(|item| item.origin),
        auto_scene_name: automatic_scene(config, family, mapped).map(|item| item.scene.name),
        app_label: context.profile.app_label.clone(),
        can_remember: context.remember_candidate.is_some(),
    }
}

/// Order used by the switch-scene shortcut: automatic, each scene, then no scene.
pub fn next_choice(config: &AppConfig, current: &SessionSceneChoice) -> SessionSceneChoice {
    let mut choices = vec![SessionSceneChoice::Auto];
    choices.extend(
        config
            .custom_scenes
            .iter()
            .map(|scene| SessionSceneChoice::Scene(scene.id.clone())),
    );
    choices.push(SessionSceneChoice::Off);
    let position = choices
        .iter()
        .position(|choice| choice == current)
        .unwrap_or(0);
    choices[(position + 1) % choices.len()].clone()
}

// ─── Prompt text ───

pub fn style_prompt_en(style: &SceneStyle) -> String {
    let tone = match style.tone.as_str() {
        "casual" => Some("Tone: casual and conversational; keep the speaker's own phrasing."),
        "neutral" => Some("Tone: natural and neutral."),
        "formal" => Some("Tone: formal and polite, without adding empty pleasantries."),
        _ => None,
    };
    let format = match style.format.as_str() {
        "paragraph" => Some("Format: coherent paragraphs; do not use lists or headings."),
        "line_breaks" => Some("Format: short sentences with simple line breaks when helpful; no headings or Markdown."),
        "list" => Some("Format: use a numbered list when several items are spoken; otherwise use paragraphs."),
        "markdown" => Some("Format: Markdown headings and lists may be used to organize the content."),
        _ => None,
    };
    [tone, format]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn style_prompt_zh(style: &SceneStyle) -> String {
    let tone = match style.tone.as_str() {
        "casual" => Some("语气：口语、随意，保留说话人自己的说法"),
        "neutral" => Some("语气：自然、中性"),
        "formal" => Some("语气：正式、礼貌，但不要添加客套话"),
        _ => None,
    };
    let format = match style.format.as_str() {
        "paragraph" => Some("格式：整理为连贯段落，不使用列表和标题"),
        "line_breaks" => Some("格式：使用短句，需要时换行，不使用标题和 Markdown"),
        "list" => Some("格式：原话列举多项时整理为编号列表，否则使用段落"),
        "markdown" => Some("格式：可以使用 Markdown 标题和列表组织内容"),
        _ => None,
    };
    [tone, format]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join("；")
}

/// Local-model wording for rewrite strength. `clean` matches the base prompt and adds nothing.
pub fn polish_style_zh(polish_style: &str) -> Option<&'static str> {
    match polish_style.trim() {
        "minimal" => Some("尽量保留原话的用词、语序和语气，只补标点、断句并去掉明显的语气词，不改写、不重组"),
        "structured" => Some("原话有两项及以上内容时整理为编号列表，相关内容可以归在简短的小标题下；不遗漏任何一项，单一想法不要强行分点"),
        "professional" => Some("改写为简洁的工作沟通表达，保留原意和事实，不添加客套话，也不要把一句话扩写成长篇"),
        _ => None,
    }
}

// ─── Deterministic text rules ───

fn is_cjk(ch: char) -> bool {
    matches!(ch,
        '\u{3040}'..='\u{30ff}'
        | '\u{3400}'..='\u{4dbf}'
        | '\u{4e00}'..='\u{9fff}'
        | '\u{f900}'..='\u{faff}')
}

fn apply_replacements(text: &str, rules: &[SceneReplacement]) -> String {
    let mut text = text.to_string();
    for rule in rules
        .iter()
        .filter(|rule| rule.enabled && !rule.pattern.is_empty())
    {
        if rule.regex {
            match regex::RegexBuilder::new(&rule.pattern)
                .size_limit(REGEX_SIZE_LIMIT)
                .build()
            {
                Ok(pattern) => {
                    text = pattern
                        .replace_all(&text, rule.replacement.as_str())
                        .into_owned()
                }
                Err(error) => tracing::warn!("Skipping invalid scene replacement rule: {error}"),
            }
        } else {
            text = text.replace(&rule.pattern, &rule.replacement);
        }
    }
    text
}

fn fullwidth(ch: char) -> Option<char> {
    Some(match ch {
        ',' => '，',
        '?' => '？',
        '!' => '！',
        ':' => '：',
        ';' => '；',
        '.' => '。',
        _ => return None,
    })
}

/// Converts ASCII punctuation that directly follows Chinese text, leaving numbers, URLs and English untouched.
fn apply_fullwidth_punctuation(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        let after_cjk = index > 0 && is_cjk(chars[index - 1]);
        let next = chars.get(index + 1).copied();
        let ellipsis = ch == '.' && (next == Some('.') || (index > 0 && chars[index - 1] == '.'));
        let period_ok = ch != '.' || next.is_none_or(|next| next.is_whitespace() || is_cjk(next));
        match fullwidth(ch).filter(|_| after_cjk && !ellipsis && period_ok) {
            Some(mapped) => {
                out.push(mapped);
                index += 1;
                while chars.get(index).is_some_and(|ch| *ch == ' ')
                    && chars
                        .get(index + 1)
                        .is_some_and(|next| !next.is_whitespace())
                {
                    index += 1;
                }
            }
            None => {
                out.push(ch);
                index += 1;
            }
        }
    }
    out
}

fn apply_cjk_spacing(text: &str, add: bool) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len() + 8);
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        if !add && ch == ' ' {
            let start = index;
            while chars.get(index).is_some_and(|ch| *ch == ' ') {
                index += 1;
            }
            let before = start.checked_sub(1).map(|i| chars[i]);
            let after = chars.get(index).copied();
            let boundary = match (before, after) {
                (Some(left), Some(right)) => {
                    (is_cjk(left) && right.is_ascii_alphanumeric())
                        || (left.is_ascii_alphanumeric() && is_cjk(right))
                }
                _ => false,
            };
            if !boundary {
                out.extend(&chars[start..index]);
            }
            continue;
        }
        if add && index > 0 {
            let prev = chars[index - 1];
            if (is_cjk(prev) && ch.is_ascii_alphanumeric())
                || (prev.is_ascii_alphanumeric() && is_cjk(ch))
            {
                out.push(' ');
            }
        }
        out.push(ch);
        index += 1;
    }
    out
}

fn drop_trailing_period(text: &str) -> String {
    let trimmed = text.trim_end();
    if let Some(rest) = trimmed.strip_suffix('。') {
        return rest.to_string();
    }
    if let Some(rest) = trimmed.strip_suffix('.') {
        if !rest.ends_with('.') {
            return rest.to_string();
        }
    }
    trimmed.to_string()
}

/// Applies a scene's text rules in a fixed order: user replacements, punctuation, spacing, trailing period.
pub fn apply_formatting(text: &str, formatting: &SceneFormatting) -> String {
    if formatting.is_noop() || text.trim().is_empty() {
        return text.to_string();
    }
    let mut text = apply_replacements(text, &formatting.replacements);
    if formatting.fullwidth_punctuation {
        text = apply_fullwidth_punctuation(&text);
    }
    match formatting.cjk_spacing.as_str() {
        "add" => text = apply_cjk_spacing(&text, true),
        "remove" => text = apply_cjk_spacing(&text, false),
        _ => {}
    }
    if formatting.drop_trailing_period {
        text = drop_trailing_period(&text);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    fn formatting() -> SceneFormatting {
        SceneFormatting::default()
    }

    #[test]
    fn trailing_period_is_removed_but_ellipsis_and_questions_stay() {
        let rules = SceneFormatting {
            drop_trailing_period: true,
            ..formatting()
        };
        assert_eq!(apply_formatting("好的，明天见。", &rules), "好的，明天见");
        assert_eq!(
            apply_formatting("See you tomorrow.\n", &rules),
            "See you tomorrow"
        );
        assert_eq!(apply_formatting("让我想想...", &rules), "让我想想...");
        assert_eq!(apply_formatting("你来吗？", &rules), "你来吗？");
    }

    #[test]
    fn cjk_spacing_adds_and_removes_spaces_at_script_boundaries() {
        let add = SceneFormatting {
            cjk_spacing: "add".into(),
            ..formatting()
        };
        assert_eq!(
            apply_formatting("用React写了3个组件", &add),
            "用 React 写了 3 个组件"
        );
        assert_eq!(apply_formatting("用 React 写", &add), "用 React 写");
        let remove = SceneFormatting {
            cjk_spacing: "remove".into(),
            ..formatting()
        };
        assert_eq!(
            apply_formatting("用 React 写了 3 个组件，see you", &remove),
            "用React写了3个组件，see you"
        );
    }

    #[test]
    fn fullwidth_punctuation_only_changes_marks_after_chinese() {
        let rules = SceneFormatting {
            fullwidth_punctuation: true,
            ..formatting()
        };
        assert_eq!(
            apply_formatting("你好, 今天开会吗? 版本是1.2.3, ok.", &rules),
            "你好，今天开会吗？版本是1.2.3, ok."
        );
        assert_eq!(apply_formatting("等一下...", &rules), "等一下...");
        assert_eq!(apply_formatting("好的.", &rules), "好的。");
    }

    #[test]
    fn replacements_support_literal_and_regex_rules() {
        let rules = SceneFormatting {
            replacements: vec![
                SceneReplacement {
                    pattern: "哈哈哈+".into(),
                    replacement: "哈哈".into(),
                    regex: true,
                    enabled: true,
                },
                SceneReplacement {
                    pattern: "您".into(),
                    replacement: "你".into(),
                    ..SceneReplacement::default()
                },
                SceneReplacement {
                    pattern: "(".into(),
                    replacement: "x".into(),
                    regex: true,
                    enabled: true,
                },
                SceneReplacement {
                    pattern: "你".into(),
                    replacement: "他".into(),
                    enabled: false,
                    ..SceneReplacement::default()
                },
            ],
            ..formatting()
        };
        assert_eq!(apply_formatting("哈哈哈哈您好(", &rules), "哈哈你好(");
    }

    #[test]
    fn seeding_creates_presets_once_and_migrates_legacy_overrides() {
        let mut config = AppConfig {
            system_scene_overrides: vec![crate::storage::SystemSceneOverride {
                id: "system_email".into(),
                prompt_template: "Warm email.".into(),
            }],
            family_scene_assignments: vec![FamilySceneAssignment {
                family: ContextFamily::Document,
                scene_id: "system_document".into(),
            }],
            ..AppConfig::default()
        };
        seed_presets(&mut config);

        let ids: Vec<_> = config.custom_scenes.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "custom_legacy_email",
                "preset_chat",
                "preset_email",
                "preset_document",
                "preset_code"
            ]
        );
        let scene_for = |family| {
            config
                .family_scene_assignments
                .iter()
                .find(|a| a.family == family)
                .map(|a| a.scene_id.as_str())
        };
        assert_eq!(scene_for(ContextFamily::WorkChat), Some("preset_chat"));
        assert!(config
            .family_scene_assignments
            .iter()
            .all(|assignment| assignment.scene_id != "custom_legacy_email"));
        assert!(find_scene(&config, "custom_legacy_email")
            .is_some_and(|scene| scene.name == "邮件（旧版设置）"));
        assert_eq!(scene_for(ContextFamily::Document), Some("preset_document"));
        assert_eq!(scene_for(ContextFamily::General), None);
        assert!(config.system_scene_overrides.is_empty());

        config
            .custom_scenes
            .retain(|scene| scene.id != "preset_chat");
        seed_presets(&mut config);
        assert!(find_scene(&config, "preset_chat").is_none());
    }

    #[test]
    fn resolution_prefers_session_then_app_then_category() {
        let mut config = AppConfig::default();
        seed_presets(&mut config);
        let auto = SessionSceneChoice::Auto;

        let family = resolve_scene(&config, ContextFamily::WorkChat, None, &auto).unwrap();
        assert_eq!(
            (family.scene.id.as_str(), family.origin),
            ("preset_chat", SceneOrigin::Family)
        );
        let app = resolve_scene(
            &config,
            ContextFamily::WorkChat,
            Some("preset_email"),
            &auto,
        )
        .unwrap();
        assert_eq!(app.origin, SceneOrigin::App);
        let session = resolve_scene(
            &config,
            ContextFamily::WorkChat,
            Some("preset_email"),
            &SessionSceneChoice::Scene("preset_code".into()),
        )
        .unwrap();
        assert_eq!(
            (session.scene.id.as_str(), session.origin),
            ("preset_code", SceneOrigin::Session)
        );
        assert!(resolve_scene(
            &config,
            ContextFamily::WorkChat,
            None,
            &SessionSceneChoice::Off
        )
        .is_none());
        assert!(resolve_scene(&config, ContextFamily::General, None, &auto).is_none());

        config.context_adaptation_enabled = false;
        assert!(resolve_scene(&config, ContextFamily::WorkChat, None, &auto).is_none());
    }

    #[test]
    fn scene_polish_style_overrides_global_only_when_set() {
        let mut scene = CustomScene::default();
        assert_eq!(effective_polish_style("clean", Some(&scene)), "clean");
        scene.style.polish_style = "minimal".into();
        assert_eq!(effective_polish_style("clean", Some(&scene)), "minimal");
        assert_eq!(effective_polish_style("structured", None), "structured");
    }
}
