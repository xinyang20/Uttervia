# Uttervia

免费开源的 Mac 中英文语音输入工具。在任意输入框里直接听写、语音改字、即时翻译，识别与文字整理默认都在你的 Mac 上本地完成。

[下载 macOS 版](https://github.com/xinyang20/Uttervia/releases/latest/download/Uttervia.dmg) · [版本说明](https://github.com/xinyang20/Uttervia/releases/latest) · [问题反馈](https://github.com/xinyang20/Uttervia/issues) · [开源协议](LICENSE)

---

## 核心功能

- **任意输入框直接听写**：在邮件、文档、浏览器、聊天框和终端里开口就写。支持中文、英文和中英混说，长段口述无需久等，说完立刻出字。
- **AI 整理（可选）**：默认输出原始识别结果；开启后，本地模型会自动去掉口头语、补全标点，并按个人词典修正人名和术语。
- **选中文字，开口就改**：选中任意文字后说出修改要求——无论是精确换字（如“把王力的力改成立春的立”）还是重写语气（如“改得简洁一点”），都能一步完成，并支持撤销或记住新词条。
- **说中文，直接输入外文**：按下翻译快捷键说中文，直接向输入框输出英文、日文、韩文、法文、德文等译文。
- **本地运行，无需账号**：默认使用本地语音模型（Qwen3-ASR / Fun-ASR-Nano）和本地文字模型（Gemma 4 E2B），也支持 macOS 自带的 Apple Speech。下载模型后可完全离线使用。
- **按需接入第三方服务**：可在设置中配置自己的云端语音或大模型 API，费用由对应服务商收取。开启云端润色时，所选风格说明与相关修改样例会一并发送至该服务商。
- **日常实用细节**：支持个人词典、仅从主动保存的修改样例中学习个人风格、指定应用仅复制（不自动输入）、听写历史与输入统计、独立麦克风选择、中英文界面与全局快捷键自定义。

## 默认快捷键

| 功能 | 默认快捷键 | 说明 |
| --- | --- | --- |
| 听写 | `⌃⇧Space` | 按一下开始、再按一下结束（可在设置中切换为按住说话） |
| 语音改字 / 改写 | `⌃⇧.` | 用语音修改当前选中的文字 |
| 语音翻译 | `⌃⇧/` | 口述并直接向输入框输出目标语言译文 |

所有快捷键均可在设置中自定义，避免与其他软件冲突。

## 下载与安装

### 系统要求

- **芯片**：Apple Silicon（M 系列）Mac
- **系统版本**：本地听写需要 macOS 13.3 或更高版本；本地 AI 整理、翻译和改写需要 macOS 14 或更高版本

### 安装步骤

1. 下载最新 [Uttervia.dmg](https://github.com/xinyang20/Uttervia/releases/latest/download/Uttervia.dmg)，打开后将 `Uttervia.app` 拖入「应用程序」。
2. 首次打开如遇系统安全提示（安装包尚未做 Apple 公证），请前往「系统设置 → 隐私与安全性」，在底部点击「仍要打开」。
3. 按应用引导授予「麦克风」和「辅助功能」权限，勾选所需模型，点击「下载所选模型」。语音和文字模型默认全选，支持断点续传。
4. 在任意输入框按下 `⌃⇧Space` 开始听写。

### 更新

应用启动后和之后每 24 小时从 GitHub 读取版本信息，有新版本时显示更新内容和下载入口，可在「设置 → 关于」关闭自动检查。更新时退出应用，用新版 `Uttervia.app` 替换旧版即可，历史、词典和设置会保留。首次打开新版可能需要再次点击「仍要打开」；如果提示辅助功能未授权，请先在系统设置的辅助功能列表中删除旧的 Uttervia，再重新添加。

仅听写可只选语音模型（约 2.52 GB）。文字处理模型约 4.37 GB，另需约 150 MB 运行组件。语音模型就绪后即可先开始听写。在「设置 → 本地模型」勾选要操作的模型，可一起加载、卸载或补充下载。点击「重新设置」可换用推荐模型，也可以展开「已有模型与路径」选择本机文件。

启动时优先加载本地语音模型。启用本地 AI 整理后，Uttervia 会在后台加载已安装的文字模型。关闭 AI 整理时，使用翻译或改写等功能才会按需加载文字模型。

## 从源码构建

### 环境要求

- macOS（Apple Silicon）
- Node.js 24、pnpm 11
- Rust 工具链与 CMake
- uv（仅在单独开发或测试 `runtime/` 下的 Python 脚本时需要）

### 常用命令

```sh
# 准备本地语音引擎（打包前需执行一次）
bash scripts/prepare-asr-runtime.sh all

# 安装前端依赖
pnpm install --frozen-lockfile

# 启动桌面端开发模式
pnpm run desktop:dev

# 构建本地可运行的 macOS 应用（产物位于 outputs/Uttervia.app）
pnpm run desktop:build
```

测试与检查：

```sh
pnpm run test
pnpm run lint
pnpm run build
```

- 单独开发 `runtime/` 中的 Python 脚本时，可使用 `uv sync --project runtime --locked` 准备独立环境。
- 官网源码位于 [`website/`](website/README.md)，项目路线图与规划见 [开发计划](docs/development-plan.md)。

## 开源协议

Uttervia 全部功能免费提供，不设付费订阅。项目源码采用 [GNU 通用公共许可证第 3 版（GPL-3.0-only）](LICENSE) 开源；第三方组件与模型的许可说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
