# Uttervia 官网

面向 macOS 用户的中文静态官网。页面、样式、演示脚本和图标在 `public/`，导出与预览脚本在 `scripts/`。开发使用 Node.js 24 和 pnpm 11，脚本仅依赖 Node 标准库，无需安装软件包。

在本目录运行：

```sh
pnpm run dev
pnpm run build
pnpm run preview
```

`dev` 预览源码，保存后刷新浏览器即可。停止开发预览后可运行 `preview` 查看导出结果。两者默认使用 `http://127.0.0.1:4173/`，可用环境变量 `PORT` 指定其他端口。

`build` 从 `public/` 重新生成 `dist/`。部署时只需将 `dist/` 中的文件按原目录结构上传到个人服务器。站点使用相对资源路径，支持域名根路径和以斜杠结尾的子路径。服务器按普通静态文件提供访问即可。

## 发布安装包

下载按钮指向 [GitHub 最新版 macOS 安装包](https://github.com/xinyang20/Uttervia/releases/latest/download/Uttervia.dmg)。发布提交推送到 `main` 后，GitHub Actions 自动上传 `Uttervia.dmg`，每版沿用同一文件名。发布新版本时无需重新构建官网。页面加载时由 `release.js` 读取 GitHub API 的最新 Release，显示版本号、发布日期和 `Uttervia.dmg` 的实际大小，同一浏览器会话内只请求一次。仓库未公开、没有 Release 或请求失败时，页面不显示版本号，安装包大小沿用页面中写好的约值。“版本说明”链接打开同一 Release 的页面。[GitHub Release 链接说明](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)

## 素材

站点图标来自项目的 `src/assets/uttervia.svg`。首页和“三个快捷键”中的窗口与浮窗示意由 HTML 和 CSS 绘制，浮窗的尺寸、配色和文案对照 `src/components/Capsule/` 中的实际界面。演示使用预设文本在浏览器中播放，不申请麦克风权限。系统开启“减少动态效果”时不自动播放，点击按钮直接显示结果。

页面中的许可证链接指向 `public/LICENSE.txt`，内容与仓库根目录的 `LICENSE`（GPL-3.0）保持一致。
