import { z } from 'zod';
import { detectFindings } from '../lib/detector.ts';
import { buildFallbackDiagnosis } from '../lib/fallback-diagnosis.ts';
import { formatClock, formatDuration, stateEventSummary, shortUrl } from '../lib/format.ts';
import { formatCodeContextForPrompt, resolveCodeContext } from '../lib/scenario-playbooks.ts';
import { diagnosisCoreSchema, sessionSchema } from '../lib/types.ts';
import { createUnifiedDiff } from '../lib/unified-diff.ts';
import type {
  DiagnosisCore,
  DiagnoseResponse,
  DiagnoseStatus,
  DiagnoseSuccessResponse,
  Finding,
  Session,
  SessionEvent,
} from '../lib/types.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const MAX_DIAGNOSE_EVENTS = 160;
/** 프롬프트에 포함할 상위 findings 개수 (나머지는 개수만 요약) */
export const MAX_DIAGNOSE_FINDINGS = 24;
/** Gemini 입력 프롬프트 문자 상한 (토큰 폭주·2MB 본문 한도 방지) */
export const MAX_PROMPT_CHARS = 50_000;
/** Gemini 구조화 JSON 출력 토큰 한도 */
export const MAX_OUTPUT_TOKENS = 8192;

export interface DiagnoseHandlerOptions {
  apiKey?: string | null;
  model?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const diagnoseRequestSchema = z.object({ session: sessionSchema });

/**
 * Gemini 구조화 출력(responseSchema).
 * 자유 형식 JSON 대신 정해진 키만 받아, 파싱 실패·스키마 이탈 시 결정론적 폴백으로 떨어지게 한다.
 */
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    headline: { type: 'STRING' },
    severity: { type: 'STRING', enum: ['critical', 'high', 'medium', 'low'] },
    csSummary: { type: 'ARRAY', items: { type: 'STRING' } },
    rootCause: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        confidence: { type: 'NUMBER' },
        explanation: { type: 'STRING' },
        primaryEventId: { type: 'STRING' },
      },
      required: ['title', 'confidence', 'explanation', 'primaryEventId'],
      propertyOrdering: ['title', 'confidence', 'explanation', 'primaryEventId'],
    },
    developer: {
      type: 'OBJECT',
      properties: {
        reproductionSteps: { type: 'ARRAY', items: { type: 'STRING' } },
        suspectedCauses: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              likelihood: { type: 'STRING', enum: ['high', 'medium', 'low'] },
              evidence: { type: 'STRING' },
              relatedEventIds: { type: 'ARRAY', items: { type: 'STRING' } },
            },
            required: ['title', 'likelihood', 'evidence', 'relatedEventIds'],
            propertyOrdering: ['title', 'likelihood', 'evidence', 'relatedEventIds'],
          },
        },
      },
      required: ['reproductionSteps', 'suspectedCauses'],
      propertyOrdering: ['reproductionSteps', 'suspectedCauses'],
    },
    recommendedActions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          priority: { type: 'STRING', enum: ['P0', 'P1', 'P2'] },
          audience: { type: 'STRING', enum: ['dev', 'cs', 'product'] },
          action: { type: 'STRING' },
          rationale: { type: 'STRING' },
        },
        required: ['priority', 'audience', 'action', 'rationale'],
        propertyOrdering: ['priority', 'audience', 'action', 'rationale'],
      },
    },
    timelineHighlights: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          eventId: { type: 'STRING' },
          t: { type: 'NUMBER' },
          label: { type: 'STRING' },
          why: { type: 'STRING' },
        },
        required: ['eventId', 't', 'label', 'why'],
        propertyOrdering: ['eventId', 't', 'label', 'why'],
      },
    },
    fixPatch: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        filePath: { type: 'STRING' },
        reason: { type: 'STRING' },
        before: { type: 'STRING' },
        after: { type: 'STRING' },
        relatedEventIds: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['title', 'filePath', 'reason', 'before', 'after', 'relatedEventIds'],
      propertyOrdering: ['title', 'filePath', 'reason', 'before', 'after', 'relatedEventIds'],
    },
    regressionTest: {
      type: 'OBJECT',
      properties: {
        framework: { type: 'STRING', enum: ['vitest', 'playwright'] },
        title: { type: 'STRING' },
        filePath: { type: 'STRING' },
        summary: { type: 'STRING' },
        code: { type: 'STRING' },
        relatedEventIds: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['framework', 'title', 'filePath', 'summary', 'code', 'relatedEventIds'],
      propertyOrdering: ['framework', 'title', 'filePath', 'summary', 'code', 'relatedEventIds'],
    },
    issueDraft: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        body: { type: 'STRING' },
        labels: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['title', 'body', 'labels'],
      propertyOrdering: ['title', 'body', 'labels'],
    },
    csReply: {
      type: 'OBJECT',
      properties: {
        subject: { type: 'STRING' },
        body: { type: 'STRING' },
      },
      required: ['subject', 'body'],
      propertyOrdering: ['subject', 'body'],
    },
  },
  required: [
    'headline',
    'severity',
    'csSummary',
    'rootCause',
    'developer',
    'recommendedActions',
    'timelineHighlights',
    'fixPatch',
    'regressionTest',
    'issueDraft',
    'csReply',
  ],
  propertyOrdering: [
    'headline',
    'severity',
    'csSummary',
    'rootCause',
    'developer',
    'recommendedActions',
    'timelineHighlights',
    'fixPatch',
    'regressionTest',
    'issueDraft',
    'csReply',
  ],
} as const;

export const DIAGNOSIS_SYSTEM_PROMPT = `너는 웹 서비스의 CS·운영팀과 개발자를 돕는 장애 진단 엔진이다.
입력으로 브라우저 세션 리코더가 기록한 타임라인 이벤트와, 규칙 엔진이 확정한 탐지 신호(findings)를 받는다.
반드시 지정된 responseSchema 형식의 JSON 객체 하나만 출력한다.

진단 원칙:
1. 제공된 이벤트와 findings에 실제로 있는 사실만 말한다. 없는 API·수치·원인을 지어내지 않는다.
2. 모든 주장은 근거가 된 eventId(ev-XX) 또는 finding(규칙 엔진 결과)을 참조한다. rootCause.primaryEventId와 timelineHighlights[].eventId, suspectedCauses[].relatedEventIds에는 입력에 존재하는 eventId만 넣는다.
3. csSummary는 정확히 3개의 문자열이다. 개발 용어(토큰 경쟁, stale closure, race condition, idempotency key 등)를 쓰지 말고, 401은 "로그인이 만료(401)"처럼 풀어 쓴다.
   1) 고객이 무엇을 하다 어떻게 됐는지(CS가 상담하며 확인할 상황)
   2) 쉬운 말로 된 원인
   3) 고객에게 생길 수 있는 영향과 CS가 지금 안내·확인할 일
4. headline은 한 문장으로 핵심 원인과 결과를 요약한다(120자 이내).
5. severity는 critical(결제·가입 등 핵심 흐름 실패·중복 처리 위험), high(기능 실패지만 우회 가능), medium(불편), low(신호 미약) 중 하나.
6. rootCause.confidence는 0~1 사이 숫자로, 증거가 여러 규칙에서 교차 확인될수록 높게 잡는다(보통 0.6~0.92).
7. developer.reproductionSteps는 각 항목을 "[0:13.2] POST /api/orders/... → 401 (120ms)"처럼 시각과 행동을 포함한 재현 순서로 쓴다(6~10개).
8. developer.suspectedCauses는 입력의 규칙 신호를 바탕으로 발생 메커니즘을 구체적으로 적는다(예: 외부 결제창에 머무는 동안 토큰 만료 → 복귀 직후 확인 요청 401).
9. recommendedActions는 P0(즉시)·P1(이번 스프린트)·P2(개선)로 우선순위를 매기고 audience는 dev / cs / product 중 하나다. CS 액션은 고객 안내와 중복 처리 확인·취소 같은 운영 조치를 적는다.
10. timelineHighlights는 가장 중요한 3~8개 시점을 eventId와 함께 고른다.
11. 세션에 신호가 거의 없으면 severity는 low로 하고, 억지로 원인을 만들지 않는다.
12. 모든 출력 문장은 자연스러운 한국어로 쓴다.
13. fixPatch는 실제로 적용 가능한 TypeScript 수정안이다. [관련 클라이언트/핸들러 코드 컨텍스트]가 있으면 그 파일 경로·함수명·변수명·API 경로를 그대로 사용한다. before에는 세션에서 관찰된 문제 흐름을 재현하는 기존 코드, after에는 그 문제를 고친 코드를 넣는다. reason에는 어떤 이벤트·상태코드·화면 상태를 어떻게 해결하는 수정인지 eventId와 함께 적는다. 세션에 없는 라이브러리·파일 경로를 지어내지 않는다.
14. regressionTest는 이 장애의 재발을 막는 실행 가능한 테스트 코드 하나다. framework는 'vitest' 또는 'playwright' 중 하나를 고르고(핸들러 로직은 vitest, 브라우저 UI 흐름은 playwright), 테스트는 세션에서 관찰된 엔드포인트·상태코드·응답 본문·화면 상태를 그대로 재현 조건으로 사용한다. 수정 전 코드에서는 실패하고 after 코드에서는 통과하도록 쓰며, 저장소에 없는 패키지를 import하지 않는다.
15. issueDraft.title은 110자 이내로 현상과 원인을 구체적으로 적고(예: "[결제·PG] 401 만료 후 ..."), issueDraft.body는 마크다운으로 요약·고객 제보·근본 원인·재현 절차·규칙 엔진 근거(eventId)·기대/실제·수정 방향·환경을 담는다. labels는 'bug'와 관련 규칙을 나타내는 영문 소문자 라벨 1~3개다.
16. csReply는 CS팀이 고객에게 바로 보낼 수 있는 정중한 한국어 안내문이다. subject는 짧은 제목, body는 인사·확인된 내용(쉬운 말 2줄)·안내와 다음 조치·마무리 인사로 쓴다. 개발 용어(401, 토큰, race condition, eventId, 파일 경로 등)와 내부 구현은 고객 문안에 쓰지 않는다.
17. fixPatch.relatedEventIds와 regressionTest.relatedEventIds에는 입력에 실제로 존재하는 eventId만 넣는다.
18. 모든 산출물은 세션에 기록된 실제 사실(엔드포인트·상태코드·화면 문구·시각)만 인용하고 과장하지 않는다.`;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function describeEventForPrompt(event: SessionEvent): string {
  const head = `${event.id} | ${formatClock(event.t)} | `;
  switch (event.type) {
    case 'click':
      return `${head}click "${event.label}"`;
    case 'input':
      return `${head}input ${event.label} = ${event.value}${event.sensitive ? ' (마스킹됨)' : ''}`;
    case 'route':
      return `${head}route ${event.path}`;
    case 'network': {
      const status = event.status === null ? 'pending' : event.status === 0 ? `ERROR(${event.error ?? 'unknown'})` : String(event.status);
      const parts = [`${head}network ${event.method} ${truncate(shortUrl(event.url), 90)} → ${status} (${formatDuration(event.durationMs)})`];
      if (event.requestBody) parts.push(`  req: ${truncate(event.requestBody, 220)}`);
      if (event.responseBody) parts.push(`  res: ${truncate(event.responseBody, 260)}`);
      return parts.join('\n');
    }
    case 'console':
      return `${head}console.${event.level}: ${truncate(event.message, 200)}`;
    case 'error':
      return `${head}${event.kind}: ${truncate(event.message, 200)}`;
    case 'state':
      return `${head}state [${event.snapshot.screen}] ${stateEventSummary(event)} | fields: ${truncate(JSON.stringify(event.snapshot.fields), 300)}${event.snapshot.flags.length ? ` | flags: ${truncate(event.snapshot.flags.join(' / '), 200)}` : ''}`;
  }
}

export function buildDiagnosisUserPrompt(session: Session, findings: Finding[]): string {
  const lines: string[] = [];
  lines.push('아래 세션을 진단해 responseSchema 형식의 JSON으로만 응답하라.');
  lines.push('');
  lines.push('[세션 정보]');
  lines.push(`- 제목: ${truncate(session.title, 240)}`);
  lines.push(`- 앱: ${truncate(session.appName, 120)} (${truncate(session.category, 60)})`);
  lines.push(`- 고객 제보: ${truncate(session.scenario, 600)}`);
  lines.push(`- 시작: ${session.startedAt} · 길이: ${formatDuration(session.durationMs)} · 이벤트: ${session.events.length}개`);
  lines.push(`- 환경: ${truncate([session.env.device, session.env.browser, session.env.appVersion].filter(Boolean).join(' / ') || '—', 200)}`);
  lines.push(`- 초기 화면: [${truncate(session.initialState.screen, 120)}] ${truncate(JSON.stringify(session.initialState.fields), 1200)}`);
  if (session.initialState.flags.length > 0) {
    lines.push(`- 초기 플래그: ${truncate(session.initialState.flags.join(' / '), 400)}`);
  }
  lines.push('');
  lines.push(`[규칙 엔진 탐지 신호 ${findings.length}건 — 이미 검증된 사실]`);
  if (findings.length === 0) lines.push('- 없음');
  const shownFindings = findings.slice(0, MAX_DIAGNOSE_FINDINGS);
  for (const finding of shownFindings) {
    lines.push(`- ${finding.id} | eventId=${finding.eventId} | t=${formatClock(finding.t)} | ${finding.rule} (${finding.severity}) | ${truncate(finding.title, 240)}`);
    lines.push(`    요약: ${truncate(finding.summary, 600)}`);
    const evidence = finding.evidence.slice(0, 4).map((item) => truncate(item, 200)).join(' ; ');
    lines.push(`    근거: ${truncate(evidence, 800)}`);
    lines.push(`    관련 이벤트: ${finding.relatedEventIds.slice(0, 12).join(', ')}`);
  }
  if (findings.length > shownFindings.length) {
    lines.push(`- (상위 ${shownFindings.length}건만 표시, 나머지 ${findings.length - shownFindings.length}건 생략 — 전체 ${findings.length}건)`);
  }
  lines.push('');
  lines.push('[관련 클라이언트/핸들러 코드 컨텍스트 — fixPatch의 before/after와 regressionTest의 기준 코드]');
  const codeContext = formatCodeContextForPrompt(resolveCodeContext(session));
  if (codeContext === '') {
    lines.push('- 제공된 코드 컨텍스트 없음. 세션의 엔드포인트·상태코드·화면 필드만 근거로 재현 가능한 TypeScript 클라이언트 핸들러를 제안하라.');
  } else {
    lines.push(truncate(codeContext, 24_000));
  }
  lines.push('');
  lines.push('[이벤트 타임라인]');
  const candidates = session.events.slice(-MAX_DIAGNOSE_EVENTS);
  if (session.events.length > MAX_DIAGNOSE_EVENTS) {
    lines.push(`(최근 ${MAX_DIAGNOSE_EVENTS}개만 표시, 앞부분 ${session.events.length - MAX_DIAGNOSE_EVENTS}개 생략)`);
  }
  // 프롬프트 전체 문자 예산 안에서 최신 이벤트부터 채운다
  let remaining = MAX_PROMPT_CHARS - lines.join('\n').length - 120;
  const chosen: string[] = [];
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const event = candidates[index];
    if (!event) continue;
    const line = `- ${describeEventForPrompt(event)}`;
    if (line.length + 1 > remaining) break;
    chosen.push(line);
    remaining -= line.length + 1;
  }
  chosen.reverse();
  const budgetOmitted = candidates.length - chosen.length;
  if (budgetOmitted > 0) {
    lines.push(`(프롬프트 예산 ${MAX_PROMPT_CHARS.toLocaleString()}자에 맞춰 앞부분 ${budgetOmitted}개 이벤트를 추가 생략)`);
  }
  for (const line of chosen) lines.push(line);
  return lines.join('\n');
}

export function buildGeminiRequestBody(session: Session, findings: Finding[]) {
  return {
    systemInstruction: { parts: [{ text: DIAGNOSIS_SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: buildDiagnosisUserPrompt(session, findings) }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: GEMINI_RESPONSE_SCHEMA,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      // 2.5 Flash 는 thinking 이 기본 활성이라 구조화 JSON 이 MAX_TOKENS 로 잘리지 않게 끈다
      thinkingConfig: { thinkingBudget: 0 },
    },
  };
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiGenerateContentResponse {
  candidates?: {
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
}

export function extractGeminiText(payload: GeminiGenerateContentResponse): string | null {
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => part.thought !== true && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .join('')
    .trim();
  return text === '' ? null : text;
}

/** 응답이 출력 토큰 한도 등으로 끝난 이유 (STOP, MAX_TOKENS, SAFETY …) */
export function extractGeminiFinishReason(payload: GeminiGenerateContentResponse): string | null {
  return payload.candidates?.[0]?.finishReason ?? null;
}

function parseJsonFromText(text: string): unknown | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates = [fenced?.[1], trimmed].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      const start = candidate.indexOf('{');
      const end = candidate.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(candidate.slice(start, end + 1)) as unknown;
        } catch {
          /* try next */
        }
      }
    }
  }
  return undefined;
}

/**
 * 모델 응답 후보를 정규화하고 Zod 로 검증한다.
 * - csSummary 가 4줄 이상이면 앞 3줄만 사용 (스키마는 정확히 3줄)
 * - fixPatch 의 Unified Diff 는 모델이 아니라 서버가 before/after 에서 결정론적으로 계산한다
 *   (before 와 after 가 같으면 diff 가 비어 스키마 검증에서 탈락 → 결정론적 폴백)
 * 검증 실패(필드 누락·타입 오류·3줄 미만·산출물 스키마 불일치)면 null → 결정론적 폴백.
 */
export function parseDiagnosisCandidate(raw: unknown): DiagnosisCore | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = { ...(raw as Record<string, unknown>) };
  if (Array.isArray(candidate.csSummary)) {
    candidate.csSummary = candidate.csSummary
      .filter((line): line is string => typeof line === 'string')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, 3);
  }
  if (candidate.fixPatch && typeof candidate.fixPatch === 'object' && !Array.isArray(candidate.fixPatch)) {
    const patch = { ...(candidate.fixPatch as Record<string, unknown>) };
    if (typeof patch.filePath === 'string' && typeof patch.before === 'string' && typeof patch.after === 'string') {
      const diff = createUnifiedDiff(patch.filePath, patch.before, patch.after);
      if (diff !== '') patch.diff = diff;
      else delete patch.diff;
    }
    candidate.fixPatch = patch;
  }
  const parsed = diagnosisCoreSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/** 모델이 지어낸 이벤트 ID·수치를 세션에 실제로 존재하는 값으로 제한한다 */
function groundDiagnosis(diagnosis: DiagnosisCore, session: Session, findings: Finding[]): DiagnosisCore {
  const eventIds = new Set(session.events.map((event) => event.id));
  const fallbackEventId = findings[0]?.eventId ?? session.events[0]?.id ?? '';

  const highlights = diagnosis.timelineHighlights
    .map((highlight) => {
      const event = session.events.find((item) => item.id === highlight.eventId);
      return event ? { ...highlight, t: event.t } : null;
    })
    .filter((highlight): highlight is NonNullable<typeof highlight> => highlight !== null);

  return {
    ...diagnosis,
    csSummary: diagnosis.csSummary.slice(0, 3),
    rootCause: {
      ...diagnosis.rootCause,
      primaryEventId: eventIds.has(diagnosis.rootCause.primaryEventId) ? diagnosis.rootCause.primaryEventId : fallbackEventId,
      confidence: Math.min(1, Math.max(0, diagnosis.rootCause.confidence)),
    },
    developer: {
      ...diagnosis.developer,
      suspectedCauses: diagnosis.developer.suspectedCauses.map((cause) => ({
        ...cause,
        relatedEventIds: cause.relatedEventIds.filter((id) => eventIds.has(id)),
      })),
    },
    timelineHighlights: highlights,
    fixPatch: {
      ...diagnosis.fixPatch,
      relatedEventIds: diagnosis.fixPatch.relatedEventIds.filter((id) => eventIds.has(id)),
    },
    regressionTest: {
      ...diagnosis.regressionTest,
      relatedEventIds: diagnosis.regressionTest.relatedEventIds.filter((id) => eventIds.has(id)),
    },
  };
}

export function getDiagnoseStatus(options: { apiKey?: string | null; model?: string | null } = {}): DiagnoseStatus {
  const configured = Boolean(options.apiKey && options.apiKey.trim());
  return {
    ok: true,
    geminiConfigured: configured,
    model: configured ? options.model?.trim() || DEFAULT_GEMINI_MODEL : null,
    defaultModel: DEFAULT_GEMINI_MODEL,
  };
}

const FALLBACK_WARNINGS: Record<string, string> = {
  no_api_key: 'GEMINI_API_KEY가 설정되지 않아 규칙 엔진 결과를 조합한 결정론적 진단을 사용했습니다.',
  gemini_empty_response: 'Gemini 응답이 비어 있어 결정론적 폴백 진단으로 전환했습니다.',
  gemini_invalid_json: 'Gemini 응답을 JSON으로 해석하지 못해 결정론적 폴백 진단으로 전환했습니다.',
  gemini_schema_mismatch: 'Gemini 응답이 진단 스키마(3줄 요약·수정 패치·회귀 테스트·이슈/CS 초안)와 맞지 않아 결정론적 폴백으로 전환했습니다.',
  gemini_timeout: 'Gemini 응답 시간이 초과되어 결정론적 폴백 진단으로 전환했습니다.',
  gemini_network_error: 'Gemini 호출에 실패해 결정론적 폴백 진단으로 전환했습니다.',
  gemini_max_tokens: 'Gemini 응답이 출력 토큰 한도(MAX_TOKENS)에 도달해 잘렸습니다. 결정론적 폴백 진단으로 전환했습니다.',
};

function isApiKeyErrorDetail(detail: string | null): boolean {
  if (!detail) return false;
  return /api[_ ]?key|API_KEY|invalid key|key not valid|permission/i.test(detail);
}

/** HTTP 오류 상태를 키 오류·용량 초과·한도 초과·일반 요청 오류로 구분해 안내한다 */
export function describeHttpFallback(status: number, detail?: string | null): string {
  const suffix = detail ? ` (${truncate(detail, 180)})` : '';
  if (status === 429) {
    return `Gemini API 무료 한도(429)에 걸려 결정론적 폴백 진단으로 전환했습니다. 잠시 후 다시 진단해 주세요.${suffix}`;
  }
  if (status === 413) {
    return `Gemini API 요청 크기 초과(413)로 결정론적 폴백 진단으로 전환했습니다. 세션을 줄이거나 다시 진단해 주세요.${suffix}`;
  }
  if (status === 400) {
    if (isApiKeyErrorDetail(detail ?? null)) {
      return `Gemini API 키 인증 오류(400)로 결정론적 폴백 진단으로 전환했습니다. GEMINI_API_KEY 설정을 확인하세요.${suffix}`;
    }
    return `Gemini API 요청 오류(400)로 결정론적 폴백 진단으로 전환했습니다. 세션 데이터가 크거나 요청 형식에 문제가 있을 수 있습니다.${suffix}`;
  }
  if (status === 401 || status === 403) {
    return `Gemini API 인증 오류(${status})로 결정론적 폴백 진단으로 전환했습니다. GEMINI_API_KEY 설정을 확인하세요.${suffix}`;
  }
  return `Gemini API 오류(${status})로 결정론적 폴백 진단으로 전환했습니다.${suffix}`;
}

/** Gemini 오류 응답 본문에서 사람이 읽을 수 있는 메시지를 짧게 추출한다 */
async function readGeminiErrorDetail(response: Response): Promise<string | null> {
  try {
    if (!response || typeof (response as Response).text !== 'function') return null;
    const text = await response.text();
    if (!text) return null;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string; status?: string } };
      const message = parsed.error?.message ?? parsed.error?.status;
      return message ? truncate(message, 180) : null;
    } catch {
      return truncate(text.trim(), 180) || null;
    }
  } catch {
    return null;
  }
}

/**
 * 세션을 받아 AI 진단 결과를 돌려준다.
 * - GEMINI_API_KEY가 있으면 gemini-2.5-flash 구조화 출력 호출
 * - 키가 없거나 호출·파싱·스키마 검증이 실패하면 규칙 엔진 기반 결정론적 진단으로 '오류 없이' 응답
 * - 요청 자체가 잘못된 경우만 ok:false
 */
export async function handleDiagnose(rawBody: unknown, options: DiagnoseHandlerOptions = {}): Promise<DiagnoseResponse> {
  const parsed = diagnoseRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      error: 'invalid_request',
      message: '세션 데이터가 올바르지 않습니다. ReplayLens 세션 스키마를 확인해 주세요.',
    };
  }
  const session = parsed.data.session;
  if (session.events.length === 0) {
    return { ok: false, error: 'empty_session', message: '분석할 이벤트가 없는 세션입니다.' };
  }

  const findings = detectFindings(session);

  const fallback = (reason: string, warning: string): DiagnoseSuccessResponse => ({
    ok: true,
    source: 'fallback',
    model: null,
    diagnosis: buildFallbackDiagnosis(session, findings),
    findings,
    fallbackReason: reason,
    warning,
  });

  const apiKey = options.apiKey?.trim();
  if (!apiKey) {
    return fallback('no_api_key', FALLBACK_WARNINGS.no_api_key ?? '');
  }

  const model = options.model?.trim() || DEFAULT_GEMINI_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;

  try {
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(buildGeminiRequestBody(session, findings)),
      signal,
    });

    if (!response.ok) {
      const detail = await readGeminiErrorDetail(response);
      return fallback(`gemini_http_${response.status}`, describeHttpFallback(response.status, detail));
    }

    let payload: GeminiGenerateContentResponse;
    try {
      payload = (await response.json()) as GeminiGenerateContentResponse;
    } catch {
      return fallback('gemini_invalid_json', FALLBACK_WARNINGS.gemini_invalid_json ?? '');
    }

    const finishReason = extractGeminiFinishReason(payload);
    const text = extractGeminiText(payload);
    if (!text) {
      const blocked = payload.promptFeedback?.blockReason;
      if (blocked) {
        return fallback(`gemini_blocked_${blocked}`, `Gemini가 응답을 거부(${blocked})해 결정론적 폴백 진단으로 전환했습니다.`);
      }
      if (finishReason === 'MAX_TOKENS') {
        return fallback('gemini_max_tokens', FALLBACK_WARNINGS.gemini_max_tokens ?? '');
      }
      return fallback('gemini_empty_response', FALLBACK_WARNINGS.gemini_empty_response ?? '');
    }

    const json = parseJsonFromText(text);
    if (json === undefined) {
      if (finishReason === 'MAX_TOKENS') {
        return fallback('gemini_max_tokens', FALLBACK_WARNINGS.gemini_max_tokens ?? '');
      }
      return fallback('gemini_invalid_json', FALLBACK_WARNINGS.gemini_invalid_json ?? '');
    }

    const diagnosis = parseDiagnosisCandidate(json);
    if (!diagnosis) {
      if (finishReason === 'MAX_TOKENS') {
        return fallback('gemini_max_tokens', FALLBACK_WARNINGS.gemini_max_tokens ?? '');
      }
      return fallback('gemini_schema_mismatch', FALLBACK_WARNINGS.gemini_schema_mismatch ?? '');
    }

    return {
      ok: true,
      source: 'gemini',
      model,
      diagnosis: groundDiagnosis(diagnosis, session, findings),
      findings,
    };
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    const reason = isTimeout ? 'gemini_timeout' : 'gemini_network_error';
    return fallback(reason, FALLBACK_WARNINGS[reason] ?? '');
  }
}

