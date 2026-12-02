# Moon Browser

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

로컬 스크립트나 MCP 클라이언트에서 macOS용 Moon을 제어할 수 있습니다. 처음 연결할 때는 Moon에서 승인이 필요합니다. 브라우저 권한과 프로필은 Moon이 관리합니다. Ocebase에서 개발했습니다.

![에이전트가 제어 중인 Moon의 Little Window. 푸른 빛과 점 격자가 겹쳐 보이며 하단에는 제어권을 되찾거나 작업을 종료하는 버튼이 있습니다](docs/images/little-window-agent-control.png)

*에이전트가 로컬 데모 양식에 입력한 뒤 연결을 유지하는 동안 캡처했습니다.*

## 저장소 구성

| 구성 요소 | 소스 |
| --- | --- |
| 에이전트용 Skill, 가이드, 예제 | [Moon Browser Skill](Integrations/MoonBrowser/skills/moon-browser/) |
| `moon` CLI, Node.js 스크립트 실행기, MCP 런처 | [CLI 진입점](Integrations/MoonBrowser/package/moon-browser/src/run.mjs) |
| JavaScript SDK | [SDK 진입점](Integrations/MoonBrowser/package/moon-browser/src/index.mjs) |

네이티브 MCP 서버, Little Window, 에이전트 제어 오버레이는 macOS 앱에서 제공합니다. 이 저장소에는 클라이언트 도구가 포함되어 있습니다.

## 시작하기

호환되는 Moon을 열고 설정에서 MCP를 활성화합니다. 앱에 포함된 런처를 실행한 뒤 Moon에서 클라이언트를 승인합니다. 필요한 경우 승인 후 `capabilities`를 다시 실행합니다.

```sh
moon='/Applications/MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon'
"$moon" doctor
"$moon" capabilities
```

`moon run` 스크립트에서 `moon.createTask()`를 사용하려면 `task.window` 기능이 필요합니다. 현재 워크스페이스의 기본 프로필로 Little Window를 열며, 사이드바에 Space를 만들 필요가 없습니다. 작업이 끝나면 `task.close()`로 해당 작업의 창을 닫습니다. MCP 클라이언트의 stdio 진입점으로는 `moon mcp`를 사용합니다.

[영어 설치 가이드](Integrations/MoonBrowser/skills/moon-browser/references/guide-en.md), [중국어 설치 가이드](Integrations/MoonBrowser/skills/moon-browser/references/guide-zh-CN.md), [SDK 문서](Integrations/MoonBrowser/package/moon-browser/README.md)를 참고하세요.

## 소스에서 실행하기

Node.js 22.13 이상을 사용하고 Moon의 MCP 설정에 표시된 실행 파일 및 소켓 경로를 지정합니다. 클라이언트에는 npm 의존성이 없습니다.

```sh
cd Integrations/MoonBrowser/package/moon-browser
export MOON_EXECUTABLE='/absolute/path/to/MoonBrowser.app/Contents/MacOS/Moon'
export MOON_SOCKET='/absolute/path/to/device/mcp.sock'
node src/run.mjs doctor
node src/run.mjs capabilities
npm test
```

## 라이선스

이 저장소의 클라이언트 소스 코드는 [MIT 라이선스](LICENSE)로 배포됩니다. 상업적 이용과 재배포가 가능하며, 재배포 시 적용되는 저작권 표시와 라이선스 고지를 포함해야 합니다.
