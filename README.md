<div align="center">

# ReplayLens

**AI 장애·CS 리플레이 진단기** — “결제 버튼 눌렀는데 안 돼요” 그 순간의 **화면 · 네트워크 · 상태 Diff**를 타임라인으로 되감고, 규칙 엔진 + AI로 **CS·운영팀용 3줄 요약**, **개발자용 재현 스텝·권장 액션**은 물론 **수정 패치 · 회귀 테스트 · GitHub Issue · CS 회신 초안**까지 만들어 주는 실무 AI 디버깅 워크플로우

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.1-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Zero-dependency SDK](https://img.shields.io/badge/SDK-zero--dependency-22c55e.svg)](packages/replay-lens-sdk)
[![Tests](https://img.shields.io/badge/tests-172%20passing-brightgreen.svg)](#-로컬-실행--테스트)
[![E2E](https://img.shields.io/badge/E2E-Playwright%2071%20checks-45ba4b?logo=playwright&logoColor=white)](scripts/verify_playwright.py)
[![AI](https://img.shields.io/badge/AI-Gemini%202.5%20Flash-8E75B2?logo=googlegemini&logoColor=white)](https://aistudio.google.com/apikey)

[⚡ 1분 Quickstart](#-1분-quickstart) · [📦 SDK](#-독립-sdk-replay-lens-sdk) · [🧠 핵심 기능](#-핵심-기능) · [🚀 Self-hosting](#-self-hosting) · [🧩 탐지 규칙 커스터마이징](#-탐지-규칙-커스터마이징) · [🤝 Contributing](CONTRIBUTING.md)

</div>

---

웹앱에 가벼운 **브라우저 리코더 SDK**를 붙여 클릭·입력(민감정보 자동 마스킹)·API 요청/응답·콘솔 오류·화면 상태 Diff를 기록하고, **결정론적 규칙 엔진**이 401/5xx·중복 요청·지연·상태 불일치·Unhandled Error를 먼저 확정한 뒤, **Gemini 2.5 Flash(무료 티어) 구조화 출력**이 비개발자 말로 원인을 풀어 주고 **수정 패치·회귀 테스트·GitHub Issue 초안·CS 회신 문안**까지 제안합니다. API 키가 없어도 규칙 엔진과 시나리오별 실제 코드 컨텍스트 기반의 **결정론적 폴백**으로 모든 기능이 오류 없이 동작합니다.

- **독립 SDK 패키지 제공**: [`packages/replay-lens-sdk`](packages/replay-lens-sdk) — React·프레임워크 의존성 0개인 순수 TypeScript 모듈 (ESM + `.d.ts`)
- **로그인 없이 바로 체험**: 사전 녹화된 보편적 웹 서비스 장애 세션 5종 + 앱 안의 **라이브 샌드박스**(‘직접 장애 내보기’) 3종
- **장애 순간 자동 캡처·전송**: SDK `autoReport` + `maxEvents` 링 버퍼로 unhandled error·5xx·401이 터지는 순간 최근 이벤트를 자동 캡처해 compact JSON으로 전송(64KB 이하 이탈 시 `sendBeacon`, 평시·초과 시 `fetch` POST, 실패 시 localStorage 보류 큐 재전송, 쿨다운으로 중복 폭주 방지) → 앱의 `POST /api/sessions`가 받아 라이브러리 ‘서버로 수신된 세션’에 표시
- **모바일 웹뷰·인앱 브라우저 대응**: 카카오/인스타/네이버 인앱·iOS WKWebView·Android WebView에서 파일 다운로드가 막히면 `navigator.share` → 새 탭 → 클립보드 → 선택 가능한 텍스트 폴백, 비HTTPS WebView에서도 복사가 동작합니다
- **가짜 데모 금지**: 라이브 샌드박스에서 직접 클릭·입력하면 실제 SDK가 그 순간의 `fetch`·클릭·입력·상태 Diff·콘솔 오류를 실시간 녹화 → 즉시 리플레이·AI 진단으로 전환
- **운영 비용 0원**: Cloudflare Pages(정적 + Pages Functions) 또는 Docker/Node + Gemini Flash 무료 티어. 서버 DB·로그 저장소 없음(세션은 브라우저 메모리에서만 처리)

## 스크린샷

| 장애 세션 라이브러리 (사전 녹화 5종 + 로그 업로드) | 리플레이 워크스페이스 + AI 진단 |
| --- | --- |
| ![라이브러리](docs/screenshots/01-library.png) | ![리플레이 워크스페이스](docs/screenshots/02-replay-workspace.png) |

| 401 마커 점프 — 이벤트 상세·요청/응답 본문 | 상태 불일치 마커 — 당시 화면 토스트·Diff |
| --- | --- |
| ![401 마커 점프](docs/screenshots/03-finding-jump-401.png) | ![상태 불일치](docs/screenshots/04-state-mismatch.png) |

| 라이브 샌드박스에서 직접 장애 발생 → 실시간 녹화 | 라이브 녹화 세션을 그대로 리플레이·진단 |
| --- | --- |
| ![샌드박스 녹화](docs/screenshots/05-sandbox-recording.png) | ![라이브 리플레이 진단](docs/screenshots/06-live-replay-diagnosis.png) |

| 헤더 ‘SDK 연동’ 모달 — 자동 전송 모드(권장) 코드 원클릭 복사 | 모바일 라이브러리 · 리플레이 |
| --- | --- |
| ![SDK 연동 모달](docs/screenshots/09-sdk-modal.png) | ![모바일 라이브러리](docs/screenshots/07-mobile-library.png) · ![모바일 리플레이](docs/screenshots/08-mobile-replay.png) |

| AI 진단 ‘수정 패치’ 탭 — 실제 핸들러 기준 Unified Diff · 회귀 테스트 | AI 진단 ‘이슈·CS’ 탭 — GitHub Issue 초안 · CS 안내 문안 |
| --- | --- |
| ![수정 패치·회귀 테스트 탭](docs/screenshots/10-patch-test-tab.png) | ![이슈·CS 회신 탭](docs/screenshots/11-issue-cs-tab.png) |

| 라이브 샌드박스 — 장애 순간 자동 캡처 배너(autoReport) | 자동 캡처된 세션을 바로 리플레이·진단 |
| --- | --- |
| ![자동 캡처](docs/screenshots/12-auto-capture.png) | ![자동 캡처 리플레이](docs/screenshots/13-auto-capture-replay.png) |

> 모든 업체명·계정·주문번호는 허구이며, 비밀번호·토큰·전화번호 등 민감값은 리코더 단계에서 `[REDACTED]`로 마스킹되어 저장됩니다.

---

## ⚡ 1분 Quickstart

### 1. 내 앱에 SDK 붙이기 — 자동 전송 모드 (권장)

```bash
# 이 저장소에서 SDK 패키지 빌드 후 내 프로젝트에 로컬 패키지로 설치
npm run build:sdk
npm install ./packages/replay-lens-sdk
```

```ts
import { createSessionRecorder } from 'replay-lens-sdk';

const recorder = createSessionRecorder({
  appName: 'My App',
  maxEvents: 200,                          // 최근 200개 이벤트만 링 버퍼로 유지
  autoReport: {
    on: ['error', '5xx', '401'],            // 장애 순간 자동 캡처
    endpoint: '/api/sessions',              // compact JSON 자동 전송(이탈 시 sendBeacon, 평시 fetch)
    cooldownMs: 10000,                      // 중복 폭주 방지
    onCapture: (session) => console.info('자동 캡처됨', session.id),
  },
});
recorder.start();                          // 클릭·입력·fetch/XHR·콘솔·라우트·오류 수집
```

- **자동 캡처·전송(권장)**: `autoReport.on` 은 `'error'`(uncaught error·unhandledrejection), `'5xx'`(HTTP 5xx·네트워크 오류), `'401'`(401/403)을 받습니다. 신호가 터지면 `cooldownMs` 안에서 한 번만 최근 링 버퍼 컨텍스트를 통째로 스냅샷해 `onCapture`로 넘기고, `endpoint`가 있으면 compact JSON을 POST합니다. 64KB 이하이고 페이지 이탈·백그라운드(`background`)일 때만 `navigator.sendBeacon`을 쓰고, 그 외·64KB 초과·WebView에서 `sendBeacon`이 `false`/미지원이면 `fetch` POST(64KB 이하는 `keepalive`, 실패 시 keepalive 없이 재시도)로 보냅니다. 전송 실패는 `onSendError`로 알리고 `localStorage` 보류 큐(Private Mode·QuotaExceeded 안전)에 저장해 다음 `start()`·온라인 복구·`pagehide`에서 자동 재전송합니다(`flushOnHide: true`면 pagehide·visibilitychange(hidden) 시 현재 세션도 flush). 캡처 세션에는 `auto-capture` 태그가 붙습니다. 이 저장소의 `POST /api/sessions`(Cloudflare Pages Function + Vite dev/preview 미들웨어)가 수신하고 라이브러리의 ‘서버로 수신된 세션’ 목록에서 바로 열 수 있습니다(최근 10건 인메모리 보관).
- `packages/replay-lens-sdk`는 **런타임 의존성 0개**인 순수 TypeScript 모듈입니다. React·Zod·앱 코드와 무관하게 어떤 프레임워크/바닐라 JS 앱에도 붙일 수 있습니다.
- 앱을 열면 헤더의 **`SDK 연동`** 버튼에서 같은 코드를 원클릭 복사하고 세션 JSON 업로드로 바로 연결할 수 있습니다.

**수동 다운로드 방식 (보조)**

```ts
import { createSessionRecorder, downloadSessionJson } from 'replay-lens-sdk';

const recorder = createSessionRecorder({ appName: 'My App' });
recorder.start();
// ... 문제 상황 재현 ...
downloadSessionJson(recorder.stop());       // 수동 다운로드 → ReplayLens에 업로드
```

### 2. 세션 JSON 내보내기

- 위 3줄 코드의 `downloadSessionJson(session)`이 `replaylens-session-<app>.json` 파일을 내려받습니다.
- 파일 형식은 `{ format: "cs-replay-session", version: 1, exportedAt, session }`이며, 다시 ReplayLens에 업로드하면 그대로 복원됩니다.
- 파일을 바로 내려받지 않고 문자열로 다룰 때는 `exportSessionJson(session)`을 사용하세요. (`session`은 `recorder.stop()` 또는 `recorder.snapshot()`이 반환하는 순수 JSON 객체)

### 3. ReplayLens에서 리플레이 & AI 진단

1. ReplayLens를 실행합니다 — `npm run dev` (로컬) 또는 [Self-hosting](#-self-hosting) 배포
2. 헤더 **`JSON 업로드`** 버튼, SDK 모달의 **`세션 JSON 업로드`**, 또는 화면 아무 곳에나 **드래그&드롭**으로 세션 JSON을 엽니다
3. 타임라인을 되감아 401·5xx·지연·중복 요청·상태 불일치 마커를 확인하고, 규칙 엔진 + AI 진단(CS 3줄 요약 · 개발자 재현 스텝 · 권장 액션)을 확인합니다

---

## 📦 독립 SDK (`replay-lens-sdk`)

[`packages/replay-lens-sdk`](packages/replay-lens-sdk)는 ReplayLens 뷰어와 분리된 **Zero-dependency 순수 TypeScript 패키지**입니다.

```bash
npm run build:sdk        # packages/replay-lens-sdk/dist — ESM(.js) + 타입 정의(.d.ts)
npm test                 # SDK 단위 테스트 포함 (Vitest)
```

| Export | 설명 |
| --- | --- |
| `createSessionRecorder(options)` | 브라우저 리코더 생성 → `RecorderHandle` 반환 (`createRecorder`는 별칭) |
| `recorder.start()` / `recorder.stop()` | 수집 시작 / `fetch`·XHR·console·리스너 원상 복구 후 `Session` 반환 |
| `recorder.snapshot()` / `recorder.subscribe(fn)` | 현재 세션 스냅샷 / 새 이벤트마다 콜백 수신 |
| `recorder.captureState(snapshot)` | 앱이 넘긴 화면 상태(`UiSnapshot`)의 Diff를 기록 |
| `recorder.navigate(path)` / `recorder.recordError(error)` | SPA 라우트 / 사용자 정의 오류 기록 |
| `sendSession(session, endpoint, options?)` | compact JSON 세션 자동 전송 (64KB 이하 `background`일 때만 `sendBeacon`, 그 외 `fetch` POST, 실패 시 keepalive 없이 재시도) |
| `enqueuePendingSession` / `flushPendingSessions` | 전송 실패 세션을 `localStorage` 보류 큐에 저장·재전송 (Private Mode/QuotaExceeded 안전) |
| `maskSensitiveValue(value)` | 민감 키를 재귀적으로 `[REDACTED]` 처리 — 이중 인코딩 JSON·URL 인코딩 내부까지 (`maskValue`는 별칭) |
| `maskSensitiveText(text)` | 콘솔 문자열·에러 메시지/스택의 `key=value`·XML 태그·`Bearer` 토큰 마스킹 |
| `sanitizeBody(text)` / `stripSensitiveQuery(url)` | 요청·응답 본문(JSON·form-urlencoded·XML) / URL 쿼리스트링·hash 마스킹 (상대 URL 유지, 2KB 초과 JSON은 상태 키를 유지한 채 구조적으로 축소) |
| `exportSessionJson(session)` | ReplayLens 업로드용 JSON 문자열 |
| `downloadSessionJson(session, fileName?)` | 브라우저에서 세션 JSON 파일 다운로드 (인앱 브라우저·WebView는 `navigator.share` → 새 탭 → 클립보드 폴백) |
| `buildSessionExport(session)` | 내보내기 래퍼 객체 |
| `diffSnapshots(prev, next)` | 두 화면 스냅샷의 Diff 계산 |

**선택 API — 화면 상태 Diff·오류까지 기록**

```ts
recorder.captureState({
  screen: '결제 결과', path: '/checkout/complete',
  fields: { '주문번호': 'ORD-20261220-0001', '상태': '완료 확인 중...' },
  flags: ['toast: 인증이 만료되었습니다'],
});
recorder.recordError({ kind: 'uncaught', message: 'TypeError: Cannot read properties of undefined' });
```

**수집 항목**: `window.fetch` / `XMLHttpRequest`(메서드·URL·상태코드·소요시간·요청/응답 본문 2KB 컷) · `console.error/warn` · `uncaught error` / `unhandledrejection` · 클릭·입력(민감 필드는 `[REDACTED]`) · SPA 라우트(`pushState`/`replaceState`/`popstate`, `pathname + search + hash`) · `captureState` 화면 스냅샷 Diff. `fetch`는 응답 헤더 도착 즉시 상태코드·`durationMs`를 기록하고 Response를 앱에 바로 반환한 뒤 본문을 비동기로 읽으므로 SSE·스트리밍·대용량 응답을 막지 않습니다(`Request` 객체·본문·주요 헤더, `FormData` 키/파일 메타 지원, XHR `responseType: json/blob/arraybuffer` 안전). 이벤트는 기본 **200개 링 버퍼**(`maxEvents`)로 유지되며, 진행 중 요청은 별도 맵으로 추적해 eviction 후에도 완료를 기록하고, `stop()`은 동결된 스냅샷을 반환하며 `start()` 재시작은 상태를 완전히 초기화합니다. `autoReport`를 켜면 장애 신호(`error`·`5xx`·`401`) 순간 최근 버퍼를 자동 캡처·전송합니다(취소 `AbortError`·`opaque` 응답은 제외, `on: []`로 트리거를 끌 수 있음). 자세한 옵션·마스킹 규칙은 [SDK README](packages/replay-lens-sdk/README.md)를 참고하세요.

---

## 🧠 핵심 기능

1. **실제 브라우저 리코더 SDK (`packages/replay-lens-sdk/src/recorder.ts`)**
   - `window.fetch` / `XMLHttpRequest` 인터셉트 — 메서드·URL·상태코드·소요시간·요청/응답 본문(JSON·form·XML 키 단위 마스킹, 2KB 컷) · 헤더 도착 즉시 반환(SSE·스트리밍 비블로킹) · `Request`/`FormData`/주요 헤더(마스킹) 지원
   - `console.error/warn`, `window`의 `error`(uncaught)·`unhandledrejection` 수집
   - 클릭(캡처 단계, `data-track`/`aria-label`/텍스트 라벨)·입력(`type=password`·`data-sensitive`·이름 패턴이면 값 `[REDACTED]`)·SPA 라우트(`history.pushState`/`popstate`)
   - 화면 상태 스냅샷 Diff(`captureState` — 화면·경로·필드·토스트/배너 플래그)
   - **링 버퍼 (`maxEvents`, 기본 200)** — 평상시 메모리 폭주 없이 최근 N개 이벤트만 유지
   - **자동 캡처·전송 (`autoReport`)** — `on: ['error', '5xx', '401']` 신호가 터지면 `cooldownMs` 쿨다운을 두고 최근 버퍼 컨텍스트를 자동 스냅샷 → `onCapture(session)` 호출 + `endpoint`가 있으면 `sendSession()`(compact JSON, 이탈 시≤64KB `sendBeacon`, 그 외 `fetch` POST)으로 자동 전송, 실패 시 `onSendError` + `localStorage` 보류 큐 재전송
   - `stop()` 시 원래 `fetch`·XHR·console·리스너를 **모두 복원**하고 순수 JSON `Session`을 반환. 모든 훅은 try/catch로 감싸 앱 동작을 깨지 않음
   - 선택적 `transport` 주입 — 라이브 샌드박스에서는 진짜 `fetch()` 호출이 가상 네트워크(지연·상태코드·본문)로 흐르므로, SDK의 수집 경로가 가짜 로그 없이 실제로 동작
2. **뷰어 내 ‘내 앱에 SDK 붙이기’ 모달 (`src/components/SdkModal.tsx`)**
   - 헤더 **`SDK 연동`** 버튼 → 패키지 빌드·설치 안내, **자동 전송 모드(권장)** 스니펫(`autoReport: { on: ['error', '5xx', '401'], endpoint: '/api/sessions' }`) **원클릭 복사**, 수동 다운로드 방식은 `<details>` 보조 옵션으로 제공, **세션 JSON 업로드** 버튼으로 파일 선택 창까지 바로 연결
3. **라이브 샌드박스 — ‘직접 장애 내보기’ (`src/sandbox/`)**
   - ① Checkout 결제 플로우: 외부 PG 복귀 후 401 토큰 만료 → 완료 미반영 → 연타로 중복 결제·500·Unhandled Rejection
   - ② 멀티탭 어드민: 다른 탭 로그인으로 쿠키 덮어쓰기 → 승인 401인데 화면엔 “승인 완료” → `/api/me` 401 2연타·Unhandled Rejection
   - ③ 장바구니 주문: 주문서 만료(410) → 자동 재발급 → 재고 부족(409, 2.4초 지연) → 화면엔 “결제 완료”·Uncaught TypeError, 연타 시 중복 요청·504
   - **‘장애 발생 시 자동 캡처’ 토글**(기본 켜짐) — 녹화 중 error·5xx·401이 터지면 수동 중지 없이 자동 캡처 배너가 뜨고 **“리플레이 열기”** 로 바로 전환
   - 버튼을 직접 눌러도 되고, **“자동으로 이 장애를 재현하기”** 로 같은 DOM 클릭·입력을 자동 재생할 수도 있음
4. **사전 녹화된 보편적 장애 세션 5종 (`src/data/sessions.ts`)**
   - Checkout Payment Gateway(외부 PG 복귀 401·중복 결제) / Multi-Tab Admin Console(멀티탭 쿠키 덮어쓰기) / Cart & Inventory(주문서 만료·재고 부족) / Subscription Billing(5xx 재시도 폭주) / OAuth / Verification Callback(콜백 누락·폴링 504)
   - 각 세션은 14~32개 이벤트(클릭·입력·라우트·네트워크·콘솔·오류·상태 Diff)와 실제 제보 문장으로 구성
5. **외부 JSON 로그 업로드 (드래그&드롭 / 파일 선택 / 예시 열기)**
   - ReplayLens 세션 내보내기 파일 그대로 복원(round-trip)
   - 일반 서비스 로그 배열 `[{ timestamp, level, message }]` / 접근 로그 `{ method, url, status, durationMs }` 도 세션으로 변환해 같은 규칙 엔진·AI 진단을 적용
   - `public/samples/generic-service-log.json` 예시를 라이브러리의 **“외부 로그 예시 열기”** 로 바로 체험
6. **결정론적 패턴 탐지기 7종 (`src/lib/detector.ts`)**

   | 규칙 | 기준 | 심각도 |
   | --- | --- | --- |
   | `auth_failure` | 401/403 응답 | 쓰기 요청 401 또는 세션 내 401 2건↑ → critical, 그 외 warning |
   | `server_error` | 5xx 응답 | critical |
   | `client_error` | 401/403 제외 4xx (만료 410·재고 409·중복 접수 등) | warning |
   | `duplicate_request` | 같은 method+path+body가 **1.5초**(GET 0.8초) 이내 반복 → 클러스터 | 쓰기 요청 critical / GET warning |
   | `network_delay` | 소요시간 **2초↑** | 4초↑ 또는 status 0 → critical |
   | `state_mismatch` | ① 실패 직후 화면이 “완료” ② 서버 완료(PAID 등) 후 화면이 **2.5초↑** 미반영 ③ 서버 완료 후 화면이 “실패” 표시 | critical |
   | `unhandled_error` | uncaught error / unhandledrejection (및 콘솔 `Uncaught`/`Unhandled`) | error critical / 콘솔 warning |

   같은 세션은 몇 번을 넣어도 같은 결과를 내며, 클라이언트(타임라인 마커)와 서버(진단 프롬프트)가 **같은 함수**를 사용합니다.
7. **AI 진단 → 실무 산출물 (`src/server/diagnose-handler.ts`, `src/lib/fallback-workflow.ts`)**
   - Gemini 2.5 Flash 무료 티어 + 구조화 출력(`responseSchema`) — 키는 `/api/*` 서버(Pages Function / Vite dev·preview 미들웨어)에서만 쓰고 브라우저로 내려보내지 않음
   - 출력은 Zod로 검증: ① **CS·운영팀용 정확히 3줄 쉬운 요약** ② **개발자용 재현 스텝·추정 원인(가능성·근거)** ③ **P0/P1/P2 권장 대응(대상: 개발/CS/기획·모니터링)** ④ 타임라인 하이라이트
   - **수정 패치 제안(`fixPatch`)**: 문제 흐름을 재현하는 Before 코드와 고친 After TypeScript 코드 + 수정 이유. Unified Diff는 서버가 Before/After에서 결정론적으로 계산
   - **회귀 테스트 초안(`regressionTest`)**: 이 장애의 재발을 막는 Vitest/Playwright 테스트 스니펫(파일 경로·요약·관련 이벤트 포함)
   - **GitHub Issue 초안(`issueDraft`)**: 제목·라벨·마크다운 본문(요약·고객 제보·재현 절차·규칙 엔진 근거·기대/실제·수정 방향·환경)과 **CS 고객 안내 문안(`csReply`)**
   - **실제 코드 컨텍스트**: 사전 세션 5종·라이브 샌드박스 3종의 장애와 연결된 실제 핸들러/클라이언트 코드 스니펫(`src/lib/scenario-playbooks.ts` — 샌드박스 3종은 `src/sandbox/SandboxRuntime.tsx` 원본 핸들러)을 프롬프트에 함께 넣어 일반론이 아닌 실제 코드 기준 패치를 제안
   - 모델이 없는 `eventId`를 지어내면 `timelineHighlights`·`suspectedCauses`·`fixPatch`·`regressionTest`의 관련 이벤트에서 세션에 존재하는 ID만 남기도록 **grounding** 후처리
   - 키 미설정·429·타임아웃·JSON/스키마 불일치(예: 요약이 2줄, 산출물 누락) 시 **결정론적 폴백**으로 자동 전환 — 수정 패치·회귀 테스트·이슈·CS 문안까지 빠짐없이 같은 품질로 채움(+사유 문구 표시)
8. **절제된 DevTools 스타일 리플레이 UI** — Linear / Vercel / Chrome DevTools 에서 빌려온 **무채색 중심** 디자인
   - 색상 절제: 배경·표면·텍스트 대비만 또렷한 중립 팔레트, 의미 색상은 **에러(Muted Red)** 와 **정상(Muted Green)** 최소한만 사용(보라·그라데이션·파스텔 배지 제거)
   - 카드 중첩 제거: 박스 테두리·그림자 남발 대신 **1px 구분선(`border-line`)** 으로 패널과 리스트 행을 구획, 슬림 1줄 헤더(로고 · 세션 전환 · 직접 장애 내보기 · SDK 연동)
   - 타임라인 스크러버(재생/일시정지·1x/2x/4x·처음으로·이전/다음 장애 마커·Space/←/→ 단축키)
   - 당시 화면 상태 프리뷰(브라우저 크롬 + 필드 하이라이트 + 토스트/배너) · 상태 Diff(이전→이후) · 이벤트 타임라인(선택 시 요청/응답 본문·스택·스냅샷 상세) · 네트워크 워터폴(플레이헤드)
   - 겹치는 마커는 레인으로 내려 클릭 가능, 실시간으로 연동 — **세션 선택 → 빨간 장애 마커 클릭 → 우측에서 원인·패치 확인**이 3초 안에 눈에 들어오는 정보 위계
   - **AI 진단 패널 탭**: `요약` | `수정 패치` | `이슈·CS` — 과한 메타 칩을 걷어내고 인라인 편집·복사 버튼은 필요한 순간에만 노출
     - 수정 패치: 색상 구분 Unified Diff, Before/After 원본 코드, **Diff 복사 · After 코드 복사 · 테스트 코드 복사** 버튼, 관련 이벤트 클릭 점프
     - 이슈·CS: 제목·본문 편집 가능한 GitHub Issue 초안 + **초안 복사** + **GitHub Issue 새 창으로 열기**(`issues/new?title=…&body=…&labels=…` URL 생성, 대상 저장소 URL 입력으로 외부 저장소도 지정) + CS 회신 문안 원클릭 복사
9. **리포트 내보내기**: 진단 리포트 Markdown / JSON에 수정 패치·회귀 테스트·이슈 초안·CS 문안 포함, 세션 JSON(다시 업로드해 열 수 있음)

---

## 🛠️ AI 디버깅 워크플로우 — 진단에서 패치·테스트·이슈·CS까지

1. **요약** — 규칙 엔진 findings와 타임라인 하이라이트, CS 3줄 요약, 근본 원인·재현 스텝·권장 액션
2. **수정 패치** — 실제 핸들러 코드를 기준으로 Before/After와 Unified Diff, 재발 방지 Vitest/Playwright 회귀 테스트 초안을 만들고 원클릭으로 복사
3. **이슈·CS** — 마크다운 GitHub Issue 초안(제목·라벨·본문)을 복사하거나 `issues/new?title=…&body=…&labels=…` 링크로 새 창에서 바로 열고, 고객에게 보낼 CS 안내 문안은 그대로 복사

- 시나리오가 판별되는 세션(사전 세션 5종·라이브 샌드박스 3종)은 해당 장애의 실제 핸들러/클라이언트 코드 스니펫(`src/lib/scenario-playbooks.ts`)을 AI 프롬프트와 결정론적 폴백에 함께 사용합니다.
- 외부 로그·임의 세션은 근본 원인 규칙별 템플릿에 실제 엔드포인트·상태코드를 채워 같은 산출물을 만듭니다. 규칙 엔진이 신호를 찾지 못하면 억지 패치 대신 계측 보강을 제안합니다.
- Gemini 호출이 실패하거나 스키마가 맞지 않아도 모든 산출물이 결정론적 폴백으로 채워집니다.

---

## 사전 녹화 세션 5종

| 세션 ID | 앱 | 제보 시나리오 | 탐지 결과 |
| --- | --- | --- | --- |
| `sess-checkout-return-401` | Checkout Payment Gateway | 외부 PG 결제 복귀 후 ‘완료 확인 중’ 고착, 재시도로 98,000원 중복 결제 | 401×2 · 지연 2.8s/2.6s · 상태 불일치 · 중복 요청(570ms) · 409 |
| `sess-admin-multitab-401` | Multi-Tab Admin Console | 다른 탭 로그인 후 승인했는데 화면엔 “승인 완료”인데 실제로 안 됨 | 401×3 · `/api/me` 중복(250ms) · 상태 불일치 · Unhandled Rejection |
| `sess-cart-expired-stockout` | Cart & Inventory | 결제했는데 “결제 완료”인데 주문 내역에 없음 | 410 · 409 · 504 · 지연 2.6s/2.9s · 중복 요청(820ms) · 상태 불일치 · Uncaught TypeError |
| `sess-subscription-renew-5xx-retry` | Subscription Billing | 구독 갱신이 세 번 시도됐다는데 성공 후에도 “결제 실패” 표시 | 500×2 · 503(2.1s) · 중복 요청 ×3(800ms 간격) · 상태 불일치 |
| `sess-oauth-callback-timeout` | OAuth / Verification Callback | 외부 인증 콜백 누락으로 ‘인증 대기’ 고착, 다시 하기 3번 | 504(3.3s) · 재요청 중복 ×3 · Unhandled Rejection |

---

## 💻 로컬 실행 & 테스트

```bash
npm install
npm run dev        # http://127.0.0.1:5173 — 라이브러리 5종이 바로 열림
npm run typecheck  # tsc --noEmit (앱·functions·SDK 패키지)
npm test           # Vitest 172개 (SDK 마스킹·리코더 안정성·자동 캡처/보류 큐·내보내기·탐지 7규칙·폴백 진단·실무 산출물·시나리오 플레이북·Unified Diff·Gemini 핸들러·로그 임포트·/api/sessions·UI 흐름)
npm run build      # typecheck → SDK 패키지 빌드(dist) → vite build(app dist/)
```

요구 사항: Node 20.19+ / 22.12+ (개발·검증은 Node 22.14, jsdom `^29.1.1` 고정)

### Gemini API 연결 (선택)

```bash
cp .env.example .env
# .env 에 GEMINI_API_KEY=발급받은 키  (무료: https://aistudio.google.com/apikey)
npm run dev
```

- 키가 없으면 헤더에 `결정론적 진단 모드 · API 키 미설정`이 표시되고, 모든 세션이 규칙 엔진 기반 **결정론적 폴백 진단**으로 동작합니다.
- 키를 넣으면 배지가 `Gemini 연결됨 · gemini-2.5-flash`로 바뀌고 `/api/diagnose`가 Gemini 구조화 출력을 사용합니다(실패 시 자동 폴백). 모델은 `GEMINI_MODEL`로 교체할 수 있습니다.
- 키는 요청 헤더 `x-goog-api-key`로만 전송하며(URL 쿼리에 남지 않음), `/api/status`는 키 존재 여부만 알려 주고 키 값은 절대 반환하지 않습니다.
- AI에는 **이미 마스킹된 세션 이벤트**만 전송됩니다(비밀번호·토큰·전화번호는 `[REDACTED]` 상태).

### 브라우저 E2E 검증 (Playwright)

```bash
# 터미널 1
npm run build && npm run preview        # http://127.0.0.1:4173

# 터미널 2
pip install playwright && playwright install chromium
python3 scripts/verify_playwright.py    # BASE 환경변수로 주소 변경 가능
```

**71개 체크**: 라이브러리 → `POST/GET /api/sessions` 수신·‘서버로 수신된 세션’ 목록·열기·captureState 없는 세션의 안내/route 경로 → 헤더 `SDK 연동` 모달(열림·**자동 전송 모드(권장) 스니펫**·원클릭 복사·닫기) → 세션 열기·마커 점프 → **AI 진단 탭 3종 전환(수정 패치 Diff·회귀 테스트, 이슈·CS)** + **원클릭 복사 동작(패치·테스트·이슈 초안·CS 문안)** + GitHub Issue 새 창 링크(6KB 이하 안전 절단) 생성 및 외부 저장소 URL 입력 시 갱신 → 라이브 샌드박스 3종(자동 재현 → 녹화 → 리플레이 → 규칙 엔진 마커 → 실제 샌드박스 핸들러 기준 패치 생성) → **장애 발생 시 자동 캡처(autoReport) 배너·리플레이 전환** → 리포트(Markdown·JSON)에 패치·테스트·이슈·CS 포함 확인 → 외부 로그 업로드(민감값 마스킹 확인) → SDK 모달 업로드 버튼으로 파일 선택 → 모바일 레이아웃 → **콘솔 에러 0건 · pageerror 0건**을 확인하고 `docs/screenshots/`를 다시 촬영합니다.

---

## 🚀 Self-hosting

세션을 저장하는 서버 DB가 없어 어디에나 가볍게 올릴 수 있습니다. `GEMINI_API_KEY`는 선택이며, 없어도 규칙 엔진 기반 폴백 진단으로 전체 기능이 동작합니다.

### 1) Cloudflare Pages (무료)

1. 이 저장소를 GitHub에 푸시한 뒤 Cloudflare Pages에서 연결 (Framework preset: `None`, Build command: `npm run build`, Build output directory: `dist`)
2. 환경변수 `NODE_VERSION=22` 추가. Pages가 `functions/` 폴더를 자동 인식해 `/api/diagnose`(POST) · `/api/status`(GET) · `/api/sessions`(POST 수신/GET 최근 목록, 인메모리)를 Pages Functions로 배포
3. (선택) Settings → Environment variables 에 `GEMINI_API_KEY`를 Secret으로 등록 — 없어도 결정론적 폴백으로 전체 기능 동작

### 2) Docker

```bash
docker build -t replaylens .
docker run --rm -p 4173:4173 -e GEMINI_API_KEY=발급받은_키 replaylens
# → http://localhost:4173 (키를 생략하면 결정론적 폴백 진단 모드)
```

`Dockerfile`은 `npm run build` 산출물(`dist/`)과 `/api/*` 미들웨어(`vite preview`)를 Node 22 컨테이너에서 `0.0.0.0:4173`으로 서빙합니다.

### 3) Node / Vite preview (직접 호스팅)

```bash
npm ci
npm run build
GEMINI_API_KEY=발급받은_키 npm run preview -- --host 0.0.0.0 --port 4173
```

- `vite preview`는 `vite.config.ts`의 미들웨어로 Cloudflare Pages Functions(`functions/api/*`)와 같은 핸들러를 재사용하므로, 빌드 산출물과 `/api/diagnose`·`/api/status`·`/api/sessions`를 한 프로세스에서 확인할 수 있습니다.
- 정적 호스팅(예: GitHub Pages)에는 `dist/`만 올릴 수 있지만, 이 경우 `/api/diagnose`가 없어 브라우저 내 결정론적 폴백 진단만 동작합니다(타임라인·규칙 엔진·리포트 내보내기는 정상).
- 리버스 프록시 뒤에 둔다면 업로드 본문 제한 2MB(`functions/api/diagnose.ts` · `functions/api/sessions.ts` · `vite.config.ts`의 `MAX_BODY_BYTES`)를 함께 맞춰 주세요.

---

## 🧩 탐지 규칙 커스터마이징

탐지 규칙은 `src/lib/detector.ts`의 순수 함수 `detectFindings(session)`에 모여 있습니다. 클라이언트 타임라인 마커와 서버 진단 프롬프트가 **같은 함수**를 사용하므로 한 곳만 고치면 됩니다.

### 임계값 조정

`src/lib/detector.ts` 상단 상수만 바꾸면 세션 예시·라이브 샌드박스에도 즉시 반영됩니다.

| 상수 | 기본값 | 의미 |
| --- | --- | --- |
| `DELAY_THRESHOLD_MS` | `2000` | 응답 지연으로 표시할 최소 소요시간 (4초↑ 또는 status 0은 critical) |
| `DUPLICATE_WINDOW_MS` | `1500` | 쓰기 요청(POST/PUT/PATCH/DELETE) 중복 판정 간격 |
| `DUPLICATE_GET_WINDOW_MS` | `800` | GET 요청 중복 판정 간격 (폴링 오탐 방지용으로 더 짧음) |
| `STATE_MISMATCH_PERSIST_MS` | `2500` | 서버 완료 후 화면 미반영을 상태 불일치로 볼 최소 지속 시간 |

### 새 규칙 추가하기 — 예: `rate_limited` (429)

1. **`src/lib/types.ts`** — `findingRuleSchema` enum에 `'rate_limited'` 추가
2. **`src/lib/format.ts`** — `RULE_LABELS`, `RULE_COLORS`에 라벨·색 추가 (`src/components/LibraryView.tsx`의 `RULE_SHORT`도 함께)
3. **`src/lib/detector.ts`** — `detectFindings(session)` 안에서 `findings.push(...)`:

```ts
for (const net of networks) {
  if (net.status !== 429) continue;
  const path = pathnameOf(net.url);
  const message = responseMessage(net.responseBody);
  findings.push({
    rule: 'rate_limited',
    severity: 'warning',
    eventId: net.id,        // 타임라인 마커가 붙을 이벤트 (세션에 실재하는 ID)
    t: net.t,
    title: `요청 제한 (429) — ${net.method} ${path}`,
    summary: `${net.method} ${path} 요청이 429로 제한됐습니다.${message ? ` 서버 메시지: "${message}"` : ''} 연속 재시도가 있었다면 백오프가 필요합니다.`,
    evidence: [networkLine(net), ...(net.responseBody ? [`응답: ${bodySnippet(net.responseBody)}`] : [])],
    relatedEventIds: [net.id],
  });
}
```

4. **테스트** — `src/lib/__tests__/detector.test.ts`에 트리거·경계값·심각도 테스트 추가
5. **확인** — `npm run typecheck && npm test && npm run build`

폴백 진단(`src/lib/fallback-diagnosis.ts`)은 `findings`만 있으면 동작하므로 별도 등록이 필요 없고, Gemini 프롬프트에도 `findings`가 그대로 전달됩니다. 특별한 원인 설명이 필요하면 `fallback-diagnosis.ts`에 문구를 추가하세요. 더 자세한 절차와 PR 체크리스트는 [CONTRIBUTING.md](CONTRIBUTING.md)에 있습니다.

---

## 📁 디렉터리 구조

```
packages/replay-lens-sdk/     독립 SDK 패키지 (Zero-dependency 순수 TypeScript)
  src/
    index.ts                  공개 API 엔트리 (createSessionRecorder, maskSensitiveValue, exportSessionJson …)
    recorder.ts               브라우저 리코더 SDK (fetch/XHR/console/click/input/route/error/state · 링 버퍼 · autoReport)
    auto-report.ts            자동 캡처 트리거 · sendSession(compact JSON/조건부 sendBeacon/fetch) · localStorage 보류 큐
    masking.ts                민감 키·입력·쿼리스트링·hash·form·XML·이중 인코딩 JSON·콘솔 문자열 마스킹
    state-diff.ts             화면 스냅샷 Diff
    session-export.ts         exportSessionJson(Compact) / downloadSessionJson(인앱 폴백) / buildSessionExport
    types.ts                  외부 의존성 없는 공용 타입
  tests/                      SDK 단위 테스트 (마스킹·리코더·리코더 안정성·자동 캡처/보류 큐·내보내기·공개 API)
  README.md                   SDK 사용법
functions/api/                Cloudflare Pages Functions (/api/diagnose, /api/status, /api/sessions)
public/samples/               외부 로그 예시 JSON
scripts/verify_playwright.py  E2E 검증 + 스크린샷 촬영
src/
  lib/
    types.ts                  Zod 스키마 단일 소스 (SDK 타입과 컴파일 타임 일치 검사)
    detector.ts               결정론적 패턴 탐지기 7규칙 (커스터마이징 지점)
    fallback-diagnosis.ts     키 없이도 동작하는 결정론적 진단 조합기
    fallback-workflow.ts      수정 패치·회귀 테스트·GitHub Issue·CS 회신 결정론적 생성기
    scenario-playbooks.ts     시나리오별 실제 핸들러 코드 컨텍스트·수정 플레이북 (Checkout·멀티탭·장바구니·구독·OAuth)
    playbook-snippets.ts      시나리오별 Before/After 코드·회귀 테스트 스니펫
    unified-diff.ts           Before/After → Unified Diff 생성기
    diagnosis-format.ts       Markdown/JSON 리포트 빌더 + GitHub Issue URL 생성
    clipboard.ts              원클릭 복사 헬퍼 (Clipboard API → execCommand → 선택 가능한 텍스트 폴백)
    sessions-client.ts        GET /api/sessions 수신 세션 목록 클라이언트
    log-import.ts             세션 JSON·일반 로그 배열 임포트
    diagnose-client.ts        /api/diagnose 호출 + 브라우저 폴백
    sdk-snippet.ts            SDK 연동 모달·문서 공용 3줄 코드 스니펫
    state-diff.ts · format.ts · download.ts
  server/
    diagnose-handler.ts       Gemini 구조화 출력 + Zod 검증 + grounding + 폴백 체인
    sessions-handler.ts       POST/GET /api/sessions 공용 핸들러 (최근 10건 인메모리)
  data/sessions.ts            사전 녹화 세션 5종
  sandbox/                    라이브 샌드박스: 가상 네트워크(transport)·미니 앱 3종·자동 재현 스크립트
  components/                 슬림 헤더·SDK 연동 모달·라이브러리·리플레이(화면 프리뷰/Diff/스크러버/이벤트/워터폴/진단)·샌드박스(자동 캡처 토글)
  state/use-replay-clock.ts   rAF 기반 리플레이 시계(배속·시크)
docs/ARCHITECTURE.md          설계 의도·데이터 모델·탐지 휴리스틱·트레이드오프
AGENTS.md                     AI 코딩 에이전트용 저장소 안내 (구조·불변식·명령·규칙)
CLAUDE.md                     Claude Code 진입 안내 (AGENTS.md 참조·체크리스트·보류 과제)
docs/ci-workflow.example.yml  GitHub Actions CI 예시 (저장소 권한상 .github/workflows 에는 미배치)
Dockerfile · .dockerignore    Self-host 컨테이너 이미지
LICENSE                       MIT License
CONTRIBUTING.md               로컬 실행·테스트·탐지 규칙 추가·PR 체크리스트
```

설계 의도와 트레이드오프는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)에 정리했습니다.

---

## 🤝 Contributing & License

- 기여 방법·새 탐지 규칙 추가·PR 체크리스트: [CONTRIBUTING.md](CONTRIBUTING.md)
- 이 프로젝트는 [MIT License](LICENSE)로 배포됩니다 — Copyright (c) 2026 Yunwoo Yu (Ycow)
