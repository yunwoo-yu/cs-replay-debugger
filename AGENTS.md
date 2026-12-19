# AGENTS.md — ReplayLens 저장소 안내

이 문서는 Claude Code·Codex·Cursor 등 **AI 코딩 에이전트가 이 저장소를 열었을 때 가장 먼저 읽는 문서**다.
사람을 위한 문서는 [README.md](README.md)(기능·사용법), [CONTRIBUTING.md](CONTRIBUTING.md)(기여·PR 체크리스트), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)(설계 의도·트레이드오프)에 있다.

## 1. 프로젝트 개요

**ReplayLens**는 웹 서비스의 장애·CS 제보를 되감아 보는 **AI 디버깅 도구**다.

- **저장소**: `github.com/yunwoo-yu/cs-replay-debugger` (공개, MIT, 작성자 `Ycow` / Yunwoo Yu)
- **구성**:
  1. **무의존성 브라우저 세션 리코더 SDK** — `packages/replay-lens-sdk` (`replay-lens-sdk@0.1.0`, ESM + `.d.ts`, 런타임 의존성 0개)
  2. **타임라인 리플레이어·뷰어** — React 19 + Vite 8 + TypeScript 7(strict) + Tailwind CSS v4 + Zod 4 (`src/`)
  3. **결정론적 규칙 탐지기** — `src/lib/detector.ts` (7개 규칙)
  4. **AI 진단·패치 생성기** — Gemini 2.5 Flash 구조화 출력 + Zod 검증 + grounding, 키가 없거나 실패하면 **결정론적 폴백**(`src/server/diagnose-handler.ts`, `src/lib/fallback-diagnosis.ts`, `src/lib/fallback-workflow.ts`)
  5. **API 서버 함수** — `functions/api/*`(Cloudflare Pages Functions)와 `vite.config.ts` 미들웨어가 같은 핸들러(`src/server/*`)를 공유
- **핵심 흐름**:
  `브라우저 SDK 수집(민감정보는 수집 시점에 마스킹) → Session JSON → detectFindings() 규칙 엔진 findings → 타임라인 마커·화면 프리뷰·Diff·워터폴 → POST /api/diagnose → Gemini 구조화 출력(또는 결정론적 폴백) → CS 3줄 요약 + 개발자 재현 스텝·권장 액션 + fixPatch · regressionTest · issueDraft · csReply`
- **체험 경로(로그인 없음)**: 사전 녹화 세션 5종(`src/data/sessions.ts`) + 라이브 샌드박스 3종(`src/sandbox/`, 실제 클릭·입력·`fetch`를 SDK가 녹화) + 외부 JSON 로그 업로드(`src/lib/log-import.ts`).
- **비용/데모 특성**: API 키가 없어도 전체 기능이 폴백으로 동작한다. `GEMINI_API_KEY`는 서버 환경변수로만 쓰고 브라우저로 내려보내지 않는다. 세션 수신 `POST /api/sessions`는 **데모용 인메모리(최근 10건)** 보관이며 프로덕션 영구 저장소가 아니다.

## 2. 디렉터리 구조

```
AGENTS.md · CLAUDE.md            AI 코딩 에이전트 진입 문서 (이 파일, Claude Code용 안내)
README.md · CONTRIBUTING.md      사용자·기여자 문서 (기능, 실행, 탐지 규칙 추가, PR 체크리스트)
docs/ARCHITECTURE.md             설계 의도·데이터 모델·탐지 휴리스틱·트레이드오프 (진실의 원천)
docs/ci-workflow.example.yml     GitHub Actions CI 예시 (.github/workflows 에는 두지 않음 — §6)
docs/screenshots/                README용 스크린샷 (verify_playwright.py 가 재촬영)
Dockerfile · .dockerignore       Node 22 + `vite preview` self-host 이미지
.env.example                     GEMINI_API_KEY / GEMINI_MODEL 예시 (.env 는 gitignore)

packages/replay-lens-sdk/        독립 SDK 패키지 — 런타임 의존성 0개, 상대 경로 import 만
  src/index.ts                   공개 API 엔트리 (createSessionRecorder, sendSession, maskSensitiveValue, exportSessionJson …)
  src/recorder.ts                브라우저 리코더 (fetch/XHR/console/click/input/route/error/state, 링 버퍼, autoReport 연결)
  src/auto-report.ts             자동 캡처 트리거·sendSession(compact JSON/조건부 sendBeacon/fetch)·localStorage 보류 큐
  src/masking.ts                 민감 키·입력·URL 쿼리/hash·form-urlencoded·XML·콘솔 문자열 마스킹
  src/state-diff.ts              화면 스냅샷 Diff
  src/session-export.ts          exportSessionJson(Compact)·downloadSessionJson(인앱/WebView 폴백)·buildSessionExport
  src/types.ts                   외부 의존성 없는 공용 타입 (앱 Zod 스키마와 컴파일 타임 일치 검사)
  tests/                         SDK 단위 테스트 (index·recorder·recorder-resilience·masking·auto-report·session-export)
  README.md                      SDK 사용법·공개 API 표

functions/api/                   Cloudflare Pages Functions
  diagnose.ts                    POST /api/diagnose
  status.ts                      GET  /api/status
  sessions.ts                    POST/GET /api/sessions (데모용 인메모리 수신)

src/
  main.tsx · App.tsx             앱 엔트리·화면 전환·업로드·다운로드 연결
  lib/
    types.ts                     Zod 스키마 단일 소스 (Session, Finding, DiagnosisCore, Export …)
    detector.ts                  결정론적 규칙 탐지기 7종 (탐지 규칙 추가 위치)
    fallback-diagnosis.ts        키 없이 동작하는 결정론적 진단 조합기
    fallback-workflow.ts         fixPatch·regressionTest·issueDraft·csReply 결정론적 생성기
    scenario-playbooks.ts        시나리오 판별(detectScenarioKey) + 코드 컨텍스트·수정 플레이북
    playbook-snippets.ts         시나리오별 Before/After 코드·회귀 테스트 스니펫 (샌드박스 핸들러 원본과 일치)
    unified-diff.ts              Before/After → Unified Diff (LCS)
    diagnosis-format.ts          Markdown/JSON 리포트 빌더 + GitHub Issue URL 생성(길이 절단)
    diagnose-client.ts           /api/diagnose 호출 + 실패 시 브라우저 폴백
    sessions-client.ts           GET /api/sessions 목록 클라이언트
    log-import.ts                세션 JSON(round-trip)·일반 로그 배열 임포트 + 마스킹
    clipboard.ts                 원클릭 복사 (Clipboard API → execCommand → 선택 가능한 텍스트 오버레이)
    download.ts                  파일 다운로드 (인앱/WebView 폴백 + 결과 안내 문구)
    format.ts                    규칙 라벨·색·시각 포맷
    sdk-snippet.ts               SDK 연동 모달·문서 공용 스니펫
    state-diff.ts
  server/
    diagnose-handler.ts          Gemini 요청·프롬프트·검증·grounding·폴백 체인
    sessions-handler.ts          POST/GET /api/sessions 공용 핸들러 (MAX_RECEIVED_SESSIONS = 10)
    __tests__/                   핸들러 테스트 (모의 Gemini 응답 포함)
  data/sessions.ts               사전 녹화 세션 5종 (모든 데이터 허구)
  sandbox/
    SandboxRuntime.tsx           라이브 샌드박스 미니 앱 3종 + 일부러 남긴 버그 핸들러(플레이북 Before 코드의 원본)
    transport.ts                 가상 네트워크 (setTimeout 지연·상태코드·본문을 돌려주는 fetch 구현)
    auto-script.ts               '자동으로 이 장애를 재현하기' 스크립트
  components/                    Header·SdkModal·LibraryView·ReplayWorkspace·TimelineScrubber·EventList·Waterfall·ScreenPreview·StateDiffPanel·DiagnosisPanel·SandboxView·icons
  state/use-replay-clock.ts      rAF 기반 리플레이 시계 (배속·시크·일시정지)
  test/setup.ts                  Vitest/jsdom 셋업

scripts/verify_playwright.py     브라우저 E2E 검증 71개 체크 + 스크린샷 재촬영
public/samples/generic-service-log.json  외부 로그 예시
vite.config.ts                   Vite 플러그인 + /api/* dev/preview 미들웨어 + @replay-lens/sdk 별칭
vitest.config.ts · tsconfig.json · package.json
```

빌드 산출물 `dist/`, `packages/replay-lens-sdk/dist/`, `node_modules/` 는 gitignore 대상이다 — 커밋하지 않는다.

## 3. 필수 명령어

| 명령 | 동작 |
| --- | --- |
| `npm install` | 의존성 설치 (Node 20.19+ / 22.12+, 검증 기준 22.14) |
| `npm run dev` | Vite 개발 서버 `http://127.0.0.1:5173` + `/api/*` 미들웨어 |
| `npm run typecheck` | `tsc --noEmit` (앱·functions·SDK·테스트 전체) |
| `npm test` | Vitest 단위·컴포넌트 테스트 — 현재 18개 파일 **172개 통과** |
| `npm run build` | `typecheck` → `build:sdk` → `vite build` |
| `npm run build:sdk` | SDK 패키지만 `tsc -p packages/replay-lens-sdk/tsconfig.build.json` → `dist/` |
| `npm run preview` | 빌드 산출물 + `/api/*`를 `http://127.0.0.1:4173`에서 서빙 |
| `python3 scripts/verify_playwright.py` | 브라우저 E2E 검증 (**71개 체크**, 콘솔 에러 0·pageerror 0) + `docs/screenshots/` 재촬영 |

### E2E 실행 방법

```bash
# 터미널 1
npm run build && npm run preview
# 터미널 2 (Python 3.10+, playwright + Chromium 필요)
python3 scripts/verify_playwright.py          # BASE 환경변수로 주소 변경 가능
```

- 환경에 Playwright/Chromium이 없으면 E2E는 건너뛰어도 되지만, **UI·흐름을 바꿨다면 반드시 돌려서 통과를 확인**한다.
- 스크립트는 `docs/screenshots/`를 다시 찍는다. UI를 의도적으로 바꾼 게 아니라면 스크린샷 변경분은 커밋하지 말고 되돌린다(`git checkout -- docs/screenshots`).

### 환경변수

`.env.example`을 복사해 `.env`를 만든다(gitignore 대상). `GEMINI_API_KEY`는 선택이며, 없으면 헤더에 `결정론적 진단 모드`가 표시되고 모든 세션이 결정론적 폴백으로 동작한다. `GEMINI_MODEL` 기본값은 `gemini-2.5-flash`.

## 4. 아키텍처 불변식 (Invariants) — 깨면 안 되는 규칙

자세한 배경은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)에 있다. 아래는 코드를 바꿀 때 지켜야 하는 계약이다.

### 4.1 SDK (`packages/replay-lens-sdk`)

- **런타임 의존성 0개**: `src/` 안에서는 상대 경로 import만 쓴다. React·Zod·앱 코드(`src/`)를 import하지 않는다. `packages/replay-lens-sdk/tests/index.test.ts`가 외부 import 0건을 검사한다. `package.json`의 `devDependencies`만 유지한다.
- **앱은 SDK 소스를 직접 사용**: Vite/TS 별칭 `@replay-lens/sdk` → `packages/replay-lens-sdk/src/index.ts`. `dist/`는 배포용 산출물이며 앱이 그걸 읽지는 않는다.
- **타입 동기화**: `packages/replay-lens-sdk/src/types.ts`(순수 타입)는 `src/lib/types.ts`의 Zod 스키마와 컴파일 타임에 상호 할당 가능해야 한다. 스키마를 바꾸면 양쪽을 함께 고친다.
- **호스트 앱을 깨지 않는다**: 모든 훅(패치한 `fetch`/XHR/console/이벤트 리스너/콜백)은 `try/catch`로 감싼다. `stop()`은 모든 패치를 역순으로 복원하고(identity 체크로 다른 라이브러리의 래퍼를 지우지 않음) 깊은 동결된 `Session` 스냅샷을 돌려준다. `isStarted()` 가드로 `stop()` 이후 늦게 도착한 XHR `loadend`·fetch 본문이 세션을 바꾸지 못하게 한다. `stop()` 시점에 진행 중이던 요청은 `status: 0`, `error: 'interrupted_at_stop'`으로 마감한다. `start()` 재시작은 이벤트·시퀀스·초기 상태·route·쿨다운을 완전히 초기화한다.
- **`fetch` 비블로킹 수집**: 호출 즉시 `network` 이벤트(진행 중)를 만들고 `options.transport ?? 원래 fetch`로 넘긴 뒤 **응답 헤더 도착 즉시** `status`·`durationMs`를 기록하고 `Response`를 앱에 돌려준다. 본문은 `void response.clone().text().then(...)`으로 비동기로 읽는다. SSE(`text/event-stream`)·NDJSON·스트리밍·대용량 Content-Length·opaque 응답은 본문 읽기를 건너뛴다. `await response.clone().text()`로 앱의 `fetch`를 절대 지연시키지 않는다.
- **XHR·링 버퍼**: `responseType: json/blob/arraybuffer`는 `responseText` 접근 없이 안전하게 기록하고 재사용 XHR 인스턴스에는 `loadend` 리스너를 한 번만 붙인다. 이벤트는 기본 `maxEvents=200` 링 버퍼에 유지하며, 진행 중 요청은 별도 `Map`으로 추적해 버퍼에서 밀려나도 완료 이벤트를 재삽입한다. SDK 산출물은 스키마 상한(`title` 240자, `appName` 120자, `events` 2000건, `screen` 120자, `path` 300자)으로 클램프한다.
- **민감정보는 수집 시점에 클라이언트에서 마스킹**(`masking.ts`): 원본이 저장소·네트워크로 나가기 전에 수행한다. 내보내기·AI 전송·콘솔 어디에도 원문 비밀이 남으면 안 된다.
  - 입력: `type=password/email/tel`, `data-sensitive` 속성, `name/id/autocomplete` 민감 패턴(`password, pwd, secret, token, auth, cookie, session, rrno, resident, ssn, card, cvc/cvv, account, phone, tel, mobile, birth, otp, one-time, cc-number/name/exp/csc/cvv/type, credit-card, api_key, access_key, private_key, client_secret, 주민, 비밀번호, 계좌, 카드, 인증번호`) → `[REDACTED]`. `token_type`만 예외.
  - 본문: JSON 재귀(이중 인코딩 JSON·URL 인코딩 JSON 내부 포함), `application/x-www-form-urlencoded`(`maskFormEncoded`), XML 민감 태그, 문자열 내 `key=value`·`Bearer`/`Basic` 토큰.
  - URL: 쿼리스트링과 hash(`#access_token=…`, `#/cb?token=…`)를 마스킹하되 **상대 URL(`/api/me?token=…`)은 절대 URL로 바꾸지 않고 상대 경로를 유지**한다.
  - 콘솔 인자·에러 메시지/스택·`window` error/unhandledrejection·`recordError`에도 같은 규칙을 적용한다.
  - 본문 기본 2,000자 컷(`maxBodyLength`). JSON은 상태 키 같은 구조를 유지한 채 축소하고 불가능할 때만 말줄임 절단한다. 같은 입력 필드 0.8초 이내 연속 입력은 마지막 값으로 합친다.
- **`autoReport` / `sendSession` / 보류 큐** (`auto-report.ts` + `recorder.ts`):
  - 트리거 기본값 `['error', '5xx', '401']`(`on: []`로 끔), 쿨다운 기본 10,000ms. `'error'`=uncaught error·unhandledrejection·`recordError`·`Uncaught|Unhandled` 콘솔 오류, `'5xx'`=`status ≥ 500` 또는 네트워크 오류 `status === 0`, `'401'`=401/403. `AbortError`·`signal.aborted`·`response.type === 'opaque'`와 XHR `abort`는 5xx 트리거에서 제외.
  - 캡처 시 `buildSession()` 스냅샷에 태그 `'auto-capture'`를 붙여 `onCapture(session)`을 호출하고, `endpoint`가 있으면 `sendSession(captured, endpoint, { fetchImpl: nativeFetch, background: false })`로 보낸다. 전송은 **패치 전 원래 fetch(`nativeFetch`)**를 써서 자동 전송이 다시 수집·트리거되지 않게 한다.
  - `sendSession`: 항상 **compact JSON**(`exportSessionJsonCompact`). `BEACON_MAX_BYTES = 64 * 1024`. `background === true`이고 64KB 이하이고 `navigator.sendBeacon`이 있을 때만 beacon(`application/json` Blob)을 쓰고, 아니면(초과·WebView 미지원·`false` 반환) `fetch` POST(64KB 이하는 `keepalive: true`, 예외로 던지면 keepalive 없이 한 번 재시도). 성공 여부를 `Promise<boolean>`으로 돌려준다.
  - 실패 시 리코더가 `onSendError({ session, endpoint, reason: 'send_failed' })`를 호출하고 `enqueuePendingSession()`으로 보류 큐에 넣는다. 큐는 `localStorage` 키 `replaylens:pending-sessions:v1`, 최대 8건·512KB(항목 하나가 512KB 초과면 거부, 같은 `session.id`+`endpoint`는 중복 제거), Private Mode·QuotaExceeded는 `try/catch`로 조용히 실패. `start()`(endpoint가 있을 때)·`online`·`pagehide`·`visibilitychange(hidden)`에서 flush하며 보류 큐 flush는 `background: true`를 쓴다. `flushOnHide: true`면 숨김 시점에 현재 세션도 함께 전송한다.
- **공개 API 변경 시 함께 갱신**: `src/lib/sdk-snippet.ts`, `packages/replay-lens-sdk/README.md`, 루트 `README.md`.

### 4.2 시나리오 판별과 라이브 샌드박스 (`src/lib/scenario-playbooks.ts`, `src/sandbox/`)

- **`detectScenarioKey(session)`는 네트워크 호스트 또는 `sandbox:` 명시 태그만 사용한다.** `session.env.url`과 `network` 이벤트의 호스트를 `SCENARIO_HOSTS`(`checkout.example`, `admin.console.example`, `cart.example`, `billing.example`, `auth.example`)와 대조하고, 없으면 `session.tags`의 `sandbox:checkout-payment` 같은 명시 태그(별칭 포함)를 본다. 그 외는 `'generic'`. **세션 제목·시나리오·앱 이름 같은 자유 텍스트로 추정하지 않는다** — 외부 세션 일반 텍스트에 샌드박스 코드 패치가 붙는 오분류를 막는 테스트(`src/lib/__tests__/scenario-playbooks.test.ts`)가 있다.
- **샌드박스 버그는 일부러 남긴 데모 코드다.** `src/sandbox/SandboxRuntime.tsx`의 Checkout·멀티탭 어드민·장바구니 핸들러 원본이 플레이북 Before 코드의 원본이며, `scenario-playbooks.test.ts`가 원본 파일과 스니펫의 일치를 검증한다. 샌드박스 동작을 고치면 `src/lib/playbook-snippets.ts`·`scenario-playbooks.ts`와 테스트를 함께 맞춰야 한다.
- 샌드박스 리코더 옵션: `mirrorConsole: false`(의도적 콘솔 오류를 브라우저 콘솔에 출력하지 않음), `root`(미니 앱 컨테이너로 클릭·입력 범위 제한), `transport`(`src/sandbox/transport.ts` — 진짜 `fetch()` 호출이 SDK 인터셉트를 실제로 거치도록), `autoReport`(배너·자동 캡처 토글), 세션 태그 `sandbox:<key>`. 녹화 중 유발한 `unhandledrejection`만 `event.preventDefault()`로 브라우저 기본 로깅을 막는다.
- 사전 녹화 세션 5종(`src/data/sessions.ts`)·샘플 로그·테스트 픽스처의 업체명·계정·주문번호는 모두 허구다. 실제 개인정보·키를 넣지 않는다.

### 4.3 결정론적 탐지기 (`src/lib/detector.ts`)

- **순수·결정론 함수**: 같은 세션에는 항상 같은 findings. 클라이언트 타임라인 마커와 서버 진단 프롬프트가 **같은 함수**를 쓴다. LLM 호출·비결정적 값·예외를 넣지 않는다(깨진 입력이면 해당 규칙만 건너뜀).
- 규칙 7종: `auth_failure`, `server_error`, `client_error`, `duplicate_request`, `network_delay`, `state_mismatch`, `unhandled_error`. 임계값은 파일 상단 상수(`DELAY_THRESHOLD_MS=2000`, `DUPLICATE_WINDOW_MS=1500`, `DUPLICATE_GET_WINDOW_MS=800`, `STATE_MISMATCH_PERSIST_MS=2500`)로만 조정한다.
- 정렬(`t → 심각도 → 발견 순서`)과 `F-01…` ID 부여는 `detectFindings` 끝에서 공통 처리한다. `eventId`·`relatedEventIds`는 세션에 실재하는 ID여야 한다.
- **새 규칙 추가 시 함께 고칠 곳**: ① `src/lib/types.ts`의 `findingRuleSchema` ② `src/lib/format.ts`의 `RULE_LABELS`/`RULE_COLORS`와 `src/components/LibraryView.tsx`의 `RULE_SHORT` ③ `src/lib/detector.ts` ④ 필요하면 `fallback-diagnosis.ts`/`fallback-workflow.ts` 문구 ⑤ `src/lib/__tests__/detector.test.ts`(트리거·경계값·심각도·결정론 + 사전 세션 5종 규칙별 개수 고정). 자세한 절차는 CONTRIBUTING §3.
- 샌드박스 세션에는 `sandbox:*` 태그, 외부 로그 임포트에는 `['imported', 'external-log']` 태그가 붙는다. 임포트 결과의 이벤트 ID는 중복되지 않아야 한다(React key 경고 금지).

### 4.4 API·서버 (`functions/api/*`, `src/server/*`, `vite.config.ts`)

- **두 진입점이 같은 핸들러를 쓴다**: Cloudflare Pages Functions(`functions/api/diagnose.ts`·`status.ts`·`sessions.ts`)와 로컬 `vite.config.ts` 미들웨어. API를 추가·변경하면 **양쪽을 함께** 맞춘다. 모든 API 응답은 `cache-control: no-store`, JSON 본문은 2MB 제한 초과 시 `413`(`payload_too_large`). `content-length` 헤더가 없어도 실제 바이트 수로 판정한다.
- **`POST /api/diagnose`** → `handleDiagnose(body, { apiKey, model })`:
  - 요청 `{ session }`을 `sessionSchema`로 검증(최대 2,000 이벤트). 형식 오류(`invalid_request`)·빈 세션(`empty_session`)만 `ok: false` + HTTP 400. 그 외(키 없음·Gemini 오류·타임아웃·스키마 불일치)는 모두 `200 ok: true, source: 'fallback', fallbackReason, warning`과 **완성된 결정론적 진단**을 돌려준다.
  - `GEMINI_API_KEY`는 서버 환경변수로만 읽고 요청 헤더 `x-goog-api-key`로 보낸다(URL 쿼리에 남기지 않음). 응답·로그·`/api/status`에 키 값을 절대 노출하지 않는다(`/api/status`는 `geminiConfigured` 불리언과 모델명만).
  - 모델 기본값 `gemini-2.5-flash`, `GEMINI_MODEL`로 변경.
- **`GET /api/sessions` · `POST /api/sessions`** (`src/server/sessions-handler.ts` 공용):
  - `POST`는 `sessionExportSchema`·`sessionSchema`·`{ session }` 래퍼 중 하나를 받아 검증 후 `201 { ok: true, id, receivedAt, count }`. 실패는 `400 invalid_session`.
  - **데모용 인메모리**다: 모듈 수준 배열에 최근 `MAX_RECEIVED_SESSIONS = 10`건만 보관, 초과 시 가장 오래된 항목 제거. `GET`은 최신순 목록(`?limit=`으로 개수 제한). 서버 재시작·아일랜드 변경 시 사라진다. **프로덕션 영구 저장(R2/D1/KV)이나 인증은 구현되어 있지 않으며 문서·UI에서 영구 저장처럼 표현하지 않는다.**
- 2MB 제한·`no-store`·에러 코드 형식은 기존 핸들러와 맞춘다.

### 4.5 AI 진단과 결정론적 폴백 (`src/server/diagnose-handler.ts`, `src/lib/fallback-*.ts`, `src/lib/scenario-playbooks.ts`, `src/lib/unified-diff.ts`)

- **키가 없거나 Gemini가 어떤 이유로든 실패하면 결정론적 폴백이 필수**다. 폴백은 `fixPatch`·`regressionTest`·`issueDraft`·`csReply`까지 빠짐없이 채운다. 새 실패 사유를 만들면 `FALLBACK_WARNINGS`(또는 `describeHttpFallback`)에 안내 문구를 추가한다.
- **프롬프트 예산**: `MAX_PROMPT_CHARS = 50_000`(전체 사용자 프롬프트), 최근 `MAX_DIAGNOSE_EVENTS = 160`개 이벤트, 상위 `MAX_DIAGNOSE_FINDINGS = 24`건 findings(요약 600자·근거 800자·관련 이벤트 12개 절단), 코드 컨텍스트 24,000자 절단, 요청/응답 본문 220~260자, 초기 `fields` 1,200자·`flags` 400자. 예산 안에서 **최신 이벤트부터** 채우고 생략 개수를 명시한다. 상한을 늘리면 2MB 본문·토큰 한도와 함께 검토한다.
- **`generationConfig`**: `temperature: 0.2`, `responseMimeType: 'application/json'`, `responseSchema: GEMINI_RESPONSE_SCHEMA`, `maxOutputTokens: MAX_OUTPUT_TOKENS (8192)`, `thinkingConfig: { thinkingBudget: 0 }`(2.5 Flash 기본 thinking으로 인한 JSON 잘림 방지). 타임아웃 30초(`AbortSignal.timeout`).
- **응답 처리 체인**:
  1. HTTP 오류 → `gemini_http_<status>` 폴백(429 한도, 413 크기 초과, 400은 API 키 오류 문구일 때만 키 안내, 401/403 인증 오류).
  2. 텍스트 없음: `promptFeedback.blockReason` → `gemini_blocked_<reason>`, `finishReason === 'MAX_TOKENS'` → `gemini_max_tokens`, 그 외 `gemini_empty_response`. `thought: true` 파트는 제외.
  3. JSON 추출(코드 펜스·앞뒤 설명 섞여도 복구) → `parseDiagnosisCandidate`: `csSummary` 4줄 이상은 앞 3줄만, 빈 줄 제거. `fixPatch.filePath/before/after`가 있으면 **서버가 `createUnifiedDiff()`(LCS)로 `diff`를 재계산**한다 — 모델이 준 diff는 믿지 않는다. `before === after`면 diff가 비어 스키마 탈락 → 폴백. `diagnosisCoreSchema`(Zod)로 타입·enum·3줄·산출물 스키마 검증, 실패 시 `gemini_schema_mismatch`(단 `finishReason === 'MAX_TOKENS'`면 `gemini_max_tokens`).
  4. **grounding**: 세션에 없는 `eventId`는 `timelineHighlights`·`suspectedCauses`·`fixPatch.relatedEventIds`·`regressionTest.relatedEventIds`에서 제거, 남은 highlight의 `t`는 세션 값으로 덮어씀, `rootCause.primaryEventId`가 없으면 첫 finding 이벤트로 보정, `confidence`는 0~1 클램프.
  5. 타임아웃·네트워크 오류 → `gemini_timeout` / `gemini_network_error`.
- **환각 금지**: 시스템 프롬프트(원칙 1~18)는 제공된 이벤트·findings 밖의 사실 금지, 실재 `eventId`만 참조, CS 요약은 정확히 3줄의 비개발자 언어, `csReply`에 개발 용어·내부 ID·파일 경로 금지, 사용자 코드 문맥(`[관련 클라이언트/핸들러 코드 컨텍스트]`)이 있으면 그 파일·함수·변수를 그대로 사용하도록 고정한다. 원칙을 약화하지 않는다.
- **클라이언트 폴백**(`src/lib/diagnose-client.ts`): `/api/diagnose`에 닿지 못하거나(정적 호스팅) 서버가 `ok:false`를 주면 브라우저에서 같은 규칙 엔진·폴백으로 진단을 만든다. 정적 호스팅에서도 기능이 끊기지 않아야 한다.

### 4.6 데이터 스키마 (`src/lib/types.ts`)

- Zod가 단일 소스, TypeScript 타입은 `z.infer`로 파생한다. 외부 업로드 JSON·API 본문·Gemini 후보 모두 같은 스키마로 검증한다.
- `Session` 상한: `events` 최대 2,000, `title` 240자, `appName` 120자, `scenario` 600자, `screen` 120자, `path` 300자. `DiagnosisCore`는 핵심 진단 + `fixPatch`·`regressionTest`·`issueDraft`·`csReply`를 모두 필수로 검증한다.
- 내보내기 포맷: 세션 `{ format: 'cs-replay-session', version: 1, exportedAt, session }`(업로드 round-trip), 진단 `{ format: 'cs-replay-diagnosis', ... }`.
- 필드를 추가·변경하면 SDK `types.ts`(컴파일 타임 일치 검사), `diagnose-handler.ts`의 `GEMINI_RESPONSE_SCHEMA`·시스템 프롬프트, 폴백 생성기, `diagnosis-format.ts`(Markdown/JSON), 관련 테스트를 함께 갱신한다.

### 4.7 UI·내보내기 (`src/components/`, `src/App.tsx`, `src/lib/*`)

- **React key 중복 금지**: 세션·이벤트·목록 key는 유일해야 한다. 외부 로그 임포트(`log-import.ts`)에서 만든 이벤트 ID가 겹치면 React 경고가 나고 `npm test`·E2E가 깨진다(경고 0 유지).
- **디자인 원칙**: 중립 무채색 팔레트(`canvas/panel/panel-2/ink/line/muted`) + 의미 색은 에러(`danger`, Muted Red)·정상(`ok`, Muted Green)·경고(`warn`, amber)만. 패널·리스트는 1px `border-line` 구분. 보라·그라데이션·과한 그림자·카드 중첩을 새로 넣지 않는다. UI 문구는 한국어.
- **리플레이 시계**: `use-replay-clock.ts`의 rAF 누적(`timeRef`) 방식 유지, 세션 키가 바뀌면 `ReplayWorkspace`를 새로 마운트해 상태 초기화.
- **진단 패널 3탭**: `요약` | `수정 패치` | `이슈·CS`. 결과 Markdown/JSON 리포트에 `fixPatch`·`regressionTest`·`issueDraft`·`csReply`가 모두 들어가야 한다. GitHub Issue 링크는 새 창(`issues/new?...`, URL 6,000자 안전 절단)으로만 열고 토큰을 쓰지 않는다.
- **복사·다운로드 폴백**: 복사는 `copyTextToClipboard`(Clipboard API → 비HTTPS WebView에서 `execCommand` → 둘 다 막히면 선택 가능한 텍스트 오버레이 `showSelectableTextFallback`), 다운로드는 `downloadTextFile`(일반 `<a download>`, 인앱/WebView는 `navigator.share` → 새 탭 → 클립보드 → 실패 안내). SDK 쪽 `downloadSessionJson`/`downloadTextWithFallback`도 같은 체인을 유지한다.

## 5. 코드 스타일

- **TypeScript strict**: `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`, `allowImportingTsExtensions`(상대 import에 `.ts`/`.tsx` 확장자 포함). 타입 전용 import는 `import type`. `npm run typecheck`가 경고 없이 통과해야 한다.
- **언어**: 코드 주석·UI 문구·테스트 이름·문서는 한국어, 식별자는 영어. 주석은 "무엇"보다 "왜"를 적는다.
- **의존성**: 앱 런타임 의존성은 `react`, `react-dom`, `zod`뿐이다. 새 의존성은 정말 필요할 때만 추가하고, **SDK에는 런타임 의존성을 절대 추가하지 않는다**. `jsdom`은 Node 22.14 호환 때문에 `^29.1.1`로 고정되어 있다.
- **테스트**: Vitest + jsdom + Testing Library(+`@testing-library/user-event`). 앱 테스트는 모듈 옆 `__tests__/`, SDK 테스트는 `packages/replay-lens-sdk/tests/`. `restoreMocks: true` 전제로 목을 원복한다. 동작·스키마·문구를 바꾸면 해당 테스트를 갱신하고, 버그 수정에는 회귀 테스트를 더한다. 테스트 이름은 한국어로 상황과 기대를 드러낸다.
- **하지 말 것**: 관계없는 코드 재포맷, 생성물(`dist/`)·스크린샷 수정, `console.log` 디버깅 잔여물, 실제 비밀키·고객 정보·이메일/전화번호를 코드·픽스처·스크린샷에 넣기.
- **문서 동기화**: 동작·공개 API·개수를 바꾸면 README(배지·본문), `docs/ARCHITECTURE.md`(특히 §8의 테스트 수 172개·71개 체크), `CONTRIBUTING.md`, SDK README를 함께 고친다.

## 6. 커밋·푸시 규칙

- **작성자**: `Ycow <skypnal12@gmail.com>` (`git config user.name Ycow`, `git config user.email skypnal12@gmail.com`).
- **AI 트레일러 금지**: `Co-Authored-By: Claude…`, `🤖 Generated with…` 같은 트레일러나 커밋 메시지에 AI 언급을 넣지 않는다. 커밋 메시지는 기존 히스토리처럼 **영문 한 줄**(무엇을 왜 바꿨는지)로 적는다. 예: `Fix SDK masking leaks, non-blocking fetch capture, and resilient auto-report delivery`.
- **커밋 분할**: 기능·수정·문서를 논리 단위로 나눠 커밋한다.
- **`.github/workflows/`를 만들거나 푸시하지 않는다**: GitHub App 토큰에 workflows 권한이 없어 거부된다. CI 예시는 `docs/ci-workflow.example.yml`에만 둔다.
- **브랜치**: 이 저장소 오너는 지금까지 `origin/main`에 직접 커밋·푸시해 왔다. 외부 기여자는 브랜치를 만들어 PR을 올린다(CONTRIBUTING §5).
- 커밋 전 `git status`로 의도치 않은 파일(특히 `docs/screenshots/`·`dist/`)이 섞이지 않았는지 확인한다.

## 7. 변경 후 체크리스트 (Definition of Done)

- [ ] `npm run typecheck` 통과
- [ ] `npm test` 통과 (동작·스키마 변경이면 테스트 추가/갱신)
- [ ] `npm run build` 통과 (SDK `dist` + 앱 `dist`)
- [ ] UI·사용자 흐름을 바꿨다면 `npm run build && npm run preview` 후 `python3 scripts/verify_playwright.py` 통과(71개 체크, 콘솔 에러 0·pageerror 0)
- [ ] SDK 런타임 의존성 0개 유지, `src/` 코드 import 없음
- [ ] 민감정보 마스킹·비블로킹 fetch·autoReport 전송/보류 큐 불변식 유지
- [ ] 키 없는 결정론적 폴백·Gemini 실패 폴백 체인 유지, `fixPatch.diff` 서버 재계산 유지
- [ ] `detectScenarioKey`는 호스트 또는 `sandbox:` 태그만 사용(자유 텍스트 추정 없음)
- [ ] README·`docs/ARCHITECTURE.md`·`CONTRIBUTING.md`·SDK README가 바뀐 동작과 일치 (테스트 수 변경 시 배지도)
- [ ] 허구 데이터만 사용, 실제 키·개인정보 없음
- [ ] 커밋 작성자 `Ycow <skypnal12@gmail.com>`, AI 트레일러 없음, `.github/workflows/` 미생성

## 8. 흔한 함정

1. `fetch` 래퍼에서 본문을 `await`한 뒤 응답을 돌려주면 스트리밍·SSE 앱이 멈춘다. 헤더 도착 즉시 반환하고 본문은 비동기로 읽는다.
2. 마스킹을 내보내기·AI 전송 직전에만 붙이면 이미 `localStorage`·로그·콘솔에 원문이 새어 나간다. 마스킹은 SDK 수집 시점이 유일한 경계다.
3. 시나리오 판별을 제목·설명 문구로 확장하면 외부 세션에 엉뚱한 샌드박스 패치가 붙는다.
4. 샌드박스 핸들러의 "버그"를 고치면 `playbook-snippets.ts`·`scenario-playbooks.test.ts`가 깨진다. 의도된 데모 버그다.
5. `/api/sessions`는 인메모리 데모다. 영구 저장·다중 인스턴스를 문서에서 약속하지 않는다.
6. API를 추가할 때 `functions/api/`만 만들고 `vite.config.ts` 미들웨어를 빼면 로컬 dev/preview에서 404가 난다.
7. 앱은 SDK `src/index.ts`를 별칭으로 직접 쓴다. `npm run build:sdk`는 독립 패키지 산출물용이며 앱 번들에는 필요 없다(`npm run build`가 둘 다 실행).
8. 테스트 개수·E2E 체크 수를 바꾸면 README 배지·본문, `docs/ARCHITECTURE.md` §8-8을 함께 고친다(현재 172 tests / 71 E2E checks).
9. 보류된 단순화 과제(`initReplayLens`, `<script>` IIFE 번들, Docker 파일 영구 저장)는 오너 결정으로 보류 상태다 — [CLAUDE.md](CLAUDE.md)의 메모를 보고 요청 없이 구현하지 않는다.
