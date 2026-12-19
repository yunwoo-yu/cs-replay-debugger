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

## 3줄 연동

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
| `maskSensitiveValue(value)` | 민감 키를 재귀적으로 `[REDACTED]` 처리 (`maskValue`는 별칭) |
| `sanitizeBody(text)` / `stripSensitiveQuery(url)` | 요청·응답 본문 / URL 쿼리스트링 마스킹 |
| `exportSessionJson(session)` | ReplayLens 업로드용 JSON 문자열 (`format: 'cs-replay-session'`) |
| `buildSessionExport(session)` | 내보내기 래퍼 객체 |
| `downloadSessionJson(session, fileName?)` | 브라우저에서 세션 JSON 파일 다운로드 |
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
| `maxBodyLength` / `maxEvents` | `2000` / `800` | 본문 최대 길이 / 최대 이벤트 수 |
| `win` / `clock` | `window` / `performance.now` | 테스트용 주입 |

### 프라이버시

- `type=password`, `data-sensitive`, 이름/`autocomplete` 패턴(`password, token, secret, card, phone, 주민, 비밀번호, 계좌 …`)이면 입력값을 `[REDACTED]`로 저장합니다.
- JSON 요청/응답 본문과 URL 쿼리스트링도 같은 키 패턴으로 마스킹합니다.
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
