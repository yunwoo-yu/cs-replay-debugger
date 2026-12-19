# ReplayLens 아키텍처 — 설계 의도와 트레이드오프

이 문서는 “왜 이렇게 만들었는지”를 기록한다. 기능 목록은 [README](../README.md), 코드는 `src/`를 본다.

## 1. 문제 정의와 비목표

**문제**: “결제 버튼 눌렀는데 안 돼요. 다시 눌렀더니 두 번 결제됐대요.” 같은 CS 제보는 로그 한 줄만으로는 원인을 못 짚는다. 브라우저에서 무엇을 눌렀고, 어떤 요청이 어떤 순서로 나갔고, 응답이 오는 동안 화면이 어떻게 바뀌었는지를 **같은 시간축**으로 봐야 한다. 그런데 그 로그를 읽고 원인을 추론할 수 있는 개발자는 바쁘고, CS·운영팀은 개발 용어를 해석할 수 없다.

**목표**

1. 브라우저 세션을 **실제로 녹화**하는 프레임워크 무관 SDK와, 그 SDK가 수집한 세션을 **되감아 보는 리플레이 UI**
2. 결정론적 규칙 엔진이 “무엇이 언제 문제였는지”를 먼저 확정하고, AI는 그 증거 위에서 **CS용 3줄 요약**과 **개발자용 재현 스텝·원인·조치**를 쓴다
3. API 키·로그 저장소·서버 비용 없이(무료 티어 + 정적 호스팅) **오류 없이** 항상 결과를 낸다
4. 라이브 샌드박스에서 사용자가 **직접 장애를 일으켜** SDK 수집 → 탐지 → 진단 흐름 전체가 실제로 동작함을 보인다

**비목표**

- 운영 트래픽 상시 수집 SaaS가 아니다. 서버에 세션을 저장하지 않으며(세션은 요청 처리 중에만 메모리에 존재), 인증·멀티테넌시 없이 1회성 진단 API만 둔다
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
                              { source, model, diagnosis, findings, warning? }
```

- **공용 스키마·함수**: `src/lib/types.ts`(Zod), `src/lib/detector.ts`, `src/lib/fallback-diagnosis.ts` 는 클라이언트·서버·테스트가 같은 파일을 공유한다. 클라이언트가 `/api/diagnose`에 닿지 못하면(정적 호스팅·네트워크 오류) **브라우저에서 같은 폴백 조합기**를 돌려 결과가 끊기지 않는다(`diagnose-client.ts`).
- **Cloudflare Pages**: `dist/` 정적 자산 + `functions/api/diagnose.ts`(POST) · `functions/api/status.ts`(GET). 로컬 `npm run dev`/`preview`는 `vite.config.ts` 미들웨어가 같은 핸들러를 호출한다.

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
| `DiagnosisCore` | `headline, severity, csSummary[3], rootCause, developer{reproductionSteps, suspectedCauses}, recommendedActions[], timelineHighlights[]` | AI/폴백 공통 출력. Zod로 길이·enum 검증 |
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
- **fetch 인터셉트 흐름**: 호출 즉시 `network` 이벤트를 만들고(진행 중), `options.transport ?? 원래 fetch` 로 전달한 뒤 응답 도착 시 `status`·`durationMs`·`responseBody` 를 같은 이벤트에 기록한다. 응답 본문은 `clone()`으로 읽어 앱의 스트림을 소비하지 않는다.
- `transport` 주입은 라이브 샌드박스의 핵심이다. 앱 코드는 실제 `fetch()` 를 호출하고, 리코더의 fetch 래퍼가 실제로 그 호출을 가로채며, 그 아래에서 가상 서버(`src/sandbox/transport.ts`)가 `setTimeout` 지연 후 진짜 `Response` 를 돌려준다. 따라서 “가짜 로그를 심는” 것이 아니라 SDK의 실제 수집 경로가 동작한다.
- **입력 합치기**: 같은 필드에 0.8초 이내 연속 입력은 마지막 값으로 합쳐 타이핑 노이즈를 줄인다.
- `captureState()` 는 동일 스냅샷을 무시하고, 첫 스냅샷은 `initialState` 로 고정(diff 빈 배열), 이후는 `diffSnapshots(prev, next)`.

### 4.2 프라이버시 — 수집 시점 마스킹 (`packages/replay-lens-sdk/src/masking.ts`)

| 대상 | 규칙 |
| --- | --- |
| 입력 요소 | `type=password`, `data-sensitive` 속성, 또는 `name/id/autocomplete` 가 민감 패턴(`pass, pwd, secret, token, auth, cookie, session, rrno, resident, ssn, card, cvc, account, phone, tel, mobile, birth, 주민, 비밀번호, 계좌, 카드`) → 값 `[REDACTED]` |
| JSON 본문 | 키가 위 패턴에 맞으면 재귀적으로 `[REDACTED]` (예: `accessToken`, `refreshToken`, `password`, `phone`, `cardNumber`) |
| URL | 쿼리스트링 키가 위 패턴이면 `[REDACTED]` 로 치환 |
| 콘솔 인자 | `Error` 는 `Name: message`, 객체는 마스킹한 JSON 으로 직렬화 후 1,000자 컷 |
| 본문 크기 | 요청/응답 본문 기본 2,000자 컷, 중첩 깊이 12 제한 |

마스킹은 **브라우저에서 원본이 저장소·네트워크로 나가기 전에** 수행된다. `/api/diagnose`로 가는 데이터도 이미 마스킹된 세션이다. 내보내기 파일에도 원문 비밀번호·토큰이 남지 않는다(`sessions.test.ts`에서 검증).

### 4.3 샌드박스 전용 옵션

- `mirrorConsole: false`: 샌드박스 앱이 의도적으로 호출하는 `console.error/warn` 은 세션에 기록하되 실제 브라우저 콘솔로는 출력하지 않는다(검증·시연 화면의 콘솔 오류 0건 유지). SDK 기본값은 `true`(원래대로 미러링).
- 샌드박스에서 유발하는 `unhandledrejection` 은 `SandboxView`가 녹화 중에만 `event.preventDefault()` 로 브라우저 기본 로깅만 막는다. 리코더의 `window` 리스너는 이벤트를 그대로 수집한다.
- `root` 옵션으로 클릭·입력 수집 범위를 미니 앱 컨테이너로 제한해, 바깥의 ‘녹화 중지’ 같은 조작이 세션에 섞이지 않게 했다.

## 5. 결정론적 탐지기 (`src/lib/detector.ts`)

**왜 규칙 엔진을 먼저 두는가**: LLM은 그럴듯하지만 틀린 원인을 말할 수 있고, 같은 세션에도 답이 흔들린다. “401이 13.15초에 발생” 같은 사실은 코드가 확정해야 한다. AI에는 `findings`를 “이미 검증된 사실”로 넘겨 요약·해설만 맡긴다. 폴백 진단도 같은 `findings`에서 나온다.

### 5.1 규칙 7종

1. **`auth_failure`** — `status ∈ {401, 403}`. 쓰기 요청(POST/PUT/PATCH/DELETE) 401 이거나 세션 내 401이 2건 이상이면 `critical`, 그 외 `warning`. 응답의 `message`를 요약에 붙인다.
2. **`server_error`** — `status ≥ 500`, `critical`.
3. **`client_error`** — 401/403을 제외한 4xx, `warning`. 만료(410)·재고 부족(409)·중복 접수 같은 업무 규칙 거절을 담당.
4. **`duplicate_request`** — `method + pathname + requestBody` 가 같은 요청을 시간순으로 묶어, **연속 간격이 1.5초(GET 0.8초)** 이내인 클러스터(2건 이상)를 하나의 finding으로 만든다. 마커는 두 번째 요청. 쓰기 요청은 `critical`, GET은 `warning`.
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

- 반복 요청은 GET 0.8초 창 + 본문 해시 포함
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
- 사용자 프롬프트는 세션 메타·초기 화면·**규칙 엔진 findings(요약·근거·관련 이벤트)**·최근 최대 160개 이벤트를 압축해 담는다. 요청/응답 본문은 220~260자로 잘라 토큰을 아낀다.
- `generationConfig`: `responseMimeType: application/json`, `responseSchema`(DiagnosisCore 구조), `temperature: 0.2`.

### 6.3 검증·보정·폴백 체인

1. HTTP 오류(400/401/403/429/5xx) → 사유별 폴백(`gemini_http_<status>`)
2. 응답 JSON 파싱 실패·빈 응답·`thought:true` 파트 제외 후 텍스트 없음 → 폴백
3. JSON 추출(코드펜스·앞뒤 설명이 섞여도 복구) → `parseDiagnosisCandidate`:
   - `csSummary`가 4줄 이상이면 **앞 3줄만** 사용, 빈 줄 제거
   - **Zod `diagnosisCoreSchema`** 로 타입·enum·3줄 길이·필수 필드 검증. 3줄 미만·필드 누락·타입 오류면 `null` → 폴백(`gemini_schema_mismatch`)
4. **grounding** — 모델이 지어낸 `timelineHighlights.eventId` 중 세션에 없는 것은 제거하고, 남은 것은 세션의 실제 `t`로 덮어쓴다. `rootCause.primaryEventId`가 없는 ID면 첫 finding의 이벤트로 보정. `suspectedCauses[].relatedEventIds` 도 세션 내 ID로 필터. confidence는 0~1로 클램프.
5. 타임아웃(30초, `AbortSignal.timeout`)·네트워크 오류 → 폴백(`gemini_timeout` / `gemini_network_error`)

### 6.4 결정론적 폴백 진단 (`src/lib/fallback-diagnosis.ts`)

키가 없는 기본 모드에서도 “보여 주기용”이 아니라 실제로 쓸 만한 진단이 나와야 하므로, 규칙 신호에서 문장을 조합하는 규칙 기반 작가를 두었다.

- **근본 원인 선택**: `state_mismatch(a)` 가 연결한 실패 요청이 있으면 그 요청(예: 멀티탭 승인 401, 장바구니 409)이 원인. 없으면 규칙 우선순위(인증 → 5xx → 4xx → 중복 → 불일치 → 지연 → 예외)와 이른 시각 순. 예컨대 고향사랑기부 세션은 401 확인 요청이, 구독 갱신 세션은 첫 500이 근본 원인이 된다.
- **CS 3줄**: ① 마지막 클릭 + 원인 요청/상태(한국어 조사까지 계산) ② 규칙별 쉬운 말 원인 상위 3개(불일치는 subtype별 문장) ③ 영향·안내(쓰기 중복일 때만 “중복 결제·환불 확인”, GET 중복은 같은 문장을 쓰지 않음)
- **headline**: 첫 규칙의 심각 문장 + 나머지 상위 2개 규칙을 연결
- **재현 스텝**: 클릭(가중치 2)·라우트/입력(1)·탐지 신호(3)를 시간순으로 합치고, 중복 제거 후 10개로 추리며 다시 시간순 정렬. 네트워크 신호는 `[0:13.2] POST /api/... → 401 (120ms) — 인증 실패: …` 형태
- **추정 원인**: 규칙별 템플릿(토큰 만료 경쟁, in-flight 잠금 부재/Idempotency-Key, 낙관적 UI, 업스트림 5xx, 누락 필드 방어 등)에 findings의 실제 증거·이벤트 ID를 채움
- **권장 액션**: 규칙별 개발/CS/기획 액션을 P0~P2로 정렬, 중복 제거, 최대 7개. GET 중복 vs 쓰기 중복을 구분해 CS 문구가 틀리지 않게 함
- **신뢰도**: 규칙 수·심각도·교차 확인 여부로 결정론적으로 0.4~0.92. 신호가 없으면 0.35 + “억지로 원인을 만들지 않음” 문장
- 신호가 하나도 없는 세션도 스키마를 통과하는 진단을 만들고, 재현 스텝이 없으면 그 사실을 명시한다

## 7. UI와 리플레이 시계 (`src/components/`, `src/state/use-replay-clock.ts`)

- **시계**: `requestAnimationFrame` 으로 실제 경과 × 배속을 누적, `timeRef` 로 드리프트 없이 일시정지·시크·배속 변경 처리. 세션 키가 바뀌면 워크스페이스를 새로 마운트해 상태를 초기화한다.
- **파생 상태**: `snapshotAt / lastStateEventAt / previousSnapshotBefore` 는 시간 t 이전의 이벤트만 훑어 현재 화면·Diff 를 만든다(세션당 이벤트 수십~수백 개라 선형 스캔으로 충분).
- **3컬럼 레이아웃(xl 1440px)**: 좌측(당시 화면 + 상태 Diff) / 중앙(세션 헤더 + 스크러버 + 이벤트 타임라인 + 워터폴) / 우측(AI 진단). 1280px 미만·모바일은 세로 스택.
- **마커 레인**: 시간상 가까운 마커(예: 13.15s/13.16s/13.4s)는 x좌표가 겹쳐 클릭을 가로채므로, 가로 간격 4.2% 미만이면 아래 레인으로 내려 배치한다.
- **상태 색 규칙**: 성공(emerald) / 대기(amber) / 실패(rose) — 규칙 엔진과 같은 `classifyStatusValue` 를 써서 화면 프리뷰·Diff·탐지가 같은 해석을 공유한다.
- **진단 패널**: 로딩 스켈레톤, `source` 배지(Gemini / 결정론적 폴백), warning, CS 3줄(복사 버튼), 근본 원인+신뢰도 바, 재현 스텝, 추정 원인(관련 시점 보기 버튼), 권장 액션, 타임라인 하이라이트(클릭 시 해당 이벤트로 점프), MD/JSON 내보내기.
- **라이브러리**: 카드마다 탐지 결과를 미리 계산해 규칙 칩과 치명 건수를 보여준다(세션을 열기 전에 이미 “무엇이 터졌는지” 요약).
- **업로드**: `window` 드래그 이벤트로 전체 화면 드롭 오버레이 + 숨은 파일 입력. 드롭과 파일 선택이 같은 `handleFile → handleImportedText` 핸들러를 쓴다.

## 8. 주요 트레이드오프

1. **AI 단독 진단이 아니라 “규칙 엔진 → AI 요약” 2단계** — 품질·재현성이 우선. AI가 “401이 3번” 같은 사실을 틀리게 말할 여지를 크게 줄이고, 키가 없을 때도 같은 품질의 구조화 결과를 내려면 어차피 규칙 기반 조합기가 필요했다.
2. **DOM 풀 리플레이 대신 상태 스냅샷 Diff** — 세션 크기·프라이버시·LLM 프롬프트 적합성. 앱이 `captureState`를 호출해야 하는 통합 비용이 생기지만, 기록되는 정보가 통제된다.
3. **가상 네트워크는 SDK의 `transport` 주입으로** — 서비스 워커나 실제 백엔드 없이도 “진짜 fetch → SDK 인터셉트 → 지연/상태코드” 경로를 실제로 돌린다. 덕분에 라이브 세션의 모든 이벤트는 리코더가 실제로 수집한 데이터다(스크립트는 버튼을 클릭·입력할 뿐 로그를 심지 않는다).
4. **라이브 샌드박스의 콘솔 미러링 off** — 시연 중 의도적 오류가 브라우저 콘솔을 오염시키지 않게 하면서 수집 경로는 그대로 검증한다. 기본 SDK 동작은 미러링 on.
5. **업로드 로그 배열은 “최선 노력 변환”** — `timestamp`와 `level`(또는 `method+url`)이 없으면 무엇을 시점으로 삼을지 알 수 없어 명확한 오류를 반환한다. 클릭·스냅샷이 없는 로그는 네트워크·콘솔 규칙만 돌고, 상태 불일치는 신호가 없으면 생기지 않는다.
6. **Zod + 폴백 체인** — Gemini 응답이 스키마를 어기면(예: CS 요약이 2줄) 억지로 채우지 않고 결정론적 폴백으로 간다. 사용자에게는 `warning`으로 이유를 보여 준다. 4줄 이상은 잘라 쓸 수 있는 초과 정보라 앞 3줄만 사용한다.
7. **서버 상태 없음** — Pages Function은 들어온 세션을 처리해 바로 잊는다. 저장·계정·요금 문제가 없고, 세션 데이터가 서버에 남지 않는다. 대신 이력 관리·공유 링크는 범위 밖이다.
8. **테스트 전략** — SDK·탐지기·폴백은 jsdom 단위 테스트(72개)로, 실제 브라우저 흐름(라이브 녹화→리플레이→진단, 다운로드, 업로드, 모바일, 콘솔 오류 0건)은 Playwright 스크립트로 검증한다. 라이브 샌드박스는 실제 시간 지연(0.3~2.9초)을 쓰므로 단위 테스트 대신 E2E에서 검증한다.
9. **Node 22.14에서 jsdom `^29.1.1` 고정** — 현재 실행 환경 호환성 때문에 devDependency 버전을 고정했다.

## 9. 한계와 다음 단계

- 리코더 SDK는 아직 앱 번들에 직접 import하는 형태다. 실제 서비스 도입 시에는 별도 패키지(`@replaylens/recorder`)로 빌드하고 세션을 전송할 `POST /api/sessions`(저장소 포함)가 추가로 필요하다.
- 탐지 임계값(2초, 1.5초, 0.8초, 2.5초)은 사전 녹화 세션과 샌드박스를 기준으로 정했다. 실제 트래픽이 쌓이면 오탐/미탐을 보고 세션 유형별로 조정하는 것이 좋다.
- Gemini 무료 티어 한도(429)에 걸리면 폴백 진단으로 자동 전환된다. 여러 건을 연속 진단하는 운영 도구로 확장할 때는 서버 측 결과 캐시·요청 큐가 필요하다.
- 상태 불일치 탐지는 “상태 키 값 분류”라는 휴리스틱에 의존한다. 앱이 화면 상태를 표준화된 키(예: `status: 'PENDING' | 'PAID' | 'FAILED'`)로 넘기면 탐지 정확도가 더 올라간다.
