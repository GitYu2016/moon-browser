# Moon Browser

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

通过本地脚本或 MCP 客户端操作 macOS 上的 Moon。客户端首次连接时需要在 Moon 中授权，浏览器权限和配置文件由 Moon 管理。 由 Ocebase 开发。

![Agent 正在控制 Moon 的 Little Window，页面叠加蓝色光场和点阵，底部有接管和终止任务按钮](docs/images/little-window-agent-control.png)

*实拍于 Agent 填写本地演示表单并保持连接时。*

## 仓库内容

| 组件 | 源码 |
| --- | --- |
| Agent Skill、指南和示例 | [Moon Browser Skill](Integrations/MoonBrowser/skills/moon-browser/) |
| `moon` CLI、Node.js 脚本运行器和 MCP 启动器 | [CLI 入口](Integrations/MoonBrowser/package/moon-browser/src/run.mjs) |
| JavaScript SDK | [SDK 入口](Integrations/MoonBrowser/package/moon-browser/src/index.mjs) |

原生 MCP 服务、Little Window 和 Agent 控制叠层由 macOS 应用提供。本仓库包含客户端工具。

## 快速开始

打开兼容版本的 Moon，在设置中启用 MCP。运行应用自带的启动器，按 Moon 的提示授权。如有需要，在授权后重新运行 `capabilities`。

```sh
moon='/Applications/MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
"$moon" doctor
"$moon" capabilities
```

在 `moon run` 脚本中，`moon.createTask()` 需要 `task.window` 能力。它使用当前工作区的默认配置文件打开 Little Window，无需创建侧栏 Space。任务完成后用 `task.close()` 关闭该任务的窗口。MCP 客户端可使用 `moon mcp` 作为 stdio 入口。

参阅[中文安装指南](Integrations/MoonBrowser/skills/moon-browser/references/guide-zh-CN.md)、[英文安装指南](Integrations/MoonBrowser/skills/moon-browser/references/guide-en.md)或 [SDK 文档](Integrations/MoonBrowser/package/moon-browser/README.md)。

## 从源码运行

使用 Node.js 22.13 或更新版本，并指定 Moon 的 MCP 设置中显示的可执行文件和套接字路径。客户端没有 npm 依赖。

```sh
cd Integrations/MoonBrowser/package/moon-browser
export MOON_EXECUTABLE='/absolute/path/to/MoonBrowser.app/Contents/MacOS/Moon'
export MOON_SOCKET='/absolute/path/to/device/mcp.sock'
node src/run.mjs doctor
node src/run.mjs capabilities
npm test
```

## 许可证

本仓库的客户端源码采用 [MIT 许可证](LICENSE)。该许可证允许商业使用和再分发。再分发时须保留适用的版权和许可声明。
