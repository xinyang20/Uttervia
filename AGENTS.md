# Uttervia 开发约定

- 用户沟通默认简体中文；代码沿用现有 TypeScript/Rust 风格。
- 当前版本为 `0.0.3`。只有用户明确要求迭代版本时才更新版本号，并同步前端、Tauri 和 Cargo 的版本。`runtime/` 的依赖没有变化时不改其版本号，否则用户需要重新下载文字处理环境。除非用户明确要求，不提交或推送 Git。
- `Release V<主版本>.<次版本>.<修订号>` 是正式发布专用的提交标题。普通开发提交不得使用。仅在用户明确要求发布时，以已确认的版本填写标题（例如 `Release V0.0.1`），正文写给下载用户，说明本版变更。发布请求本身不授权递增版本号。
- 发布提交推送到 `main` 后，GitHub Actions 为该提交构建 Apple Silicon 安装包。Release 名称使用提交标题，说明使用完整提交消息，附件固定为 `Uttervia.dmg`，供官网的 `releases/latest/download/Uttervia.dmg` 链接使用。
- 应用内更新提醒读取 Release 附带的 `latest.json`，由 `release/make-latest.sh` 根据 `release/updates.json` 生成。平时把面向使用者的变更写在 `unreleased`；准备发布提交时，把它改为 `releases` 中的对应版本条目（中文 `zh-Hans` 与英文 `en` 各 3 至 5 条），并清空 `unreleased`。缺少说明时发布会停止。
- `minimumVersion` 是仍可使用的最低版本，低于它的版本会被强制更新。只在严重安全问题、数据损坏风险或旧版已无法工作时提高，且必须由用户明确要求。误设后替换最新 Release 的 `latest.json` 附件即可撤回。
- 改变本地数据库或设置结构时，提高 `src-tauri/src/data_upgrade.rs` 的 `DATA_VERSION`，升级前会自动备份旧数据。
- Node 使用 pnpm；使用 `pnpm run`、`pnpm exec`，保留 `pnpm-lock.yaml`，不用 npm/npx。
- Python 只使用 uv 高层命令，不直接调用 python/pip，不操作系统 Python 环境。开发测试使用 `runtime/` 已有的独立 uv 环境。Mac 包仅附文字处理脚本和固定版本清单，首次启用本地文字功能时由应用自动安装专用环境，此后通过 `uv run --locked --offline` 启动。普通听写应独立工作。
- `reference/` 保持只读。`work/` 用于本地工具链和中间文件。这两个目录不提交。
- Uttervia 是免费开源的中英文语音输入软件，以 Typeless 等工具的听写和编辑体验为对标目标。应用功能免费提供，不设置付费订阅或增值功能。用户可自行接入第三方服务，费用由服务商收取。
- 项目源码采用 GNU GPL 第 3 版（GPL-3.0-only）。分发时保留 LICENSE、THIRD_PARTY_NOTICES.md 和各组件适用许可。
- 先满足中英文日常语音写作和个人风格需求；不为罕见、低影响情况增加复杂架构。
- 个性化仅从用户明确保存的修改学习，数据本地保存；启用云端润色时明确说明相关样例会发送至所选服务商。
- 交付需要核验前端检查、Rust检查、版本一致性和可启动的Mac包；区分自动验证与尚未实测的语音识别质量。
- UI 使用青绿色主色、低对比表面、圆角控件和左对齐表单。常用选项直接显示，次要设置使用带文字的按钮和尾部线形折角，长篇明细按需打开。折叠入口不使用实心三角。
- Mac 开发试用包固定为 `outputs/Uttervia.app`。使用 `pnpm run desktop:build` 打包：新包通过签名和压缩包校验后替换旧包，随后删除本次的临时构建，包括 `outputs/.package.*` 暂存目录、校验用的 `Uttervia.zip`（含 `outputs/` 中旧版本留下的副本）和 `src-tauri/target/release/bundle/macos` 中的副本。构建完成后，项目内只保留这一份 Uttervia 应用，不复制到 Applications。发布用的 `outputs/Uttervia.dmg` 由 `scripts/package-dmg.sh` 单独生成，不属于临时构建。
- 本地检查命令：前端运行 `pnpm run lint`、`pnpm exec tsc --noEmit -p tsconfig.json`、`pnpm run format:check`、`pnpm run test`；Rust 在 `src-tauri/` 下设置 `CARGO_HOME=work/toolchain/cargo`、`RUSTUP_HOME=work/toolchain/rustup` 并把 `work/toolchain/cargo/bin` 加入 PATH 后运行 `cargo fmt --check`、`cargo test --lib`。本地工具链未安装 clippy。
