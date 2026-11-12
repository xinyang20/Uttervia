# Uttervia 开发约定

- 用户沟通默认简体中文；代码沿用现有 TypeScript/Rust 风格。
- 版本固定 `0.0.1`，除非用户明确要求，不自动升级版本、不提交或推送 Git。
- Node 使用 pnpm；使用 `pnpm run`、`pnpm exec`，保留 `pnpm-lock.yaml`，不用 npm/npx。
- Python 只使用 uv 高层命令，不直接调用 python/pip，不操作系统 Python 环境。本地 Gemma 推理使用 `runtime/` 独立 uv 环境，应用通过 `uv run --locked --offline` 启动。
- `reference/` 保持只读。`work/` 用于本地工具链和中间文件。这两个目录不提交。
- 应用按独立商业产品开发。分发时保留 LICENSE、THIRD_PARTY_NOTICES.md 和各组件适用许可。
- 先满足中英文日常语音写作和个人风格需求；不为罕见、低影响情况增加复杂架构。
- 个性化仅从用户明确保存的修改学习，数据本地保存；启用云端润色时明确说明相关样例会发送至所选服务商。
- 交付需要核验前端检查、Rust检查、版本一致性和可启动的Mac包；区分自动验证与尚未实测的语音识别质量。
- UI 使用青绿色主色、低对比表面、圆角控件和左对齐表单。常用选项直接显示，次要设置使用带文字的按钮和尾部线形折角，长篇明细按需打开。折叠入口不使用实心三角。
- 开发试用 `.app` 保留在本项目 `outputs/`，不复制到 Applications。
