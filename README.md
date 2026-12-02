# Moon Browser

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

Use Moon on macOS from a local script or an MCP client. Moon asks for approval on first connection and keeps control of browser permissions and profiles. Developed by Ocebase.

![A Moon Little Window under active agent control, with a blue light field, a dot grid, and Take Over and End Task buttons](docs/images/little-window-agent-control.png)

*Captured in Moon while the agent filled a local demo form and remained connected.*

## What's included

| Component | Source |
| --- | --- |
| Agent Skill, guides, and examples | [Moon Browser Skill](Integrations/MoonBrowser/skills/moon-browser/) |
| `moon` CLI, Node.js script runner, and MCP launcher | [CLI entry point](Integrations/MoonBrowser/package/moon-browser/src/run.mjs) |
| JavaScript SDK | [SDK entry point](Integrations/MoonBrowser/package/moon-browser/src/index.mjs) |

The native MCP server, Little Window, and agent-control overlay are part of the macOS app. This repository contains the client tools.

## Get started

Open a compatible Moon build and enable MCP in Moon's settings. Run the bundled launcher and approve the client in Moon when prompted. Run `capabilities` again after approval if needed.

```sh
moon='/Applications/MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
"$moon" doctor
"$moon" capabilities
```

In a `moon run` script, `moon.createTask()` requires the `task.window` capability and opens a Little Window in the current workspace's default profile without creating a sidebar Space. When the task is done, `task.close()` closes its windows. Use `moon mcp` as the stdio entry point for an MCP client.

See the [English setup guide](Integrations/MoonBrowser/skills/moon-browser/references/guide-en.md), [中文安装指南](Integrations/MoonBrowser/skills/moon-browser/references/guide-zh-CN.md), or [SDK documentation](Integrations/MoonBrowser/package/moon-browser/README.md).

## Run from source

Use Node.js 22.13 or later and the executable and socket paths shown in Moon's MCP settings. The client has no npm dependencies.

```sh
cd Integrations/MoonBrowser/package/moon-browser
export MOON_EXECUTABLE='/absolute/path/to/MoonBrowser.app/Contents/MacOS/Moon'
export MOON_SOCKET='/absolute/path/to/device/mcp.sock'
node src/run.mjs doctor
node src/run.mjs capabilities
npm test
```

## License

The client source in this repository is distributed under the [MIT License](LICENSE). The license permits commercial use and redistribution with the applicable copyright and permission notices included.
