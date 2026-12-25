# Uttervia 官网

面向 macOS 用户的中英文静态官网，正式网址为 https://uttervia.xinyang20.cn/ 。中文首页和隐私说明是 `public/index.html`、`public/privacy.html`，英文版位于 `public/en/`，两种语言共用样式、演示脚本和图标。导出与预览脚本在 `scripts/`。开发使用 Node.js 24 和 pnpm 11，脚本仅依赖 Node 标准库，无需安装软件包。

在本目录运行：

```sh
pnpm run dev
pnpm run build
pnpm run preview
```

`dev` 预览源码，保存后刷新浏览器即可。停止开发预览后可运行 `preview` 查看导出结果。两者默认使用 `http://127.0.0.1:4173/`，可用环境变量 `PORT` 指定其他端口。

`build` 从 `public/` 重新生成 `dist/`。部署时只需将 `dist/` 中的文件按原目录结构上传到个人服务器。站点使用相对资源路径，服务器按普通静态文件提供访问即可，目录地址（如 `/en/`）需返回其中的 `index.html`。canonical 链接、语言版本链接、分享卡片图片地址、`robots.txt` 和 `sitemap.xml` 使用完整网址，更换域名或部署路径时需一并修改。

## 发布安装包

下载按钮指向 [GitHub 最新版 macOS 安装包](https://github.com/xinyang20/Uttervia/releases/latest/download/Uttervia.dmg)。发布提交推送到 `main` 后，GitHub Actions 自动上传 `Uttervia.dmg`，每版沿用同一文件名。发布新版本时无需重新构建官网。页面加载时由 `release.js` 读取 GitHub API 的最新 Release，显示版本号、发布日期和 `Uttervia.dmg` 的实际大小，同一浏览器会话内只请求一次。应用内的更新提醒读取同一 Release 附带的 `latest.json`，由 `release/updates.json` 生成，不经过官网。仓库未公开、没有 Release 或请求失败时，页面不显示版本号，安装包大小沿用页面中写好的约值。“版本说明”链接打开同一 Release 的页面。[GitHub Release 链接说明](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)

## 素材

站点图标来自项目的 `src/assets/uttervia.svg`。首页和“三种语音操作”中的窗口与浮窗示意由 HTML 和 CSS 绘制，浮窗的尺寸、配色和文案对照 `src/components/Capsule/` 中的实际界面。演示使用预设文本在浏览器中播放，不申请麦克风权限，两种语言的听写演示文案在 `demo.js` 开头按页面语言选择。系统开启“减少动态效果”时不自动播放，点击按钮直接显示结果。首屏波纹背景为 `public/assets/waves.svg`。场景对比使用两个首页内的预设文本，按 `src-tauri/src/scenes.rs` 中的四个场景编写，不调用模型。

正文和标题使用衬线字体 Noto Serif SC（思源宋体的 Noto 版本），按 SIL Open Font License 1.1 授权，可免费商用、嵌入网页和随站点分发。`public/fonts/noto-serif-sc.woff2` 是仅含本站所用字符和 400–700 字重的子集，字体内保留版权与许可信息，同目录的 `OFL.txt` 附有完整许可。字体文件随站点一起部署，访问时不请求第三方字体服务。窗口和浮窗示意保留系统无衬线字体，与 macOS 和 Uttervia 的实际界面一致。

修改任何页面或 `demo.js`、`release.js` 中的文案后，运行 `pnpm run fonts` 重新生成字体子集，否则新增的汉字会改用系统宋体显示。脚本首次运行时将上游字体下载到仓库根目录的 `work/fonts/`，并通过 `uv tool run` 调用固定版本的 fonttools。

分享卡片图片 `public/assets/og-zh.png`、`og-en.png`（1200×630）和 `apple-touch-icon.png`（180×180）按站点字体和图标渲染。修改首屏标题或宣传语时，应同步更新分享卡片。

隐私说明依据应用当前的联网行为撰写，包括模型下载、本地文字环境安装、云端服务、Apple Speech、剪贴板和辅助功能的使用。应用新增或改变联网功能时，需同步更新中英文隐私说明和首页“本地运行”一节。页脚的商标声明覆盖页面提及的第三方产品名称，新增提及时一并补充。

页面中的许可证链接指向 `public/LICENSE.txt`，内容与仓库根目录的 `LICENSE`（GPL-3.0）保持一致。
