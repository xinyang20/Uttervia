# Speakmore 素材与许可证二次核验

核验日期：2026-10-27。范围为当前 checkout 的应用代码、前端资源、图标、字体、锁定依赖、可选推理引擎和初始化推荐模型。结论用于本项目开发与本机试用；它不是对所有司法辖区、商标、专利、训练数据或未来上游变更的无风险保证。

## 已处理的实际问题

1. 删除 `src/assets/app-icons/reference/` 中 33 个第三方品牌位图及其导入清单。这些图片虽随上游源码出现，但没有单独的品牌授权记录。应用改用 Lucide 的通用类别图标；显示应用名称只用于识别目标应用，不表示合作或背书。
2. 保留 OpenTypeless 原 MIT 许可证与版权声明，补充依赖许可证清单、实际文本以及缺失文本的上游来源。应用“设置 → 关于”可查看，Mac 包同时携带许可资源。
3. 首次使用只推荐一个 ASR：`ggml-org/Qwen3-ASR-1.7B-GGUF` 的 Q8_0 文件和同版本 mmproj。润色使用本项目已采用的 `lmstudio-community/gemma-4-E2B-it-MLX-4bit`。两者都附有明确的 Apache-2.0 许可依据。
4. 没有选择 `mlx-community/gemma-4-e2b-it-4bit`：其模型卡仍标记 `license: gemma`，与 Google 官方 Gemma 4 的 Apache-2.0 标记不一致。不要把所有名称含 Gemma 的仓库都当作同一授权。
5. Fun-ASR-Nano 保留手动加载兼容性，但不进入默认下载清单。其自定义模型协议不能由推理引擎的 Apache-2.0 许可代替。

## 素材与来源

| 项目 | 当前核验依据 | 处理与边界 |
| --- | --- | --- |
| OpenTypeless 基座代码及文本 | [上游 MIT LICENSE](https://github.com/tover0314-w/opentypeless/blob/main/LICENSE)，本项目 `LICENSE` 保留原版权 | 可以按 MIT 使用和修改，分发须携带版权和许可；对本项目修改不冒用上游背书 |
| Speakmore 波形图标 | `src/assets/speakmore.svg`、`src-tauri/icons/app-icon.svg` 的几何路径 | 构建图标由本项目 SVG 重新生成；不使用第三方品牌位图 |
| Lucide 类别图标 | 已安装 `lucide-react` 许可证，包含 ISC 与所继承 Feather 图标的 MIT 声明 | 许可文本纳入 `licenses/DEPENDENCIES.txt` |
| 页面字体与装饰 | CSS 系统字体栈和内联几何箭头 | 无随包外部字体文件、图片库、音频素材或视频素材 |
| OpenClaude UI 参考 | 本项目的表面层次、圆角、对齐规则说明 | 当前资源中未引用其品牌图片、字体或远程资源；没有借此主张品牌授权 |
| TypeWhisper / OpenWispr | `reference/` 仅供研究；构建与应用源码无该目录导入 | 不随包分发；特别不能把参考项目的许可证替换成本项目 MIT |
| Qwen3-ASR-1.7B | [原始模型卡](https://huggingface.co/Qwen/Qwen3-ASR-1.7B)、[Apache-2.0 文本](https://github.com/QwenLM/Qwen3-ASR/blob/main/LICENSE)、[ggml-org 转换说明](https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF) | GGUF 与 mmproj 成对下载；保存 Apache-2.0 文本和来源说明；不包含第二个 ASR 模型 |
| Gemma 4 E2B MLX 4bit | [Google 官方模型卡](https://ai.google.dev/gemma/docs/core/model_card_4)、[实际使用的转换仓库](https://huggingface.co/lmstudio-community/gemma-4-E2B-it-MLX-4bit) | 官方和所选转换仓库均标注 Apache-2.0；不把此结论外推到其他 Gemma 代次或转换仓库 |
| llama.cpp / audio.cpp / MLX LM | 固定引擎版本、已安装包及上游许可证 | 引擎代码许可与模型权重许可分别核验；项目运行时不等于可独立分发的完整安装包 |
| Rust、Node、Python 依赖 | 当前锁文件、已安装包元数据和许可证 | 完整清单见 `licenses/dependency-inventory.json`；包含开发依赖和非 macOS 平台依赖，数量不等于实际链接数量 |

## 下载源核验

Hugging Face 为默认来源；ModelScope 标注“国内推荐”；`hf-mirror.com` 明确标注为第三方 Hugging Face 镜像。三种选择都访问固定仓库和固定文件清单，不接受任意远程脚本、动态 Python 源码或未经核验的模型名。下载文件保留原内容，不做转换。运行时禁用模型远程代码执行。

本次读取了 Hugging Face 和 ModelScope 的文件列表，所需文件名及大小对应。默认组合约 6.89 GB。Hugging Face 镜像的模型说明文件可访问。网络连通性随时间和地区变化；不把“国内推荐”表述为速度或长期可用性保证。

下载时检查响应状态、预期字节数及 GGUF / Safetensors / JSON 格式。完整文件可在重试时复用；未完成文件重新下载，未声称具备字节级断点续传或密码学真实性证明。两个模型准备完成后才公开为完整模型目录。

## 依赖许可与剩余边界

当前清单含 44 个 Node 生产依赖、251 个 Node 开发依赖、696 个 Rust 解析依赖（含其他平台、构建和测试）、34 个可选 Python 运行时包及 2 个引擎。所有条目都有许可声明和已收集的许可材料，但材料来源的完整程度并不相同。`@humanfs/types`、`linux-keyutils`、`tao-macros` 按包内明确声明补充标准 Apache-2.0 全文；`stackback` 按包内 MIT 声明补充标准文本，同时保留其 `formatstack.js` 中完整的 V8 BSD 版权声明。未编造这些包未提供的单独版权记录。`natural-compare` 保留上游 README 的作者和许可声明，并附标准 MIT 全文。这些补充方式在来源清单的 basis 字段或文本开头明确说明。

`licenses/DEPENDENCIES.txt` 保留实际获得的版权和许可文本；`licenses/upstream/sources.json` 记录补充文本来源。优先使用软件包对应的源码修订；少数包缺少发布版本内的独立许可文件，补充当前上游许可时会保留 URL，不能把当前上游文本描述为已精确核验旧版全文。依赖清单中无独立文本的条目会明确保留提示。

MPL-2.0 组件（例如 CSS 解析相关 Rust 依赖和 tqdm 的相关部分）不能简单改称 MIT。本项目未修改这些第三方文件，许可与获取对应版本源码的位置随包提供；若将来修改或分发它们，需继续满足其文件级源代码提供义务。对于提供 MIT / Apache-2.0 / LGPL 多种选择的依赖，本项目按允许的 MIT 或 Apache-2.0 分支使用，不推定必须选择 LGPL。

模型开源协议不保证训练数据、模型输出、商标或专利不存在第三方争议。Speakmore 名称未做全球商标检索；用户输入、用户词典及已有模型的来源不在此次素材授权结论内。外部云服务的账号、API 使用及服务条款也不由源码 MIT 许可授予。若开展公开商业发行，仍应对实际分发物、目标市场和届时条款进行最终审查。

## 本轮验证

- 三种下载源上的 Qwen 主文件和 Gemma 权重共六个地址均返回 HTTP 206；读取前 16 字节确认文件头，服务器返回的完整大小与清单一致。没有重复下载整套 6.89 GB 权重，因此不声称完成真实网络全量下载验收。
- 本地 HTTP 测试覆盖两个模型目录的保存、格式检查、失败后复用完整文件、取消不发布半成品、已有目录不覆盖。前端测试覆盖默认组合、三源标注、来源和路径传递、取消、失败反馈及两个模型路径填写。
- Mac 开发包成功构建并通过临时签名验证。实际窗口显示三源、默认 models 子目录和默认模型组合；原有两个本地模型显示已加载。新包的麦克风和辅助功能授权未确认，本轮未进行语音录入和跨应用输出验收。
