# CLAUDE.md — Claude Code 진입 안내

이 저장소의 공통 규칙·아키텍처 불변식·명령어·커밋 규칙은 [AGENTS.md](AGENTS.md)에 있다. Claude Code는 아래 import로 그 문서를 함께 읽는다.

@AGENTS.md

이 파일은 Claude Code에서 바로 쓰는 **빠른 작업 체크리스트**와, 아직 구현하지 않고 **보류 중인 향후 과제**를 덧붙인다.

## 1. 시작 전 30초 체크

1. 코드를 건드리기 전에 [AGENTS.md](AGENTS.md) §4(불변식)와 필요하면 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)의 해당 절을 읽는다.
2. 빌드 산출물(`dist/`, `packages/replay-lens-sdk/dist/`)·`node_modules/`는 커밋하지 않는다.
3. 변경 후 `npm run typecheck`, `npm test`, `npm run build`를 돌린다. UI·흐름을 바꿨으면 `npm run build && npm run preview` 후 `python3 scripts/verify_playwright.py`(71개 체크)도 통과시킨다.
4. 커밋 작성자는 `Ycow <skypnal12@gmail.com>`, AI 트레일러·AI 언급 금지, 커밋 메시지는 영문 한 줄.
5. `.github/workflows/`는 만들지 않는다(권한 없음). CI 예시는 `docs/ci-workflow.example.yml`에만 둔다.
6. 실제 키·실제 고객 정보를 코드·픽스처·스크린샷에 넣지 않는다(모든 세션 데이터는 허구).

## 2. 작업별 빠른 경로

| 작업 | 주로 고칠 파일 | 함께 확인할 것 |
| --- | --- | --- |
| 탐지 규칙 추가·임계값 조정 | `src/lib/detector.ts`, `src/lib/types.ts`, `src/lib/format.ts`, `src/components/LibraryView.tsx` | `fallback-diagnosis.ts`/`fallback-workflow.ts` 문구, `src/lib/__tests__/detector.test.ts`(사전 세션 5종 개수 고정), CONTRIBUTING §3 |
| SDK 동작·옵션 변경 | `packages/replay-lens-sdk/src/{recorder,auto-report,masking,session-export,state-diff}.ts` | 런타임 의존성 0개, `types.ts`↔`src/lib/types.ts` 일치, SDK 테스트 6개 파일, 필요 시 `src/lib/sdk-snippet.ts`·SDK/루트 README |
| AI 진단·프롬프트 변경 | `src/server/diagnose-handler.ts`, `src/lib/fallback-diagnosis.ts`, `src/lib/fallback-workflow.ts`, `src/lib/scenario-playbooks.ts`, `src/lib/playbook-snippets.ts`, `src/lib/unified-diff.ts`, `src/components/DiagnosisPanel.tsx` | 프롬프트 예산(`MAX_PROMPT_CHARS=50_000`)·`MAX_OUTPUT_TOKENS=8192`·`thinkingBudget: 0`, `finishReason === 'MAX_TOKENS'` 처리, `fixPatch.diff` 서버 재계산, grounding, 모의 Gemini 핸들러 테스트 |
| API 엔드포인트 추가·수정 | `functions/api/*.ts`, `vite.config.ts` 미들웨어, `src/server/*.ts` | 두 진입점 함께 수정, 2MB 제한/413, `no-store`, `src/server/__tests__/`, README·ARCHITECTURE |
| 세션 수신 `POST /api/sessions` | `src/server/sessions-handler.ts`, `functions/api/sessions.ts`, `src/lib/sessions-client.ts` | **인메모리 최근 10건 데모**임을 유지·문서화(영구 저장 아님) |
| UI 변경 | `src/components/*`, `src/App.tsx`, `src/index.css` | React key 중복 금지, 무채색+1px `border-line` 톤, `ui-fixes.test.tsx`·`App.test.tsx`, E2E, 스크린샷 의도적 변경만 커밋 |
| 로그 임포트·마스킹 | `src/lib/log-import.ts`, `packages/replay-lens-sdk/src/masking.ts` | 이벤트 ID 유일성, 민감값 마스킹 테스트(`masking.test.ts`, `log-import.test.ts`), `sessions.test.ts` |
| 문서·카운트 갱신 | `README.md`, `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`, `packages/replay-lens-sdk/README.md` | 현재 172 tests / 71 E2E checks / 18 test files, 배지·본문·ARCHITECTURE §8-8 |

## 3. 자주 쓰는 명령

```bash
npm run dev          # http://127.0.0.1:5173 (Vite + /api/* 미들웨어)
npm run typecheck    # tsc --noEmit
npm test             # Vitest 172 tests (18 files)
npm run build        # typecheck → build:sdk → vite build
npm run preview      # http://127.0.0.1:4173 (정적 + /api/*)
npm test -- src/lib/__tests__/detector.test.ts   # 단일 파일 테스트
```

- `.env`: `.env.example`을 복사해 `GEMINI_API_KEY`(선택)·`GEMINI_MODEL`(기본 `gemini-2.5-flash`)을 넣는다. 키가 없어도 전 기능이 결정론적 폴백으로 동작해야 한다.
- E2E: `npm run build && npm run preview`를 띄운 뒤 `python3 scripts/verify_playwright.py` (Playwright + Chromium 필요, 환경에 따라 브라우저 라이브러리 경로 지정). UI를 바꾸지 않았다면 재촬영된 `docs/screenshots/` 변경은 `git checkout -- docs/screenshots`로 되돌린다.

## 4. 미구현·보류된 향후 과제 (트레이드오프 검토 후 보류)

2026-12-20 오너가 "지금 코드 상태로 두고"라고 결정해 **의도적으로 보류**한 단순화 제안이다. 요청 없이 선제적으로 구현하지 말고, 관련 작업을 하게 되면 트레이드오프를 함께 제시한다.

### 4.1 1줄 연동 래퍼 — `initReplayLens({ appName, endpoint })`

- 아이디어: `createSessionRecorder` + `autoReport` 옵션 조립 없이 `initReplayLens({ appName: 'my-app', endpoint: '/api/sessions' })` 한 줄로 녹화 시작.
- 보류 이유(트레이드오프): 한 줄 래퍼만 붙이면 클릭·라우트·네트워크·에러는 잡히지만 **Redux/Zustand 같은 앱 내부 상태 Diff는 빠진다**(`captureState()`를 따로 연결해야 함). 고급 `createSessionRecorder` API는 그대로 남겨야 한다.
- 현재 상태: 미구현. 공개 API는 `createSessionRecorder`/`createRecorder`(별칭)만 있다(`packages/replay-lens-sdk/src/index.ts`).

### 4.2 `<script>` 한 줄 IIFE 번들 — `replay-lens.iife.js`

- 아이디어: `<script src=".../replay-lens.iife.js" data-app="내앱" data-endpoint="/api/sessions"></script>` 태그만 붙이면 자동 초기화(속성으로 `appName`·`endpoint` 지정, `endpoint`가 없으면 JSON 다운로드 방식).
- 보류 이유: IIFE는 트리쉐이킹이 안 돼 스크립트 전체가 로드되고, 사내 CSP가 엄격하면 외부 스크립트 허용 설정이 필요하다. 번들 크기·CSP 부담 때문에 `createRecorder` 고급 API 유지와 함께 별도 검토가 필요하다.
- 현재 상태: 미구현. SDK 빌드는 ESM(`dist/index.js`) + `.d.ts`만 만든다(`npm run build:sdk`).

### 4.3 원클릭 파일 영구 저장 — `docker compose up` + `data/sessions/`

- 아이디어: `docker compose up` 한 줄로 뷰어와 `/api/sessions` 수집 서버를 함께 띄우고, 들어온 세션을 `data/sessions/`에 파일로 영구 저장(서버를 껐다 켜도 유지). 별칭으로 `npm start`도 두는 구상.
- 보류 이유: 파일 시스템 저장은 Node/Docker 서버 전용이라 **Cloudflare Pages 같은 서버리스에서는 못 쓴다**(Pages는 현재 인메모리이거나 R2/D1 연결이 필요). 서버 1대·사내 어드민·소규모 팀엔 가장 편하지만, 다중 서버·대규모 트래픽에서는 결국 DB/스토리지가 필요하다. 또한 기본 인증이 없어 외부에 열 때는 사내망/VPN·Cloudflare Access 같은 앞단 인증이 필요하다.
- 현재 상태: 미구현. `POST/GET /api/sessions`는 최근 10건 인메모리(`src/server/sessions-handler.ts`), Dockerfile은 `vite preview`로 정적 산출물+`/api/*`만 서빙하며 세션을 디스크에 저장하지 않는다.

### 4.4 그 밖에 범위 밖으로 둔 것

- `/api/sessions`의 프로덕션 영구 저장(R2·D1·KV 연동)과 인증·멀티테넌시, 이력 관리·공유 링크
- 수정 패치 자동 적용·PR 생성·GitHub App 쓰기 권한 (현재는 `issues/new?...` 새 창 링크만 연다)
- `.github/workflows/ci.yml` 배치 (GitHub App workflows 권한 없음 — `docs/ci-workflow.example.yml`만 둠)
- Cloudflare Pages 라이브 배포 URL (저장소·문서에 라이브 데모 URL 없음)

## 5. 참고 문서

- [AGENTS.md](AGENTS.md) — 구조, 명령어, 불변식, 스타일, 커밋 규칙, 함정
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 설계 의도, 데이터 모델, 탐지 규칙, 프롬프트·폴백 체인, 트레이드오프
- [CONTRIBUTING.md](CONTRIBUTING.md) — 로컬 실행, 새 탐지 규칙 추가 절차, PR 체크리스트
- [README.md](README.md) — 기능 소개, 1분 Quickstart, Self-hosting, 디렉터리 구조
- [packages/replay-lens-sdk/README.md](packages/replay-lens-sdk/README.md) — SDK 공개 API·옵션·프라이버시
