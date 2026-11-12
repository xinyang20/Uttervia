# Uttervia 本地 MLX worker

版本固定为 `0.0.1`。随包的 `bootstrap.json` 指定 uv 发行包和托管 CPython 版本，`uv.lock` 锁定 MLX 等 Python 依赖。应用在第一次启用本地文字功能时自动准备专用环境。之后使用已安装的组件离线运行。日常听写仅使用语音引擎和语音模型。

在源码目录开发时使用独立的 `runtime/.venv`。首次安装开发依赖使用 `uv sync --project runtime --locked`，随后可离线启动 worker。

```sh
uv run --project runtime --locked --offline python runtime/worker.py
```

模型目录由调用方通过 `load.model_path` 提供。只接受现有本地目录，权重原地只读，使用官方 `mlx-lm` 的内存加载和 `sanitize`，不移动、复制、转换或重新保存权重。环境固定 `HF_HUB_OFFLINE=1`、`TRANSFORMERS_OFFLINE=1`，tokenizer 加载指定 `local_files_only=True`。缺文件时返回错误，不自动下载。

## 逐行 JSON 协议

stdin 每行一个请求，stdout 每行一个响应。日志及第三方库输出进入 stderr。可选 `id` 原样回传；请求串行处理。

| 请求 | 响应 |
| --- | --- |
| `{"op":"load","model_path":"/existing/model"}` | `ready`，包含引擎版本、模型路径和加载耗时 |
| `{"op":"polish","system_prompt":"...","user_prompt":"...","max_tokens":512}` | 多条 `chunk`，最后 `done` |
| `{"op":"polish","messages":[{"role":"user","content":"..."}]}` | 通用聊天，同样返回 `chunk` 和 `done`，不注入润色提示词 |
| `{"op":"unload"}` | `unloaded` |
| `{"op":"quit"}` | `bye` 并退出 |

`chunk.text` 是增量纯文本，`done.text` 是完整纯文本，两者拼接一致。`done` 还含 `finish_reason`、`prompt_tokens`、`generation_tokens`、`first_token_ms` 和 `elapsed_ms`。`finish_reason=length` 表示输出长度受限，应用不能把它当作完整润色结果。错误返回 `{"event":"error","message":"..."}`，进程保持可处理后续请求。

默认 `max_tokens=2048`、`temperature=0`，可在请求中覆盖。Gemma 的 `enable_thinking` 固定为 `false`。`messages` 是通用聊天入口；`system_prompt/user_prompt` 中未提供系统提示词时，才使用 `polish_prompt.txt`。应用可复用这份提示词，并按任务添加词典、偏好或场景。

## 验证

协议和离线边界测试：

```sh
uv run --project runtime --locked python -m unittest discover -s runtime/tests
```

实际模型验收需要显式指定用户已有模型目录，需能够访问本机 Metal：

```sh
uv run --project runtime --locked python runtime/tests/acceptance_local_model.py --model-path /existing/model
```

该验收通过真实 worker stdio 协议执行五条中英文保真样例与一条通用聊天，检查流式文本拼接、结束原因以及原权重和配置文件的大小、修改时间。样例通过不代表所有真实语音内容的成文质量均已验收。
