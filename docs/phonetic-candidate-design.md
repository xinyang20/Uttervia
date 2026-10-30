# Uttervia 个人词典候选与识别提示设计

文档版本 0.2　2026 年 10 月 30 日　代码基线：本地提交 f0908ab

**状态：已确认方案，未实现。** 本文供后续实现 agent 直接使用。数值（40 条、3 个候选、20 个片段等）是起始值，试用后再调，不需要为它们做配置项。

Uttervia 是个人使用的本地软件，处于初始阶段，可以接受少量 bug。本方案只解决一件事：让用户已经保存在个人词典里的名称和术语更容易被正确写出，同时不增加明显等待。

## 1 范围

首版包含：

- 个人词典（现有 `dictionary` 表）和明确替换规则（现有 `correction_rules` 表）。
- 本地识别（Qwen3-ASR）的最后一次识别只使用相关词条作为提示。
- 明确替换规则直接作用于识别文字。
- 开启润色且使用本地 Gemma（`local-model`）的普通听写，向 Gemma 提供逐片段候选。

首版不包含：公共词包、模糊读音距离、英文音素、翻译、语音提问、选中文字改写、云端润色的候选提示。这些见第 10 节，不要提前实现。

## 2 现状

以下事实已对照代码核实：

- `src-tauri/src/stt/mod.rs` 用 `DictionaryStore::words()` 取全部词名，`LocalSttProvider::new` 把它们用 `", "` 拼成 ASR prompt，每次预览和最终识别都发送。
- llama-server 收到非空 `prompt` 时会替换 Qwen3-ASR 的默认识别指令（`work/asr-engine-validation/llama-server-chat.cpp` 的 `convert_transcriptions_to_chatcmpl`）。同一段混合录音，无提示时为“script 某人 … B 谷”，有提示时为“Speakmore … GitHub”（`qwen17-context-mixed-response.json`）。说明识别侧提示有效，而且能修正文字反推读音做不到的跨语言错误。
- 词典的 `pronunciation` 字段（界面显示为“发音（可选）”，100 字以内自由文本）没有被任何处理使用。
- `correction_rules` 只作为提示词传给模型，从未被直接执行；关闭润色时不起作用。
- `src-tauri/src/llm/local.rs` 在上下文分支（翻译、选中文字、非普通听写）中，`build_context_system_prompt` 已加入词典和替换规则，之后又各追加一次，属于重复注入。普通听写分支使用 `runtime/polish_prompt.txt` 加一行全量“术语参考”。
- 本地 Gemma 生成完成后，`LocalLlmProvider::polish` 检查截断和空文本，再用完整结果调用一次 `on_chunk`。普通听写允许流式写入，`on_chunk` 的内容会直接写入目标应用，所以任何检查都必须在调用 `on_chunk` 之前完成。
- Gemma 4 E2B 上下文长度为 131072，候选提示不需要计算 token 预算。

## 3 处理流程

1. 录音中：本地 ASR 照常每约 1.2 秒生成预览文字。
2. 停止后最后一次识别：用最近一次预览文字选出相关词条，作为 prompt（第 5 节）。
3. 识别完成：普通听写的文字先执行明确替换规则（第 6 节）。关闭润色时到此为止，直接输出。
4. 开启本地 Gemma 润色：在文字中匹配个人词条，生成候选（第 4 节），连同原文一次发送给 Gemma，Gemma 输出纯文本。
5. 在 `on_chunk` 之前做一次简单检查（第 8 节）；不通过就输出第 3 步的文字。

每次操作仍然最多调用 Gemma 一次，不增加重试。

## 4 词条匹配

新增 `src-tauri/src/term_match.rs`，只包含纯函数，不持有状态，不建索引，不做缓存。个人词典通常只有几十到几百条，每次直接遍历全部词条。

### 4.1 词条的键

每个词条由 `word` 和可选的 `pronunciation` 生成以下键：

- **字面键**：`word` 转小写并去掉空白。如果 `pronunciation` 只含拉丁字母和空格，也生成一个字面键（例如 "open typeless" 得到 `opentypeless`）。
- **拼音键**：`word` 或 `pronunciation` 中含汉字时，把汉字逐字转成拼音，得到带调音节序列和无调音节序列。多音字只取默认读音，不枚举。

读音转换使用一个拼音 crate（例如 `pinyin`，MIT）。添加依赖前确认版本发布时间和许可，并在 `THIRD_PARTY_NOTICES.md` 中补充。

### 4.2 原文切分与匹配

原文按顺序切成单元：每个汉字是一个音节单元（同时记录带调和无调拼音）；连续拉丁字母或数字组成一个单词单元；空白和标点作为分隔。每个单元记录在原文中的字节区间，用于取出原文片段。

匹配规则：

- **拼音匹配**：对每个音节数不少于 2 的拼音键，在原文连续汉字单元上滑动同样长度的窗口，带调序列相同记为“同音”，无调序列相同记为“近音”。单字词条不做拼音匹配。
- **字面匹配**：把窗口内文字转小写、去空白后与字面键比较。拉丁字母只按完整单词边界匹配，不从单词中间截取。
- **拼音写法的发音**：如果 `pronunciation` 是拉丁字母，也与窗口的无调拼音拼接结果比较。这样用户在发音栏写 `jiansuo` 时，原文“减索”也能命中，不需要单独解析拼音格式。
- 窗口文字与 `word` 完全相同时，说明已经写对，不生成候选，但计入第 5 节的“相关词条”。

### 4.3 候选整理

- 命中片段重叠时保留最长的一个，等长时保留靠前的一个。
- 同一片段最多 3 个候选，排序依次为：字面命中、同音、近音，再按词条 `id` 从大到小。
- 一次请求最多 20 个片段，按原文顺序取前 20 个，其余丢弃。

对外函数建议只有两个：

```rust
pub fn find_term_hints(text: &str, entries: &[DictionaryEntry]) -> Vec<TermHint>;
pub fn relevant_words(text: &str, entries: &[DictionaryEntry], limit: usize) -> Vec<String>;
```

`TermHint` 定义在 `llm/mod.rs`，只有两个字段：`source`（原文片段）和 `candidates`（候选写法列表）。

## 5 识别侧相关词条

修改 `stt/mod.rs` 与 `stt/local.rs`：

- `LocalSttProvider::new` 改为接收 `Vec<DictionaryEntry>`（来自 `DictionaryStore::list()`），代替 `words()`。
- 词条不超过 40 条时，行为与现在相同：全部词名拼成 prompt。
- 超过 40 条时：预览识别使用 `id` 最大的 40 条；停止后最后一次识别使用 `relevant_words(最近一次预览文字, entries, 40)`。该函数先放入在预览中命中的词条（包括已经写对的），不足 40 条时按 `id` 从大到小补齐。
- `stt/local.rs` 中最后一次识别有两个调用位置（停止信号到达时，以及推理期间收到停止信号时），两处使用同一个 prompt。

Fun-ASR-Nano（audio.cpp）是否使用 prompt 尚未验证，不为它单独处理。识别提示可能让模型误插词条，这一点在试用中观察即可，不额外加检查。现有静音检查保持不变。

## 6 明确替换规则

- 在 `dictation_text.rs` 增加 `apply_correction_rules(text, rules) -> String`：按 `pattern` 长度从长到短做普通子串替换，ASCII 字母不区分大小写，不支持正则。
- 在 `pipeline.rs` 的 `polish_text` 开头调用。只对普通听写（`VoiceIntentKind::DictateInsert`）生效，不区分润色是否开启。
- 历史记录中的原始识别文本仍保存 ASR 输出；最终文本使用替换后的结果。实时预览已经写入目标应用的文字不回改。
- 规则已在识别文字上执行，`llm/local.rs` 不再追加“用户明确替换规则”。

## 7 Gemma 接口

### 7.1 请求

- `PolishRequest` 增加 `#[serde(default)] pub term_hints: Vec<TermHint>`。
- 只有 `llm_provider == "local-model"` 且为普通听写时，`polish_text` 才调用 `DictionaryStore::list()` 和 `find_term_hints` 填充该字段。其他 provider 传空列表，不做处理。

### 7.2 提示内容

修改 `llm/local.rs`：

- **普通听写分支**：system 使用 `polish_prompt.txt`，不再追加全量“术语参考”和替换规则。`term_hints` 非空时，在 user 消息的 `<transcription>` 之后追加：

```text
<term_hints>
向量减索 → 向量检索
open type less → OpenTypeless / Open Typeless
</term_hints>
```

- **上下文分支**：直接使用 `build_context_system_prompt` 的结果，删除 local.rs 中重复追加的词典和替换规则。
- 在 `runtime/polish_prompt.txt` 增加一条规则：“若提供 `<term_hints>`，左侧是原文片段，右侧是用户词典中可能的写法；只有读音和上下文都符合时才替换为其中一个写法，否则保留原文；不得使用未列出的写法。”

候选内容来自用户自己保存的词典，进入软件时已由现有的词典校验处理过，这里不再重复转义或校验。

### 7.3 输出

Gemma 仍然输出纯文本，不使用 JSON，不要求选择记录。

## 8 输出检查

在 `LocalLlmProvider::polish` 中、调用 `on_chunk` 之前只做一次：

1. 现有的截断和空文本检查保持不变。
2. 以下两项只在 `term_hints` 非空时检查，避免影响现有润色行为：
   - **数字串检查**：原文与输出中的阿拉伯数字串按顺序一致。
   - **未提供词条检查**：输出中出现某个个人词条的 `word`，但原文中（不区分大小写）没有它，候选中也没有它。

检查失败时返回错误，沿用现有逻辑使用第 3 步的文字，并在日志中记录失败的检查项（不记录正文）。不做逐片段对齐，也不尝试局部恢复。

## 9 试用评估

- 自录约 30 句含个人词条的句子和约 30 句不含词条的普通句子，分别在功能开启和关闭时各跑一遍。
- 记录被改对的词条数、普通句子被误改的次数、检查失败回退的次数，以及停止说话到输出的时间变化。
- 只报告观察值，不设通过线。单元测试不代替真实录音结果。

## 10 实施步骤

1. `term_match.rs`：键的生成、切分、匹配、两个对外函数。写 5 到 8 个直接测试，覆盖同音、近音、字面、英文单词边界、拉丁字母拼音发音和重叠处理。
2. `dictation_text.rs`：`apply_correction_rules`，写 2 到 3 个测试。
3. `stt/mod.rs`、`stt/local.rs`：改为接收词条，接入相关词条 prompt。
4. `llm/mod.rs`：增加 `TermHint` 和 `term_hints`；补齐现有构造 `PolishRequest` 的位置（`pipeline.rs` 第 2561 行附近、`llm/openai.rs` 第 357 行附近）。
5. `pipeline.rs`：在 `polish_text` 中执行替换规则，并为本地 Gemma 填充候选。
6. `llm/local.rs`、`runtime/polish_prompt.txt`：调整提示内容，增加第 8 节的检查，去掉重复注入。
7. 运行现有前端检查、Rust 检查和测试，构建 `outputs/Uttervia.app`，然后按第 9 节试用。

## 11 给实现 agent 的边界

- 只实现本文列出的内容。文档没写的功能、配置项、界面和设置开关都不要加。
- 不新建 trait、抽象层或通用框架。不加索引、缓存、并发、后台任务或增量更新。
- 数据只在进入软件时检查（现有词典导入和保存已经做了）。内部函数之间直接传值，不重复校验类型、长度或编码，不加防御性分支。
- 不做重试、多级回退或降级链；失败就使用第 3 步的文字。
- 测试只覆盖第 10 节列出的直接行为，不写大规模用例、基准测试或模糊测试，不为极端输入编写测试。
- 不顺手重构、改名或格式化无关代码，不修改云端 provider 和其他操作模式。
- 遇到文档没覆盖的情况，选最简单的做法，并在交付说明中列出。
- 版本保持 `0.0.1`，不提交或推送 Git。只在需要时新增一个拼音依赖，使用 Cargo 管理，不引入其他新依赖。

## 12 后续可能（不在首版实现）

- **公共词包**：词库变大后再考虑索引、许可和版本管理，触发条件是个人词典无法覆盖的实际漏识。
- **模糊读音距离**：收集到真实的近音错误样例后，再考虑声母、韵母、声调加权距离。
- **英文音素与跨语言匹配**：先依赖识别侧提示，效果不足时再评估。
- **云端润色**：接入前需要说明哪些词条会随请求发送。

## 参考

- Lei 等，Contextualization of ASR with LLM Using Phonetic Retrieval Based Augmentation，2024。https://machinelearning.apple.com/research/asr-contextualization
- Zhou 等，Phonetic Embedding for ASR Robustness in Entity Resolution，Interspeech 2022。https://www.isca-archive.org/interspeech_2022/zhou22h_interspeech.html
- python-pinyin 文档（拼音规则参考）。https://github.com/mozillazg/python-pinyin/blob/master/docs/usage.rst
- CMU Pronouncing Dictionary（后续英文读音参考）。https://github.com/cmusphinx/cmudict
