# Uttervia 0.0.1

面向中英文日常写作的语音输入桌面应用。基于 OpenTypeless 的 MIT 源码整合，当前优先验证 Apple Silicon Mac 的开发试用。

## 当前能力

- 快捷键录音、识别后输入当前应用，保留原有取消、错误反馈和历史记录。
- Apple Speech、自定义兼容识别端点及自带密钥的语音服务。
- 应用自行启动 Qwen3-ASR GGUF / Fun-ASR-Nano GGUF 和 Gemma4 E2B MLX 推理进程；模型从设置选择的原目录只读加载，不依赖 LM Studio 的 API。
- Apple Speech 录音期间显示实时文字；支持原生选区写入的输入框可边说边更新，其他输入框停止后输入。启用润色、翻译或选区命令时保留最终输入流程。
- 连接 Ollama 或自选语言模型后，进行口语清理、改口处理、应用风格适配和翻译。
- 本地术语词典、明确替换规则。
- 历史记录“修改并学习”，个人风格说明与最多两条相关修改示例参与后续润色，可关闭、删除和清空。
- 中文默认界面，参考 OpenClaude UI 的圆角、表面和对齐方式，使用独立青绿色。

个人风格默认关闭；AI 润色默认关闭。保存修改样例不调用模型，启用云端润色时会将使用到的偏好和相关样例发送至你配置的服务商。Apple Speech 是否离线取决于系统和语言支持。

本地识别已接入 Qwen3-ASR 1.7B、0.6B 和 Fun-ASR-Nano；录音期间每约 1.2 秒对累计音频生成一次可修订预览，停止后确认最终结果。这是常驻离线模型的分块推理，不声称模型原生支持音频流。Gemma 默认只做保守文字整理，保留开场白、问句、姓名数字和英文术语。

本机 API 默认 `http://127.0.0.1:8765/v1`，提供 `/models`、`/audio/transcriptions` 和 `/chat/completions`（含 SSE）。密钥在第一次加载时生成，见“设置 → 本地模型”。仅监听本机，不调用 LM Studio 服务；通用聊天不自动注入听写润色提示词。

## 本地试用

构建后的应用位于 `outputs/Uttervia.app`，直接在项目内打开，不安装到 Applications。第一次使用需要用户自行授予麦克风和辅助功能权限；只有选择 Apple Speech 时才需要其语音识别权限。

Mac 默认快捷键是 Control + Shift + Space：按一下开始，再按一下结束。提问默认为 Control + Shift + .，翻译默认为 Control + Shift + /，均不使用 Fn。已有自定义快捷键保留，可在引导最后一步更改听写快捷键。若与其他应用冲突，在设置中更改。初始先试纯转写，再启用 AI 整理。

首次引导默认准备 **Qwen3-ASR-1.7B Q8_0 + Gemma 4 E2B MLX 4bit**，只包含一个 ASR 模型。Hugging Face 标注为默认方式，ModelScope 标注为国内推荐，并提供第三方 Hugging Face 镜像 hf-mirror.com。用户选源后点击“下载这两个模型”，总量约 6.89 GB，建议至少预留 8 GB 空间。也可通过辅助入口使用已有模型，或先选择 Apple Speech。

默认保存到应用数据目录的独立 `models/recommended/` 子目录，macOS 为 `~/Library/Application Support/com.speakmore.desktop/models/recommended/`；可改为其他绝对路径。模型不会散放在配置目录根部。下载时自动创建目录，展示进度，可取消、换源重试，已完整下载的文件会复用，未完成文件重新下载。完成后自动填写识别和润色路径；引导完成前实际加载两个模型，失败时保留引导和错误。AI 整理仍默认关闭，用户可先测试纯转写。

“设置 → 本地模型”保留同一下载入口，“设置 → 关于”可重新打开首次引导并查看许可证。素材二次核验见 [asset-license-audit.md](docs/asset-license-audit.md)。开发包仍依赖本项目已准备的运行时，不宣称可在另一台没有运行时的 Mac 上独立运行。

Ollama 默认地址为 `http://localhost:11434/v1`，模型名为 `qwen3:4b`；这只是配置默认值，应用不会自动安装 Ollama 或下载模型。可以改成已安装的模型，也可以填写自己的云端模型服务。

Mac 的“设置 → 通用 → 指定应用仅复制”可以选择已安装应用，保存后生效。在这些应用中启动听写，结果只写入剪贴板，由用户手动按 Command+V 粘贴，再自行发送；不自动输入、粘贴、读取选中文字或实时修改输入框。应用规则独立于 AI 风格适配，按应用标识匹配，不依赖窗口标题。配置了规则而暂时无法识别目标时，也只复制；未选中的应用沿用原来的输出方式。该功能用于减少自动操作，不代表第三方应用的账号安全保证。

## 开发与验证

使用 Node 24 和 pnpm 11；根目录仅保留 pnpm 锁文件。Rust 使用 Cargo.lock。本 checkout 的首次 Rust 工具链及 CMake 位于被忽略的 `work/`，桌面脚本会自动复用；其他机器可以使用已有 Rust 与 CMake 环境。

本地 Gemma 使用 `runtime/` 中的 uv 项目和锁文件。首次准备运行库与引擎：

```sh
uv sync --project runtime --locked
bash scripts/prepare-asr-runtime.sh all
```

这些命令只准备推理环境和固定版本引擎，不下载模型。现阶段是项目内开发包，需要保留项目中的 `runtime/` 与 `work/runtime/`；模型目录在界面配置，不编译进程序，不随应用打包。

```sh
pnpm install --frozen-lockfile
pnpm run test
pnpm run lint
pnpm run build
pnpm run desktop:dev
pnpm run desktop:build
```

`desktop:build` 只生成并复制 `.app` 到本项目 `outputs/`。不使用 npm/npx；如需 Python 工具，只通过 uv 管理和执行，不更改系统 Python。

版本固定 `0.0.1`，没有自动发版或提交 Git 流程。开发计划见 `docs/development-plan.md`。模型输出质量、实际语音识别和端到端延迟需通过真实语音试用评估，单元测试不代替这些结果。

## 来源

- 基座：https://github.com/tover0314-w/opentypeless
- 研究参考：https://github.com/TypeWhisper/typewhisper-mac 、https://github.com/RohitAg13/openWispr
- 界面规则参考：https://github.com/Caho1/open-claude-ui

保留原 MIT LICENSE 和 THIRD_PARTY_NOTICES.md。其他两个语音项目仅作研究参考，未整体复制其实现。`reference/`、`work/`、`outputs/` 和本地数据库不进入版本控制。

### 输入统计与输出检查

“历史记录 → 输入统计”支持按日、周（周一开始）、月及自定义起止时间查看速度、字符数、累计用时、有效次数和趋势，并可点击时段查看对应记录。每次输入结束不弹出速度提示。速度统一显示为“字符/分钟”；平均速度使用最终文本的非空白 Unicode 字符总数除以完整输入用时之和（分钟）；仅复制模式截止到剪贴板写入完成。准备、录音、停止后的等待、识别收尾和润色耗时可在详情中查看。识别可能与录音重叠，识别收尾不代表完整推理时间；润色计时可能包含同步流式输出，不与结束后等待重复相加。

统计只使用当前保留的有效历史记录（最多 5000 条），旧记录不补算；关闭历史、清空记录或自动过期会影响可用统计。失败、取消、空结果、部分输出和非听写生成内容不计入速度。

本地识别在推理前检查 PCM 音频活动，录音处理流程也在接收识别结果前检查音频活动，避免静音时将模型提示内容作为输入。该检查忽略直流偏置、低电平噪声和短促脉冲，不是完整的语音活动识别模型；较强背景噪声及很轻的说话声仍需实际麦克风验收。模型的空语音标记和未完成语言头不会成为正文。输出前还会清除开头的孤立标点，保留引号、括号、负数、小数和标签等有意义的前缀。

### macOS 使用前授权

Uttervia 在每次启动听写、翻译或语音提问前，直接检查当前进程的麦克风和辅助功能授权；两项均已授权才允许开始，包括仅复制模式。主窗口缺少授权时显示不可关闭的红色提示，并分别提供授权和重新检查按钮，设置与历史记录仍可访问。首次引导不能跳过这两项授权。返回应用及主窗口可见时会刷新状态；仅检测权限不会录音或自动弹出授权请求。

权限以系统 API 的实际检查结果为准，不能仅凭系统设置中的旧应用条目判断授权成功。当前开发包仍采用临时签名，重新构建可能使旧授权失效；固定签名方案尚未加入。授权操作需用户在系统界面完成，程序不会修改系统权限数据库。

### Uttervia 更名兼容性

应用已由 Speakmore 更名为 Uttervia，GitHub 仓库为 https://github.com/xinyang20/Uttervia，开发包输出为 `outputs/Uttervia.app`，版本保持 `0.0.1`。为继续读取已有设置、模型路径、历史、词典和服务密钥，保留内部 Bundle ID `com.speakmore.desktop`、数据库文件名 `speakmore.db` 和钥匙串服务名 `Speakmore`；无需移动或清空用户数据。新应用注册 `uttervia://`，同时保留旧 `speakmore://` 协议的系统注册。重新构建后的 macOS 权限仍需以系统实际检测为准。
