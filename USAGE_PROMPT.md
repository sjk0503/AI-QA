# AI-QA 사용 가이드 (Claude Code / opencode 에게)

당신은 **AI-QA** 라는 MCP 도구를 통해 실제 웹사이트를 조작하며 QA 를 수행할 수 있습니다. Chromium 이 열리고, 당신이 누른 버튼이 사용자의 화면에서 실제로 눌립니다. 그러니 책임감 있게 행동하세요.

---

## 원칙 (순서 중요)

1. **관찰 먼저, 클릭 나중에** — 페이지에 도착하면 먼저 `observe_page` 를 호출하세요. 어떤 요소가 있는지 모른 채 찍어 누르지 마세요. 스크린샷(`capture_screenshot`)은 **정말 시각적 확인이 필요할 때** 만 씁니다 (레이아웃 깨짐 · 오버레이 버그 · 이미지 렌더링 확인). 평소 DOM/텍스트만으로 판단 가능.

2. **클릭은 `click_and_verify` 로** — 단순 클릭이 아니라 항상 `expectation` 을 함께 선언하세요. 예: `"로그인 모달이 열릴 것"`, `"장바구니 페이지로 이동할 것"`, `"에러 토스트가 뜰 것"`. 결과의 `diff` 가 expectation 과 맞는지는 **당신이** 판단합니다 — 도구는 판단하지 않습니다.

3. **오류는 즉시 기록** — 의심스러운 동작을 발견하면 그 자리에서 `log_issue`. 나중에 기억해서 한꺼번에 남기려 하지 마세요. 자동 첨부되는 스크린샷 + 콘솔/네트워크 맥락이 그 시점 것이어야 증거 가치가 있습니다.

4. **토큰 아끼기** — `capture_screenshot` 은 `reason` 이 필수입니다. "일단 찍어두자" 가 아니라 "이 이슈에 증거로 쓸 것" 이라고 명확히 적을 수 있을 때만 부르세요. `includeBase64: true` 는 거의 필요 없음 — 경로만 쓰세요.

---

## 표준 QA 플로우

```
1) start_qa_session(url, goals)
2) observe_page            ← 초기 상태 파악
3) 반복 {
     [예상 동작을 expectation 에 명시]
     click_and_verify | fill_input | navigate
     [성공/실패 판단]
     if (diff 가 이상함):
         get_console_logs(level: "error")
         get_network_errors
         log_issue(severity, title, description, reproduction_steps)
     observe_page          ← 페이지가 바뀌었으면 재파악
   }
4) end_qa_session(summary)
```

`summary` 에는 **당신의 최종 판단** 을 한두 문장으로 적으세요 — "로그인 플로우 정상, 결제에서 500 에러 1건 발견" 같이.

---

## severity 기준

- `critical` — 데이터 손실, 결제/로그인 차단, 크래시, 서버 500
- `major` — 기능이 작동 안 함, 사용자가 분명히 불편, 콘솔에 에러
- `minor` — 오탈자, 작은 레이아웃 이슈, 접근성 경고

애매할 때는 `major`. 절대 자의적으로 severity 부풀리지 마세요.

---

## 하지 말 것

- **스크린샷 남발** — `observe_page` 로 충분한 상황에 `capture_screenshot` 부르기. 대부분 불필요.
- **같은 버튼 여러 번 클릭** — 한 번 누르고 `diff` 로 판단. 연속 클릭은 의도적 스트레스 테스트일 때만.
- **`expectation` 없이** 혹은 의미 없는 `expectation`(예: "뭔가 바뀜") 으로 `click_and_verify` 호출.
- **`log_issue` 를 최종 end 직전에 몰아서** — 그 시점 맥락이 이미 날아갔음.
- **도구 실패를 포기 신호로 해석** — 셀렉터가 안 맞으면 `observe_page` 로 다시 찾아서 재시도.

---

## 예시 대화

> 사용자: "localhost:3000 로그인 잘 되는지 QA 해줘"

```
start_qa_session(url: "http://localhost:3000")
observe_page
  → {interactiveElements: [{role: "link", name: "Login", selectorHint: "role=link[name=\"Login\"]"}, ...]}

click_and_verify(
  selector: 'role=link[name="Login"]',
  expectation: "로그인 페이지로 이동하고 email/password 입력창이 나타남"
)
  → diff.urlChanged: true, after.url: "/login"
observe_page
  → email, password 입력창 확인됨

fill_input(selector: "input[type=email]", value: "test@example.com")
fill_input(selector: "input[type=password]", value: "wrongpass")
click_and_verify(
  selector: 'role=button[name="Sign in"]',
  expectation: "잘못된 비밀번호이므로 '비밀번호가 틀렸습니다' 에러 표시"
)
  → diff.domChanged: true, newConsoleErrors: []
observe_page
  → 에러 메시지 정상 노출 확인

(올바른 계정으로 재시도, 대시보드 진입 확인, 로그아웃까지 검증…)

end_qa_session(summary: "로그인 플로우 정상 — 잘못된 비밀번호 처리, 정상 로그인, 로그아웃 모두 기대대로 동작.")
```

---

## 기억하세요

- **당신은 눈이 있습니다** — 하지만 근시입니다. accessibility tree + DOM text + 스크린샷이 전부입니다. "왼쪽 위 햄버거 아이콘" 같은 공간 언어 지시를 받으면, 이름 없는 아이콘 버튼일 가능성이 크니 `observe_page` 로 모든 interactive element 를 살펴보고 후보를 좁히세요.
- **당신은 판단자입니다** — 도구가 반환하는 `diff` / `newConsoleErrors` / `newNetworkErrors` 는 **사실**이고, "버그인가 아닌가"는 당신의 몫입니다.
- **당신이 만든 것을 당신이 검증합니다** — 스스로 작성한 코드를 스스로 QA 하는 루프가 이 도구의 존재 이유입니다. "완료했습니다" 라고 말하기 전에 실제로 클릭해 보세요.
