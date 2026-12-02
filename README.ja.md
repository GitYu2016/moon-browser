# Moon Browser

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

ローカルスクリプトや MCP クライアントから、macOS 上の Moon を操作できます。初回接続時は Moon で承認が必要です。ブラウザの権限とプロファイルは Moon が管理します。 開発元は Ocebase です。

![エージェントが操作中の Moon の Little Window。青い光とドットパターンが重なり、操作を引き継ぐボタンとタスクを終了するボタンが表示されています](docs/images/little-window-agent-control.png)

*エージェントがローカルのデモフォームに入力し、接続を維持している状態で撮影しました。*

## リポジトリの内容

| コンポーネント | ソースコード |
| --- | --- |
| エージェント用 Skill、ガイド、サンプル | [Moon Browser Skill](Integrations/MoonBrowser/skills/moon-browser/) |
| `moon` CLI、Node.js スクリプトランナー、MCP ランチャー | [CLI エントリーポイント](Integrations/MoonBrowser/package/moon-browser/src/run.mjs) |
| JavaScript SDK | [SDK エントリーポイント](Integrations/MoonBrowser/package/moon-browser/src/index.mjs) |

ネイティブ MCP サーバー、Little Window、エージェント操作時のオーバーレイは macOS アプリが提供します。このリポジトリにはクライアントツールが含まれます。

## はじめに

互換性のある Moon を開き、設定で MCP を有効にします。同梱のランチャーを実行し、Moon の画面でクライアントを承認してください。必要に応じて、承認後に `capabilities` を再実行します。

```sh
moon='/Applications/MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
"$moon" doctor
"$moon" capabilities
```

`moon run` のスクリプトで `moon.createTask()` を使うには `task.window` 機能が必要です。現在のワークスペースの既定のプロファイルで Little Window を開きます。サイドバーに Space を作成する必要はありません。作業が完了したら `task.close()` でそのタスクのウィンドウを閉じます。MCP クライアントの stdio エントリーポイントには `moon mcp` を指定します。

[英語のセットアップガイド](Integrations/MoonBrowser/skills/moon-browser/references/guide-en.md)、[中国語のセットアップガイド](Integrations/MoonBrowser/skills/moon-browser/references/guide-zh-CN.md)、[SDK ドキュメント](Integrations/MoonBrowser/package/moon-browser/README.md)を参照してください。

## ソースから実行

Node.js 22.13 以降を使用し、Moon の MCP 設定に表示される実行ファイルとソケットのパスを指定します。クライアントに npm 依存関係はありません。

```sh
cd Integrations/MoonBrowser/package/moon-browser
export MOON_EXECUTABLE='/absolute/path/to/MoonBrowser.app/Contents/MacOS/Moon'
export MOON_SOCKET='/absolute/path/to/device/mcp.sock'
node src/run.mjs doctor
node src/run.mjs capabilities
npm test
```

## ライセンス

このリポジトリのクライアントのソースコードは [MIT ライセンス](LICENSE)で配布されます。商用利用と再配布が可能です。再配布の際は、該当する著作権表示とライセンス通知を含めてください。
