# Moon Browser tools for agents

Use Moon's macOS browser from local Node scripts or an MCP client. The client tools connect to a running Moon application over its local socket. Moon approves new clients and owns the browser session and profile.

| Component | Source |
| --- | --- |
| Agent skill and examples | [Moon Browser skill](Integrations/MoonBrowser/skills/moon-browser/) |
| `moon` CLI, script runner and MCP launcher | [CLI entry point](Integrations/MoonBrowser/package/moon-browser/src/run.mjs) |
| JavaScript SDK | [SDK entry point](Integrations/MoonBrowser/package/moon-browser/src/index.mjs) |

## Use the bundled launcher

Start Moon and enable MCP in its settings. Approve the client in Moon on first connection. Follow the [setup guide](Integrations/MoonBrowser/skills/moon-browser/references/guide-en.md) for installation and diagnostics. The [中文指南](Integrations/MoonBrowser/skills/moon-browser/references/guide-zh-CN.md) is also available.

## Run from source

Use Node.js 22.13 or newer and the executable and socket paths shown in Moon's MCP settings. This package has zero npm dependencies.

```sh
cd Integrations/MoonBrowser/package/moon-browser
export MOON_EXECUTABLE='/absolute/path/to/MoonBrowser.app/Contents/MacOS/Moon'
export MOON_SOCKET='/absolute/path/to/device/mcp.sock'
node src/run.mjs doctor
node src/run.mjs capabilities
npm test
```

The SDK's `createTask()` opens a Little Window in the current Workspace's default Profile. It requires `task.window` in the reported native capabilities. Use `task.close()` when the work is complete. See the [SDK documentation](Integrations/MoonBrowser/package/moon-browser/README.md) for scripts, task recovery and MCP setup.

The native MCP server, window controls and Agent overlay run inside the installed Moon application.

## License

Distributed under the [MIT license](LICENSE). Moon derives from [Cra](https://github.com/VictorKildahl/cra). The agent integration was developed with reference to [ego-lite](https://github.com/citrolabs/ego-lite/tree/56589ea8b98fd3b17a5d2316bfd8ff7b803d3293). Its [copyright and license](licenses/ego-lite-MIT.txt) are included for attribution.
