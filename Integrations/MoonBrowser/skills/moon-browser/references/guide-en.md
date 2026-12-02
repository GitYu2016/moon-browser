# Moon Browser setup on macOS

Use the `moon` launcher from the MoonBrowser app you intend to control. It uses the Node runtime included in that app. Open Moon, select the intended Workspace and enable MCP in Moon's settings.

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

Use an absolute path if your app or bin directory is elsewhere. Approve the `moon-node` client in Moon when prompted, then run `capabilities` again if the first call was rejected. `doctor` checks the executable and socket paths. `capabilities` verifies the authorized connection and prints the supported task protocol and browser features.

The launcher selects its bundled app and corresponding data directory. For a separate test instance, set `MOON_DATA_DIR` to its absolute data directory. When overriding `MOON_EXECUTABLE`, also set `MOON_SOCKET` or `MOON_DATA_DIR` for that instance. Leave page JavaScript disabled unless the task needs `evaluate` or raw CDP and the browser user approves it. The examples below use browser input without that permission.

## Practice with the local fixture

`moon examples` checks the manifest and SHA-256 digests and prints the example directory. The app signature supplies the trust boundary for bundled files. Use the bundled directory when running the canned examples.

```sh
"$moon" examples
examples="$app/Contents/Resources/MoonBrowser/skill/assets/site-scripts"
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$examples"
```

Leave the fixture server running and use another terminal with the same `moon` and `examples` variables. If the port is occupied, use another port and export `MOON_EXAMPLE_PORT` to match. Stop the fixture server with Ctrl+C after practice.

```sh
"$moon" run "$examples/read-workshop.mjs"
"$moon" run "$examples/prepare-reservation.mjs"
# Replace the placeholder with the taskId printed by the previous command.
MOON_EXAMPLE_TASK_ID='<task-id>' "$moon" run "$examples/finish-reservation.mjs"
"$moon" run "$examples/compare-pages.mjs"
```

The first flow reads a heading. The second fills a form in one invocation, then resumes, submits and verifies its practice receipt in another. The third reads two task pages, closes `p2` via explicit cleanup and keeps `p1`.

## Optional project Skill for Codex

To make the bundled Skill discoverable in a Codex project on macOS, link its directory from that project. Keep the Skill and the CLI pointed at the same app.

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

Open the project in Codex after linking. To uninstall, use `readlink "$skill_link"` to confirm that it points to `$skill_source`, then run `unlink "$skill_link"`. When switching apps at different paths, update this project link as well.

## Continue a task

Creation uses the selected Workspace's default Profile. After each `moon run`, save the task ID and any business checkpoints. The host keeps recovery credentials in its local task state directory. A later invocation uses `moon.resumeTask(taskId)` and takes a fresh snapshot or resolves a semantic locator before using browser input.

When a user takes control, wait for their request to continue. After uncertain input or timeout, resume and inspect the page before repeating an action. Run timeout uses milliseconds, defaults to `300000`, and is independent of the task lease. `moon.createTask(name)` opens a Little Window using the Workspace default Profile. Call `task.close()` when work is done. Ending a script leaves the task available for resume while Moon stays open. `task.finish()` keeps the result windows open.

## Switch versions and roll back

When installing side by side, keep the old app and its launcher path. Open the candidate with the intended data directory and verify `--version`, `doctor`, `capabilities`, and `examples` using its absolute launcher path. Then switch the CLI link. `install` refuses an occupied link owned by another app.

```sh
old='/absolute/path/to/Previous MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
new='/absolute/path/to/New MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
"$old" uninstall --bin-dir "$bin"
if ! "$new" install --bin-dir "$bin"; then
  "$old" install --bin-dir "$bin"
fi
```

To roll back a successful switch, run the new launcher with `uninstall`, then run the old launcher with `install` using the same `--bin-dir`. For an app move, uninstall before moving the app and reinstall from the new path. CLI install, uninstall and rollback operate on the launcher link. Use backup and restore appropriate to the app version if switching browser data across versions. For a compatible in-place upgrade at the same path, the existing CLI link still points to that path.
