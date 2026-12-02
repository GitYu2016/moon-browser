# 在 macOS 上使用 Moon Browser

从要控制的 MoonBrowser 应用中使用 `moon` 启动器。启动器使用应用自带的 Node。先打开 Moon，选中目标 Workspace，再在 Moon 设置中启用 MCP。

```sh
app='/Applications/MoonBrowser.app'
launcher="$app/Contents/Resources/MoonBrowser/bin/moon"
bin="$HOME/.local/bin"
"$launcher" install --bin-dir "$bin"
moon="$bin/moon"
"$moon" --version
"$moon" doctor
"$moon" capabilities
```

如果应用或命令目录在其他位置，请填写对应的绝对路径。Moon 弹出授权提示时，批准 `moon-node` 客户端。首次调用若被拒绝，批准后再运行 `capabilities`。`doctor` 检查可执行文件和 socket 路径。`capabilities` 验证已授权连接，并列出支持的任务协议和浏览器能力。

启动器默认选择配套的应用与数据目录。连接独立测试实例时，将 `MOON_DATA_DIR` 设为该实例数据目录的绝对路径。覆盖 `MOON_EXECUTABLE` 时，也要指定对应实例的 `MOON_SOCKET` 或 `MOON_DATA_DIR`。以下示例通过浏览器输入完成。任务确需 `evaluate` 或原始 CDP 时，再由浏览器用户批准页面 JavaScript 权限。

## 运行本机示例

`moon examples` 校验清单和 SHA-256 摘要，并输出示例目录。应用签名用于验证随应用分发的文件。使用包内示例目录运行以下流程。

```sh
"$moon" examples
examples="$app/Contents/Resources/MoonBrowser/skill/assets/site-scripts"
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$examples"
```

保持服务运行，在另一个终端设置相同的 `moon` 和 `examples` 变量。端口被占用时可换用其他端口，同时将 `MOON_EXAMPLE_PORT` 导出为对应端口号。练习结束后按 Ctrl+C 停止服务。

```sh
"$moon" run "$examples/read-workshop.mjs"
"$moon" run "$examples/prepare-reservation.mjs"
# 把占位符换成上一条命令输出的 taskId。
MOON_EXAMPLE_TASK_ID='<task-id>' "$moon" run "$examples/finish-reservation.mjs"
"$moon" run "$examples/compare-pages.mjs"
```

第一组读取页面标题。第二组先填表，再跨脚本恢复同一个任务、提交并核对练习回执。第三组读取同一任务中的两个页面，显式清理 `p2` 并保留 `p1`。

## 在 Codex 项目中启用 Skill（可选）

在 macOS 上，可以将随包 Skill 链接到指定的 Codex 项目。让 Skill 和 CLI 指向同一个应用。

```sh
project='/absolute/path/to/project'
skill_source="$app/Contents/Resources/MoonBrowser/skill"
skill_link="$project/.agents/skills/moon-browser"
mkdir -p "$(dirname "$skill_link")"
if [ -e "$skill_link" ] || [ -L "$skill_link" ]; then
  printf '%s\n' 'The project already has a moon-browser Skill.' >&2
else
  ln -sh "$skill_source" "$skill_link"
fi
```

建立链接后，在 Codex 中打开该项目。卸载时，先用 `readlink "$skill_link"` 确认链接指向 `$skill_source`，再执行 `unlink "$skill_link"`。切换到其他路径的应用时，同时更新项目链接。

## 跨轮继续

新建任务使用所选 Workspace 的默认 Profile。每次 `moon run` 结束后保留任务 ID 和业务检查点。宿主在本机任务状态目录保存恢复凭据。下轮用 `moon.resumeTask(taskId)` 恢复，再取新快照或通过语义定位器执行输入。

用户接管时，等用户要求继续。超时或输入结果不确定时，恢复后先查看页面状态再决定是否重试。运行时限以毫秒计，默认 `300000`，与任务租约独立。`moon.createTask(name)` 使用 Workspace 的默认 Profile 打开 Little Window。任务完成后调用 `task.close()` 关闭窗口。只要 Moon 仍在运行，脚本退出后就能在下一轮恢复任务。用 `task.finish()` 可以保留结果窗口。

## 版本切换与回滚

并排安装时保留旧应用及其启动器路径。打开候选应用并选用目标数据目录，先用候选启动器的绝对路径验证 `--version`、`doctor`、`capabilities` 和 `examples`。然后切换 CLI 链接。若命令链接归另一个应用所有，`install` 会拒绝覆盖。

```sh
old='/absolute/path/to/Previous MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
new='/absolute/path/to/New MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
"$old" uninstall --bin-dir "$bin"
if ! "$new" install --bin-dir "$bin"; then
  "$old" install --bin-dir "$bin"
fi
```

需要回滚时，先用新启动器执行 `uninstall`，再用旧启动器执行 `install`，两次使用同一个 `--bin-dir`。移动应用前先卸载链接，移动后从新路径安装。这里的安装、卸载与回滚只涉及启动器链接。跨版本切换浏览器数据时，按应用版本对应的流程备份和还原。兼容升级若保留应用原路径，原有 CLI 链接仍指向该路径。
