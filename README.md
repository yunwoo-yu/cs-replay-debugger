# ReplayLens — AI 장애·CS 리플레이 진단기

> “결제 버튼 눌렀는데 안 돼요” — 그 순간의 **화면 · 네트워크 · 상태 Diff** 를 타임라인으로 되감고, 규칙 엔진 + AI로 **CS·운영팀용 3줄 요약**과 **개발자용 재현 스텝·권장 액션**을 뽑아 주는 브라우저 세션 리플레이 진단기

웹앱에 가벼운 **브라우저 리코더 SDK**를 붙여 클릭·입력(민감정보 자동 마스킹)·API 요청/응답·콘솔 오류·화면 상태 Diff를 기록하고, **결정론적 규칙 엔진**이 401/5xx·중복 요청·지연·상태 불일치·Unhandled Error를 먼저 확정한 뒤, **Gemini 2.5 Flash(무료 티어) 구조화 출력**이 비개발자 말로 원인을 풀어 줍니다. API 키가 없어도 규칙 엔진 기반 **결정론적 폴백 진단**으로 모든 기능이 오류 없이 동작합니다.

- **로그인 없이 바로 체험**: 사전 녹화된 실무 장애 세션 5종 + 앱 안의 **라이브 샌드박스**(‘직접 장애 내보기’) 3종
- **가짜 데모 금지**: 라이브 샌드박스에서 직접 클릭·입력하면 실제 SDK가 그 순간의 `fetch`·클릭·입력·상태 Diff·콘솔 오류를 실시간 녹화 → 즉시 리플레이·AI 진단으로 전환
- **운영 비용 0원**: Cloudflare Pages(정적 + Pages Functions) + Gemini Flash 무료 티어. 서버 DB·로그 저장소 없음(세션은 브라우저 메모리에서만 처리)

---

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

| 모바일 라이브러리 | 모바일 리플레이(스택 레이아웃) |
| --- | --- |
| ![모바일 라이브러리](docs/screenshots/07-mobile-library.png) | ![모바일 리플레이](docs/screenshots/08-mobile-replay.png) |

> 모든 업체명·계정·주문번호는 허구이며, 비밀번호·토큰·전화번호 등 민감값은 리코더 단계에서 `[REDACTED]`로 마스킹되어 저장됩니다.

---

## 핵심 기능

1. **실제 브라우저 리코더 SDK (`src/sdk/recorder.ts`)**
   - `window.fetch` / `XMLHttpRequest` 인터셉트 — 메서드·URL·상태코드·소요시간·요청/응답 본문(JSON 키 단위 마스킹, 2KB 컷)
   - `console.error/warn`, `window`의 `error`(uncaught)·`unhandledrejection` 수집
   - 클릭(캡처 단계, `data-track`/`aria-label`/텍스트 라벨)·입력(`type=password`·`data-sensitive`·이름 패턴이면 값 `[REDACTED]`)·SPA 라우트(`history.pushState`/`popstate`)
   - 화면 상태 스냅샷 Diff(`captureState` — 화면·경로·필드·토스트/배너 플래그)
   - `stop()` 시 원래 `fetch`·XHR·console·리스너를 **모두 복원**하고 순수 JSON `Session`을 반환. 모든 훅은 try/catch로 감싸 앱 동작을 깨지 않음
   - 선택적 `transport` 주입 — 라이브 샌드박스에서는 진짜 `fetch()` 호출이 가상 네트워크(지연·상태코드·본문)로 흐르므로, SDK의 수집 경로가 가짜 로그 없이 실제로 동작
2. **라이브 샌드박스 — ‘직접 장애 내보기’ (`src/sandbox/`)**
   - ① 고향사랑기부: 외부 결제창 복귀 후 401 토큰 만료 → 완료 미반영 → 연타로 중복 납부·500·Unhandled Rejection
   - ② 웰로·웰로비즈 멀티탭 어드민: 다른 탭 로그인으로 쿠키 덮어쓰기 → 승인 401인데 화면엔 “승인 완료” → `/api/me` 401 2연타·Unhandled Rejection
   - ③ 미리주문 마켓: 사전 주문서 만료(410) → 자동 재발급 → 재고 부족(409, 2.4초 지연) → 화면엔 “결제 완료”·Uncaught TypeError, 연타 시 중복 요청·504
   - 버튼을 직접 눌러도 되고, **“자동으로 이 장애를 재현하기”** 로 같은 DOM 클릭·입력을 자동 재생할 수도 있음
3. **사전 녹화된 실무 장애 세션 5종 (`src/data/sessions.ts`)**
   - 고향사랑기부 / 멀티탭 어드민 / 장바구니 사전 주문서 / 정기 구독 갱신(5xx 재시도 폭주) / 휴대폰 본인인증(콜백 누락·폴링·504)
   - 각 세션은 14~32개 이벤트(클릭·입력·라우트·네트워크·콘솔·오류·상태 Diff)와 실제 제보 문장으로 구성
4. **외부 JSON 로그 업로드 (드래그&드롭 / 파일 선택 / 예시 열기)**
   - ReplayLens 세션 내보내기 파일 그대로 복원(round-trip)
   - 일반 서비스 로그 배열 `[{ timestamp, level, message }]` / 접근 로그 `{ method, url, status, durationMs }` 도 세션으로 변환해 같은 규칙 엔진·AI 진단을 적용
   - `public/samples/generic-service-log.json` 예시를 라이브러리의 **“외부 로그 예시 열기”** 로 바로 체험
5. **결정론적 패턴 탐지기 7종 (`src/lib/detector.ts`)**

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
6. **AI 진단 (`src/server/diagnose-handler.ts`)**
   - Gemini 2.5 Flash 무료 티어 + 구조화 출력(`responseSchema`) — 키는 `/api/*` 서버(Pages Function / Vite dev 미들웨어)에서만 쓰고 브라우저로 내려보내지 않음
   - 출력은 Zod로 검증: ① **CS·운영팀용 정확히 3줄 쉬운 요약** ② **개발자용 재현 스텝·추정 원인(가능성·근거)** ③ **P0/P1/P2 권장 대응(대상: 개발/CS/기획·모니터링)** ④ 타임라인 하이라이트
   - 모델이 없는 `eventId`를 지어내면 세션에 존재하는 이벤트만 남기도록 **grounding** 후처리
   - 키 미설정·429·타임아웃·JSON/스키마 불일치(예: 요약이 2줄) 시 **결정론적 폴백 진단**으로 자동 전환(+사유 문구 표시)
7. **고밀도 DevTools 스타일 리플레이 UI**
   - 타임라인 스크러버(재생/일시정지·1x/2x/4x·처음으로·이전/다음 장애 마커·Space/←/→ 단축키)
   - 당시 화면 상태 프리뷰(브라우저 크롬 + 필드 하이라이트 + 토스트/배너) · 상태 Diff(이전→이후) · 이벤트 타임라인(선택 시 요청/응답 본문·스택·스냅샷 상세) · 네트워크 워터폴(상태별 색·플레이헤드)
   - 겹치는 마커는 레인으로 내려 클릭 가능, 실시간으로 연동
8. **리포트 내보내기**: 진단 리포트 Markdown / JSON, 세션 JSON(다시 업로드해 열 수 있음)

---

## 사전 녹화 세션 5종

| 세션 ID | 앱 | 제보 시나리오 | 탐지 결과 |
| --- | --- | --- | --- |
| `sess-donation-return-401` | 고향사랑e음 | 외부 납부 복귀 후 ‘완료 확인 중’ 고착, 재시도로 20만 원 결제 | 401×2 · 지연 2.8s/2.6s · 상태 불일치 · 중복 요청(570ms) · 409 |
| `sess-admin-multitab-401` | 웰로비즈 · 웰로 어드민 | 다른 탭 로그인 후 승인했는데 화면엔 “승인 완료”인데 실제로 안 됨 | 401×3 · `/api/me` 중복(250ms) · 상태 불일치 · Unhandled Rejection |
| `sess-cart-quote-expired-stockout` | 미리주문 마켓 | 결제했는데 “결제 완료”인데 주문 내역에 없음 | 410 · 409 · 504 · 지연 2.6s/2.9s · 중복 요청(820ms) · 상태 불일치 · Uncaught TypeError |
| `sess-subscription-renew-5xx-retry` | 구독 결제(빌링) | 구독 갱신이 세 번 시도됐다는데 성공 후에도 “결제 실패” 표시 | 500×2 · 503(2.1s) · 중복 요청 ×3(800ms 간격) · 상태 불일치 |
| `sess-identity-verify-timeout` | 회원가입 · 본인인증 | 인증 마쳤는데 ‘인증 확인 중’ 고착, 다시 하기 3번 | 504(3.3s) · 재요청 중복 ×3 · Unhandled Rejection |

---

## 빠른 시작

```bash
npm install
npm run dev        # http://127.0.0.1:5173 — 라이브러리 5종이 바로 열림
npm test           # Vitest 72개 (SDK 마스킹·탐지 7규칙·폴백 진단·Gemini 핸들러·로그 임포트·화면 흐름)
npm run typecheck  # tsc --noEmit
npm run build      # tsc --noEmit && vite build → dist/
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

36개 체크: 라이브러리 → 세션 열기·마커 점프 → 라이브 샌드박스 3종(자동 재현 → 녹화 → 리플레이 → 규칙 엔진 마커) → 리포트 다운로드 → 외부 로그 업로드 → 모바일 레이아웃 → **콘솔 에러 0건 · pageerror 0건**을 확인하고 `docs/screenshots/`를 다시 촬영합니다.

---

## 무료 배포 — Cloudflare Pages

1. 이 저장소를 GitHub에 푸시한 뒤 Cloudflare Pages에서 연결 (Framework preset: `None`, Build command: `npm run build`, Build output directory: `dist`)
2. 환경변수 `NODE_VERSION=22` 추가. Pages가 `functions/` 폴더를 자동 인식해 `/api/diagnose`(POST) · `/api/status`(GET)를 Pages Functions로 배포
3. (선택) Settings → Environment variables 에 `GEMINI_API_KEY`를 Secret으로 등록 — 없어도 결정론적 폴백으로 전체 기능 동작

`vite preview`도 같은 미들웨어를 재사용하도록 `vite.config.ts`에 연결되어 있어 로컬에서 빌드 산출물과 `/api/*`를 함께 확인할 수 있습니다.

---

## 다른 앱에 리코더 SDK 붙이기

```ts
import { createRecorder } from './src/sdk/recorder';

const recorder = createRecorder({ appName: '고향사랑e음', title: '기부 결제 세션' });
recorder.start();

// 화면 상태가 바뀔 때마다 스냅샷을 넘기면 Diff를 계산해 기록한다
recorder.captureState({
  screen: '납부 결과 확인',
  path: '/donate/complete',
  fields: { '주문번호': 'DN-20261218-7781', '진행 상태': '완료 확인 중...' },
  flags: ['toast: 인증이 만료되었습니다'],
});

// 장애가 재현되면
const session = recorder.stop();   // fetch·XHR·console·리스너 원상 복구 + Session 반환
await fetch('/api/diagnose', { method: 'POST', body: JSON.stringify({ session }) });
```

---

## 디렉터리 구조

```
functions/api/            Cloudflare Pages Functions (/api/diagnose, /api/status)
public/samples/           외부 로그 예시 JSON
scripts/verify_playwright.py  E2E 검증 + 스크린샷 촬영
src/
  sdk/
    recorder.ts           브라우저 리코더 SDK (fetch/XHR/console/click/input/route/state)
    masking.ts            민감 키·입력·쿼리스트링·본문 마스킹
  lib/
    types.ts              Zod 스키마 단일 소스 (Session/Event/Finding/Diagnosis)
    detector.ts           결정론적 패턴 탐지기 7규칙
    fallback-diagnosis.ts 키 없이도 동작하는 결정론적 진단 조합기
    diagnosis-format.ts   Markdown/JSON 리포트 빌더
    log-import.ts         세션 JSON·일반 로그 배열 임포트
    diagnose-client.ts    /api/diagnose 호출 + 브라우저 폴백
    state-diff.ts · format.ts · download.ts
  server/
    diagnose-handler.ts   Gemini 구조화 출력 + Zod 검증 + grounding + 폴백 체인
  data/sessions.ts        사전 녹화 세션 5종
  sandbox/                라이브 샌드박스: 가상 네트워크(transport)·미니 앱 3종·자동 재현 스크립트
  components/             헤더·라이브러리·리플레이(화면 프리뷰/Diff/스크러버/이벤트/워터폴/진단)·샌드박스
  state/use-replay-clock.ts  rAF 기반 리플레이 시계(배속·시크)
docs/ARCHITECTURE.md      설계 의도·데이터 모델·탐지 휴리스틱·트레이드오프
```

설계 의도와 트레이드오프는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)에 정리했습니다.
