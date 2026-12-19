# ReplayLens 아키텍처 — 설계 의도와 트레이드오프

이 문서는 “왜 이렇게 만들었는지”를 기록한다. 기능 목록은 [README](../README.md), 코드는 `src/`를 본다.

## 1. 문제 정의와 비목표

**문제**: “결제 버튼 눌렀는데 안 돼요. 다시 눌렀더니 두 번 결제됐대요.” 같은 CS 제보는 로그 한 줄만으로는 원인을 못 짚는다. 브라우저에서 무엇을 눌렀고, 어떤 요청이 어떤 순서로 나갔고, 응답이 오는 동안 화면이 어떻게 바뀌었는지를 **같은 시간축**으로 봐야 한다. 그런데 그 로그를 읽고 원인을 추론할 수 있는 개발자는 바쁘고, CS·운영팀은 개발 용어를 해석할 수 없다.

**목표**

1. 브라우저 세션을 **실제로 녹화**하는 프레임워크 무관 SDK와, 그 SDK가 수집한 세션을 **되감아 보는 리플레이 UI**
2. 결정론적 규칙 엔진이 “무엇이 언제 문제였는지”를 먼저 확정하고, AI는 그 증거 위에서 **CS용 3줄 요약**과 **개발자용 재현 스텝·원인·조치**를 쓴다
3. API 키·로그 저장소·서버 비용 없이(무료 티어 + 정적 호스팅) **오류 없이** 항상 결과를 낸다
4. 라이브 샌드박스에서 사용자가 **직접 장애를 일으켜** SDK 수집 → 탐지 → 진단 흐름 전체가 실제로 동작함을 보인다
5. 진단에서 끝나지 않고 **수정 패치 · 회귀 테스트 · GitHub Issue 초안 · CS 회신 문안**까지 만들어 "단순 요약기"가 아닌 실무 AI 디버깅 워크플로우를 제공한다. 키·호출·스키마 오류가 있어도 같은 수준의 결정론적 폴백이 모든 항목을 채운다

**비목표**

- 운영 트래픽 상시 수집 SaaS가 아니다. `/api/diagnose`는 받은 세션을 처리하고 바로 버린다. 데모용 수신 엔드포인트 `POST /api/sessions`만 최근 10건을 프로세스 메모리(인메모리)에 보관하며 영구 저장이 아니다(재시작·아일랜드 변경 시 소실). 인증·멀티테넌시 없이 1회성 진단·수신 API만 둔다
- DOM 전체를 rrweb처럼 직렬화해 화면을 픽셀 단위로 재생하지 않는다. 대신 앱이 넘겨주는 **화면 상태 스냅샷(Diff)** 을 재생한다(트레이드오프 §8-2)
- AI가 원인을 “창작”하는 것을 허용하지 않는다. 모든 주장은 세션 이벤트 ID 또는 규칙 엔진 findings를 참조한다

## 2. 전체 구조

```
[브라우저 (리코더 SDK)]
  클릭/입력 · fetch/XHR · console · error · route · captureState
        │  (민감값 마스킹은 수집 시점에 수행)
        ▼
  Session(JSON) ──► 결정론적 탐지기 detectFindings() ──► Findings[]
        │                                                 │
        ├─ 타임라인 마커 · 화면 프리뷰 · Diff · 워터폴 ◄────┤
        │                                                 ▼
        └─ POST /api/diagnose { session } ──► Pages Function / Vite 미들웨어
                                              │
                             ┌────────────────┴────────────────┐
                             │ GEMINI_API_KEY 있음              │ 없음/실패/검증실패
                             ▼                                  ▼
                   Gemini 2.5 Flash 구조화 출력        결정론적 폴백 진단
                   (responseSchema + Zod 검증           (findings·이벤트만으로
                    + eventId grounding)                 문장·스텝·액션 조합)
                             └────────────────┬────────────────┘
                                              ▼
                  { source, model, diagnosis(core + fixPatch·regressionTest·issueDraft·csReply), findings, warning? }
```

- **공용 스키마·함수**: `src/lib/types.ts`(Zod), `src/lib/detector.ts`, `src/lib/fallback-diagnosis.ts` 는 클라이언트·서버·테스트가 같은 파일을 공유한다. 클라이언트가 `/api/diagnose`에 닿지 못하면(정적 호스팅·네트워크 오류) **브라우저에서 같은 폴백 조합기**를 돌려 결과가 끊기지 않는다(`diagnose-client.ts`).
- **Cloudflare Pages**: `dist/` 정적 자산 + `functions/api/diagnose.ts`(POST) · `functions/api/status.ts`(GET) · `functions/api/sessions.ts`(POST 수신 / GET 목록, 인메모리). 로컬 `npm run dev`/`preview`는 `vite.config.ts` 미들웨어가 같은 핸들러(`src/server/diagnose-handler.ts`·`src/server/sessions-handler.ts`)를 호출한다. 정적 호스팅처럼 API가 없어도 브라우저 내 폴백이 돌아 진단이 끊기지 않는다.

## 3. 데이터 모델 (`src/lib/types.ts`)

Zod 스키마를 단일 소스로 두고 TypeScript 타입은 `z.infer`로 파생한다. 외부 업로드 파일도 같은 스키마로 검증한다.

| 타입 | 핵심 필드 | 설명 |
| --- | --- | --- |
| `Session` | `id, title, appName, scenario, startedAt, durationMs, env, initialState, events[]` | 리플레이 단위. `durationMs`는 마지막 이벤트·종료 시각 기준 |
| `UiSnapshot` | `screen, path?, fields(라벨→값), flags[]` | 당시 화면 재현용 스냅샷. `flags`는 `toast:`, `banner:`, `tab:`, `PG:` 같은 표식 |
| `click` | `label, target?` | 캡처 단계 리스너가 선택한 상호작용 요소의 라벨 |
| `input` | `field, label, value, sensitive` | 민감 필드는 `value='[REDACTED]'`, `sensitive=true` |
| `route` | `path` | SPA 라우트 이동(리코더 내부 `navigate()` 또는 history 패치) |
| `network` | `method, url, status\|null, durationMs\|null, requestBody?, responseBody?, error?, transport?` | 요청 시작 시점 `t`에 생성, 응답/오류 시 필드를 갱신(라이브 녹화에서 진행 중 표시). `status=0`은 네트워크 오류·중단 |
| `console` | `level('error'\|'warn'\|'info'\|'log'), message` | 리코더는 error/warn을 수집 |
| `error` | `kind('uncaught'\|'unhandledrejection'), message, stack?` | 전역 예외 |
| `state` | `snapshot, diff[]` | 직전 스냅샷 대비 변경(`added/removed/changed`, path `fields.<라벨>`·`screen`·`path`·`flags`) |
| `Finding` | `rule, severity, eventId, t, title, summary, evidence[], relatedEventIds[]` | 규칙 엔진이 확정한 증거 단위 |
| `DiagnosisCore` | `headline, severity, csSummary[3], rootCause, developer{reproductionSteps, suspectedCauses}, recommendedActions[], timelineHighlights[]` + `fixPatch, regressionTest, issueDraft, csReply` | AI/폴백 공통 출력. Zod로 길이·enum·실무 산출물 스키마까지 검증 |
| `FixPatch` | `title, filePath, reason, before, after, diff, relatedEventIds[]` | 수정 패치 제안. Before/After TypeScript 코드와 서버가 계산한 Unified Diff |
| `RegressionTest` | `framework('vitest'\|'playwright'), title, filePath, summary, code, relatedEventIds[]` | 재발 방지 회귀 테스트 스니펫 |
| `IssueDraft` | `title, body, labels[]` | GitHub Issue 초안(마크다운 본문). 그대로 복사하거나 `issues/new?...` 링크로 열 수 있음 |
| `CsReply` | `subject, body` | CS팀이 고객에게 바로 보낼 안내 문안(개발 용어·내부 ID 없음) |
| `SessionExport` / `DiagnosisExport` | `format, version, exportedAt, ...` | 세션 JSON은 다시 업로드해 열 수 있고, 진단 JSON은 별도 포맷 |

**트레이드오프 — 왜 이벤트 단위 JSON인가**: rrweb식 DOM 덤프는 화면을 픽셀 단위로 재현할 수 있지만 크기·프라이버시(입력값·DOM 텍스트) 부담이 크고, AI 프롬프트에 넣기엔 노이즈가 많다. 대신 “앱이 선언한 화면 상태 + 네트워크 + 사용자 행동”만 남기면 세션당 수~수십 KB로 유지되어 브라우저에서 통째로 다루고 LLM에 넣기에 충분하다. 화면 재현은 완벽한 픽셀 복원 대신 **상태의 재현**을 택했다.

## 4. 리코더 SDK (`packages/replay-lens-sdk/src/recorder.ts`)

프레임워크·런타임 라이브러리에 의존하지 않는 **Zero-dependency 순수 TypeScript 패키지**(`packages/replay-lens-sdk`)다. `createSessionRecorder(options)` → `RecorderHandle`(`start/stop/snapshot/subscribe/captureState/navigate/recordError`). (`createRecorder`는 별칭)

- 앱(`src/`)은 Vite/TypeScript 별칭 `@replay-lens/sdk`로 SDK 소스 엔트리(`packages/replay-lens-sdk/src/index.ts`)를 직접 사용한다.
- `npm run build:sdk`가 `tsc -p packages/replay-lens-sdk/tsconfig.build.json`으로 ESM `.js` + `.d.ts`를 `packages/replay-lens-sdk/dist`에 생성한다. 런타임 의존성은 0개이며, 앱의 Zod 타입과 SDK의 순수 타입은 `src/lib/types.ts`의 컴파일 타임 검사로 구조적 일치를 보장한다.
- 세션 내보내기는 `exportSessionJson()` / `downloadSessionJson()` / `buildSessionExport()`(`session-export.ts`)로 제공한다.

### 4.1 수집 지점과 복원

- `start()`에서 `window.fetch`, `XMLHttpRequest.prototype.open/send`, `console.error/warn`, `document`(또는 주입한 `root`)의 캡처 단계 `click`/`input`/`change`, `history.pushState/replaceState` + `popstate/hashchange`, `window`의 `error`/`unhandledrejection` 을 감싼다. 복원 함수를 스택에 쌓아 `stop()`에서 역순으로 되돌린다.
- 모든 내부 핸들러는 `try/catch`로 감싼다. 수집기 오류가 서비스 오류가 되면 안 된다. 본문 읽기(`response.clone().text()`)가 실패해도 상태코드·시간은 남긴다.
- **fetch 인터셉트 흐름**: 호출 즉시 `network` 이벤트를 만들고(진행 중), `options.transport ?? 원래 fetch` 로 전달한 뒤 **응답 헤더 도착 즉시** `status`·`durationMs` 를 기록하고 Response 를 앱에 바로 반환한다. 본문은 `void response.clone().text().then(...)` 로 비동기로 읽어 같은 이벤트의 `responseBody` 를 채운다 — SSE(`text/event-stream`)·NDJSON·스트리밍·대용량 Content-Length·opaque 응답은 본문 읽기를 건너뛰므로 앱의 `await fetch()` 를 지연시키지 않는다.
- **요청 상세**: `fetch(new Request(...))` 의 URL·메서드·본문(`input.clone().text()`, 비동기)·주요 헤더 허용 목록(`content-type, accept, authorization, x-api-key, idempotency-key …`, 민감 헤더 값은 `[REDACTED]`)을 기록한다. `FormData` 는 키/파일 메타만, `Blob`·`ArrayBuffer`·`ReadableStream` 은 타입·크기 요약만 직렬화한다. XHR `responseType: json/blob/arraybuffer` 는 `responseText` 접근 없이 안전하게 기록하고, 재사용 XHR 인스턴스에는 `loadend` 리스너를 한 번만 붙인다.
- **진행 중 요청 추적·종료·재시작**: 진행 중 네트워크 요청을 별도 `Map` 에 유지해 링 버퍼에서 밀려난 뒤 응답이 와도 완료 이벤트를 버퍼에 재삽입한다. `stop()` 은 `isStarted()` 가드를 통해서 늦게 도착한 XHR `loadend`/fetch 본문이 반환된 세션을 바꾸지 못하게 하고, 깊은 복사·동결된 스냅샷을 돌려준다. `start()` 재시작은 이벤트·시퀀스·초기 상태·route·쿨다운을 완전히 초기화한다. SDK 산출물은 스키마 상한(`title` 240자, `appName` 120자, `events` 2000건, `screen` 120자, `path` 300자)으로 클램프한다.
- **라우터 패치**: `history.pushState/replaceState` 복원은 identity 체크(`history.pushState === patchedPushState`)로 다른 라이브러리가 뒤에 감싼 래퍼를 지우지 않는다. 경로는 `pathname + search + hash` 로 기록하고 전체를 `try/catch` 로 감싼다.
- **자동 캡처 오탐 방지**: `AbortError`·`signal.aborted`·`response.type === 'opaque'` 는 `5xx` 트리거에서 제외하고, XHR `abort` 는 `error:'aborted'` 로 기록하되 트리거하지 않는다. `autoReport.on: []` 로 자동 트리거를 모두 끌 수 있다.
- `transport` 주입은 라이브 샌드박스의 핵심이다. 앱 코드는 실제 `fetch()` 를 호출하고, 리코더의 fetch 래퍼가 실제로 그 호출을 가로채며, 그 아래에서 가상 서버(`src/sandbox/transport.ts`)가 `setTimeout` 지연 후 진짜 `Response` 를 돌려준다. 따라서 “가짜 로그를 심는” 것이 아니라 SDK의 실제 수집 경로가 동작한다.
- **입력 합치기**: 같은 필드에 0.8초 이내 연속 입력은 마지막 값으로 합쳐 타이핑 노이즈를 줄인다.
- `captureState()` 는 동일 스냅샷을 무시하고, 첫 스냅샷은 `initialState` 로 고정(diff 빈 배열), 이후는 `diffSnapshots(prev, next)`.
- **링 버퍼 (`maxEvents`, 기본 200)**: `pushEvent()` 는 이벤트 수가 `maxEvents` 에 도달하면 가장 오래된 이벤트부터 버려 최근 N개만 유지한다. 상시 켜 둬도 메모리 사용이 일정 상한을 넘지 않는다.
- **자동 캡처·전송 (`autoReport: { on?, endpoint?, cooldownMs?, onCapture? }`, `auto-report.ts`)**: `on` 기본값 `['error', '5xx', '401']`.
  - `'error'` — window `error`(uncaught)·`unhandledrejection`, `recordError()`, `Uncaught/Unhandled` 콘솔 오류
  - `'5xx'` — fetch/XHR 응답 `status ≥ 500` 또는 네트워크 오류(`status === 0`)
  - `'401'` — `status 401/403`
  - 신호가 발생하면 `cooldownMs`(기본 10,000ms) 안에서 한 번만 `buildSession()` 스냅샷을 복제해 `tags` 에 `'auto-capture'` 를 붙이고 `onCapture(session)` 을 호출한다. `endpoint` 가 있으면 `sendSession()` 이 **compact JSON**(`exportSessionJsonCompact`)을 전송한다. 64KB(`BEACON_MAX_BYTES`) 이하이면서 `background: true`(페이지 이탈·`flushOnHide`)일 때만 `navigator.sendBeacon` 을 쓰고, 초과하거나 `sendBeacon` 이 `false`/미지원(일부 WebView)이면 `fetch` POST(64KB 이하는 `keepalive: true`, 예외로 실패하면 keepalive 없이 재시도)로 보낸다. 전송에는 패치 전 원래 fetch 를 사용해 자동 전송 자체가 다시 수집·트리거되지 않게 한다.
  - **실패 보존**: 전송이 실패하면 `onSendError({ session, endpoint, reason })` 를 부르고 `localStorage` 보류 큐(`replaylens:pending-sessions:v1`, 최대 8건·512KB, `try/catch` 로 Private Mode/QuotaExceeded 방어)에 저장한다. 다음 `start()`, `online` 이벤트, `pagehide`/`visibilitychange(hidden)` 에서 자동 flush 한다(`flushOnHide: true` 면 현재 세션도 함께 전송).
  - **수신 엔드포인트**: `functions/api/sessions.ts` 와 Vite dev/preview 미들웨어가 `POST /api/sessions`(본문 2MB 제한 → 초과 시 413, `sessionExportSchema`·`sessionSchema`·`{session}` 래퍼 검증 후 최근 10건 인메모리 보관, 201) 와 `GET /api/sessions`(최신순 목록, `?limit=`으로 개수 제한)를 제공한다. 공용 로직은 `src/server/sessions-handler.ts`(`MAX_RECEIVED_SESSIONS = 10`, 초과 시 가장 오래된 항목 제거)에 있다. 뷰어 라이브러리는 `sessions-client.ts` 로 이 목록을 불러와 ‘서버로 수신된 세션’에 표시한다(서버 재시작·아일랜드 변경 시 비워지는 인메모리 보관이며, 프로덕션 영구 저장은 R2/D1 등이 필요 — §9).

### 4.2 프라이버시 — 수집 시점 마스킹 (`packages/replay-lens-sdk/src/masking.ts`)

| 대상 | 규칙 |
| --- | --- |
| 입력 요소 | `type=password/email/tel`, `data-sensitive` 속성, 또는 `name/id/autocomplete` 가 민감 패턴(`pass, pwd, secret, token, auth, cookie, session, rrno, resident, ssn, card, cvc, account, phone, tel, mobile, birth, otp, one-time, cc-number/csc/exp, api_key, access_key, private_key, 주민, 비밀번호, 계좌, 카드, 인증번호`) → 값 `[REDACTED]` (`token_type` 은 예외) |
| JSON 본문 | 키가 위 패턴에 맞으면 재귀적으로 `[REDACTED]`. 문자열 값 안의 이중 인코딩 JSON·URL 인코딩 JSON 도 재귀적으로 마스킹 |
| form-urlencoded 본문 | `URLSearchParams`/`application/x-www-form-urlencoded` 의 민감 키 값을 `[REDACTED]`(URL 인코딩) 로 치환 |
| 비-JSON 본문 | XML `<password>…</password>` 등 민감 태그와 문자열 내 `key=value`·JSON 조각·`Bearer/Basic` 토큰을 치환 |
| URL | 쿼리스트링과 hash(`#access_token=…`, `#/cb?token=…`) 의 민감 키를 `[REDACTED]` 로 치환. 상대 URL(`/api/me?token=…`)은 절대 URL 로 바꾸지 않고 원래 경로 유지 |
| 콘솔 인자·에러 | 문자열 인자·`Error` 메시지·`window` error/unhandledrejection 메시지·스택·`recordError` 에도 민감 쿼리/토큰/`key=value` 치환을 적용 |
| 본문 크기 | 요청/응답 본문 기본 2,000자 컷. JSON 은 문자열·컨테이너를 줄여 **JSON 구조와 `status` 같은 상태 키를 유지**한 채 축소하고, 불가능할 때만 말줄임 절단 |

마스킹은 **브라우저에서 원본이 저장소·네트워크로 나가기 전에** 수행된다. `/api/diagnose`로 가는 데이터도 이미 마스킹된 세션이다. 내보내기 파일에도 원문 비밀번호·토큰이 남지 않는다(`sessions.test.ts`에서 검증).

### 4.3 샌드박스 전용 옵션

- `mirrorConsole: false`: 샌드박스 앱이 의도적으로 호출하는 `console.error/warn` 은 세션에 기록하되 실제 브라우저 콘솔로는 출력하지 않는다(검증·시연 화면의 콘솔 오류 0건 유지). SDK 기본값은 `true`(원래대로 미러링).
- 샌드박스에서 유발하는 `unhandledrejection` 은 `SandboxView`가 녹화 중에만 `event.preventDefault()` 로 브라우저 기본 로깅만 막는다. 리코더의 `window` 리스너는 이벤트를 그대로 수집한다.
- `root` 옵션으로 클릭·입력 수집 범위를 미니 앱 컨테이너로 제한해, 바깥의 ‘녹화 중지’ 같은 조작이 세션에 섞이지 않게 했다.

### 4.4 인앱 브라우저·WebView 다운로드 폴백 (`session-export.ts`, `src/lib/download.ts`, `src/lib/clipboard.ts`)

카카오톡·인스타그램·네이버 인앱이나 iOS WKWebView·Android WebView에서는 `<a download>`가 무시되거나 Blob URL 다운로드가 막히는 경우가 많다. 그래서 파일 내보내기(세션 JSON·Markdown/JSON 리포트)는 같은 폴백 체인을 쓴다.

- `isInAppBrowser(userAgent?)`가 UA로 인앱/웹뷰를 판별한다(카카오·인스타·네이버 인앱 토큰, Android `; wv)`·`Version/x` 패턴, iOS AppleWebKit에 `Safari/`가 없는 WKWebView).
- SDK `downloadSessionJson()`/`downloadTextWithFallback()`과 뷰어 `src/lib/download.ts`의 `downloadTextFile()`은 같은 순서로 내려받는다. 일반 브라우저는 `<a download>` + Blob URL, 인앱/웹뷰는 ① `navigator.share({ files: [File] })`(사용자가 공유 시트를 닫은 `AbortError`는 `cancelled`로 종료) → ② Blob URL 새 탭(`window.open`) → ③ 클립보드(`navigator.clipboard.writeText`, 비HTTPS·권한 실패 시 숨은 textarea + `execCommand('copy')`) → ④ 실패면 `failed`. `downloadSessionJson()`은 결과를 `DownloadResult`(`download|share|new-tab|clipboard|cancelled|failed`)로 돌려준다.
- 뷰어는 결과를 `downloadOutcomeMessage()`로 안내한다(공유 시트로 전달됨, 새 탭에서 열림, 클립보드에 복사됨, 저장 실패 시 기본 브라우저 안내). 앱 내 복사 버튼은 `clipboard.ts`의 `copyTextToClipboard()`가 Clipboard API → `execCommand` 순으로 시도하고, 자동 복사가 모두 막힌 WebView에서는 `showSelectableTextFallback()` 오버레이로 사용자가 직접 선택·복사할 텍스트를 보여 준다.

## 5. 결정론적 탐지기 (`src/lib/detector.ts`)

**왜 규칙 엔진을 먼저 두는가**: LLM은 그럴듯하지만 틀린 원인을 말할 수 있고, 같은 세션에도 답이 흔들린다. “401이 13.15초에 발생” 같은 사실은 코드가 확정해야 한다. AI에는 `findings`를 “이미 검증된 사실”로 넘겨 요약·해설만 맡긴다. 폴백 진단도 같은 `findings`에서 나온다.

### 5.1 규칙 7종

1. **`auth_failure`** — `status ∈ {401, 403}`. 쓰기 요청(POST/PUT/PATCH/DELETE) 401 이거나 세션 내 401이 2건 이상이면 `critical`, 그 외 `warning`. 응답의 `message`를 요약에 붙인다.
2. **`server_error`** — `status ≥ 500`, `critical`.
3. **`client_error`** — 401/403을 제외한 4xx, `warning`. 만료(410)·재고 부족(409)·중복 접수 같은 업무 규칙 거절을 담당.
4. **`duplicate_request`** — `method + pathname + (마스킹된) query string + requestBody` 가 같은 요청을 시간순으로 묶어, **연속 간격이 1.5초(GET 0.8초)** 이내인 클러스터(2건 이상)를 하나의 finding으로 만든다. 마커는 두 번째 요청. 쓰기 요청은 `critical`, GET은 `warning`. 쿼리스트링을 키에 포함해 `?q=a`→`?q=ab`, `?page=1`→`?page=2` 같은 검색·페이지네이션 GET 을 중복으로 오인하지 않는다.
   - GET 창을 0.8초로 짧게 둔 이유: 1.5초 주기 폴링/재조회를 중복으로 오인하지 않기 위해서다. 세션1에서 토큰 갱신 후 재조회(0.94초 간격)는 잡지 않았지만, 멀티탭 세션의 `/api/me` 401 2연타(250ms)는 잡는다.
   - `requestBody`를 키에 포함한 이유: 주문서 재발급(`{quoteId}` → `{quoteId, renew:true}`)처럼 같은 경로라도 의미가 다른 요청을 구분한다.
5. **`network_delay`** — `durationMs ≥ 2000`. 4초 이상이거나 `status=0`(타임아웃·오류)이면 `critical`. 2초는 “사용자가 다시 누르기 시작하는” 실무 체감 기준으로 잡았다.
6. **`state_mismatch`** — 세 가지 방향을 구분한다.
   - **(a) 실패 직후 완료 표시**: `state` 이벤트의 diff에서 상태 키(`상태, status, 진행, 단계, 결과, 처리, step, state`)가 성공 값(`완료, 성공, 승인됨, 활성, PAID, COMPLETED, ACTIVE, APPROVED …`)으로 바뀌었는데, 직전 4초 내 마지막으로 완료된 요청이 실패(4xx/5xx/0)이면 불일치. 마커는 state 이벤트에 붙이고 `relatedEventIds`에 실패 요청을 연결한다(근본 원인 선택에 사용).
   - **(b) 서버 완료 후 화면 미반영**: 2xx 응답 본문이 완료(`status/state/result ∈ {PAID, COMPLETED, ACTIVE, SUCCESS, DONE, APPROVED}` 또는 `paid/approved/completed=true`)를 알렸는데, 그 응답이 도착한 순간의 스냅샷이 상태 키에 대기(`미반영, 확인 중, 대기, 처리 중, 진행 중, pending, processing …`)를 유지한 채 **2.5초 이상** 변하지 않으면 불일치. 마커는 그 pending 스냅샷에 붙인다.
   - **(c) 서버 완료 후 화면 실패**: 위 완료 응답 이후, 다음 완료 응답이 나오기 전까지의 스냅샷이 상태 키에 실패(`실패, 오류, 에러, failed, failure, error`)를 표시하면 불일치.
   - 값 분류는 **대기 → 실패 → 성공** 순으로 검사한다(“완료 확인 중”이 ‘완료’로 오인되지 않게). (b)의 지속 시간 기준 2.5초는 “순간적 렌더 지연은 아니다”와 “사용자가 멈춘 화면을 인지한다” 사이의 절충이며, 라이브 샌드박스 자동 재현도 이 기준을 넘기도록 대기한다.
7. **`unhandled_error`** — `error` 이벤트(uncaught/unhandledrejection)는 `critical`, 콘솔 메시지가 `Uncaught`/`Unhandled` 로 시작하는 경우는 `warning`. 일반 `console.error`(예: 401 로그)는 마커 대신 타임라인 이벤트로만 남긴다.

결과는 `t → 심각도 → 발견 순서`로 정렬해 `F-01…` ID를 붙인다. 같은 입력에는 항상 같은 출력(순수 함수)이며, 테스트에서 사전 녹화 5종의 규칙별 개수를 고정해 회귀를 막는다.

### 5.2 오탐 방지 요약

- 반복 요청은 GET 0.8초 창 + (마스킹된) 쿼리스트링·본문 포함 — 검색·페이지네이션 GET 오탐 방지
- 상태 불일치는 “상태 키”와 “성공/대기/실패 값 분류”를 모두 만족해야 함. 단순 숫자·금액 필드는 대상이 아님
- (b)는 완료 응답 이전부터 떠 있던 스냅샷이 응답 후에도 2.5초 이상 유지된 경우만
- 성공 응답은 2xx이면서 본문에 완료 표시가 있는 경우만(예: `{"state":"PENDING"}` 202는 제외)
- (a)는 직전 “완료된” 요청이 실패인 경우만(응답이 아직 안 온 요청은 보지 않음)

## 6. AI 진단 핸들러 (`src/server/diagnose-handler.ts`)

### 6.1 요청/검증

- `POST /api/diagnose` 본문 `{ session }` 을 `sessionSchema` 로 검증(최대 2,000 이벤트, 2MB 본문 제한, 2MB 초과 시 413). 이벤트가 없으면 `empty_session`.
- 라우트 진입 자체가 잘못된 경우만 `ok:false`. 키 없음·Gemini 실패는 모두 `ok:true` + `source:'fallback'` + `fallbackReason`·`warning` 으로 응답해 UI가 멈추지 않는다.

### 6.2 프롬프트 설계

- 시스템 프롬프트(한국어)는 역할과 12개 원칙을 고정한다: 주어진 이벤트·findings 밖의 사실 금지, 존재하는 `eventId`만 참조, `csSummary`는 정확히 3줄의 비개발자 언어(401 → “로그인이 만료(401)”), headline 1문장, severity·confidence 기준, 재현 스텝 형식, 액션 우선순위·대상, 신호가 없으면 억지로 만들지 않기.
- 사용자 프롬프트는 세션 메타·초기 화면·**규칙 엔진 findings 상위 24건**(요약 600자·근거 800자·관련 이벤트 12개로 절단, 나머지는 개수만 표기)·최근 최대 160개 이벤트를 압축해 담는다. 요청/응답 본문은 220~260자로 자르고, 초기 화면 `fields` 는 1,200자·`flags` 는 400자로 절단한다. 전체 프롬프트는 문자 예산 **50,000자(`MAX_PROMPT_CHARS`)** 안에서 최신 이벤트부터 채우고, 예산을 넘으면 앞부분 이벤트를 생략했다고 명시한다(큰 세션에서 1MB+ 폭주 방지).
- 코드 컨텍스트(`scenario-playbooks.ts`) 판별은 **호스트 또는 명시 태그(`sandbox:…`)** 만 사용한다. 외부 세션의 제목·시나리오에 ‘장바구니’ 같은 일반 단어가 있어도 샌드박스 코드 패치가 붙지 않는다.
- 사용자 프롬프트에는 **[관련 클라이언트/핸들러 코드 컨텍스트]** 섹션이 함께 들어간다. `src/lib/scenario-playbooks.ts` 가 세션의 네트워크 호스트(또는 `sandbox:` 명시 태그)로 시나리오를 판별해 사전 세션 5종·라이브 샌드박스 3종의 실제 핸들러/클라이언트 코드 스니펫을 넣는다(샌드박스 3종은 `src/sandbox/SandboxRuntime.tsx` 의 실제 핸들러 코드 그대로). 코드 컨텍스트는 24,000자로 절단하며, 외부 로그처럼 시나리오가 없으면 이 섹션에 "제공된 코드 컨텍스트 없음"을 명시한다.
- 시스템 프롬프트 원칙 13~18은 실무 산출물 규칙을 고정한다: `fixPatch` 는 코드 컨텍스트가 있으면 그 파일·함수·변수를 그대로 사용한 Before/After TypeScript, `regressionTest` 는 관찰된 엔드포인트·상태코드로 재현되는 Vitest/Playwright 테스트 하나, `issueDraft` 는 110자 이내 제목·마크다운 본문·라벨 1~3개, `csReply` 는 고객에게 보낼 정중한 한국어(개발 용어·eventId·파일 경로 금지), `relatedEventIds` 는 실재 eventId만.
- `generationConfig`: `responseMimeType: application/json`, `responseSchema`(DiagnosisCore 구조 + fixPatch·regressionTest·issueDraft·csReply), `temperature: 0.2`, `maxOutputTokens: 8192`, `thinkingConfig: { thinkingBudget: 0 }`. `fixPatch.diff` 는 모델에게 받지 않고 서버가 `before`/`after` 에서 `createUnifiedDiff()` 로 계산한다.

### 6.3 검증·보정·폴백 체인

1. HTTP 오류(400/401/403/413/429/5xx) → 상태·Gemini 오류 메시지를 구분해 사유별 폴백(`gemini_http_<status>`): 400 은 API 키 오류 문구가 있을 때만 키 확인을 안내하고, 413 은 요청 크기 초과, 429 는 한도로 안내한다. 응답의 `finishReason` 이 `MAX_TOKENS` 면 잘린 JSON 을 스키마 불일치로 오인하지 않고 별도 사유 `gemini_max_tokens` 로 안내한다.
2. 응답 본문에 텍스트가 없는 경우: `promptFeedback.blockReason` 이 있으면 `gemini_blocked_<reason>`, `finishReason === 'MAX_TOKENS'` 면 `gemini_max_tokens`, 그 외에는 `gemini_empty_response` → 폴백. 텍스트는 있으나 JSON 추출 실패·`thought:true` 파트 제외 후 텍스트 없음·스키마 검증 실패에서도 `finishReason === 'MAX_TOKENS'` 면 잘린 응답을 다른 사유로 오인하지 않고 `gemini_max_tokens` 로 안내한다
3. JSON 추출(코드펜스·앞뒤 설명이 섞여도 복구) → `parseDiagnosisCandidate`:
   - `csSummary`가 4줄 이상이면 **앞 3줄만** 사용, 빈 줄 제거
   - `fixPatch.filePath`·`before`·`after` 가 있으면 `createUnifiedDiff` 로 `diff` 를 계산해 채운다. `before` 와 `after` 가 같으면 diff 가 비어 스키마에서 탈락 → 폴백
   - **Zod `diagnosisCoreSchema`** 로 타입·enum·3줄 길이·필수 필드(핵심 진단 + `fixPatch`·`regressionTest`·`issueDraft`·`csReply`) 검증. 3줄 미만·필드 누락·타입 오류·산출물 스키마 불일치면 `null` → 폴백(`gemini_schema_mismatch`) — 이때도 모든 산출물이 결정론적 폴백으로 빠짐없이 채워진다
4. **grounding** — 모델이 지어낸 `timelineHighlights.eventId` 중 세션에 없는 것은 제거하고, 남은 것은 세션의 실제 `t`로 덮어쓴다. `rootCause.primaryEventId`가 없는 ID면 첫 finding의 이벤트로 보정. `suspectedCauses[].relatedEventIds`·`fixPatch.relatedEventIds`·`regressionTest.relatedEventIds` 도 세션 내 ID로 필터. confidence는 0~1로 클램프.
5. 타임아웃(30초, `AbortSignal.timeout`)·네트워크 오류 → 폴백(`gemini_timeout` / `gemini_network_error`)

### 6.4 결정론적 폴백 진단 (`src/lib/fallback-diagnosis.ts`)

키가 없는 기본 모드에서도 “보여 주기용”이 아니라 실제로 쓸 만한 진단이 나와야 하므로, 규칙 신호에서 문장을 조합하는 규칙 기반 작가를 두었다.

- **근본 원인 선택**: `state_mismatch(a)` 가 연결한 실패 요청이 있으면 그 요청(예: 멀티탭 승인 401, 장바구니 409)이 원인. 없으면 규칙 우선순위(인증 → 5xx → 4xx → 중복 → 불일치 → 지연 → 예외)와 이른 시각 순. 예컨대 Checkout 세션은 401 확인 요청이, 구독 갱신 세션은 첫 500이 근본 원인이 된다.
- **CS 3줄**: ① 마지막 클릭 + 원인 요청/상태(한국어 조사까지 계산) ② 규칙별 쉬운 말 원인 상위 3개(불일치는 subtype별 문장) ③ 영향·안내(쓰기 중복일 때만 “중복 결제·환불 확인”, GET 중복은 같은 문장을 쓰지 않음)
- **headline**: 첫 규칙의 심각 문장 + 나머지 상위 2개 규칙을 연결
- **재현 스텝**: 클릭(가중치 2)·라우트/입력(1)·탐지 신호(3)를 시간순으로 합치고, 중복 제거 후 10개로 추리며 다시 시간순 정렬. 네트워크 신호는 `[0:13.2] POST /api/... → 401 (120ms) — 인증 실패: …` 형태
- **추정 원인**: 규칙별 템플릿(토큰 만료 경쟁, in-flight 잠금 부재/Idempotency-Key, 낙관적 UI, 업스트림 5xx, 누락 필드 방어 등)에 findings의 실제 증거·이벤트 ID를 채움
- **권장 액션**: 규칙별 개발/CS/기획 액션을 P0~P2로 정렬, 중복 제거, 최대 7개. GET 중복 vs 쓰기 중복을 구분해 CS 문구가 틀리지 않게 함
- **신뢰도**: 규칙 수·심각도·교차 확인 여부로 결정론적으로 0.4~0.92. 신호가 없으면 0.35 + “억지로 원인을 만들지 않음” 문장
- 신호가 하나도 없는 세션도 스키마를 통과하는 진단을 만들고, 재현 스텝이 없으면 그 사실을 명시한다
- 이어서 `buildFallbackWorkflow()` 가 실무 산출물을 만든다(§6.5)

### 6.5 실무 산출물 생성 — 시나리오 코드 컨텍스트와 결정론적 폴백 (`src/lib/fallback-workflow.ts`, `src/lib/scenario-playbooks.ts`, `src/lib/unified-diff.ts`)

키가 없는 기본 모드에서도 **수정 패치·회귀 테스트·GitHub Issue 초안·CS 회신 문안**이 실제로 쓸 만해야 하므로, 산출물도 같은 원칙(규칙 엔진 근거 + 결정론)으로 조합한다.

- **시나리오 플레이북** (`scenario-playbooks.ts`): 세션의 네트워크 호스트(`checkout.example`, `admin.console.example`, `cart.example`, `billing.example`, `auth.example`)와 앱 이름 단서로 5개 시나리오(`checkout-payment`, `multitab-admin`, `cart-inventory`, `subscription-billing`, `oauth-callback`)를 판별한다. 호스트가 없고 단서도 없는 외부 로그 임포트는 `generic` 으로 둔다(상대 경로 문자열만으로 오판하지 않음).
  - Checkout Payment Gateway·Multi-Tab Admin Console·Cart & Inventory의 Before 코드는 **`src/sandbox/SandboxRuntime.tsx` 의 실제 핸들러 코드를 그대로** 옮긴 것이고, `scenario-playbooks.test.ts` 가 원본 파일과의 일치를 검증한다(샌드박스 동작을 바꾸지 않고 데모 버그를 재현 코드로 유지).
  - Subscription Billing·OAuth / Verification Callback 세션은 세션에서 관찰된 흐름을 옮긴 참고 핸들러 코드(`src/features/billing/renew-subscription.ts`, `src/features/auth/oauth.ts`)를 둔다.
  - 각 플레이북은 `patchTitle/patchReason/before/after/testCode/issuePrefix/labels` 를 갖고, Before/After 코드와 회귀 테스트가 서로의 함수·심볼을 공유해 "패치한 대로 테스트"가 되게 맞춰져 있다.
- **규칙 기반 범용 템플릿** (`GENERIC_TEMPLATES`): 시나리오가 `generic` 이거나 장애 신호가 없을 때 근본 원인 규칙(`auth_failure`, `server_error`, `client_error`, `duplicate_request`, `state_mismatch`, `network_delay`, `unhandled_error`, `quiet`)별 TypeScript Before/After·Vitest 테스트 템플릿에 **세션의 실제 엔드포인트·메서드·상태코드**를 채워 넣는다. 신호가 없는 세션은 억지 패치 대신 오류 계측 보강(`quiet`)을 제안한다.
- **Unified Diff** (`createUnifiedDiff`): LCS 기반 줄 diff 로 hunk 헤더(`@@ -a,b +c,d @@`)와 `-`/`+`/공백 줄을 만든다. 서버의 Gemini 응답 보정과 결정론적 폴백 모두 같은 함수로 diff 를 계산해 UI·Markdown·JSON 결과가 일치한다.
- **근거 연결**: `fixPatch.relatedEventIds`·`regressionTest.relatedEventIds` 는 근본 원인 finding 의 `relatedEventIds` 와 상위 finding 에서 모으고 세션에 실재하는 ID만 남긴다(`groundRelatedEventIds`). `fixPatch.reason` 에는 finding ID·시각·규칙·증거를 붙여 어떤 신호를 해결하는 수정인지 명시한다.
- **Issue·CS 문안**: 이슈 본문은 요약·고객 제보·근본 원인·재현 스텝·규칙 엔진 신호(근거 포함)·기대/실제·수정 방향·환경을 마크다운으로 조립하고, CS 회신은 `csSummary` 3줄 + 규칙별 다음 조치(쓰기 요청 중복이면 중복 접수 확인·취소/환불 안내를 우선)로 고객에게 바로 보낼 문장을 만든다. 내부 eventId·파일 경로는 넣지 않는다.

## 7. UI와 리플레이 시계 (`src/components/`, `src/state/use-replay-clock.ts`)

- **시계**: `requestAnimationFrame` 으로 실제 경과 × 배속을 누적, `timeRef` 로 드리프트 없이 일시정지·시크·배속 변경 처리. 세션 키가 바뀌면 워크스페이스를 새로 마운트해 상태를 초기화한다.
- **파생 상태**: `snapshotAt / lastStateEventAt / previousSnapshotBefore` 는 시간 t 이전의 이벤트만 훑어 현재 화면·Diff 를 만든다(세션당 이벤트 수십~수백 개라 선형 스캔으로 충분).
- **디자인 원칙 — 절제된 Linear/Vercel/Chrome DevTools 스타일**: 색상은 중립 무채색(`canvas #f6f6f7`, `panel #fff`, `ink #18181b`, `line #e4e4e7`)이 기본이고, 의미 색상은 **에러(Muted Red `#b42318`)** 와 **정상(Muted Green `#067647`)** + 경고 amber 최소한만 쓴다. 보라·그라데이션·파스텔 배지·그림자 카드 중첩을 제거하고 패널과 리스트 행은 **1px 구분선(`border-line`)** 으로만 나눈다. 상단 헤더는 `h-12` 한 줄(로고 · 세션 전환 · 직접 장애 내보기 · SDK 연동 · JSON 업로드 · 모드 표시)로 슬림하게 유지한다.
- **3컬럼 레이아웃(xl 1440px)**: 좌측(당시 화면 + 상태 Diff) / 중앙(스크러버 + 이벤트 타임라인 + 워터폴) / 우측(AI 진단)이 `divide-x` 1px 선으로만 구획된다. 상단 세션 헤더에 제목·메타·세션 JSON 내보내기를 2줄로 압축해 **세션 선택 → 빨간 장애 마커 클릭 → 우측에서 원인·패치 확인** 흐름이 3초 안에 눈에 들어오게 했다. 1280px 미만·모바일은 세로 스택.
- **마커 레인**: 시간상 가까운 마커(예: 13.15s/13.16s/13.4s)는 x좌표가 겹쳐 클릭을 가로채므로, 가로 간격 4.2% 미만이면 아래 레인으로 내려 배치한다.
- **상태 색 규칙**: 성공(`text-ok`) / 대기(`text-warn`) / 실패(`text-danger`) — 규칙 엔진과 같은 `classifyStatusValue` 를 써서 화면 프리뷰·Diff·탐지가 같은 해석을 공유한다. 타임라인 마커·이벤트 점·워터폴 바도 실패는 Muted Red, 경고성 4xx·지연만 amber 로 제한한다.
- **진단 패널**: 로딩 스켈레톤, `source` 표시(Gemini / 결정론적 폴백), warning, MD/JSON 내보내기 위에 **3개 탭**을 둔다(밑줄형 탭, 과한 메타 칩 제거).
  - `요약`: CS 3줄(복사 버튼), 근본 원인+신뢰도 바, 재현 스텝, 추정 원인(관련 시점 보기), 권장 액션, 타임라인 하이라이트(클릭 시 해당 이벤트로 점프)
  - `수정 패치`: 수정 패치(파일 경로·제목·수정 이유·관련 이벤트 · 색상 구분 Unified Diff · `<details>` Before/After 코드 · **Diff 복사 / After 코드 복사**), 회귀 테스트(프레임워크·파일 경로·제목·요약 · 코드 · **테스트 코드 복사**)
  - `이슈·CS`: 편집 가능한 GitHub Issue 제목·본문 + **이슈 초안 복사** + **GitHub Issue 새 창으로 열기** 링크(`buildGitHubIssueUrl` 이 `https://github.com/{owner}/{repo}/issues/new?title=…&body=…&labels=…` 를 만들고, 대상 저장소 입력으로 기본 저장소를 바꿀 수 있음 — `owner/repo`·`github.com/owner/repo`·전체 URL 허용) + CS 회신 제목·본문과 **회신 문안 복사**
  - 복사는 `src/lib/clipboard.ts`(Clipboard API + execCommand fallback)를 쓰고 버튼이 잠시 `복사됨`으로 바뀐다.
- **리포트 내보내기**: Markdown 리포트에 `## 수정 패치 제안(Unified Diff·Before·After)`, `## 회귀 테스트 초안`, `## GitHub Issue 초안`, `## CS 고객 안내 문안` 섹션이 추가되고, JSON 은 `diagnosis` 아래에 같은 `fixPatch`·`regressionTest`·`issueDraft`·`csReply` 를 그대로 담는다.
- **라이브러리**: 카드 그리드 대신 1px 구분선의 세션 리스트(앱·제목·제보 문장·탐지 규칙·시간)로 정리해 한눈에 훑을 수 있고, 각 행은 탐지 결과를 미리 계산해 보여준다(세션을 열기 전에 이미 “무엇이 터졌는지” 요약).
- **업로드**: `window` 드래그 이벤트로 전체 화면 드롭 오버레이 + 숨은 파일 입력. 드롭과 파일 선택이 같은 `handleFile → handleImportedText` 핸들러를 쓴다.
- **라이브 샌드박스 UI**: 왼쪽 패널(시나리오·재현 순서·제어)과 오른쪽 미니 앱을 1px 선으로 구분하고, 제어부에 **‘장애 발생 시 자동 캡처’** 토글(기본 켜짐)을 둔다. 녹화 중 `autoReport` 트리거가 발생하면 배너(`자동 캡처됨 · 이벤트 N개 · 시각`)와 **‘리플레이 열기’** 버튼이 나타나 수동 녹화 중지 없이도 캡처 세션으로 바로 전환한다.

### 7.1 SDK 자동 캡처 흐름 (앱 반영)

```
[recorder.start()]
   ├─ fetch/XHR 5xx·401/403 ──► maybeAutoCapture('5xx' | '401')
   ├─ window error / unhandledrejection / recordError ──► maybeAutoCapture('error')
   │        │ 쿨다운(cooldownMs) 통과 시
   │        ▼
   │  buildSession() 스냅샷 + tags 'auto-capture'
   │        ├─ onCapture(session)  → 샌드박스 배너·앱 내 토스트·백그라운드 처리
   │        └─ endpoint 있으면 sendSession() → compact JSON → (이탈 시≤64KB sendBeacon / 그 외 fetch POST) → 실패 시 localStorage 보류 큐 → start()·online·pagehide 재전송
   └─ 링 버퍼(maxEvents=200)로 최근 컨텍스트만 유지
```

## 8. 주요 트레이드오프

1. **AI 단독 진단이 아니라 “규칙 엔진 → AI 요약” 2단계** — 품질·재현성이 우선. AI가 “401이 3번” 같은 사실을 틀리게 말할 여지를 크게 줄이고, 키가 없을 때도 같은 품질의 구조화 결과를 내려면 어차피 규칙 기반 조합기가 필요했다.
2. **DOM 풀 리플레이 대신 상태 스냅샷 Diff** — 세션 크기·프라이버시·LLM 프롬프트 적합성. 앱이 `captureState`를 호출해야 하는 통합 비용이 생기지만, 기록되는 정보가 통제된다.
3. **가상 네트워크는 SDK의 `transport` 주입으로** — 서비스 워커나 실제 백엔드 없이도 “진짜 fetch → SDK 인터셉트 → 지연/상태코드” 경로를 실제로 돌린다. 덕분에 라이브 세션의 모든 이벤트는 리코더가 실제로 수집한 데이터다(스크립트는 버튼을 클릭·입력할 뿐 로그를 심지 않는다).
4. **라이브 샌드박스의 콘솔 미러링 off** — 시연 중 의도적 오류가 브라우저 콘솔을 오염시키지 않게 하면서 수집 경로는 그대로 검증한다. 기본 SDK 동작은 미러링 on.
5. **업로드 로그 배열은 “최선 노력 변환”** — `timestamp`와 `level`(또는 `method+url`)이 없으면 무엇을 시점으로 삼을지 알 수 없어 명확한 오류를 반환한다. 클릭·스냅샷이 없는 로그는 네트워크·콘솔 규칙만 돌고, 상태 불일치는 신호가 없으면 생기지 않는다.
6. **Zod + 폴백 체인** — Gemini 응답이 스키마를 어기면(예: CS 요약이 2줄) 억지로 채우지 않고 결정론적 폴백으로 간다. 사용자에게는 `warning`으로 이유를 보여 준다. 4줄 이상은 잘라 쓸 수 있는 초과 정보라 앞 3줄만 사용한다.
7. **서버 상태 없음(데모 수신 목록은 예외)** — `/api/diagnose`는 들어온 세션을 처리해 바로 잊는다. 저장·계정·요금 문제가 없고 진단 데이터가 서버에 남지 않는다. 예외적으로 `POST /api/sessions`는 라이브 데모의 ‘서버로 수신된 세션’ 목록을 위해 최근 10건을 프로세스 메모리에만 두고(재시작 시 소실), 계정·영구 저장·이력 관리·공유 링크는 범위 밖이다.
8. **테스트 전략** — SDK·탐지기·폴백·핸들러·임포트는 jsdom 단위 테스트(172개)로, 실제 브라우저 흐름(라이브 녹화→리플레이→진단, 자동 캡처, `/api/sessions` 수신 세션, 외부 로그 마스킹, 다운로드, 업로드, 모바일, 콘솔 오류 0건)은 Playwright 스크립트(71개 체크)로 검증한다. 라이브 샌드박스는 실제 시간 지연(0.3~2.9초)을 쓰므로 단위 테스트 대신 E2E에서 검증한다.
9. **Node 22.14에서 jsdom `^29.1.1` 고정** — 현재 실행 환경 호환성 때문에 devDependency 버전을 고정했다.
10. **수정 패치는 "제안"이고 적용은 사람이 한다** — 자동으로 코드를 고치지 않는다. Before/After 와 계산된 Unified Diff, 관련 이벤트, 결정론적 회귀 테스트를 함께 보여 주어 적용 전에 검토하게 한다. 시나리오 3종(Checkout·멀티탭 어드민·장바구니)의 Before 코드는 데모 재현을 위해 샌드박스에 일부러 남긴 버그 코드를 그대로 문맥으로 쓰고, 실제 수정 예시는 After 코드로 보여 준다.
11. **GitHub Issue 링크는 새 창으로만 연다** — 토큰·권한 없이 `issues/new?...` URL 로 열기만 하므로 이슈 생성 권한을 앱에 위임하지 않는다. 기본 대상 저장소는 이 프로젝트 저장소이고 입력창에서 외부 저장소로 바꿀 수 있다.

## 9. 한계와 다음 단계

- 리코더 SDK는 독립 패키지(`packages/replay-lens-sdk`)로 빌드해 쓸 수 있다. 세션 수신은 `POST /api/sessions`(Cloudflare Pages Function + Vite 미들웨어)가 제공하지만 최근 10건 **인메모리** 보관이므로, 운영에서 영구 보관·다중 인스턴스 공유가 필요하면 R2/D1/KV 같은 저장소와 인증을 추가해야 한다.
- 탐지 임계값(2초, 1.5초, 0.8초, 2.5초)은 사전 녹화 세션과 샌드박스를 기준으로 정했다. 실제 트래픽이 쌓이면 오탐/미탐을 보고 세션 유형별로 조정하는 것이 좋다.
- Gemini 무료 티어 한도(429)에 걸리면 폴백 진단으로 자동 전환된다. 여러 건을 연속 진단하는 운영 도구로 확장할 때는 서버 측 결과 캐시·요청 큐가 필요하다.
- 상태 불일치 탐지는 “상태 키 값 분류”라는 휴리스틱에 의존한다. 앱이 화면 상태를 표준화된 키(예: `status: 'PENDING' | 'PAID' | 'FAILED'`)로 넘기면 탐지 정확도가 더 올라간다.
- 수정 패치·회귀 테스트는 제안 초안이다. 저장소에 자기 코드 컨텍스트를 넘기는 통합(예: 소스 맵·파일 스니펫 첨부)을 추가하면 더 정확한 Before/After 를 만들 수 있고, 패치 자동 적용·PR 생성은 범위 밖이다.
