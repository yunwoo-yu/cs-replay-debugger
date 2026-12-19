# Contributing to ReplayLens

ReplayLens에 기여해 주셔서 감사합니다. 버그 제보, 탐지 규칙 제안, SDK 개선, 문서 수정 모두 환영합니다. 이 문서는 로컬 실행·테스트·새 탐지 규칙 추가·PR 체크리스트를 정리합니다.

## 1. 요구 사항과 로컬 실행

- Node 20.19+ / 22.12+ (개발·검증 기준 Node 22.14)
- Python 3.10+ (브라우저 E2E를 돌릴 때만, Playwright)

```bash
git clone https://github.com/yunwoo-yu/cs-replay-debugger.git
cd cs-replay-debugger
npm install
npm run dev        # http://127.0.0.1:5173
```

Gemini AI 진단을 로컬에서 켜려면 `.env.example`을 복사해 키를 넣습니다. 키가 없어도 규칙 엔진 기반 결정론적 폴백 진단으로 모든 기능이 동작합니다.

```bash
cp .env.example .env
# .env → GEMINI_API_KEY=...  (무료 발급: https://aistudio.google.com/apikey)
```

### 자주 쓰는 명령

| 명령 | 동작 |
| --- | --- |
| `npm run dev` | Vite 개발 서버 + `/api/*` 로컬 미들웨어 |
| `npm run typecheck` | 앱·함수·SDK 패키지 전체 TypeScript 검사 (`tsc --noEmit`) |
| `npm test` | Vitest 단위·컴포넌트 테스트 (SDK 패키지 테스트 포함) |
| `npm run test:watch` | Vitest watch 모드 |
| `npm run build` | 타입 검사 → SDK 패키지 빌드(`packages/replay-lens-sdk/dist`) → 앱 빌드(`dist/`) |
| `npm run build:sdk` | 독립 SDK 패키지만 빌드 (ESM + `.d.ts`) |
| `npm run preview` | 빌드 산출물과 `/api/*`를 `http://127.0.0.1:4173`에서 미리보기 |

### 브라우저 E2E 검증 (Playwright)

```bash
# 터미널 1
npm run build && npm run preview

# 터미널 2
pip install playwright && playwright install chromium
python3 scripts/verify_playwright.py
```

`scripts/verify_playwright.py`는 라이브러리 → SDK 연동 모달(열기·자동 전송 모드 코드 복사·닫기) → 세션 리플레이·마커 점프 → 라이브 샌드박스 3종 + 장애 순간 자동 캡처(autoReport) → 리포트·세션 다운로드 → 외부 로그 업로드 → SDK 모달 업로드 연결 → 모바일 레이아웃까지 확인하고, 콘솔 에러 0건 · pageerror 0건을 검증한 뒤 `docs/screenshots/`를 다시 촬영합니다. 화면을 바꾸지 않았다면 스크린샷 변경은 커밋하지 않아도 됩니다.

## 2. 프로젝트 구조

```
packages/replay-lens-sdk/   독립 SDK 패키지 (Zero-dependency 순수 TypeScript)
  src/recorder.ts           브라우저 리코더 (fetch/XHR/console/click/input/route/error/state)
  src/auto-report.ts        자동 캡처 트리거·sendSession·localStorage 보류 큐
  src/masking.ts            민감정보 마스킹 (maskSensitiveValue)
  src/state-diff.ts         화면 스냅샷 Diff
  src/session-export.ts     세션 JSON 내보내기 (exportSessionJson / downloadSessionJson)
  src/types.ts              외부 의존성 없는 공용 타입
  src/index.ts              공개 API 엔트리
  tests/                    SDK 단위 테스트
src/
  lib/types.ts              Zod 스키마 단일 소스 (SDK 타입과 컴파일 타임 일치 검사)
  lib/detector.ts           결정론적 패턴 탐지기 (탐지 규칙 추가 위치)
  lib/fallback-diagnosis.ts 키 없이 동작하는 폴백 진단 조합기
  lib/fallback-workflow.ts  수정 패치·회귀 테스트·Issue·CS 회신 결정론적 생성기
  lib/scenario-playbooks.ts 시나리오별 실제 코드 컨텍스트·수정 플레이북
  lib/unified-diff.ts       Before/After → Unified Diff (LCS)
  lib/format.ts             규칙 라벨·색·표시 포맷
  components/               헤더(SDK 연동 모달 포함)·라이브러리·리플레이·샌드박스
  server/diagnose-handler.ts Gemini 구조화 출력 + 검증 + grounding + 폴백
  server/sessions-handler.ts POST/GET /api/sessions 공용 핸들러 (최근 10건 인메모리)
functions/api/              Cloudflare Pages Functions (/api/diagnose, /api/status, /api/sessions)
scripts/verify_playwright.py  E2E 검증 + 스크린샷 촬영
AGENTS.md · CLAUDE.md       AI 코딩 에이전트용 저장소 안내
```

앱은 Vite/TypeScript 별칭 `@replay-lens/sdk`로 `packages/replay-lens-sdk/src/index.ts`를 직접 사용합니다. SDK는 React·Zod·앱 코드를 import하면 안 됩니다 (`packages/replay-lens-sdk/tests/index.test.ts`가 외부 import 0건을 검사).

## 3. 새 탐지 규칙 추가하기 (`src/lib/detector.ts`)

탐지 규칙은 **같은 세션에 항상 같은 결과**를 내는 순수 함수입니다. AI 호출 전에 “무엇이 언제 문제였는지”를 코드로 확정하고, AI에는 이 `findings`를 이미 검증된 사실로 넘깁니다. 새 규칙을 추가하려면 아래 다섯 곳을 함께 고칩니다.

### 3-1. 규칙 이름을 스키마에 추가 — `src/lib/types.ts`

```ts
export const findingRuleSchema = z.enum([
  'auth_failure',
  'server_error',
  'client_error',
  'duplicate_request',
  'network_delay',
  'state_mismatch',
  'unhandled_error',
  'rate_limited', // ← 새 규칙
]);
```

### 3-2. 표시 라벨·색 추가 — `src/lib/format.ts`

`RULE_LABELS`, `RULE_COLORS`의 `Record<FindingRule, ...>`에 새 규칙을 추가합니다. 라이브러리 카드 칩 라벨은 `src/components/LibraryView.tsx`의 `RULE_SHORT`에도 추가합니다. `Record<FindingRule, string>` 타입 덕분에 빠뜨리면 `npm run typecheck`가 잡아 줍니다.

### 3-3. 탐지 로직 구현 — `src/lib/detector.ts`

`detectFindings(session)` 안에서 정렬된 `events` / `networks` / `stateEvents`를 사용해 `findings.push({...})` 합니다.

- `rule`: 3-1에서 추가한 이름
- `severity`: `'critical' | 'warning' | 'info'`
- `eventId`: 타임라인 마커가 붙을 이벤트 ID (`net.id`, `stateEvent.id`, `event.id` 등 **세션에 실재하는 ID**)
- `t`: 마커 시각(ms)
- `title`: 한 줄 제목 (예: `요청 제한 (429) — POST /api/orders`)
- `summary`: 비개발자도 읽을 수 있는 설명 (가능하면 `responseMessage(net.responseBody)` 같은 서버 메시지 포함)
- `evidence`: 근거 문자열 배열 (`networkLine(net)`, `formatClock(...)` 등 기존 헬퍼 재사용)
- `relatedEventIds`: 근본 원인·연관 이벤트 ID 배열

예시 — 429 요청 제한 규칙:

```ts
// src/lib/detector.ts — detectFindings() 안, network 순회 루프에 추가
for (const net of networks) {
  if (net.status !== 429) continue;
  const path = pathnameOf(net.url);
  const message = responseMessage(net.responseBody);
  findings.push({
    rule: 'rate_limited',
    severity: 'warning',
    eventId: net.id,
    t: net.t,
    title: `요청 제한 (429) — ${net.method} ${path}`,
    summary: `${net.method} ${path} 요청이 429로 제한됐습니다.${message ? ` 서버 메시지: "${message}"` : ''} 연속 재시도가 있었다면 백오프가 필요합니다.`,
    evidence: [networkLine(net), ...(net.responseBody ? [`응답: ${bodySnippet(net.responseBody)}`] : [])],
    relatedEventIds: [net.id],
  });
}
```

- 임계값은 파일 상단 상수(`DELAY_THRESHOLD_MS`, `DUPLICATE_WINDOW_MS`, `DUPLICATE_GET_WINDOW_MS`, `STATE_MISMATCH_PERSIST_MS`)로 모아 둡니다. 새 매직 넘버도 상수로 선언하세요.
- 내부 훅/탐지기는 예외를 던지지 말고, 깨진 입력이 들어오면 해당 규칙만 건너뛰게 작성합니다.
- 정렬(`t → 심각도 → 규칙`)과 `id` 부여(`F-01`, `F-02`…)는 `detectFindings` 마지막에서 공통으로 처리되므로 직접 넣지 않습니다.

### 3-4. 진단 흐름 연결 확인

- **폴백 진단**(`src/lib/fallback-diagnosis.ts`): `findings`가 비어 있지 않으면 규칙과 무관하게 요약·스텝·권장 액션이 만들어지지만, 새 규칙의 심각도·문구가 자연스럽게 이어지도록 `npm run dev`에서 사전 녹화 세션과 라이브 샌드박스로 확인하세요. 특별한 폴백 문구가 필요하면 `fallback-diagnosis.ts`의 원인 설명 맵에 추가합니다.
- **Gemini 프롬프트**(`src/server/diagnose-handler.ts`): `findings`와 규칙 이름이 그대로 프롬프트에 포함되므로 별도 등록은 필요 없습니다.
- **세션 샘플**: 가능하면 `src/data/sessions.ts`의 세션 하나 또는 새 테스트 픽스처에 해당 패턴을 넣어 화면에서 마커·CS 요약까지 보이게 합니다.

### 3-5. 테스트 작성 — `src/lib/__tests__/detector.test.ts`

1. 새 규칙이 트리거되는 최소 세션 픽스처로 `detectFindings(session)` 결과에 해당 `rule`이 있는지 확인합니다.
2. 경계값(임계값 바로 아래·같음·초과)과 심각도 변화 조건을 테스트합니다.
3. 같은 세션을 두 번 넣어 결과가 동일한지(결정론성) 확인합니다.

```bash
npm test -- src/lib/__tests__/detector.test.ts
npm run typecheck && npm test && npm run build
```

## 4. SDK 변경 시 주의사항

- `packages/replay-lens-sdk/src`는 **런타임 의존성 0개**를 유지합니다. 외부 패키지 import 금지(상대 경로만 허용).
- `src/lib/types.ts`의 Zod 타입과 `packages/replay-lens-sdk/src/types.ts`의 순수 타입은 컴파일 타임에 상호 할당 가능 여부를 검사합니다. 스키마를 바꾸면 양쪽을 함께 고치세요.
- 리코더가 `window.fetch`·XHR·console·리스너를 `stop()`에서 원상 복구하는지 `packages/replay-lens-sdk/tests/recorder.test.ts`로 확인합니다.
- 마스킹 키 패턴·입력 민감 판별을 바꾸면 `packages/replay-lens-sdk/tests/masking.test.ts`를 갱신하세요.
- SDK 공개 API를 바꾸면 `src/lib/sdk-snippet.ts`(앱의 SDK 연동 모달)·`packages/replay-lens-sdk/README.md`·루트 `README.md`를 함께 갱신합니다.

## 5. 커밋과 PR 체크리스트

브랜치를 새로 만들어 PR을 올려 주세요 (`main`에 직접 푸시하지 않습니다). 커밋 메시지는 “무엇을 왜” 바꿨는지 한 줄로 적습니다.

PR 전에 아래를 확인하세요.

- [ ] `npm run typecheck` 통과
- [ ] `npm test` 통과 (새 규칙·SDK 변경이면 테스트 추가)
- [ ] `npm run build` 통과 (SDK `dist` + 앱 `dist`)
- [ ] 화면을 바꿨다면 `npm run preview`에서 직접 확인, 필요 시 `scripts/verify_playwright.py`로 E2E 통과 확인
- [ ] UI 문구·README·ARCHITECTURE가 바뀐 동작과 일치
- [ ] `packages/replay-lens-sdk`에 React·Zod·앱 코드 의존성 추가 없음
- [ ] 민감정보(API 키·실제 고객 정보·토큰)가 코드·스크린샷·테스트 픽스처에 없음 (모든 세션 데이터는 허구)
- [ ] 기존 탐지 결과·리플레이 동작이 의도치 않게 바뀌지 않았는지 확인

## 6. 행동 규범

서로 존중하며, 기술적 비판은 코드와 근거에 집중해 주세요. 보안 취약점(특히 마스킹 우회·API 키 노출)은 공개 이슈 대신 저장소 소유자에게 비공개로 알려 주세요.

## 라이선스

기여한 코드는 저장소와 같은 [MIT License](LICENSE)로 배포되는 것에 동의하는 것으로 간주합니다.
