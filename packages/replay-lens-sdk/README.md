# replay-lens-sdk

**ReplayLens**용 Zero-dependency 브라우저 세션 리코더 SDK입니다. React·프레임워크·런타임 라이브러리에 의존하지 않는 순수 TypeScript 모듈이며, 수집한 세션 JSON은 ReplayLens 뷰어에 올려 타임라인 리플레이와 규칙 엔진·AI 진단에 그대로 사용할 수 있습니다.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../../LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-22c55e)

## 설치

저장소에서 직접 빌드하거나 폴더를 복사해 사용합니다.

```bash
# 저장소 루트에서
npm run build:sdk                       # packages/replay-lens-sdk/dist (ESM + .d.ts)
npm install ./packages/replay-lens-sdk  # 다른 프로젝트에 로컬 패키지로 연결
```

## 자동 전송 모드 (권장)

장애가 터지는 순간을 놓치지 않도록 **자동 캡처·전송**을 켜 두는 방식을 권장합니다.

```ts
import { createSessionRecorder } from 'replay-lens-sdk';

const recorder = createSessionRecorder({
  appName: 'My App',
  maxEvents: 200,                       // 최근 200개 이벤트만 링 버퍼로 유지
  autoReport: {
    on: ['error', '5xx', '401'],         // unhandled error·5xx·401/403 이 터지면 자동 캡처
    endpoint: '/api/sessions',           // compact JSON 자동 전송(이탈 시≤64KB sendBeacon, 평시 fetch POST)
    cooldownMs: 10000,                   // 중복 폭주 방지 쿨다운
    onCapture: (session) => console.info('자동 캡처됨', session.id),
  },
});
recorder.start();
```

- `on` 기본값은 `['error', '5xx', '401']` 입니다. `error` 는 uncaught error / unhandledrejection, `5xx` 는 HTTP 5xx·네트워크 오류(status 0), `401` 은 401/403 응답입니다.
- 쿨다운(`cooldownMs`, 기본 10,000ms) 동안 들어온 연속 오류는 다시 캡처하지 않아 중복 전송 폭주를 막습니다.
- 자동 캡처 세션에는 `tags` 에 `'auto-capture'` 가 붙고, 직전 링 버퍼 이벤트가 컨텍스트로 함께 담깁니다.
- `endpoint` 를 지정하면 `sendSession(session, endpoint)` 이 compact `cs-replay-session` JSON을 POST 합니다. **64KB 이하이면서 페이지 이탈·백그라운드(`background: true`)** 일 때만 `navigator.sendBeacon` 을 쓰고, 그 외·64KB 초과·`sendBeacon` 이 `false`/미지원(일부 WebView)이면 `fetch` POST(64KB 이하는 `keepalive` 1회, 예외로 실패하면 keepalive 없이 재시도)로 보냅니다.
- 전송이 실패하면 `onSendError({ session, endpoint, reason })` 를 부르고 `localStorage` 보류 큐(`replaylens:pending-sessions:v1`, 최대 8건·512KB, Private Mode/QuotaExceeded 안전)에 저장해 다음 `start()`·`online` 이벤트·`pagehide` 에서 자동 재전송합니다. `flushOnHide: true` 를 켜면 `pagehide`·`visibilitychange(hidden)` 시점에 현재 세션도 함께 flush 합니다.
- `on: []` 빈 배열을 넘기면 자동 트리거를 완전히 끕니다. `AbortError`·`signal.aborted`·`opaque` 응답은 `5xx`로 간주하지 않습니다.

## 수동 다운로드 방식 (보조)

```ts
import { createSessionRecorder, downloadSessionJson } from 'replay-lens-sdk';

const recorder = createSessionRecorder({ appName: 'My App' });
recorder.start();                       // 1) 녹화 시작 — 클릭·입력·fetch/XHR·콘솔·라우트·오류 수집
// ... 문제 상황 재현 ...
downloadSessionJson(recorder.stop());   // 2) 세션 JSON 다운로드 → 3) ReplayLens에 업로드
```

내려받은 `replaylens-session-<app>.json` 파일을 ReplayLens의 **JSON 업로드** 버튼이나 드래그&드롭으로 열면 리플레이·진단이 바로 시작됩니다.

## API

| Export | 설명 |
| --- | --- |
| `createSessionRecorder(options)` | 리코더 생성 → `RecorderHandle` 반환 (`createRecorder`는 별칭) |
| `recorder.start()` / `recorder.stop()` | 수집 시작 / 훅 원상 복구 후 `Session` 반환 |
| `recorder.snapshot()` / `recorder.subscribe(fn)` | 현재 세션 스냅샷 / 새 이벤트마다 콜백 수신 |
| `recorder.captureState(snapshot)` | 앱이 넘긴 화면 상태(`UiSnapshot`)의 Diff를 기록 |
| `recorder.navigate(path)` / `recorder.recordError(error)` | SPA 라우트 / 사용자 정의 오류 기록 |
| `maskSensitiveValue(value)` | 민감 키를 재귀적으로 `[REDACTED]` 처리 (`maskValue`는 별칭, 이중 인코딩 JSON 내부 포함) |
| `maskSensitiveText(text)` | 콘솔 문자열·에러 메시지/스택의 `key=value`·XML·`Bearer` 토큰 마스킹 |
| `sanitizeBody(text)` / `stripSensitiveQuery(url)` | 요청·응답 본문(JSON·form-urlencoded·XML) / URL 쿼리스트링·hash 마스킹 (상대 URL 유지, 2KB 초과 JSON은 구조를 유지한 채 축소) |
| `exportSessionJson(session)` / `exportSessionJsonCompact(session)` | ReplayLens 업로드용 JSON 문자열 (`format: 'cs-replay-session'`, pretty / 한 줄 compact) |
| `sendSession(session, endpoint, options?)` | compact JSON 세션 자동 전송 (`Promise<boolean>`). 64KB 이하 `background` 면 `sendBeacon`, 그 외 `fetch` POST |
| `enqueuePendingSession` / `readPendingSessions` / `flushPendingSessions` / `clearPendingSessions` | 전송 실패 세션 `localStorage` 보류 큐 |
| `buildSessionExport(session)` | 내보내기 래퍼 객체 |
| `downloadSessionJson(session, fileName?, exportedAt?, options?)` | 브라우저에서 세션 JSON 파일 다운로드. 인앱 브라우저·WebView는 `navigator.share` → 새 탭 → 클립보드 폴백 |
| `isInAppBrowser(userAgent?)` | 카카오/인스타/네이버 인앱·iOS WKWebView·Android WebView 판별 |
| `diffSnapshots(prev, next)` | 두 화면 스냅샷의 Diff 계산 |

### 옵션 (`RecorderOptions`)

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `appName` (필수) | — | 세션 카드에 표시할 앱 이름 |
| `title` / `scenario` / `category` / `tags` | 자동 생성 | 세션 메타데이터 |
| `transport` | `window.fetch` | 가상 네트워크 등 다른 fetch 구현 주입 |
| `root` | `document` | 클릭·입력 리스너를 붙일 DOM 범위 |
| `captureNetwork` / `captureConsole` / `captureDom` / `captureRoutes` / `captureErrors` | 모두 `true` | 수집 항목별 on/off |
| `mirrorConsole` | `true` | `false`면 콘솔로 다시 출력하지 않고 기록만 함 |
| `maxBodyLength` / `maxEvents` | `2000` / `200` | 본문 최대 길이 / 링 버퍼에 유지할 최대 이벤트 수(초과 시 가장 오래된 이벤트부터 제거) |
| `autoReport` | 꺼짐 | `{ on?, endpoint?, cooldownMs?, onCapture?, onSendError?, flushOnHide? }` — 장애 신호 발생 시 자동 캡처·전송, 실패 시 보류 큐 재전송 |
| `win` / `clock` | `window` / `performance.now` | 테스트용 주입 |

### 프라이버시

- `type=password/email/tel`, `data-sensitive`, 이름/`autocomplete` 패턴(`password, token, secret, card, phone, otp, one-time, cc-number, api_key, access_key, private_key, 주민, 비밀번호, 계좌, 카드 …`)이면 입력값을 `[REDACTED]`로 저장합니다.
- JSON·form-urlencoded·XML 요청/응답 본문, URL 쿼리스트링·hash(`#access_token=…`), 이중 인코딩 JSON 내부, 콘솔 문자열·에러 메시지/스택까지 같은 규칙으로 마스킹합니다.
- fetch 응답은 헤더 도착 즉시 반환하고 본문은 비동기로 읽어 SSE·스트리밍을 막지 않습니다. `Request` 객체·`FormData`(키/파일 메타)·주요 헤더(마스킹)도 기록합니다.
- 마스킹은 **브라우저에서 수집 시점에** 수행되므로 내보내기 파일에 원문 비밀번호·토큰이 남지 않습니다.

## 개발

```bash
npm run build       # tsc -p tsconfig.build.json → dist/
npm run typecheck   # tsc -p tsconfig.json --noEmit
npm test            # vitest run (저장소 루트 npm test 에도 포함됨)
```

저장소 루트의 앱(`src/`)은 Vite/TypeScript 별칭 `@replay-lens/sdk` → `packages/replay-lens-sdk/src/index.ts`로 같은 소스를 사용합니다.

## 라이선스

[MIT](../../LICENSE) © 2026 Yunwoo Yu (Ycow)
