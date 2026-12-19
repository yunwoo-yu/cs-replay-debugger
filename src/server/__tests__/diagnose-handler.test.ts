import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_RESPONSE_SCHEMA,
  MAX_DIAGNOSE_FINDINGS,
  MAX_OUTPUT_TOKENS,
  MAX_PROMPT_CHARS,
  buildDiagnosisUserPrompt,
  buildGeminiRequestBody,
  extractGeminiFinishReason,
  extractGeminiText,
  getDiagnoseStatus,
  handleDiagnose,
  parseDiagnosisCandidate,
} from '../diagnose-handler.ts';
import { buildFallbackDiagnosis } from '../../lib/fallback-diagnosis.ts';
import { detectFindings } from '../../lib/detector.ts';
import { requestDiagnosis } from '../../lib/diagnose-client.ts';
import { diagnosisCoreSchema } from '../../lib/types.ts';
import { prerecordedSessions } from '../../data/sessions.ts';
import type { DiagnosisCore, DiagnoseSuccessResponse, Session } from '../../lib/types.ts';

const checkout = prerecordedSessions[0] as Session;

function validGeminiDiagnosis(overrides: Partial<DiagnosisCore> = {}): DiagnosisCore {
  return {
    headline: '로그인(토큰) 만료로 확인 요청이 거절됐고 화면이 멈춘 사이 재시도가 중복 접수됐습니다',
    severity: 'critical',
    csSummary: [
      '고객이 "결제 완료"를 누른 뒤 돌아왔지만 화면에 "완료 확인 중"이 계속 표시됐습니다.',
      '외부 결제창에 있는 동안 로그인이 만료(401)됐고, 서버에는 이미 완료로 저장돼 있었는데 화면이 반영하지 못했습니다.',
      '다시 누르는 사이 같은 결제가 두 번 접수될 수 있어 중복 결제 여부를 확인하고 취소·환불을 안내해야 합니다.',
    ],
    rootCause: {
      title: '토큰 만료 상태에서 확인 요청이 실행됨',
      confidence: 0.86,
      explanation: '복귀 직후 POST confirm이 401을 받았고, 이후 재조회는 PAID를 받았지만 화면은 갱신되지 않았습니다.',
      primaryEventId: 'ev-14',
    },
    developer: {
      reproductionSteps: [
        '[0:04.2] "결제하기" 클릭',
        '[0:13.2] POST /api/orders/:id/confirm → 401 (120ms)',
        '[0:21.0] "결제하기" 재클릭 후 POST /api/orders 2회 전송',
      ],
      suspectedCauses: [
        {
          title: '재시도 성공 경로에서 화면 상태 갱신 누락',
          likelihood: 'high',
          evidence: 'ev-18 GET status 200 PAID 이후에도 화면은 완료 확인 중',
          relatedEventIds: ['ev-14', 'ev-18'],
        },
      ],
    },
    recommendedActions: [
      { priority: 'P0', audience: 'dev', action: '복귀 시 토큰 갱신 완료 후 확인 API 호출', rationale: '401 확인 요청' },
      { priority: 'P0', audience: 'cs', action: '중복 결제 2건 확인 후 1건 취소 안내', rationale: '재시도 중복' },
    ],
    timelineHighlights: [{ eventId: 'ev-14', t: 13150, label: '401 확인 요청', why: '토큰 만료' }],
    fixPatch: {
      title: '토큰 갱신 후 재조회 결과를 화면에 반영',
      filePath: 'src/sandbox/SandboxRuntime.tsx',
      reason: '401 확인 요청 뒤 토큰 갱신·재조회로 받은 PAID 응답을 화면 상태에 반영합니다.',
      before: 'const data = await retry.json();\nsetLastSync(data);',
      after: 'const data = await retry.json();\nsetStatusText("결제 완료");\nsetMemo("반영됨");\nsetLastSync(data);',
      diff: '--- a/src/sandbox/SandboxRuntime.tsx\n+++ b/src/sandbox/SandboxRuntime.tsx\n@@ -1,2 +1,4 @@\n const data = await retry.json();\n-setLastSync(data);\n+setStatusText("결제 완료");\n+setMemo("반영됨");\n+setLastSync(data);',
      relatedEventIds: ['ev-14', 'ev-18'],
    },
    regressionTest: {
      framework: 'vitest',
      title: '토큰 만료 복귀 회귀 테스트',
      filePath: 'src/sandbox/__tests__/checkout-return.test.tsx',
      summary: '401 후 토큰 갱신 1회와 PAID 상태 반영을 검증합니다.',
      code: "import { describe, it, expect } from 'vitest';\ndescribe('회귀', () => { it('통과', () => { expect(1).toBe(1); }); });",
      relatedEventIds: ['ev-14'],
    },
    issueDraft: {
      title: '[결제·PG] 토큰 만료 후 완료 미반영',
      body: '## 요약\n401 만료 후 완료 확인이 반영되지 않았습니다.',
      labels: ['bug', 'auth'],
    },
    csReply: {
      subject: 'Checkout Payment Gateway 문의 확인 결과 안내',
      body: '안녕하세요, 고객님. 확인된 내용을 안내드립니다.',
    },
    ...overrides,
  };
}

function geminiOk(diagnosis: DiagnosisCore) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(diagnosis) }] } }] }),
  } as unknown as Response;
}

describe('Gemini 진단 핸들러 — 키 없음/폴백', () => {
  it('API 키가 없으면 결정론적 폴백 진단을 돌려준다', async () => {
    const result = await handleDiagnose({ session: checkout }, { apiKey: null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const success = result as DiagnoseSuccessResponse;
    expect(success.source).toBe('fallback');
    expect(success.model).toBeNull();
    expect(success.fallbackReason).toBe('no_api_key');
    expect(success.warning).toContain('결정론적 진단');
    expect(success.findings).toEqual(detectFindings(checkout));
    expect(success.findings).toHaveLength(7);
    expect(success.diagnosis).toEqual(buildFallbackDiagnosis(checkout, detectFindings(checkout)));
    expect(diagnosisCoreSchema.safeParse(success.diagnosis).success).toBe(true);
  });

  it('요청 자체가 잘못되면 ok:false 와 오류 코드를 돌려준다', async () => {
    const bad = await handleDiagnose({ nothing: true });
    expect(bad).toMatchObject({ ok: false, error: 'invalid_request' });

    const empty = await handleDiagnose({ session: { ...checkout, events: [] } });
    expect(empty).toMatchObject({ ok: false, error: 'empty_session' });
  });

  it('상태 조회는 키 설정 여부만 노출한다', () => {
    expect(getDiagnoseStatus({ apiKey: null })).toEqual({
      ok: true,
      geminiConfigured: false,
      model: null,
      defaultModel: DEFAULT_GEMINI_MODEL,
    });
    const configured = getDiagnoseStatus({ apiKey: ' secret ', model: '' });
    expect(configured.geminiConfigured).toBe(true);
    expect(configured.model).toBe('gemini-2.5-flash');
    expect(JSON.stringify(configured)).not.toContain('secret');
  });
});

describe('Gemini 진단 핸들러 — 구조화 출력', () => {
  it('모델이 유효한 JSON을 주면 source:gemini 로 반환하고, 없는 이벤트 ID는 세션 기준으로 보정한다', async () => {
    const diagnosis = validGeminiDiagnosis({
      rootCause: { ...validGeminiDiagnosis().rootCause, primaryEventId: 'ev-999' },
      timelineHighlights: [
        { eventId: 'ev-14', t: 1, label: '401', why: '토큰 만료' },
        { eventId: 'ev-999', t: 999999, label: '없는 이벤트', why: '환각' },
      ],
    });
    const fetchImpl = vi.fn(async () => geminiOk(diagnosis));

    const result = await handleDiagnose({ session: checkout }, { apiKey: 'test-key', fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe('gemini');
    expect(result.model).toBe('gemini-2.5-flash');
    expect(result.diagnosis.headline).toBe(diagnosis.headline);
    expect(result.diagnosis.csSummary).toHaveLength(3);
    // 환각 이벤트 ID 제거 + primaryEventId 를 실제 이벤트로 보정
    expect(result.diagnosis.timelineHighlights.map((h) => h.eventId)).toEqual(['ev-14']);
    expect(result.diagnosis.timelineHighlights[0]?.t).toBe(13100);
    expect(result.diagnosis.rootCause.primaryEventId).not.toBe('ev-999');
    expect(checkout.events.some((event) => event.id === result.diagnosis.rootCause.primaryEventId)).toBe(true);

    // 요청 확인: URL·헤더·구조화 출력 설정
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('gemini-2.5-flash:generateContent');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toEqual(GEMINI_RESPONSE_SCHEMA);
    expect(body.contents[0].parts[0].text).toContain(checkout.title);
    expect(body.contents[0].parts[0].text).toContain('규칙 엔진 탐지 신호');
  });

  it('csSummary 가 4줄이면 앞 3줄만 잘라 사용한다', async () => {
    const diagnosis = validGeminiDiagnosis();
    diagnosis.csSummary = [...diagnosis.csSummary, '네 번째 줄'];
    expect(parseDiagnosisCandidate(diagnosis)?.csSummary).toHaveLength(3);
    const result = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: (async () => geminiOk(diagnosis)) as unknown as typeof fetch },
    );
    expect(result.ok && result.source).toBe('gemini');
  });

  it('csSummary 가 2줄뿐이면 스키마 불일치로 보고 결정론적 폴백으로 전환한다', async () => {
    const diagnosis = validGeminiDiagnosis();
    diagnosis.csSummary = diagnosis.csSummary.slice(0, 2);
    const result = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: (async () => geminiOk(diagnosis)) as unknown as typeof fetch },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe('fallback');
    expect(result.fallbackReason).toBe('gemini_schema_mismatch');
    expect(result.warning).toContain('스키마');
    expect(result.diagnosis).toEqual(buildFallbackDiagnosis(checkout, detectFindings(checkout)));
  });

  it('JSON 이 아닌 텍스트·빈 응답·HTTP 오류·네트워크 예외를 모두 폴백으로 처리한다', async () => {
    const makeFetch = (response: Partial<Response> & { json?: () => Promise<unknown> }) =>
      (async () => response as Response) as unknown as typeof fetch;

    const invalidJson = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: makeFetch({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '진단 결과입니다' }] } }] }) }) },
    );
    expect(invalidJson.ok && invalidJson.fallbackReason).toBe('gemini_invalid_json');

    const empty = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: makeFetch({ ok: true, status: 200, json: async () => ({ candidates: [] }) }) },
    );
    expect(empty.ok && empty.fallbackReason).toBe('gemini_empty_response');

    const rateLimited = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: makeFetch({ ok: false, status: 429 }) },
    );
    expect(rateLimited.ok).toBe(true);
    if (rateLimited.ok) {
      expect(rateLimited.fallbackReason).toBe('gemini_http_429');
      expect(rateLimited.warning).toContain('429');
    }

    const unauthorized = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: makeFetch({ ok: false, status: 403 }) },
    );
    expect(unauthorized.ok && unauthorized.fallbackReason).toBe('gemini_http_403');

    const networkError = await handleDiagnose(
      { session: checkout },
      {
        apiKey: 'k',
        fetchImpl: (async () => {
          throw new TypeError('fetch failed');
        }) as unknown as typeof fetch,
      },
    );
    expect(networkError.ok && networkError.fallbackReason).toBe('gemini_network_error');

    const timeout = await handleDiagnose(
      { session: checkout },
      {
        apiKey: 'k',
        fetchImpl: (async () => {
          const error = new Error('timeout');
          error.name = 'TimeoutError';
          throw error;
        }) as unknown as typeof fetch,
      },
    );
    expect(timeout.ok && timeout.fallbackReason).toBe('gemini_timeout');
  });

  it('모델은 코드펜스가 섞여 있어도 JSON을 복구하고, thought 파트는 무시한다', () => {
    const text = extractGeminiText({
      candidates: [
        {
          content: {
            parts: [
              { text: '생각 중...', thought: true },
              { text: '```json\n{"headline":"x"}\n```' },
            ],
          },
        },
      ],
    });
    expect(text).toContain('"headline"');
    expect(parseDiagnosisCandidate(JSON.parse('{"headline":"x"}'))).toBeNull();
  });

  it('프롬프트와 요청 본문은 세션·탐지 신호를 압축해 담는다', () => {
    const findings = detectFindings(checkout);
    const prompt = buildDiagnosisUserPrompt(checkout, findings);
    expect(prompt).toContain('규칙 엔진 탐지 신호 7건');
    expect(prompt).toContain('ev-14');
    expect(prompt).toContain('\n- ev-');
    expect(prompt.length).toBeLessThan(30_000);
    const body = buildGeminiRequestBody(checkout, findings);
    expect(body.systemInstruction.parts[0]?.text).toContain('csSummary는 정확히 3개의 문자열');
    expect(body.generationConfig.temperature).toBe(0.2);
  });
});

describe('실무 산출물 생성 — 코드 컨텍스트·grounding·폴백', () => {
  it('프롬프트에 시나리오의 실제 핸들러 코드 컨텍스트가 포함된다', () => {
    const findings = detectFindings(checkout);
    const prompt = buildDiagnosisUserPrompt(checkout, findings);
    expect(prompt).toContain('[관련 클라이언트/핸들러 코드 컨텍스트');
    expect(prompt).toContain('src/sandbox/SandboxRuntime.tsx');
    expect(prompt).toContain('handleReturn');
    expect(prompt).toContain('const handleReturn = async () => {');

    // 시나리오가 없는 외부 로그 임포트에는 코드 컨텍스트를 붙이지 않는다
    const genericSession: Session = {
      ...checkout,
      id: 'imported-log',
      title: '외부 로그 — log.json',
      appName: '외부 서비스 로그',
      scenario: '업로드한 외부 로그',
      tags: ['imported'],
      env: { url: '/', source: 'imported' },
      events: checkout.events.map((event) =>
        event.type === 'network' ? { ...event, url: new URL(event.url).pathname } : event,
      ),
    };
    const genericPrompt = buildDiagnosisUserPrompt(genericSession, findings);
    expect(genericPrompt).toContain('제공된 코드 컨텍스트 없음');
    expect(genericPrompt).not.toContain('const handleReturn = async () => {');
  });

  it('시스템 프롬프트와 응답 스키마에 실무 산출물 항목이 들어 있다', () => {
    const body = buildGeminiRequestBody(checkout, detectFindings(checkout));
    const prompt = body.systemInstruction.parts[0]?.text ?? '';
    for (const token of ['fixPatch', 'regressionTest', 'issueDraft', 'csReply', 'before', 'after']) {
      expect(prompt).toContain(token);
    }
    const schemaProps = GEMINI_RESPONSE_SCHEMA.properties as Record<string, unknown>;
    expect(Object.keys(schemaProps)).toEqual(expect.arrayContaining(['fixPatch', 'regressionTest', 'issueDraft', 'csReply']));
  });

  it('fixPatch.diff 는 모델 응답이 아니라 before/after 에서 서버가 계산한다', async () => {
    const diagnosis = validGeminiDiagnosis();
    diagnosis.fixPatch.diff = '모델이 지어낸 diff';
    const result = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: (async () => geminiOk(diagnosis)) as unknown as typeof fetch },
    );
    expect(result.ok && result.source).toBe('gemini');
    if (!result.ok) return;
    expect(result.diagnosis.fixPatch.diff).toContain('--- a/src/sandbox/SandboxRuntime.tsx');
    expect(result.diagnosis.fixPatch.diff).toContain('+setStatusText("결제 완료");');
    expect(result.diagnosis.fixPatch.diff).not.toBe('모델이 지어낸 diff');
  });

  it('fixPatch·regressionTest 의 relatedEventIds 에서 세션에 없는 eventId 를 제거한다', async () => {
    const base = validGeminiDiagnosis();
    const diagnosis = validGeminiDiagnosis({
      fixPatch: { ...base.fixPatch, relatedEventIds: ['ev-14', 'ev-999', 'nope', 'ev-18'] },
      regressionTest: { ...base.regressionTest, relatedEventIds: ['ev-14', 'ev-404'] },
    });
    const result = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: (async () => geminiOk(diagnosis)) as unknown as typeof fetch },
    );
    expect(result.ok && result.source).toBe('gemini');
    if (!result.ok) return;
    expect(result.diagnosis.fixPatch.relatedEventIds).toEqual(['ev-14', 'ev-18']);
    expect(result.diagnosis.regressionTest.relatedEventIds).toEqual(['ev-14']);
  });

  it('산출물 스키마가 맞지 않거나 before/after 가 같으면 결정론적 폴백으로 전환한다', async () => {
    const broken = validGeminiDiagnosis();
    // @ts-expect-error 필수 산출물 누락을 일부러 만든다
    delete broken.issueDraft;
    const result1 = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: (async () => geminiOk(broken)) as unknown as typeof fetch },
    );
    expect(result1.ok).toBe(true);
    if (!result1.ok) return;
    expect(result1.source).toBe('fallback');
    expect(result1.fallbackReason).toBe('gemini_schema_mismatch');
    expect(result1.diagnosis.fixPatch.filePath).toBe('src/sandbox/SandboxRuntime.tsx');
    expect(result1.diagnosis.regressionTest.code).toContain('confirmOrderAfterReturn');
    expect(result1.diagnosis.issueDraft.body).toContain('## 요약');
    expect(result1.diagnosis.csReply.body).toContain('고객님');

    const identical = validGeminiDiagnosis();
    identical.fixPatch.before = 'const same = true;';
    identical.fixPatch.after = 'const same = true;';
    const result2 = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: (async () => geminiOk(identical)) as unknown as typeof fetch },
    );
    expect(result2.ok && result2.source).toBe('fallback');
    if (result2.ok) expect(result2.fallbackReason).toBe('gemini_schema_mismatch');
  });

  it('API 키가 없을 때의 폴백 산출물이 시나리오 플레이북과 일치한다', async () => {
    const result = await handleDiagnose({ session: checkout }, { apiKey: null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.diagnosis.fixPatch.after).toContain('confirmOrderAfterReturn');
    expect(result.diagnosis.fixPatch.diff).toContain('--- a/src/sandbox/SandboxRuntime.tsx');
    expect(result.diagnosis.regressionTest.code).toContain("from 'vitest'");
    expect(result.diagnosis.issueDraft.title).toContain('[결제·PG]');
    expect(result.diagnosis.csReply.body).toContain('안녕하세요, 고객님.');
  });

  it('코드 컨텍스트가 들어가도 모든 사전 세션 프롬프트가 30,000자 미만이다', () => {
    for (const session of prerecordedSessions) {
      const prompt = buildDiagnosisUserPrompt(session, detectFindings(session));
      expect(prompt.length, session.id).toBeLessThan(30_000);
    }
  });
});

describe('진단 클라이언트 (브라우저)', () => {
  it('API 응답이 ok:true 면 서버 결과를 그대로 쓴다', async () => {
    const serverResult: DiagnoseSuccessResponse = {
      ok: true,
      source: 'gemini',
      model: 'gemini-2.5-flash',
      diagnosis: validGeminiDiagnosis(),
      findings: detectFindings(checkout),
    };
    const fetchImpl = (async () =>
      new Response(JSON.stringify(serverResult), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    const outcome = await requestDiagnosis(checkout, fetchImpl);
    expect(outcome.source).toBe('gemini');
    expect(outcome.localFallbackReason).toBeUndefined();
  });

  it('API에 닿지 못하거나 HTML 이 오면 브라우저에서 결정론적 폴백을 생성한다', async () => {
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const fallback1 = await requestDiagnosis(checkout, offline);
    expect(fallback1.source).toBe('fallback');
    expect(fallback1.localFallbackReason).toBe('api_unreachable');
    expect(fallback1.diagnosis).toEqual(buildFallbackDiagnosis(checkout, detectFindings(checkout)));

    const html = (async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    const fallback2 = await requestDiagnosis(checkout, html);
    expect(fallback2.source).toBe('fallback');
    expect(fallback2.localFallbackReason).toBe('api_unreachable');
  });
});

function bigSession(): Session {
  const events: Session['events'] = [];
  for (let index = 0; index < 2000; index += 1) {
    events.push({
      id: `ev-${String(index + 1).padStart(4, '0')}`,
      t: index * 10,
      type: 'network',
      method: 'POST',
      url: `https://api.test/orders/${index}`,
      status: index % 3 === 0 ? 500 : 200,
      durationMs: 1500,
      requestBody: '{"amount":1000,"password":"[REDACTED]"}',
      responseBody: index % 3 === 0 ? '{"error":"BOOM"}' : `{"status":"PAID","note":"${'x'.repeat(300)}"}`,
      error: null,
      transport: 'fetch',
    });
  }
  return {
    ...checkout,
    id: 'big-session',
    title: 'big',
    initialState: {
      screen: 'big',
      path: '/',
      fields: { huge: 'h'.repeat(50_000), '진행 상태': '완료 확인 중...' },
      flags: Array.from({ length: 200 }, (_, i) => `flag-${i}-${'f'.repeat(50)}`),
    },
    events,
  };
}

describe('M-9 AI 진단 안정화 — 프롬프트 예산·출력 토큰·finishReason·HTTP 오류 구분', () => {
  it('큰 세션에서도 프롬프트가 문자 상한 안에 있고 findings 상위 N건·fields/flags 절단을 적용한다', () => {
    const session = bigSession();
    const findings = detectFindings(session);
    expect(findings.length).toBeGreaterThan(MAX_DIAGNOSE_FINDINGS);
    const prompt = buildDiagnosisUserPrompt(session, findings);
    expect(prompt.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
    expect(prompt).toContain(`상위 ${MAX_DIAGNOSE_FINDINGS}건만 표시`);
    expect(prompt).toContain('프롬프트 예산');
    expect(prompt).toContain('최근 160개만 표시');
    // 거대 필드·flags 는 잘렸다
    expect(prompt).not.toContain('h'.repeat(2000));
    expect(prompt).not.toContain('f'.repeat(200));
    // 요청 본문도 2MB 를 훨씬 밑돈다
    const body = JSON.stringify(buildGeminiRequestBody(session, findings));
    expect(body.length).toBeLessThan(300_000);
  });

  it('generationConfig 에 maxOutputTokens 와 thinkingConfig 가 명시된다', () => {
    const body = buildGeminiRequestBody(checkout, detectFindings(checkout));
    expect(body.generationConfig.maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
    expect(body.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(4096);
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it('finishReason MAX_TOKENS 로 응답이 잘리면 스키마 불일치가 아니라 별도 사유(gemini_max_tokens)로 안내한다', async () => {
    const truncated = {
      candidates: [{ content: { parts: [{ text: '{"headline":"잘린 응답' }] }, finishReason: 'MAX_TOKENS' }],
    };
    expect(extractGeminiFinishReason(truncated)).toBe('MAX_TOKENS');
    const fetchImpl = (async () =>
      new Response(JSON.stringify(truncated), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const result = await handleDiagnose({ session: checkout }, { apiKey: 'k', fetchImpl });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe('fallback');
    expect(result.fallbackReason).toBe('gemini_max_tokens');
    expect(result.warning).toContain('MAX_TOKENS');

    const emptyMax = { candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] };
    const fetchEmpty = (async () =>
      new Response(JSON.stringify(emptyMax), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const result2 = await handleDiagnose({ session: checkout }, { apiKey: 'k', fetchImpl: fetchEmpty });
    expect(result2.ok && result2.fallbackReason).toBe('gemini_max_tokens');
  });

  it('HTTP 400/413/429 오류를 구분해 안내하고 400 을 무조건 API 키 오류로 말하지 않는다', async () => {
    const makeErr = (status: number, body?: unknown) =>
      (async () =>
        new Response(body === undefined ? '' : JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch;

    const badKey = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: makeErr(400, { error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }) },
    );
    expect(badKey.ok && badKey.fallbackReason).toBe('gemini_http_400');
    if (badKey.ok) {
      expect(badKey.warning).toContain('400');
      expect(badKey.warning).toContain('GEMINI_API_KEY');
    }

    const badRequest = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: makeErr(400, { error: { message: 'Request contains an invalid argument.' } }) },
    );
    expect(badRequest.ok && badRequest.fallbackReason).toBe('gemini_http_400');
    if (badRequest.ok) {
      expect(badRequest.warning).toContain('400');
      expect(badRequest.warning).not.toContain('GEMINI_API_KEY');
      expect(badRequest.warning).toContain('invalid argument');
    }

    const tooLarge = await handleDiagnose(
      { session: checkout },
      { apiKey: 'k', fetchImpl: makeErr(413, { error: { message: 'Request payload size exceeds the limit.' } }) },
    );
    expect(tooLarge.ok && tooLarge.fallbackReason).toBe('gemini_http_413');
    if (tooLarge.ok) {
      expect(tooLarge.warning).toContain('413');
      expect(tooLarge.warning).not.toContain('GEMINI_API_KEY');
    }

    const rateLimited = await handleDiagnose({ session: checkout }, { apiKey: 'k', fetchImpl: makeErr(429, { error: { message: 'Resource exhausted' } }) });
    expect(rateLimited.ok && rateLimited.fallbackReason).toBe('gemini_http_429');
    if (rateLimited.ok) expect(rateLimited.warning).toContain('429');
  });
});

describe('M-10 진단 클라이언트 — 서버 오류 메시지 그대로 노출', () => {
  it('서버가 ok:false + message(413/400)를 주면 서버 메시지를 유지해 안내하고 로컬 폴백을 생성한다', async () => {
    const tooLarge = (async () =>
      new Response(JSON.stringify({ ok: false, error: 'payload_too_large', message: '세션 데이터가 너무 큽니다(2MB 이하).' }), {
        status: 413,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    const outcome = await requestDiagnosis(checkout, tooLarge);
    expect(outcome.source).toBe('fallback');
    expect(outcome.localFallbackReason).toBe('server_payload_too_large');
    expect(outcome.warning).toContain('세션 데이터가 너무 큽니다(2MB 이하).');
    expect(outcome.diagnosis).toEqual(buildFallbackDiagnosis(checkout, detectFindings(checkout)));

    const invalid = (async () =>
      new Response(JSON.stringify({ ok: false, error: 'invalid_request', message: '세션 데이터가 올바르지 않습니다.' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    const outcome2 = await requestDiagnosis(checkout, invalid);
    expect(outcome2.localFallbackReason).toBe('server_invalid_request');
    expect(outcome2.warning).toContain('세션 데이터가 올바르지 않습니다.');
  });

  it('JSON 이 아닌 HTTP 오류 응답은 상태 코드를 알리며 로컬 폴백을 생성한다', async () => {
    const html500 = (async () => new Response('<html>error</html>', { status: 500, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    const outcome = await requestDiagnosis(checkout, html500);
    expect(outcome.source).toBe('fallback');
    expect(outcome.localFallbackReason).toBe('api_http_500');
    expect(outcome.warning).toContain('500');
  });
});
