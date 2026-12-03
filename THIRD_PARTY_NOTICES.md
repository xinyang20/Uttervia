# Third-Party Notices

## Uttervia integration and assets

Uttervia incorporates code originally distributed under the following MIT notice. This notice applies to those portions.

```text
MIT License

Copyright (c) 2025 OpenTypeless Contributors
Copyright (c) 2026 Uttervia Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The inherited third-party app-logo bitmaps have been removed. App categories now use lucide-react icons; its ISC license and the MIT notice for inherited Feather icons are included in licenses/DEPENDENCIES.txt. Uttervia uses its own geometric waveform SVG and system fonts, without bundling third-party brand artwork or font files.

The complete installed dependency inventory is licenses/dependency-inventory.json; license texts are in licenses/DEPENDENCIES.txt and supplementary upstream files in licenses/upstream/. It includes development and other-platform dependencies, not just those linked into this macOS build. MPL-2.0 components remain under MPL-2.0; corresponding source versions are available at the repository and crates.io links in the inventory. These third-party sources are not modified by Uttervia.

## Website font

The website in `website/` is not part of the application package. It serves a subset of Noto Serif SC, copyright 2017-2024 Adobe, licensed under the SIL Open Font License 1.1: https://github.com/notofonts/noto-cjk . The subset keeps the copyright and license fields in the font file and is accompanied by the full license in `website/public/fonts/OFL.txt`.

## Personal dictionary pronunciation matching

- pinyin 0.11.0, released 2026-01-01, MIT: https://docs.rs/crate/pinyin/0.11.0 and https://github.com/mozillazg/rust-pinyin/tree/v0.11.0 . Uttervia enables only `plain` and `with_tone_num_end`, uses the default reading of each character, and does not enumerate polyphonic readings. The upstream license is preserved in `licenses/upstream/pinyin--0.11.0.txt` and `licenses/DEPENDENCIES.txt`.

## Default downloaded models

- Qwen3-ASR-1.7B: original weights by Qwen, Apache-2.0, https://huggingface.co/Qwen/Qwen3-ASR-1.7B . Q8_0 GGUF conversion and audio projector by ggml-org, https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF .
- Gemma 4 E2B: original model by Google, Apache-2.0, https://ai.google.dev/gemma/docs/core/model_card_4 . Selected MLX 4bit conversion: https://huggingface.co/lmstudio-community/gemma-4-E2B-it-MLX-4bit , whose model card also declares Apache-2.0.

The user can select existing weights or start a model download. First enabling local text processing also downloads the selected text model if it is missing. Downloaded files are unmodified and accompanied by Apache-2.0 terms and source attribution. Hugging Face is the default source, ModelScope is recommended for users in China, and hf-mirror.com is identified as an independent third-party mirror. Repository hosting is not an endorsement or a separate grant of model rights. No second ASR model is downloaded by default.

The distinct mlx-community/gemma-4-e2b-it-4bit repository currently declares a different license marker and is not the recommended download. Fun-ASR-Nano has its own model license and is also excluded from default downloads. See docs/asset-license-audit.md for scope and limitations.

## Optional local inference engines

The Apple Silicon application includes the two speech engines and their licenses in `Contents/Resources/engines/`. When the user first enables local text processing, Uttervia downloads a pinned uv wheel from PyPI, a managed CPython distribution from Astral and the Python wheels listed in `runtime/uv.lock`. The uv distribution includes MIT and Apache-2.0 licenses. CPython and its installed packages retain their own license files. Model weights are obtained separately.

- llama.cpp b11887, copyright 2023–2026 The ggml authors, MIT: https://github.com/ggml-org/llama.cpp/releases/tag/b11887 . Runtime license: `Contents/Resources/engines/llama/LICENSE`.
- audio.cpp v0.9.2-drama3-base-small, copyright 2026 ShugoAI LLC, Apache-2.0: https://github.com/0xShug0/audio.cpp/releases/tag/v0.9.2-drama3-base-small . Runtime license: `Contents/Resources/engines/audio/LICENSE`.
- MLX LM 0.32.2, copyright Apple Inc., MIT: https://github.com/ml-explore/mlx-lm . The distribution license accompanies the downloaded Python package.

The downloaded Fun-ASR-Nano single-file GGUF uses the FunASR Model Open Source License Agreement v1.1, independently of audio.cpp's Apache-2.0 license. Qwen3-ASR and Gemma model files remain in the directory selected by the user.

Uttervia includes the following components for managed-cloud Ogg/Opus audio. The Opus codec is built statically into the desktop application; end users do not need to install a system codec. Building the desktop application requires Rust 1.82 or newer and CMake 3.16 or newer.

## opusic-c 1.6.1

Copyright (c) 2024, Douman

BSD 3-Clause License

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## opusic-sys 0.7.3 and bundled Opus 1.6.1

Copyright 2001-2023 Xiph.Org, Skype Limited, Octasic, Jean-Marc Valin, Timothy B. Terriberry, CSIRO, Gregory Maxwell, Mark Borgerding, Erik de Castro Lopo, Mozilla, Amazon

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

- Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
- Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
- Neither the name of Internet Society, IETF or IETF Trust, nor the names of specific contributors, may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

Opus is subject to the royalty-free patent licenses listed by the Xiph.Org Foundation, Microsoft Corporation, and Broadcom Corporation in the upstream Opus `COPYING` file.

## ogg 0.9.2

Copyright (c) 2016-2017 est31 <MTest31@outlook.com> and contributors
Copyright (c) 2002-2015 Xiph.org Foundation

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

- Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
- Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
- Neither the name of the Xiph.org Foundation nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE FOUNDATION OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
