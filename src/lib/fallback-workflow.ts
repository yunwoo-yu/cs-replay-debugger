import { formatClock, formatDuration, pathnameOf, RULE_LABELS } from './format.ts';
import {
  GEN_4XX_AFTER,
  GEN_4XX_BEFORE,
  GEN_4XX_TEST,
  GEN_5XX_AFTER,
  GEN_5XX_BEFORE,
  GEN_5XX_TEST,
  GEN_AUTH_AFTER,
  GEN_AUTH_BEFORE,
  GEN_AUTH_TEST,
  GEN_DELAY_AFTER,
  GEN_DELAY_BEFORE,
  GEN_DELAY_TEST,
  GEN_DUP_AFTER,
  GEN_DUP_BEFORE,
  GEN_DUP_TEST,
  GEN_ERROR_AFTER,
  GEN_ERROR_BEFORE,
  GEN_ERROR_TEST,
  GEN_QUIET_AFTER,
  GEN_QUIET_BEFORE,
  GEN_QUIET_TEST,
  GEN_STATE_AFTER,
  GEN_STATE_BEFORE,
  GEN_STATE_TEST,
} from './playbook-snippets.ts';
import { detectScenarioKey, getPlaybook } from './scenario-playbooks.ts';
import { createUnifiedDiff } from './unified-diff.ts';
import type {
  CsReply,
  DiagnosisCoreBase,
  DiagnosisWorkflow,
  Finding,
  FindingRule,
  FixPatch,
  IssueDraft,
  NetworkEvent,
  RegressionTest,
  Session,
  SessionEvent,
} from './types.ts';

/**
 * 결정론적 실무 산출물 생성기.
 *
 * Gemini API 키가 없거나 호출·검증이 실패해도 수정 패치(fixPatch)·회귀 테스트(regressionTest)·
 * GitHub Issue 초안(issueDraft)·CS 회신 문안(csReply)이 모두 빠짐없이 나오도록,
 * 시나리오별 플레이북(실제 샌드박스 코드 기준)과 규칙별 템플릿을 조합한다.
 * 모든 코드·문안은 세션의 실제 이벤트 ID·엔드포인트·상태코드·화면 문구만 근거로 사용한다.
 */

interface EndpointInfo {
  method: string;
  path: string;
  status: number;
}

interface GenericTemplate {
  title: string;
  filePath: string;
  reason: string;
  before: string;
  after: string;
  testFilePath: string;
  testTitle: string;
  testSummary: string;
  testCode: string;
  labels: string[];
}

const GENERIC_TEMPLATES: Record<FindingRule | 'quiet', GenericTemplate> = {
  auth_failure: {
    title: '401 만료 시 토큰을 1회 갱신한 뒤 같은 요청을 재시도',
    filePath: 'src/lib/http-client.ts',
    reason:
      '401(만료) 응답 뒤 토큰 갱신을 기다린 다음 같은 요청을 한 번만 재시도하도록 요청 래퍼를 통일합니다. 갱신과 업무 요청이 경쟁하거나 만료된 토큰으로 재시도하는 문제를 막습니다.',
    before: GEN_AUTH_BEFORE,
    after: GEN_AUTH_AFTER,
    testFilePath: 'src/lib/__tests__/http-client.test.ts',
    testTitle: '401 만료 후 재시도 회귀 테스트',
    testSummary: '401 → 토큰 갱신 1회 → 원 요청 1회 재시도를 검증합니다.',
    testCode: GEN_AUTH_TEST,
    labels: ['bug', 'auth'],
  },
  server_error: {
    title: '5xx 재시도에 Idempotency-Key와 지수 백오프 상한 적용',
    filePath: 'src/lib/retry-fetch.ts',
    reason:
      '같은 쓰기 요청의 재시도 전체가 하나의 Idempotency-Key를 공유하게 하고, 5xx·429만 지수 백오프로 제한 재시도하며, 4xx는 즉시 중단해 중복 처리·중복 청구 위험을 줄입니다.',
    before: GEN_5XX_BEFORE,
    after: GEN_5XX_AFTER,
    testFilePath: 'src/lib/__tests__/retry-fetch.test.ts',
    testTitle: '5xx 재시도 회귀 테스트',
    testSummary: '500·503 후 200에서 같은 Idempotency-Key로 재시도하는지, 4xx는 재시도하지 않는지 검증합니다.',
    testCode: GEN_5XX_TEST,
    labels: ['bug', 'reliability'],
  },
  client_error: {
    title: '4xx 거절 응답을 실패 상태로 분기하고 완료 표시를 막기',
    filePath: 'src/lib/request-result.ts',
    reason:
      '응답 ok 여부를 먼저 확인해 4xx 거절(만료 410·재고 부족 409 등)을 완료 화면으로 표시하지 않고, 상태코드별 실패 결과와 서버 메시지를 돌려주어 화면이 재발급·재고 갱신 흐름으로 분기할 수 있게 합니다.',
    before: GEN_4XX_BEFORE,
    after: GEN_4XX_AFTER,
    testFilePath: 'src/lib/__tests__/request-result.test.ts',
    testTitle: '4xx 거절 응답 회귀 테스트',
    testSummary: '4xx 거절 응답을 실패로 반환하는지, 200 응답에 중첩 필드가 없어도 예외가 없는지 검증합니다.',
    testCode: GEN_4XX_TEST,
    labels: ['bug', 'request-handling'],
  },
  duplicate_request: {
    title: '제출 in-flight 잠금과 Idempotency-Key로 중복 요청 차단',
    filePath: 'src/lib/submit-guard.ts',
    reason:
      '같은 요청이 응답을 기다리는 동안 다시 호출되면 전송하지 않도록 in-flight 잠금을 두고, 쓰기 요청에 Idempotency-Key를 붙여 서버에서도 중복 처리를 거절할 수 있게 합니다.',
    before: GEN_DUP_BEFORE,
    after: GEN_DUP_AFTER,
    testFilePath: 'src/lib/__tests__/submit-guard.test.ts',
    testTitle: '중복 요청 회귀 테스트',
    testSummary: '응답 대기 중 같은 제출을 두 번 호출해도 서버 요청이 한 번만 나가는지 검증합니다.',
    testCode: GEN_DUP_TEST,
    labels: ['bug', 'duplicate-request'],
  },
  state_mismatch: {
    title: '서버 응답 기준으로 화면 상태를 동기화하고 늦은 응답을 무시',
    filePath: 'src/lib/apply-server-state.ts',
    reason:
      '화면 상태를 서버 응답(상태코드 + 본문 status)만으로 결정해 실패 응답을 완료로 표시하지 않고, 요청 순번으로 뒤늦게 도착한 이전 응답이 최신 상태를 덮어쓰지 못하게 합니다.',
    before: GEN_STATE_BEFORE,
    after: GEN_STATE_AFTER,
    testFilePath: 'src/lib/__tests__/apply-server-state.test.ts',
    testTitle: '서버 응답-화면 상태 불일치 회귀 테스트',
    testSummary: '실패 응답은 실패로, 성공 응답은 본문 상태값이 있을 때만 완료로 분류하는지 검증합니다.',
    testCode: GEN_STATE_TEST,
    labels: ['bug', 'state-mismatch'],
  },
  network_delay: {
    title: '2초 초과 응답에 타임아웃과 로딩·재시도 UX 분리',
    filePath: 'src/lib/fetch-with-timeout.ts',
    reason:
      '요청에 타임아웃을 두어 응답이 오래 걸릴 때 무한 로딩 대신 중단·안내가 가능하게 하고, 요청 중에는 버튼을 비활성화해 사용자 연타가 중복 요청을 만들지 않게 합니다.',
    before: GEN_DELAY_BEFORE,
    after: GEN_DELAY_AFTER,
    testFilePath: 'src/lib/__tests__/fetch-with-timeout.test.ts',
    testTitle: '응답 지연 타임아웃 회귀 테스트',
    testSummary: '제한 시간 안에 응답이 없으면 요청을 중단하는지, 성공 응답은 본문을 반환하는지 검증합니다.',
    testCode: GEN_DELAY_TEST,
    labels: ['bug', 'performance'],
  },
  unhandled_error: {
    title: '실패 응답의 누락 필드 접근 방어와 오류 전파 차단',
    filePath: 'src/lib/safe-response.ts',
    reason:
      '실패·예외 응답에는 기대한 중첩 필드가 없을 수 있으므로 본문 파싱 실패와 누락 필드를 옵셔널 체이닝·검증으로 방어해 TypeError가 Unhandled Rejection으로 전파되지 않게 합니다.',
    before: GEN_ERROR_BEFORE,
    after: GEN_ERROR_AFTER,
    testFilePath: 'src/lib/__tests__/safe-response.test.ts',
    testTitle: '실패 응답 필드 방어 회귀 테스트',
    testSummary: '오류 응답에 중첩 객체가 없어도 예외 없이 null을 반환하는지 검증합니다.',
    testCode: GEN_ERROR_TEST,
    labels: ['bug', 'error-handling'],
  },
  quiet: {
    title: '신호 없음 — 재현 시점을 남기는 계측 보강',
    filePath: 'src/lib/instrumented-action.ts',
    reason:
      '규칙 엔진이 감지한 장애 신호가 없으므로 억지 수정 대신, 실패한 사용자 행동을 오류로 기록해 다음 재현부터 원인을 추적할 수 있게 합니다.',
    before: GEN_QUIET_BEFORE,
    after: GEN_QUIET_AFTER,
    testFilePath: 'src/lib/__tests__/instrumented-action.test.ts',
    testTitle: '사용자 행동 오류 계측 회귀 테스트',
    testSummary: '행동이 실패하면 오류를 기록하고 원래 예외를 다시 던지는지 검증합니다.',
    testCode: GEN_QUIET_TEST,
    labels: ['triage', 'instrumentation'],
  },
};

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function validEventIdsOf(session: Session): Set<string> {
  return new Set(session.events.map((event) => event.id));
}

/** 세션에 실제로 존재하는 이벤트 ID만 남긴다 (근거 없는 ID 제거) */
export function groundRelatedEventIds(session: Session, candidates: string[]): string[] {
  const valid = validEventIdsOf(session);
  return [...new Set(candidates)].filter((id) => valid.has(id)).slice(0, 12);
}

function relatedEventIds(session: Session, findings: Finding[], primary: Finding | null): string[] {
  const candidates = [
    ...(primary?.relatedEventIds ?? []),
    ...findings.slice(0, 5).flatMap((finding) => finding.relatedEventIds),
  ];
  return groundRelatedEventIds(session, candidates);
}

function eventMapOf(session: Session): Map<string, SessionEvent> {
  return new Map(session.events.map((event) => [event.id, event]));
}

/** 근본 원인 finding 과 직접 관련된 첫 네트워크 이벤트에서 엔드포인트 정보를 얻는다 */
export function resolveEndpointInfo(session: Session, findings: Finding[], primary: Finding | null): EndpointInfo {
  const byId = eventMapOf(session);
  const candidates: string[] = [
    primary?.eventId ?? '',
    ...(primary?.relatedEventIds ?? []),
    ...findings.flatMap((finding) => [finding.eventId, ...finding.relatedEventIds]),
  ];
  for (const eventId of candidates) {
    const event = byId.get(eventId);
    if (event?.type === 'network') {
      return { method: event.method.toUpperCase(), path: safeEndpoint(event), status: event.status ?? 0 };
    }
  }
  // 네트워크 신호가 직접 연결되지 않았으면 세션의 첫 실패 네트워크를 찾는다
  const failed = session.events.find(
    (event): event is NetworkEvent =>
      event.type === 'network' && event.status !== null && (event.status === 0 || event.status >= 400),
  );
  if (failed) return { method: failed.method.toUpperCase(), path: safeEndpoint(failed), status: failed.status ?? 0 };
  const firstNetwork = session.events.find((event): event is NetworkEvent => event.type === 'network');
  if (firstNetwork) {
    return { method: firstNetwork.method.toUpperCase(), path: safeEndpoint(firstNetwork), status: firstNetwork.status ?? 0 };
  }
  const fallbackPath = pathnameOf(session.env.url);
  return { method: 'POST', path: fallbackPath && fallbackPath !== '/' ? fallbackPath : '/api/request', status: 400 };
}

function safeEndpoint(event: NetworkEvent): string {
  const path = pathnameOf(event.url) || '/';
  return path.replace(/["'\\\s]/g, (match) => encodeURIComponent(match)).slice(0, 160) || '/';
}

function fillPlaceholders(text: string, endpoint: EndpointInfo): string {
  return text
    .replaceAll('__ENDPOINT__', endpoint.path)
    .replaceAll('__METHOD__', endpoint.method)
    .replaceAll('__STATUS__', String(endpoint.status >= 400 ? endpoint.status : 400));
}

function evidenceSummary(primary: Finding | null): string {
  if (!primary) return '규칙 엔진이 감지한 뚜렷한 장애 신호가 없습니다.';
  const first = primary.evidence[0] ?? primary.summary;
  return `${primary.id} · ${formatClock(primary.t)} · ${RULE_LABELS[primary.rule]} — ${truncate(first, 120)}`;
}

function buildIssueTitle(core: DiagnosisCoreBase): string {
  return truncate(core.headline.replace(/[.。]\s*$/, ''), 110);
}

function buildIssueBody(
  session: Session,
  findings: Finding[],
  core: DiagnosisCoreBase,
  fixPatch: FixPatch,
  primary: Finding | null,
): string {
  const lines: string[] = [];
  lines.push('## 요약');
  lines.push('');
  lines.push(core.headline);
  lines.push('');
  lines.push('### 고객 제보');
  lines.push('');
  lines.push(`> ${session.scenario}`);
  lines.push('');
  lines.push('### 근본 원인 (추정)');
  lines.push('');
  lines.push(`**${core.rootCause.title}** (신뢰도 ${Math.round(core.rootCause.confidence * 100)}%)`);
  lines.push('');
  lines.push(core.rootCause.explanation);
  lines.push('');
  lines.push('## 재현 절차');
  lines.push('');
  for (const step of core.developer.reproductionSteps) {
    lines.push(step.startsWith('-') || /^\d+\./.test(step) ? step : `- ${step}`);
  }
  lines.push('');
  lines.push('## 규칙 엔진 탐지 신호');
  lines.push('');
  if (findings.length === 0) {
    lines.push('- 탐지된 신호가 없습니다.');
  }
  for (const finding of findings) {
    lines.push(`- **${finding.id} · [${finding.severity}] ${formatClock(finding.t)} · ${RULE_LABELS[finding.rule]}** — ${finding.title}`);
    lines.push(`  - ${finding.summary}`);
    for (const evidence of finding.evidence.slice(0, 2)) lines.push(`  - 증거: ${evidence}`);
  }
  lines.push('');
  lines.push('## 기대 동작과 실제 동작');
  lines.push('');
  if (primary) {
    lines.push(`- **실제**: \`${formatClock(primary.t)}\` 시점에 ${primary.summary}`);
    lines.push('- **기대**: 실패한 요청을 성공 화면으로 표시하지 않고, 필요한 갱신·재시도 뒤 서버가 확정한 상태만 화면에 반영합니다.');
  } else {
    lines.push('- **실제**: 규칙 엔진 기준으로 뚜렷한 실패 신호가 기록되지 않았습니다.');
    lines.push('- **기대**: 재현 시 오류·상태 변화가 세션에 기록되어 원인을 특정할 수 있어야 합니다.');
  }
  lines.push('');
  lines.push('## 수정 방향');
  lines.push('');
  lines.push(`- 파일: \`${fixPatch.filePath}\` — ${fixPatch.title}`);
  lines.push(`- ${fixPatch.reason}`);
  lines.push('');
  lines.push('## 환경');
  lines.push('');
  lines.push(`- 앱: ${session.appName} (${session.category})`);
  lines.push(`- 기기·브라우저: ${[session.env.device, session.env.browser, session.env.appVersion].filter(Boolean).join(' / ') || '—'}`);
  lines.push(
    `- 세션: \`${session.id}\` · 시작 ${session.startedAt} · 길이 ${formatDuration(session.durationMs)} · 이벤트 ${session.events.length}개`,
  );
  lines.push('');
  lines.push('---');
  lines.push('ReplayLens AI 장애 진단에서 자동 생성한 이슈 초안입니다.');
  return lines.join('\n');
}

/** 고객에게 보낼 "안내드릴 사항" — CS 내부 지시문이 아니라 고객에게 바로 읽히는 문장으로 만든다 */
function csCustomerGuidance(findings: Finding[]): string[] {
  const has = (rule: FindingRule) => findings.some((finding) => finding.rule === rule);
  const duplicateWrite = findings.some((finding) => finding.rule === 'duplicate_request' && finding.severity === 'critical');
  if (duplicateWrite) {
    return [
      '같은 요청이 두 번 처리되어 중복 결제·중복 납부가 발생했을 수 있습니다.',
      '접수된 처리 내역을 확인한 뒤 중복된 건은 취소·환불 처리해 드리겠습니다. 버튼은 한 번만 눌러 주세요.',
    ];
  }
  if (has('state_mismatch')) {
    return [
      '고객님 화면에 표시된 상태와 실제 처리 상태가 다를 수 있습니다. 앱을 새로고침한 뒤 다시 확인해 주세요.',
      has('auth_failure')
        ? '다시 로그인하신 뒤 같은 작업을 한 번만 다시 시도해 주세요.'
        : '서버에 기록된 실제 처리 내역을 담당자가 함께 확인해 드리겠습니다.',
    ];
  }
  if (has('auth_failure')) {
    return [
      '로그인이 만료되어 요청이 처리되지 않았을 수 있습니다.',
      '다시 로그인하신 뒤 같은 작업을 한 번만 다시 시도해 주세요. 이미 처리가 완료된 건이 있으면 담당자가 함께 확인해 드리겠습니다.',
    ];
  }
  if (has('server_error')) {
    return [
      '일시적인 서버 오류로 요청이 처리되지 않았을 수 있습니다.',
      '잠시 후 다시 시도해 주세요. 같은 요청이 두 번 처리되지 않았는지 담당자가 함께 확인해 드리겠습니다.',
    ];
  }
  if (has('client_error')) {
    return [
      '안내된 사유로 요청이 진행되지 않았습니다.',
      '조건을 다시 확인하신 뒤 시도해 주세요. 계속 진행되지 않으면 담당자가 도와드리겠습니다.',
    ];
  }
  if (has('network_delay')) {
    return ['응답이 오래 걸려 처리가 지연되고 있습니다.', '버튼을 여러 번 누르지 마시고 잠시 후 다시 확인해 주세요.'];
  }
  if (has('unhandled_error')) {
    return [
      '처리 중 오류가 발생해 화면이 정상적으로 넘어가지 않았습니다.',
      '앱을 새로고침한 뒤 다시 시도해 주세요. 반복되면 담당자가 함께 확인해 드리겠습니다.',
    ];
  }
  return ['담당자가 처리 내역을 확인해 드리겠습니다.'];
}

/** 고객에게 보낼 문안에서 API 경로·메서드·상태코드 같은 개발 용어를 걷어낸다 */
export function customerFriendlyText(text: string): string {
  return text
    .replace(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[^\s,.]*\s*처리에서/g, '요청 처리 중')
    .replace(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[^\s,.]*\s*요청이/g, '요청이')
    .replace(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[^\s,.]*/g, '요청')
    .replace(/\s*\(\d{3}\)/g, '')
    .replace(/\bev-\d+\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildCsReply(session: Session, core: DiagnosisCoreBase, primary: Finding | null, findings: Finding[]): CsReply {
  const subject = `${session.appName} 문의 주신 내용 확인 결과 안내`;
  const lines: string[] = [];
  lines.push('안녕하세요, 고객님.');
  lines.push('이용에 불편을 드려 죄송합니다. 남겨 주신 문의 내용을 확인했습니다.');
  lines.push('');
  if (!primary) {
    lines.push('문의하신 내용과 세션 기록을 확인했지만, 자동 분석에서는 뚜렷한 오류가 확인되지 않았습니다.');
    lines.push('번거로우시겠지만 문제가 발생한 화면과 시각, 사용하신 기기·브라우저 정보를 알려 주시면 다시 확인하겠습니다.');
    lines.push('');
    lines.push('추가로 궁금하신 점이 있으면 이 메시지에 답변해 주세요.');
    lines.push('감사합니다.');
    return { subject, body: lines.join('\n') };
  }

  lines.push('확인된 내용은 다음과 같습니다.');
  lines.push(`- ${customerFriendlyText(core.csSummary[0])}`);
  lines.push(`- ${customerFriendlyText(core.csSummary[1])}`);
  lines.push('');
  lines.push('안내드릴 사항은 다음과 같습니다.');
  for (const line of csCustomerGuidance(findings)) lines.push(line);
  lines.push('');
  lines.push('추가로 궁금하신 점이나 확인이 필요하신 내용이 있으면 이 메시지에 답변해 주세요.');
  lines.push('감사합니다.');
  return { subject, body: lines.join('\n') };
}

function buildIssueDraft(
  session: Session,
  findings: Finding[],
  core: DiagnosisCoreBase,
  fixPatch: FixPatch,
  primary: Finding | null,
  titleOverride: string | null,
  labels: string[],
): IssueDraft {
  return {
    title: titleOverride ? truncate(titleOverride, 110) : buildIssueTitle(core),
    body: buildIssueBody(session, findings, core, fixPatch, primary),
    labels: [...new Set(labels)],
  };
}

/**
 * 결정론적 실무 산출물 일체를 만든다.
 * - 시나리오가 판별되면(사전 세션 5종·라이브 샌드박스 3종) 실제 핸들러 코드 기준 플레이북을 사용
 * - 그 외(외부 로그·임의 세션)는 근본 원인 규칙별 범용 템플릿에 실제 엔드포인트·상태코드를 채워 사용
 */
export function buildFallbackWorkflow(
  session: Session,
  findings: Finding[],
  core: DiagnosisCoreBase,
  primary: Finding | null,
): DiagnosisWorkflow {
  const scenarioKey = detectScenarioKey(session);
  // 장애 신호가 없는 세션에는 시나리오 버그 패치를 제안하지 않고 계측 보강(quiet) 템플릿을 쓴다
  const playbook = primary ? getPlaybook(scenarioKey) : null;
  const endpoint = resolveEndpointInfo(session, findings, primary);
  const related = relatedEventIds(session, findings, primary);
  const reason = `${playbook?.patchReason ?? GENERIC_TEMPLATES[primary?.rule ?? 'quiet'].reason} 세션 근거: ${evidenceSummary(primary)}`;

  let fixPatch: FixPatch;
  let regressionTest: RegressionTest;
  let issueDraft: IssueDraft;

  if (playbook) {
    const before = playbook.before;
    const after = playbook.after;
    fixPatch = {
      title: playbook.patchTitle,
      filePath: playbook.filePath,
      reason,
      before,
      after,
      diff: createUnifiedDiff(playbook.filePath, before, after),
      relatedEventIds: related,
    };
    regressionTest = {
      framework: playbook.testFramework,
      title: playbook.testTitle,
      filePath: playbook.testFilePath,
      summary: playbook.testSummary,
      code: playbook.testCode,
      relatedEventIds: related,
    };
    issueDraft = buildIssueDraft(session, findings, core, fixPatch, primary, playbook.issueTitle, playbook.labels);
  } else {
    const template = GENERIC_TEMPLATES[primary?.rule ?? 'quiet'];
    const before = fillPlaceholders(template.before, endpoint);
    const after = fillPlaceholders(template.after, endpoint);
    fixPatch = {
      title: template.title,
      filePath: template.filePath,
      reason,
      before,
      after,
      diff: createUnifiedDiff(template.filePath, before, after),
      relatedEventIds: related,
    };
    regressionTest = {
      framework: 'vitest',
      title: template.testTitle,
      filePath: template.testFilePath,
      summary: template.testSummary,
      code: fillPlaceholders(template.testCode, endpoint),
      relatedEventIds: related,
    };
    issueDraft = buildIssueDraft(session, findings, core, fixPatch, primary, null, template.labels);
  }

  const csReply = buildCsReply(session, core, primary, findings);
  return { fixPatch, regressionTest, issueDraft, csReply };
}

