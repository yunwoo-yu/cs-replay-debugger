import { z } from 'zod';
import type {
  Session as SdkSession,
  SessionEvent as SdkSessionEvent,
  SessionExport as SdkSessionExport,
  UiSnapshot as SdkUiSnapshot,
} from '@replay-lens/sdk';

/**
 * 공용 데이터 계약.
 * 클라이언트(리코더·UI) · 서버(Pages Function / Vite 미들웨어) · 테스트가
 * 모두 이 스키마 하나를 공유한다. 세션 JSON을 외부에서 업로드해도 같은 검증을 거친다.
 */

export const uiSnapshotSchema = z.object({
  /** 사람이 읽는 화면 이름 (예: "납부 결과 확인") */
  screen: z.string().min(1).max(120),
  /** SPA 라우트 경로 (예: "/donate/complete") */
  path: z.string().max(300).optional(),
  /** 화면에 표시된 라벨 → 값 */
  fields: z.record(z.string(), z.string()),
  /** 'toast: ...', 'banner: ...', 'tab: ...' 같은 화면 상태 표식 */
  flags: z.array(z.string()),
});

export type UiSnapshot = z.infer<typeof uiSnapshotSchema>;

export const diffKindSchema = z.enum(['added', 'removed', 'changed']);
export type DiffKind = z.infer<typeof diffKindSchema>;

export const stateDiffEntrySchema = z.object({
  path: z.string(),
  label: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  kind: diffKindSchema,
});
export type StateDiffEntry = z.infer<typeof stateDiffEntrySchema>;

export const consoleLevelSchema = z.enum(['error', 'warn', 'info', 'log']);
export type ConsoleLevel = z.infer<typeof consoleLevelSchema>;

const clickEventSchema = z.object({
  id: z.string(),
  t: z.number().min(0),
  type: z.literal('click'),
  label: z.string(),
  target: z.string().optional(),
});

const inputEventSchema = z.object({
  id: z.string(),
  t: z.number().min(0),
  type: z.literal('input'),
  field: z.string(),
  label: z.string(),
  value: z.string(),
  sensitive: z.boolean(),
});

const routeEventSchema = z.object({
  id: z.string(),
  t: z.number().min(0),
  type: z.literal('route'),
  path: z.string(),
});

const networkEventSchema = z.object({
  id: z.string(),
  t: z.number().min(0),
  type: z.literal('network'),
  method: z.string(),
  url: z.string(),
  /** null 이면 아직 진행 중(또는 중단됨) */
  status: z.number().nullable(),
  durationMs: z.number().nullable(),
  requestBody: z.string().nullable().optional(),
  responseBody: z.string().nullable().optional(),
  /** 기록 허용 목록에 포함된 요청 헤더 (민감 헤더 값은 마스킹) */
  requestHeaders: z.record(z.string(), z.string()).nullable().optional(),
  error: z.string().nullable().optional(),
  transport: z.enum(['fetch', 'xhr']).optional(),
});

const consoleEventSchema = z.object({
  id: z.string(),
  t: z.number().min(0),
  type: z.literal('console'),
  level: consoleLevelSchema,
  message: z.string(),
});

const errorEventSchema = z.object({
  id: z.string(),
  t: z.number().min(0),
  type: z.literal('error'),
  kind: z.enum(['uncaught', 'unhandledrejection']),
  message: z.string(),
  stack: z.string().optional(),
});

const stateEventSchema = z.object({
  id: z.string(),
  t: z.number().min(0),
  type: z.literal('state'),
  snapshot: uiSnapshotSchema,
  diff: z.array(stateDiffEntrySchema),
});

export const sessionEventSchema = z.discriminatedUnion('type', [
  clickEventSchema,
  inputEventSchema,
  routeEventSchema,
  networkEventSchema,
  consoleEventSchema,
  errorEventSchema,
  stateEventSchema,
]);

export type SessionEvent = z.infer<typeof sessionEventSchema>;
export type ClickEvent = z.infer<typeof clickEventSchema>;
export type InputEvent = z.infer<typeof inputEventSchema>;
export type RouteEvent = z.infer<typeof routeEventSchema>;
export type NetworkEvent = z.infer<typeof networkEventSchema>;
export type ConsoleEvent = z.infer<typeof consoleEventSchema>;
export type ErrorEvent = z.infer<typeof errorEventSchema>;
export type StateEvent = z.infer<typeof stateEventSchema>;

export const sessionEnvSchema = z.object({
  url: z.string(),
  browser: z.string().optional(),
  viewport: z.string().optional(),
  device: z.string().optional(),
  appVersion: z.string().optional(),
  userId: z.string().optional(),
  source: z.enum(['prerecorded', 'live', 'imported']).optional(),
});

export type SessionEnv = z.infer<typeof sessionEnvSchema>;

export const sessionSchema = z.object({
  id: z.string().min(1).max(160),
  title: z.string().min(1).max(240),
  appName: z.string().min(1).max(120),
  category: z.string().max(60),
  tags: z.array(z.string()),
  /** CS/운영팀이 실제로 받은 제보 문장 */
  scenario: z.string().max(600),
  startedAt: z.string(),
  durationMs: z.number().min(0),
  env: sessionEnvSchema,
  initialState: uiSnapshotSchema,
  events: z.array(sessionEventSchema).max(2000),
});

export type Session = z.infer<typeof sessionSchema>;

/** 세션 JSON 내보내기/가져오기 래퍼 (외부 로그 파일과 구분하기 위한 식별자 포함) */
export const sessionExportSchema = z.object({
  format: z.literal('cs-replay-session'),
  version: z.literal(1),
  exportedAt: z.string(),
  session: sessionSchema,
});

export type SessionExport = z.infer<typeof sessionExportSchema>;

// ---------------------------------------------------------------------------
// 결정론적 탐지기 결과
// ---------------------------------------------------------------------------

export const findingRuleSchema = z.enum([
  'auth_failure',
  'server_error',
  'client_error',
  'duplicate_request',
  'network_delay',
  'state_mismatch',
  'unhandled_error',
]);
export type FindingRule = z.infer<typeof findingRuleSchema>;

export const findingSeveritySchema = z.enum(['critical', 'warning', 'info']);
export type FindingSeverity = z.infer<typeof findingSeveritySchema>;

export const findingSchema = z.object({
  id: z.string(),
  rule: findingRuleSchema,
  severity: findingSeveritySchema,
  /** 마커가 붙는 타임라인 이벤트 */
  eventId: z.string(),
  t: z.number(),
  title: z.string(),
  summary: z.string(),
  evidence: z.array(z.string()),
  relatedEventIds: z.array(z.string()),
});
export type Finding = z.infer<typeof findingSchema>;

// ---------------------------------------------------------------------------
// AI 진단 (결정론적 폴백도 같은 구조를 채운다)
// ---------------------------------------------------------------------------

export const severitySchema = z.enum(['critical', 'high', 'medium', 'low']);
export type DiagnosisSeverity = z.infer<typeof severitySchema>;
export type DiagnoseSeverity = DiagnosisSeverity;

export const likelihoodSchema = z.enum(['high', 'medium', 'low']);
export const actionPrioritySchema = z.enum(['P0', 'P1', 'P2']);
export const actionAudienceSchema = z.enum(['dev', 'cs', 'product']);

export const suspectedCauseSchema = z.object({
  title: z.string().min(1),
  likelihood: likelihoodSchema,
  evidence: z.string(),
  relatedEventIds: z.array(z.string()),
});

export type SuspectedCause = z.infer<typeof suspectedCauseSchema>;

export const recommendedActionSchema = z.object({
  priority: actionPrioritySchema,
  audience: actionAudienceSchema,
  action: z.string().min(1),
  rationale: z.string(),
});
export type RecommendedAction = z.infer<typeof recommendedActionSchema>;

export const timelineHighlightSchema = z.object({
  eventId: z.string(),
  t: z.number(),
  label: z.string(),
  why: z.string(),
});

// ---------------------------------------------------------------------------
// 실무 산출물 — 수정 패치 · 회귀 테스트 · GitHub Issue 초안 · CS 회신 문안
// ---------------------------------------------------------------------------

export const fixPatchSchema = z.object({
  title: z.string().min(1),
  /** 수정 대상 파일 경로 (예: src/sandbox/SandboxRuntime.tsx) */
  filePath: z.string().min(1),
  /** 수정 이유 — 어떤 증거(eventId·상태코드)를 어떻게 해결하는지 */
  reason: z.string().min(1),
  /** 변경 전 코드 (세션에서 관찰된 문제 흐름) */
  before: z.string().min(1),
  /** 변경 후 코드 (제안 수정) */
  after: z.string().min(1),
  /** before/after 에서 서버가 계산한 Unified Diff */
  diff: z.string().min(1),
  relatedEventIds: z.array(z.string()),
});
export type FixPatch = z.infer<typeof fixPatchSchema>;

export const regressionTestFrameworkSchema = z.enum(['vitest', 'playwright']);
export type RegressionTestFramework = z.infer<typeof regressionTestFrameworkSchema>;

export const regressionTestSchema = z.object({
  framework: regressionTestFrameworkSchema,
  title: z.string().min(1),
  filePath: z.string().min(1),
  summary: z.string(),
  code: z.string().min(1),
  relatedEventIds: z.array(z.string()),
});
export type RegressionTest = z.infer<typeof regressionTestSchema>;

export const issueDraftSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  labels: z.array(z.string()).default([]),
});
export type IssueDraft = z.infer<typeof issueDraftSchema>;

export const csReplySchema = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
});
export type CsReply = z.infer<typeof csReplySchema>;

export const diagnosisWorkflowSchema = z.object({
  fixPatch: fixPatchSchema,
  regressionTest: regressionTestSchema,
  issueDraft: issueDraftSchema,
  csReply: csReplySchema,
});
export type DiagnosisWorkflow = z.infer<typeof diagnosisWorkflowSchema>;

/** 핵심 진단(요약·원인·재현·권장 액션) — 실무 산출물을 제외한 부분 */
export const diagnosisCoreBaseSchema = z.object({
  headline: z.string().min(1),
  severity: severitySchema,
  /** CS/운영팀용 3줄 요약 (비개발자 언어) */
  csSummary: z.array(z.string().min(1)).length(3),
  rootCause: z.object({
    title: z.string().min(1),
    confidence: z.number().min(0).max(1),
    explanation: z.string().min(1),
    primaryEventId: z.string(),
  }),
  developer: z.object({
    reproductionSteps: z.array(z.string().min(1)).min(1),
    suspectedCauses: z.array(suspectedCauseSchema),
  }),
  recommendedActions: z.array(recommendedActionSchema),
  timelineHighlights: z.array(timelineHighlightSchema),
});
export type DiagnosisCoreBase = z.infer<typeof diagnosisCoreBaseSchema>;

export const diagnosisCoreSchema = diagnosisCoreBaseSchema.extend(diagnosisWorkflowSchema.shape);

export type DiagnosisCore = z.infer<typeof diagnosisCoreSchema>;

export type DiagnosisSource = 'gemini' | 'fallback';

export interface DiagnosisResult {
  source: DiagnosisSource;
  model: string | null;
  diagnosis: DiagnosisCore;
  warning?: string;
  fallbackReason?: string;
}

export interface DiagnoseSuccessResponse extends DiagnosisResult {
  ok: true;
  findings: Finding[];
}

export interface DiagnoseErrorResponse {
  ok: false;
  error: string;
  message: string;
}

export type DiagnoseResponse = DiagnoseSuccessResponse | DiagnoseErrorResponse;

export interface DiagnoseStatus {
  ok: true;
  geminiConfigured: boolean;
  model: string | null;
  defaultModel: string;
}

/** 진단 리포트 JSON 내보내기 포맷 */
export const diagnosisExportSchema = z.object({
  format: z.literal('cs-replay-diagnosis'),
  version: z.literal(1),
  exportedAt: z.string(),
  session: z.object({
    id: z.string(),
    title: z.string(),
    appName: z.string(),
    startedAt: z.string(),
    durationMs: z.number(),
    scenario: z.string(),
  }),
  diagnosis: diagnosisCoreSchema,
  findings: z.array(findingSchema),
  source: z.enum(['gemini', 'fallback']),
  model: z.string().nullable(),
});
export type DiagnosisExport = z.infer<typeof diagnosisExportSchema>;

// ---------------------------------------------------------------------------
// SDK 패키지(packages/replay-lens-sdk, 무의존성 순수 타입)와 구조적 일치 보장
// 어느 한쪽 필드 이름·옵셔널 여부가 바뀌면 컴파일 에러가 난다.
// ---------------------------------------------------------------------------
type AssertTrue<T extends true> = T;
type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type _SdkSessionParity = AssertTrue<MutuallyAssignable<SdkSession, Session>>;
export type _SdkSessionEventParity = AssertTrue<MutuallyAssignable<SdkSessionEvent, SessionEvent>>;
export type _SdkSessionExportParity = AssertTrue<MutuallyAssignable<SdkSessionExport, SessionExport>>;
export type _SdkUiSnapshotParity = AssertTrue<MutuallyAssignable<SdkUiSnapshot, UiSnapshot>>;
