# AI-QA

- **문제** — AI 코딩 에이전트는 코드를 짜고도 그 코드가 브라우저에서 실제로 도는지 보지 못해서, 사람이 매번 직접 눌러 보며 확인해야 했습니다.
- **해결** — 에이전트가 직접 브라우저를 열어 클릭·입력하고, 화면 변화와 콘솔·네트워크 오류를 관찰해 이슈로 기록하는 로컬 MCP 서버를 만들었습니다. 사람은 실시간 대시보드로 지켜봅니다. 도구는 원본 데이터만 돌려주고, 성공·실패 판단은 AI가 합니다.
- **결과** — 세션이 끝나면 스크린샷·콘솔·네트워크 증거가 붙은 QA 리포트(JSON·Markdown)가 자동으로 남습니다. Claude Code·Claude Desktop 같은 stdio MCP 클라이언트에 바로 연결되고, 대시보드는 E2E 스모크 테스트 5개 항목으로 검증합니다.

<p align="center">
  <img src="docs/dashboard-live.png" alt="AI-QA 라이브 대시보드. 왼쪽에 브라우저 실시간 화면과 실행 중인 도구, 오른쪽에 타임라인과 발견된 이슈 3건(critical 1, major 2)" width="100%">
  <br>
  <sub>라이브 대시보드. 의도적으로 버그 3개를 심은 데모 회원가입 폼에 MCP 도구 호출을 스크립트로 재생해 캡처했습니다.</sub>
</p>

> AI 코딩 에이전트에게 **눈**을 붙여주는 로컬 MCP 서버.
> AI 가 직접 브라우저를 열고, 버튼을 누르고, 변한 것을 보고, 이슈를 기록합니다 — 당신은 **대시보드**로 실시간 관찰.

**바이브 코딩으로 만든 코드가 실제로 돌아가는지 AI 스스로 검증하게 한다** — 이게 이 도구의 존재 이유입니다.

- 전송: MCP stdio + 로컬 HTTP/WebSocket 대시보드 (`http://localhost:7823`)
- 브라우저: Playwright Chromium **헤드풀** (사용자가 눈으로 감시 가능)
- 13 개 MCP 도구 · 실시간 대시보드 · JSON/Markdown 리포트 자동 생성

---

## 1. 빠른 시작

```bash
# 최초 1회
npm install
npx playwright install chromium

# 빌드 + 실행
npm run build
node dist/index.js

# 검증
npm test          # 대시보드 접근 제어·리포트·버퍼 단위 테스트 (node:test)
npm run smoke     # 빌드 후 E2E 스모크 3종 (헤드풀 Chromium 창이 잠깐 뜹니다)
```

터미널에서 직접 실행하면(TTY) 기본 브라우저에 대시보드가 자동으로 열립니다. MCP 클라이언트(Claude Code 등)가 spawn 한 경우에는 자동 오픈을 건너뜁니다(의도).

**개발 루프**:

```bash
npm run dev       # tsx 로 백엔드 핫리로드
npm run dev:ui    # Vite 대시보드 개발 서버 (http://localhost:5173, /api·/ws 는 127.0.0.1:7823 으로 프록시)
```

백엔드가 7823 이 아닌 포트에 떴으면 `AI_QA_BACKEND=http://127.0.0.1:7824 npm run dev:ui` 처럼 지정합니다.

---

## 2. MCP 클라이언트에 연결

### Claude Code (CLI)

```bash
claude mcp add ai-qa --scope user -- node /ABSOLUTE/PATH/TO/AI-QA/dist/index.js
claude mcp list   # ai-qa · ✓ Connected 확인
```

Claude Code 재시작 후 `/mcp` 로 확인. 해제는 `claude mcp remove ai-qa --scope user`.

### Claude Desktop (GUI)

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS):

```json
{
  "mcpServers": {
    "ai-qa": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/AI-QA/dist/index.js"]
    }
  }
}
```

Claude Desktop 재시작.

### opencode 등 기타 stdio 지원 MCP 클라이언트

`command: node`, `args: ["/ABSOLUTE/PATH/TO/AI-QA/dist/index.js"]` 로 동일한 패턴.

### AI 에게 사용법 알리기

[`USAGE_PROMPT.md`](./USAGE_PROMPT.md) 의 내용을 시스템 프롬프트 / CLAUDE.md / opencode rules 등에 붙여넣으세요. AI 가 스크린샷 남발하지 않고 `click_and_verify` 의 `expectation` 을 제대로 적는 등, 도구를 기획 의도대로 쓰도록 가이드합니다.

---

## 3. MCP 도구 (13 개)

모든 도구는 항상 `{ "success": true, ... }` 또는 `{ "success": false, "error": "..." }` 를 반환합니다. throw 하지 않습니다. 실패 응답에는 MCP 표준대로 `isError: true` 가 붙습니다.

| 카테고리 | 도구 | 필수 입력 | 설명 |
|---|---|---|---|
| **세션** | `start_qa_session` | `url` | Chromium 헤드풀 실행 + 네비게이션 + 세션 디렉토리 생성. 모든 도구보다 먼저 호출. 이미 진행 중인 세션이 있으면 거절합니다(먼저 `end_qa_session`). 대상에 연결하지 못하면 브라우저를 닫고 실패를 돌려줍니다. |
|  | `end_qa_session` | — | `report.json` + `report.md` 생성, 브라우저 종료. |
| **관찰** | `observe_page` | — | URL/title/interactive elements/visible text. **액션 사이에 반드시** 호출. |
|  | `capture_screenshot` | `reason` | PNG 로 저장하고 절대 경로 반환. base64 는 요청 시에만. |
|  | `get_console_logs` | — | 기본 `since_last_action: true`. `level: "error" \| "warn" \| "all"`. |
|  | `get_network_errors` | — | 4xx/5xx/실패 요청. 기본 `since_last_action: true`. |
| **상호작용** | `click_and_verify` | `selector`, `expectation` | 클릭 + wait + before/after diff. 판단은 AI 가. |
|  | `fill_input` | `selector`, `value` | input/textarea/contenteditable 값 교체. |
|  | `navigate` | `url` | 같은 세션에서 URL 이동. |
|  | `upload_file` | `selector`, `filePath` | `<input type="file">` 에 파일 첨부 (OS 파일 선택창 우회). `filePath` 는 절대 경로의 일반 파일만. |
|  | `scroll_page` | — | `to` (`"top"` \| `"bottom"` \| 픽셀) 또는 `selector` 로 스크롤. lazy-load 콘텐츠·화면 밖 요소 접근용. |
| **기록** | `log_issue` | `severity`, `title`, `description` | 자동 스크린샷 + 콘솔/네트워크 맥락 첨부. |
|  | `log_observation` | `note` | 버그 아닌 관찰 메모. |

`url` 은 `http://`, `https://`, `file://` 만 받습니다. `javascript:`, `data:`, `chrome://` 같은 주소는 입력 검증에서 거절됩니다.

---

## 4. 실제 사용 예시

Claude Code / Claude Desktop 에게 자연어로 시키면 됩니다.

### 예시 1 — example.com 스모크 (빠른 확인용)

```
ai-qa 로 https://example.com QA 해줘.
세션 시작 → 페이지 파악 → "More information..." 링크 클릭해서 iana.org 로 이동하는지 확인.
diff.urlChanged 가 true 면 observation 으로 "navigation OK" 기록하고 세션 종료해줘.
```

### 예시 2 — 로컬 앱 QA

```
localhost:3000 회원가입 플로우 QA 해줘.
1. start_qa_session
2. observe_page 로 "회원가입" 링크 확인
3. 클릭 후 폼 나오는지 (click_and_verify, expectation: "이메일/비번/이름 입력창 표시")
4. fill_input 으로 test@example.com / 약한비번 / 홍길동 입력
5. 제출 버튼 클릭 — 약한 비번이니 "비밀번호가 너무 짧습니다" 류 에러가 떠야 함. 안 뜨면 log_issue (major).
6. 강한 비번으로 재시도 → 대시보드 진입 확인.
7. get_console_logs 와 get_network_errors 확인해서 에러 있으면 기록.
8. end_qa_session(summary: "회원가입 기본 검증 결과...")
```

### 예시 3 — 일부러 터진 페이지에 던져서 리포트 확인

```
ai-qa 로 https://httpstat.us/500 검사해줘.
get_network_errors 로 500 감지 후 log_issue(severity: critical)로 기록.
end_qa_session 후 리포트 경로 알려줘 — 내가 직접 열어볼게.
```

---

## 5. 설정 파일

`~/.ai-qa/config.json` 에 아래 키들을 원하는 만큼만 넣으면 기본값을 덮어씁니다.

```json
{
  "dashboardPort": 7823,
  "defaultWaitMs": 1500,
  "screenshotQuality": 70,
  "previewIntervalMs": 2000,
  "browserArgs": []
}
```

| 키 | 기본값 | 의미 |
|---|---|---|
| `dashboardPort` | 7823 | 대시보드 HTTP/WS 포트. 사용 중이면 +1 씩 시도. |
| `defaultWaitMs` | 1500 | `click_and_verify` 의 기본 대기 시간 (입력에서 명시하면 그쪽 우선). |
| `screenshotQuality` | 70 | 라이브 프리뷰 JPEG 품질 (1-100). |
| `previewIntervalMs` | 2000 | 라이브 프리뷰 캡처 주기 (500 이상). |
| `browserArgs` | `[]` | Chromium 추가 실행 인자 (예: `["--disable-web-security"]`). |

파일이 없거나 잘못되면 기본값으로 동작하며 stderr 에 경고만 찍힙니다.

---

## 6. 세션 디렉토리

매 세션마다 아래 구조가 만들어집니다:

```
~/.ai-qa/sessions/qa_xxxxxxxx/
├── state.json               # 실시간 상태 덤프 (issue/observation 기록 직후)
├── screenshots/
│   ├── 1729389234123-0a1b2c.png   # <ms>-<랜덤>.png (같은 ms 에 찍어도 안 덮어씀)
│   └── ...
├── report.json              # end_qa_session 시 생성
└── report.md                # 스크린샷이 상대경로로 임베드됨
```

- `state.json` 은 세션 중간에 프로세스가 죽어도 남아있어 포스트모템 가능.
- 브라우저나 QA 탭이 **예상치 못하게 닫히면** (유저가 X 누름 등) 세션이 자동 종료되며 `report.{json,md}` 가 "Browser closed unexpectedly" 주석과 함께 생성되고, 남은 Chromium 도 닫힙니다.
- 스크린샷에는 로그인된 화면이 찍히므로 `~/.ai-qa`, `sessions/`, 세션 폴더는 `0700`, 리포트·상태 파일은 `0600` 으로 만듭니다(같은 Mac 의 다른 계정이 읽지 못함). 예전 버전이 만든 `~/.ai-qa`, `sessions/` 폴더 권한도 첫 세션 때 `0700` 으로 좁힙니다.

---

## 7. 대시보드

`http://localhost:7823` 을 다른 모니터에 띄워놓고 AI 가 뭐 하는지 실시간 관찰:

- **좌측 상단**: 라이브 프리뷰 (2 초 간격, 해시가 같으면 전송 생략 → 정적 페이지는 조용함)
- **좌측 하단**: 현재 실행 중인 MCP 도구 이름 + 입력 + 경과 시간
- **우측 상단**: Timeline (session → action → issue → screenshot → navigation 순차)
- **우측 하단**: Issues 리스트 (severity 색상) · 클릭 시 모달에서 스크린샷 + 콘솔 + 네트워크 맥락
- **최상단 바**: LIVE 인디케이터 · 통계 · 세션 종료 후 report.json / report.md 다운로드 링크

WebSocket: `/ws`. HTTP API: `/api/session/current`, `/api/session/:id/report`, `/api/screenshots/:sid/:file`, `/api/health`.

**접근 제어** — 대시보드는 `127.0.0.1` 에서만 듣고, 그 위에 아래를 검사합니다. 브라우저의 동일 출처 정책은 WebSocket 을 막아 주지 않아서, 예전에는 사용자가 열어 둔 아무 웹사이트나 `ws://127.0.0.1:7823/ws` 에 붙어 실시간 화면·입력값·콘솔 로그를 받아 갈 수 있었습니다.

- `Host` 가 `localhost` / `127.0.0.1` / `[::1]` 이 아니면 403 (DNS 리바인딩 차단).
- `Origin` 이 대시보드 자신(`http://localhost:<포트>` 등)이 아니면 HTTP·WebSocket 모두 403. 테스트 중인 `localhost:3000` 앱도 다른 출처라서 막힙니다. `Origin` 을 안 보내는 로컬 스크립트(스모크 테스트 등)는 허용합니다.
- `/api/*` 는 `Sec-Fetch-Site` 가 `same-origin`/`none` 일 때만 응답 (다른 사이트가 스크린샷을 `<img>` 로 끌어다 쓰지 못함).
- 세션 id(`qa_` + 16진수 8자)와 스크린샷 파일명을 형식으로 검사해 경로 조작을 막습니다.
- CSP·`X-Content-Type-Options` 등 보안 헤더, API 응답은 `Cache-Control: no-store`.

이슈를 클릭하면 재현 단계, 첨부 스크린샷, 이슈 시점의 콘솔·네트워크 맥락을 한 화면에서 확인할 수 있습니다.

<p align="center">
  <img src="docs/dashboard-issue.png" alt="이슈 상세 화면. 설명, 위치, 재현 단계, 첨부 스크린샷, 이슈 시점의 콘솔 로그와 네트워크 오류가 한 번에 보입니다" width="480">
</p>

---

## 8. 문제 해결

**배너가 안 보여요** — Claude Code 가 spawn 한 경우 배너는 Claude Code 의 MCP 로그 창(또는 `claude mcp get ai-qa`)으로 갑니다. 포트는 `lsof -i :7823` 으로도 확인 가능.

**브라우저가 두 개 떠요** — 0.4.0 부터는 살아 있는 Chromium 을 재사용합니다. 그래도 남아 있다면 다른 Claude Code 세션이 띄운 ai-qa 일 수 있습니다(세션마다 프로세스가 하나씩 뜹니다). MCP 클라이언트가 종료되면(stdin 이 닫히면) ai-qa 도 Chromium 을 닫고 스스로 종료합니다.

**다른 창에서 대시보드가 403 이에요** — 접근 제어 때문입니다. 배너에 찍힌 `http://localhost:<포트>` 또는 `http://127.0.0.1:<포트>` 로 직접 여세요. 리버스 프록시나 다른 호스트 이름을 거치면 막힙니다.

**스크린샷이 모델에 전달이 안 돼요** — Claude Code 의 알려진 버그([#31208](https://github.com/anthropics/claude-code/issues/31208))로 MCP `ImageContent` 를 텍스트로 취급합니다. 그래서 이 도구는 **경로 우선** · base64 는 옵트인입니다. 모델이 스크린샷을 "보려면" 반환된 path 로 `Read` 도구 등으로 열어야 합니다.

**대시보드 UI 수정 후 반영 안 됨** — `npm run build` 로 `dist/dashboard-ui/` 까지 다시 생성하거나, 개발 중이면 `npm run dev:ui` (5173 포트) 사용.

**포트 7823 이 점유됨** — 7824, 7825, ... 로 자동 이동합니다. 배너의 URL 을 확인하세요.

---

## 9. 디자인 원칙 (간단히)

- **판단은 AI 가, 도구는 raw data 만** — `click_and_verify` 는 성공/실패를 결정하지 않고 `diff` 만 돌려줍니다.
- **모든 도구는 throw 하지 않음** — 에러도 `{ success: false, error }` 로 포장.
- **stdout 은 MCP 전용** — 모든 로그/배너는 stderr (fd 2).
- **디스크는 보조, 메모리가 주** — disk 쓰기 실패해도 세션은 계속. fsync 대기 없음.
- **헤드풀 only** — 사용자가 AI 의 실수를 눈으로 잡을 수 있어야 함.
- **싱글 활성 세션** — 한 명의 개발자 = 하나의 QA 흐름. 진행 중일 때 새로 시작하면 거절. 멀티플렉싱은 필요 생기면.
- **대시보드는 자기 자신만 들인다** — 로컬 포트라도 다른 웹사이트·다른 로컬 앱의 접근은 막는다.

---

## 환경

- Node.js **≥ 20**
- macOS / Linux / Windows (Playwright Chromium 이 도는 곳)
- `LOG_LEVEL=debug` 환경변수로 verbose 로그 (stderr)

---

## 라이선스

MIT
