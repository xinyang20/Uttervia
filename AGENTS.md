# Speakmore 开发约定

- 用户沟通默认简体中文；代码沿用现有 TypeScript/Rust 风格。
- 版本固定 `0.0.1`，除非用户明确要求，不自动升级版本、不提交或推送 Git。
- Node 使用 pnpm；使用 `pnpm run`、`pnpm exec`，保留 `pnpm-lock.yaml`，不用 npm/npx。
- Python 只使用 uv 高层命令，不直接调用 python/pip，不操作系统 Python 环境。本地 Gemma 推理使用 `runtime/` 独立 uv 环境，应用通过 `uv run --locked --offline` 启动。
- `reference/` 仅用于源码研究，不修改参考仓库；`work/` 用于本地工具链和中间文件；这两个目录不提交。
- 应用基于 OpenTypeless 的 MIT 源码，保留 LICENSE 和 THIRD_PARTY_NOTICES.md。
- 先满足中英文日常语音写作和个人风格需求；不为罕见、低影响情况增加复杂架构。
- 个性化仅从用户明确保存的修改学习，数据本地保存；启用云端润色时明确说明相关样例会发送至所选服务商。
- 交付需要核验前端检查、Rust检查、版本一致性和可启动的Mac包；区分自动验证与尚未实测的语音识别质量。
- UI 参考 OpenClaude UI 的表面层次、圆角和文本对齐规则，保留自己的青绿色；不引入其整套动效或与本应用无关的交互。
- 开发试用 `.app` 保留在本项目 `outputs/`，不复制到 Applications。
