import { detectFindings, isStatusKey, summarizeFindings } from './detector.ts';
import { buildFallbackWorkflow } from './fallback-workflow.ts';
import { RULE_LABELS, formatClock, formatDuration, pathnameOf } from './format.ts';
import type {
  DiagnosisCore,
  DiagnosisCoreBase,
  DiagnoseSeverity,
  Finding,
  FindingRule,
  NetworkEvent,
  RecommendedAction,
  Session,
  SessionEvent,
  SuspectedCause,
} from './types.ts';

/**
 * 결정론적 폴백 진단기.
 *
 * Gemini API 키가 없거나 호출·검증이 실패해도 CS/개발자 모두 쓸 수 있는
 * 구조화 진단을 "규칙 엔진 findings" 에서만 조합해 만든다. 새로운 사실을 지어내지 않고,
 * 세션의 클릭·네트워크·상태 이벤트를 시간순으로 엮어 재현 스텝과 원인을 설명한다.
 */

const RULE_PRIORITY: FindingRule[] = [
  'auth_failure',
  'server_error',
  'client_error',
  'duplicate_request',
  'state_mismatch',
  'network_delay',
  'unhandled_error',
];

const RULE_ORDER_FOR_TEXT: FindingRule[] = [
  'auth_failure',
  'server_error',
  'client_error',
  'duplicate_request',
  'state_mismatch',
  'network_delay',
  'unhandled_error',
];

/** URL 경로에서 주문번호·요청 ID 같은 가변 조각을 :id 로 줄인다 */
export function compactEndpoint(url: string): string {
  const path = pathnameOf(url);
  const compact = path.replace(/([A-Z]{2,}-[A-Za-z0-9-]+|\b\d{4,}\b)/g, ':id');
  return compact.length > 44 ? `${compact.slice(0, 41)}…` : compact;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function networkStatusText(event: NetworkEvent): string {
  if (event.status === null) return '진행 중';
  if (event.status === 0) return event.error ? `오류 (${truncate(event.error, 40)})` : '오류';
  return `${event.status}`;
}

function networkStepText(event: NetworkEvent): string {
  return `${event.method} ${compactEndpoint(event.url)} → ${networkStatusText(event)} (${formatDuration(event.durationMs)})`;
}

function eventMapOf(session: Session): Map<string, SessionEvent> {
  return new Map(session.events.map((event) => [event.id, event]));
}

function isFailedNetwork(event: SessionEvent | undefined): event is NetworkEvent {
  return Boolean(event && event.type === 'network' && event.status !== null && (event.status === 0 || event.status >= 400));
}

function asNetwork(event: SessionEvent | undefined): NetworkEvent | null {
  return event && event.type === 'network' ? event : null;
}

function serverMessageOf(event: NetworkEvent): string | null {
  if (!event.responseBody) return null;
  try {
    const parsed = JSON.parse(event.responseBody) as Record<string, unknown>;
    const message = parsed.message ?? parsed.error;
    return typeof message === 'string' ? message : null;
  } catch {
    return null;
  }
}

/** 근본 원인으로 삼을 findings[0] 선택 */
export function pickPrimaryFinding(session: Session, findings: Finding[]): Finding | null {
  if (findings.length === 0) return null;
  const byId = eventMapOf(session);

  // 1) "실패 직후 화면이 완료로 표시된" 불일치는 그 실패 요청이 진짜 원인
  for (const finding of findings) {
    if (finding.rule !== 'state_mismatch') continue;
    const linkedFailure = finding.relatedEventIds.map((id) => byId.get(id)).find(isFailedNetwork);
    if (linkedFailure) {
      const networkFinding = findings.find((candidate) => candidate.eventId === linkedFailure.id);
      if (networkFinding) return networkFinding;
    }
  }

  // 2) 규칙 우선순위 → 이른 시각 순
  for (const rule of RULE_PRIORITY) {
    const candidates = findings.filter((finding) => finding.rule === rule).sort((a, b) => a.t - b.t);
    if (candidates[0]) return candidates[0];
  }
  return findings[0] ?? null;
}

// ---------------------------------------------------------------------------
// 문장 조합 헬퍼
// ---------------------------------------------------------------------------

interface RulePresence {
  present: FindingRule[];
  has(rule: FindingRule): boolean;
}

function presenceOf(findings: Finding[]): RulePresence {
  const set = new Set(findings.map((finding) => finding.rule));
  const present = RULE_ORDER_FOR_TEXT.filter((rule) => set.has(rule));
  return { present, has: (rule) => set.has(rule) };
}

function lastClickBefore(session: Session, t: number): Extract<SessionEvent, { type: 'click' }> | null {
  let last: Extract<SessionEvent, { type: 'click' }> | null = null;
  for (const event of session.events) {
    if (event.type === 'click' && event.t <= t) last = event;
  }
  if (last) return last;
  // 원인 시점 이전에 클릭이 없으면 세션 내 첫 클릭을 사용
  for (const event of session.events) {
    if (event.type === 'click') return event;
  }
  return null;
}

/** 한국어 조사 선택 (받침 유무): '완료'를 / '승인'을 */
export function particleFor(word: string): string {
  const last = word.charCodeAt(word.length - 1);
  if (last >= 0xac00 && last <= 0xd7a3) {
    return (last - 0xac00) % 28 !== 0 ? '을' : '를';
  }
  return '을(를)';
}

export function withObjectParticle(word: string): string {
  return `${word}${particleFor(word)}`;
}

/** CS 1번째 줄: 고객이 무엇을 하다 멈췄는지 */
function csSituationLine(primary: Finding | null, session: Session, byId: Map<string, SessionEvent>): string {
  if (!primary) {
    return '고객 이용 중 규칙 엔진이 감지한 뚜렷한 오류 신호가 없었습니다.';
  }
  const click = lastClickBefore(session, primary.t);
  const clickLabel = click ? truncate(click.label, 24) : '';
  const prefix = click ? `고객이 "${clickLabel}"${particleFor(clickLabel)} 누른 뒤` : '고객이 화면을 이용하던 중';
  const network = asNetwork(byId.get(primary.eventId));

  if (primary.rule === 'auth_failure' && network) {
    const label = network.status === 401 ? '로그인이 만료(401)되어' : '권한이 없어(403)';
    return `${prefix} ${network.method} ${compactEndpoint(network.url)} 처리에서 ${label} 진행이 멈췄습니다.`;
  }
  if (primary.rule === 'server_error' && network) {
    return `${prefix} ${network.method} ${compactEndpoint(network.url)} 처리 중 서버 오류(${network.status})가 발생했습니다.`;
  }
  if (primary.rule === 'client_error' && network) {
    const message = serverMessageOf(network);
    const reason = message ? ` — "${truncate(message, 40)}"` : '';
    return `${prefix} ${network.method} ${compactEndpoint(network.url)} 요청이 거절(${network.status})됐습니다${reason}.`;
  }
  if (primary.rule === 'duplicate_request') {
    return `${prefix} 같은 요청을 짧은 시간에 여러 번 보내게 됐습니다.`;
  }
  if (primary.rule === 'network_delay' && network) {
    return `${prefix} ${network.method} ${compactEndpoint(network.url)} 응답이 ${formatDuration(network.durationMs)}나 걸려 화면이 오래 멈춰 있었습니다.`;
  }
  if (primary.rule === 'state_mismatch') {
    return `${prefix} 화면에 표시된 상태가 서버가 실제로 처리한 결과와 달랐습니다.`;
  }
  if (primary.rule === 'unhandled_error') {
    return `${prefix} 처리되지 않은 오류가 발생해 화면 동작이 중단됐습니다.`;
  }
  return `${prefix} ${primary.summary}`;
}

/** CS 2번째 줄 대본: 왜 그랬는지 (비개발자 언어) */
function csCauseLine(presence: RulePresence, findings: Finding[]): string {
  const phrases: string[] = [];
  const mismatchFindings = findings.filter((finding) => finding.rule === 'state_mismatch');
  const mismatchText = mismatchFindings
    .map((finding) => {
      if (finding.title.includes('머묾')) return '서버에는 이미 완료로 기록됐지만 화면이 그 응답을 반영하지 못하고 이전 상태로 머물렀습니다';
      if (finding.title.includes('서버는 완료')) return '서버는 성공으로 응답했는데 뒤늦게 도착한 이전 실패 안내가 화면을 "실패"로 덮었습니다';
      return '요청이 실패했는데도 화면은 완료 상태로 바뀌었습니다';
    })
    .find(Boolean);

  if (presence.has('auth_failure')) phrases.push('로그인 유지 시간이 끝난 상태에서 요청이 나갔습니다');
  if (mismatchText) phrases.push(mismatchText);
  if (presence.has('duplicate_request')) {
    const writeDuplicate = findings.some((finding) => finding.rule === 'duplicate_request' && finding.severity === 'critical');
    phrases.push(
      writeDuplicate
        ? '응답을 기다리는 동안 같은 요청이 여러 번 전송됐습니다(버튼 연타 또는 자동 재시도)'
        : '같은 세션 확인 요청이 짧은 간격으로 여러 번 전송됐습니다',
    );
  }
  if (presence.has('server_error')) phrases.push('결제·처리 서버가 일시적으로 오류를 내 응답을 받지 못했습니다');
  if (presence.has('client_error')) phrases.push('주문서 만료·재고 부족·중복 접수 같은 조건 때문에 요청이 거절됐습니다');
  if (presence.has('network_delay')) phrases.push('응답이 2초 넘게 걸려 사용자가 다시 누르거나 화면이 멈춘 것처럼 보였습니다');
  if (presence.has('unhandled_error')) phrases.push('실패 응답에 없는 값을 읽다가 처리되지 않은 오류가 났습니다');

  if (phrases.length === 0) {
    return '규칙 엔진이 확인한 범위에서는 특별한 오류 원인을 찾지 못했습니다.';
  }
  const picked = phrases.slice(0, 3);
  return `${picked.join('. ')}.`;
}

/** CS 3번째 줄: 고객에게 생길 수 있는 일과 지금 해야 할 안내 */
function csImpactLine(presence: RulePresence, findings: Finding[]): string {
  const writeDuplicate = findings.some((finding) => finding.rule === 'duplicate_request' && finding.severity === 'critical');
  if (writeDuplicate) {
    return '같은 요청이 두 번 처리되어 중복 결제·중복 납부가 생겼을 수 있으니, 서버 기준 처리 내역을 확인해 중복 건은 취소·환불을 안내해야 합니다.';
  }
  if (presence.has('state_mismatch')) {
    return '고객 화면에는 완료·실패가 실제와 다르게 보일 수 있으니, 서버에 기록된 실제 상태를 기준으로 안내하고 새로고침 후 재확인을 부탁하세요.';
  }
  if (presence.has('auth_failure')) {
    return '고객에게 다시 로그인한 뒤 재시도를 안내하고, 해당 요청이 실제로 처리됐는지 관리자 화면에서 한 번 확인해 주세요.';
  }
  if (presence.has('server_error')) {
    return '고객에게 잠시 후 다시 시도하도록 안내하고, 같은 요청이 중복 처리되지 않았는지 확인해 주세요.';
  }
  if (presence.has('client_error')) {
    return '고객에게 거절된 사유(만료·재고 부족 등)를 안내하고, 조건을 다시 확인한 뒤 재시도하도록 안내해 주세요.';
  }
  if (presence.has('network_delay')) {
    return '고객에게 처리가 지연되고 있다고 안내하고, 버튼을 연타하지 말고 잠시 기다려 달라고 부탁하세요.';
  }
  if (presence.has('unhandled_error')) {
    return '고객에게 새로고침 후 재시도를 안내하고, 같은 오류가 반복되면 개발팀에 세션 로그와 함께 전달해 주세요.';
  }
  return '고객 제보 내용과 세션 로그를 함께 개발팀에 전달해 상세 확인을 요청해 주세요.';
}

function buildHeadline(primary: Finding | null, presence: RulePresence, findings: Finding[], byId: Map<string, SessionEvent>): string {
  if (!primary) return '결정론적 규칙에서 뚜렷한 장애 신호가 발견되지 않았습니다';

  const network = asNetwork(byId.get(primary.eventId));
  let first: string;
  if (primary.rule === 'auth_failure' && network) {
    first = network.status === 401 ? '로그인(토큰) 만료로 요청이 거절됐습니다' : '권한 부족(403)으로 요청이 거절됐습니다';
  } else if (primary.rule === 'server_error' && network) {
    first = `서버 오류(${network.status})로 요청이 실패했습니다`;
  } else if (primary.rule === 'client_error' && network) {
    const message = serverMessageOf(network);
    first = message ? `요청이 거절됐습니다("${truncate(message, 34)}")` : `요청이 거절됐습니다(${network.status})`;
  } else if (primary.rule === 'duplicate_request') {
    first = '같은 요청이 짧은 간격으로 반복 전송됐습니다';
  } else if (primary.rule === 'network_delay' && network) {
    first = `응답이 ${formatDuration(network.durationMs)} 지연됐습니다`;
  } else if (primary.rule === 'state_mismatch') {
    first = '화면 상태가 서버 응답과 어긋났습니다';
  } else if (primary.rule === 'unhandled_error') {
    first = '처리되지 않은 예외로 화면이 중단됐습니다';
  } else {
    first = primary.title;
  }

  const REST_PHRASES: Partial<Record<FindingRule, { cont: string; final: string }>> = {
    auth_failure: { cont: '로그인(토큰) 만료로 요청이 거절되고', final: '로그인(토큰) 만료로 요청이 거절됐습니다' },
    server_error: { cont: '서버 오류(5xx)가 발생하고', final: '서버 오류(5xx)가 발생했습니다' },
    client_error: { cont: '업무 규칙 거절이 이어지고', final: '업무 규칙 거절이 이어졌습니다' },
    duplicate_request: { cont: '재시도가 겹쳐 같은 요청이 중복 전송되고', final: '재시도가 겹쳐 같은 요청이 중복 전송됐습니다' },
    state_mismatch: { cont: '화면 상태가 서버 응답과 어긋났고', final: '화면 상태가 서버 응답과 어긋났습니다' },
    network_delay: { cont: '응답 지연이 겹치고', final: '응답 지연이 겹쳤습니다' },
    unhandled_error: { cont: '처리되지 않은 예외가 발생하고', final: '처리되지 않은 예외가 발생했습니다' },
  };

  const REST_PREFERENCE: FindingRule[] = [
    'duplicate_request',
    'state_mismatch',
    'server_error',
    'network_delay',
    'unhandled_error',
    'client_error',
    'auth_failure',
  ];
  const restRules = REST_PREFERENCE.filter((rule) => rule !== primary.rule && presence.has(rule)).slice(0, 2);
  const dupFinding = findings.find((finding) => finding.rule === 'duplicate_request');
  const dupCount = dupFinding ? Number(/×(\d+)/.exec(dupFinding.title)?.[1] ?? 2) : 0;

  const rest = restRules.map((rule) => REST_PHRASES[rule]?.cont ?? RULE_LABELS[rule]).filter(Boolean);
  let second = '';
  if (rest.length > 0) {
    const lastRule = restRules[restRules.length - 1];
    const finalPhrase = (lastRule && REST_PHRASES[lastRule]?.final) ?? rest[rest.length - 1] ?? '';
    second = [...rest.slice(0, -1), finalPhrase].join(', ');
  }

  let headline = second ? `${first}. ${second}.` : `${first}.`;
  if (dupCount >= 3) {
    headline = headline.replace('중복 전송됐습니다', `중복 전송됐습니다(총 ${dupCount}회)`);
  }
  return truncate(headline, 190);
}

/** 개발자용 재현 스텝: 클릭·화면 이동·탐지 신호를 시간순으로 엮는다 */
export function buildReproductionSteps(session: Session, findings: Finding[], byId: Map<string, SessionEvent>): string[] {
  interface Candidate {
    t: number;
    weight: number;
    order: number;
    text: string;
  }
  const candidates: Candidate[] = [];
  let order = 0;

  for (const event of session.events) {
    if (event.type === 'click') {
      candidates.push({ t: event.t, weight: 2, order: order++, text: `"${truncate(event.label, 30)}" 클릭` });
    } else if (event.type === 'route') {
      candidates.push({ t: event.t, weight: 1, order: order++, text: `화면 이동 → ${truncate(event.path, 46)}` });
    } else if (event.type === 'input') {
      const value = event.sensitive ? '[REDACTED]' : truncate(event.value, 24);
      candidates.push({ t: event.t, weight: 1, order: order++, text: `${event.label} 입력: ${value}` });
    }
  }

  for (const finding of findings) {
    const event = byId.get(finding.eventId);
    if (!event) continue;
    let text: string;
    if (event.type === 'network') {
      text = `${networkStepText(event)} — ${RULE_LABELS[finding.rule]}: ${truncate(finding.summary, 80)}`;
    } else if (event.type === 'state') {
      const statusEntry = event.diff.find((entry) => entry.path.startsWith('fields.') && isStatusKey(entry.label));
      if (statusEntry) {
        text = `화면 상태 "${statusEntry.label}: ${statusEntry.before ?? '—'} → ${statusEntry.after ?? '—'}" — ${RULE_LABELS[finding.rule]}`;
      } else {
        text = `${finding.title}`;
      }
    } else if (event.type === 'error') {
      text = `Unhandled ${event.kind === 'uncaught' ? 'Error' : 'Rejection'}: ${truncate(event.message, 70)}`;
    } else {
      text = finding.title;
    }
    candidates.push({ t: finding.t, weight: 3, order: order++, text });
  }

  const sorted = candidates.sort((a, b) => a.t - b.t || a.weight - b.weight || a.order - b.order);
  const deduped: Candidate[] = [];
  for (const candidate of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text === candidate.text && Math.abs(prev.t - candidate.t) < 150) continue;
    deduped.push(candidate);
  }

  const MAX_STEPS = 10;
  let chosen = deduped;
  if (deduped.length > MAX_STEPS) {
    const keep = new Set(deduped.map((c, i) => ({ c, i })).sort((a, b) => b.c.weight - a.c.weight || a.i - b.i).slice(0, MAX_STEPS).map((x) => x.i));
    chosen = deduped.filter((_, i) => keep.has(i));
  }

  if (chosen.length === 0) return ['세션에 기록된 클릭·요청 이벤트가 없어 재현 절차를 구성하지 못했습니다.'];
  return chosen.map((c, i) => `${i + 1}. [${formatClock(c.t)}] ${c.text}`);
}

function buildSuspectedCauses(presence: RulePresence, findings: Finding[], byId: Map<string, SessionEvent>): SuspectedCause[] {
  const causes: SuspectedCause[] = [];
  const byRule = (rule: FindingRule) => findings.filter((finding) => finding.rule === rule);

  for (const rule of presence.present) {
    const items = byRule(rule);
    if (items.length === 0) continue;
    const relatedEventIds = [...new Set(items.flatMap((item) => item.relatedEventIds))];
    const first = items[0] as Finding;
    const critical = items.some((item) => item.severity === 'critical');
    const likelihood: SuspectedCause['likelihood'] = critical ? 'high' : items.length >= 2 ? 'medium' : 'low';

    if (rule === 'auth_failure') {
      const statuses = items.map((item) => /\((\d{3})\)/.exec(item.title)?.[1]).filter(Boolean);
      causes.push({
        title: '토큰·세션 만료 상태에서 업무 요청이 먼저 실행됨 (인증 갱신과 요청 순서 경쟁)',
        likelihood,
        evidence: `${items.length}건의 인증 실패(${statuses.join('/')}) — ${truncate(first.evidence[0] ?? first.summary, 110)}`,
        relatedEventIds,
      });
    } else if (rule === 'server_error') {
      const statuses = items.map((item) => /\((\d{3})\)/.exec(item.title)?.[1]).filter(Boolean);
      causes.push({
        title: '업스트림·결제 대행사 오류 또는 게이트웨이 타임아웃 (재시도 시 중복 처리 위험)',
        likelihood,
        evidence: `5xx 응답 ${items.length}건(${statuses.join('/')}) — ${truncate(first.evidence[0] ?? first.summary, 110)}`,
        relatedEventIds,
      });
    } else if (rule === 'client_error') {
      const statuses = items.map((item) => /\((\d{3})\)/.exec(item.title)?.[1]).filter(Boolean);
      causes.push({
        title: '만료된 주문서·재고 부족·중복 접수 같은 업무 규칙에 의한 거절',
        likelihood,
        evidence: `4xx 거절 ${items.length}건(${statuses.join('/')}) — ${truncate(first.summary, 110)}`,
        relatedEventIds,
      });
    } else if (rule === 'duplicate_request') {
      const writeDuplicate = items.some((item) => item.severity === 'critical');
      causes.push({
        title: writeDuplicate
          ? 'in-flight 잠금 없는 제출 버튼과 자동 재시도·사용자 재시도 겹침 (Idempotency-Key 부재)'
          : '같은 조회 요청의 재시도가 겹침 (세션 확인 루프·자동 재시도)',
        likelihood,
        evidence: `${items.length}개 클러스터 — ${truncate(first.title, 100)}`,
        relatedEventIds,
      });
    } else if (rule === 'state_mismatch') {
      const types = items.map((item) => {
        if (item.title.includes('머묾')) return '서버 완료 후 화면 미반영';
        if (item.title.includes('서버는 완료')) return '서버 성공 후 화면 실패 표시';
        return '실패 응답 직후 화면 완료 표시';
      });
      causes.push({
        title: '낙관적 UI 업데이트 또는 성공·실패 콜백의 상태 갱신 누락/경쟁',
        likelihood,
        evidence: `${[...new Set(types)].join(', ')} — ${truncate(first.summary, 110)}`,
        relatedEventIds,
      });
    } else if (rule === 'network_delay') {
      causes.push({
        title: '외부 연동·DB 지연으로 응답이 2초를 초과해 사용자 재시도를 유발',
        likelihood,
        evidence: `${items.length}건 지연 — ${truncate(first.evidence[0] ?? first.summary, 110)}`,
        relatedEventIds,
      });
    } else if (rule === 'unhandled_error') {
      causes.push({
        title: '실패 응답의 누락 필드 접근 등 방어 코드 부족으로 예외가 전파됨',
        likelihood,
        evidence: `${items.length}건 — ${truncate(first.evidence[0] ?? first.summary, 110)}`,
        relatedEventIds,
      });
    }
    void byId;
  }
  return causes;
}

function buildRecommendedActions(presence: RulePresence, findings: Finding[], byId: Map<string, SessionEvent>): RecommendedAction[] {
  const actions: RecommendedAction[] = [];
  const add = (priority: RecommendedAction['priority'], audience: RecommendedAction['audience'], action: string, rationale: string) => {
    if (actions.some((existing) => existing.audience === audience && existing.action === action)) return;
    actions.push({ priority, audience, action, rationale });
  };
  const firstEvidence = (rule: FindingRule): string => findings.find((finding) => finding.rule === rule)?.evidence[0] ?? '';

  if (presence.has('auth_failure')) {
    const authFinding = findings.find((finding) => finding.rule === 'auth_failure');
    const network = asNetwork(byId.get(authFinding?.eventId ?? ''));
    add(
      authFinding?.severity === 'critical' ? 'P0' : 'P1',
      'dev',
      '외부 결제창·다른 탭에서 복귀할 때 토큰 갱신(await refresh)을 끝낸 뒤 업무 API를 호출하고, 401 응답은 갱신 후 1회만 재시도하도록 인터셉터를 통일',
      `${truncate(firstEvidence('auth_failure'), 90)}${network ? ` (${network.status})` : ''}`,
    );
    add('P1', 'cs', '고객에게 다시 로그인 후 재시도를 안내하고, 요청이 서버에 이미 반영됐는지 관리자 화면에서 확인', '인증이 거절돼도 서버 처리(웹훅·다른 탭 로그인)는 완료됐을 수 있음');
  }

  if (presence.has('server_error')) {
    add(
      findings.some((finding) => finding.rule === 'server_error' && finding.severity === 'critical') ? 'P0' : 'P1',
      'dev',
      '5xx·타임아웃 재시도는 지수 백오프로 최대 2회로 제한하고, 쓰기 요청에는 Idempotency-Key를 붙여 서버에서 중복 처리를 거절',
      truncate(firstEvidence('server_error'), 100),
    );
  }

  if (presence.has('client_error')) {
    add(
      'P1',
      'dev',
      '410/409 등 규칙 거절 응답을 화면 상태에 그대로 반영하고, 주문서 재발급·재고 갱신 플로우로 분기해 실패 시 완료 UI를 표시하지 않기',
      truncate(findings.find((finding) => finding.rule === 'client_error')?.summary ?? '', 100),
    );
    add('P1', 'cs', '고객에게 거절 사유(주문서 만료·재고 부족·중복 접수 등)를 그대로 안내하고 재시도 조건을 확인', '규칙 거절은 재시도만으로 해결되지 않는 경우가 있음');
  }

  if (presence.has('duplicate_request')) {
    const dup = findings.find((finding) => finding.rule === 'duplicate_request');
    const writeDuplicate = dup?.severity === 'critical';
    if (writeDuplicate) {
      add(
        'P0',
        'dev',
        '제출 버튼에 요청 중(in-flight) 잠금과 disabled 처리를 추가하고, 같은 method+path+body 요청에 Idempotency-Key를 적용',
        truncate(dup?.title ?? '', 100),
      );
      add(
        'P0',
        'cs',
        '같은 요청이 실제로 두 번 처리됐는지 주문·납부 내역을 조회하고, 중복 건은 취소·환불을 안내',
        '중복 전송이 서버에서 모두 처리됐다면 고객 피해(이중 결제·이중 접수)가 발생할 수 있음',
      );
    } else {
      add(
        'P1',
        'dev',
        '같은 조회 요청의 재시도를 하나로 합치고, 401 이후 자동 재시도 횟수를 제한해 세션 확인 루프를 막기',
        truncate(dup?.title ?? '', 100),
      );
    }
  }

  if (presence.has('state_mismatch')) {
    const mismatch = findings.find((finding) => finding.rule === 'state_mismatch');
    add(
      'P0',
      'dev',
      '성공·실패 응답 후 화면 상태를 서버 응답 기준으로 동기화(실패 시 완료 표시 롤백, 성공 응답 후 재조회 확인)하고 재시도 콜백의 stale closure 제거',
      truncate(mismatch?.title ?? '', 100),
    );
    if (!presence.has('client_error')) {
      add('P1', 'cs', '고객에게 서버 기준 실제 처리 상태를 안내하고, 새로고침 후 상태를 다시 확인해 달라고 요청', '화면 표시와 서버 상태가 달라 고객이 성공·실패를 오인할 수 있음');
    }
  }

  if (presence.has('network_delay')) {
    add(
      'P1',
      'dev',
      '2초 초과 응답에는 로딩·재시도 UX를 분리하고, 버튼 연타 방지와 타임아웃 기준을 명시',
      truncate(firstEvidence('network_delay'), 100),
    );
  }

  if (presence.has('unhandled_error')) {
    add(
      'P1',
      'dev',
      '실패·예외 응답에서 누락될 수 있는 필드 접근을 방어(옵셔널 체이닝·검증)하고 전역 unhandledrejection 리포팅을 연결',
      truncate(firstEvidence('unhandled_error'), 100),
    );
  }

  if (actions.length === 0) {
    add('P1', 'dev', '세션 로그에 누락된 구간(네트워크·콘솔)이 없는지 확인하고, 재현 시 리코더 SDK를 켠 상태로 다시 수집', '규칙 엔진이 감지한 신호가 없습니다');
  } else {
    add(
      'P2',
      'product',
      '401·5xx·중복 요청·상태 불일치 신호를 세션 로그와 함께 모니터링 알림에 연결',
      `이번 세션에서 ${findings.length}건의 신호가 한 흐름에서 감지됨`,
    );
  }

  const priorityRank = { P0: 0, P1: 1, P2: 2 } as const;
  return actions.sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]);
}

function countText(counts: Record<string, number>): string {
  return Object.entries(counts)
    .map(([rule, count]) => `${RULE_LABELS[rule as FindingRule] ?? rule} ${count}건`)
    .join(' · ');
}

function headlineSeverity(findings: Finding[]): DiagnoseSeverity {
  if (findings.some((finding) => finding.severity === 'critical')) return 'critical';
  if (findings.length > 0) return 'high';
  return 'low';
}

function confidenceFor(findings: Finding[], presence: RulePresence): number {
  if (findings.length === 0) return 0.35;
  let confidence = 0.74;
  if (findings.length >= 3) confidence += 0.05;
  if (presence.present.length >= 2) confidence += 0.05;
  if (presence.has('state_mismatch') && (presence.has('auth_failure') || presence.has('server_error') || presence.has('client_error'))) confidence += 0.05;
  if (presence.has('duplicate_request')) confidence += 0.03;
  if (presence.present.every((rule) => rule === 'network_delay' || rule === 'unhandled_error')) confidence -= 0.08;
  return Math.round(Math.min(0.92, Math.max(0.4, confidence)) * 100) / 100;
}

export function buildFallbackDiagnosis(session: Session, findings?: Finding[]): DiagnosisCore {
  const detected = findings ?? detectFindings(session);
  const byId = eventMapOf(session);
  const presence = presenceOf(detected);
  const primary = pickPrimaryFinding(session, detected);

  const csSummary = [csSituationLine(primary, session, byId), csCauseLine(presence, detected), csImpactLine(presence, detected)];
  const headline = buildHeadline(primary, presence, detected, byId);

  const counts = summarizeFindings(detected);
  const primaryEvent = primary ? byId.get(primary.eventId) : undefined;
  const primaryNetwork = asNetwork(primaryEvent);

  let rootCauseTitle: string;
  let causalChain: string;
  if (!primary) {
    rootCauseTitle = '규칙 엔진에서 뚜렷한 장애 신호가 감지되지 않음';
    causalChain = '세션에 기록된 클릭·요청·상태 변경에서 401/5xx·지연·중복·상태 불일치·Uncaught 오류가 확인되지 않았습니다.';
  } else if (primary.rule === 'auth_failure' && primaryNetwork) {
    rootCauseTitle = `로그인(토큰) 만료 상태에서 ${primaryNetwork.method} ${compactEndpoint(primaryNetwork.url)} 요청이 실행됨 (${primaryNetwork.status})`;
    causalChain = '로그인 유지 시간이 끝난 채 요청이 나갔고, 직후 화면 상태가 서버 응답과 어긋나거나 재시도가 겹쳤을 가능성이 높습니다.';
  } else if (primary.rule === 'server_error' && primaryNetwork) {
    rootCauseTitle = `서버·게이트웨이 오류 (${primaryNetwork.status} ${primaryNetwork.method} ${compactEndpoint(primaryNetwork.url)})`;
    causalChain = '서버·게이트웨이가 정상 응답을 주지 못했고, 자동 재시도가 같은 요청을 반복해 중복 처리 위험이 커졌습니다.';
  } else if (primary.rule === 'client_error' && primaryNetwork) {
    const message = serverMessageOf(primaryNetwork);
    rootCauseTitle = `업무 규칙 거절 (${primaryNetwork.status} ${primaryNetwork.method} ${compactEndpoint(primaryNetwork.url)})${message ? ` — "${truncate(message, 40)}"` : ''}`;
    causalChain = '만료·재고 부족 같은 조건에 걸려 요청이 거절됐고, 뒤따르는 화면 갱신·재시도 처리가 꼬였습니다.';
  } else if (primary.rule === 'duplicate_request') {
    rootCauseTitle = `같은 요청 중복 전송 — ${truncate(primary.title.replace('중복 요청 — ', ''), 70)}`;
    causalChain = '응답 대기 중 같은 요청이 반복 전송되어 중복 처리 위험이 생겼습니다.';
  } else if (primary.rule === 'network_delay' && primaryNetwork) {
    rootCauseTitle = `응답 지연 (${primaryNetwork.method} ${compactEndpoint(primaryNetwork.url)}, ${formatDuration(primaryNetwork.durationMs)})`;
    causalChain = '응답이 오래 걸려 사용자가 재시도하거나 로딩 상태가 길어졌습니다.';
  } else if (primary.rule === 'state_mismatch') {
    rootCauseTitle = `서버 응답과 화면 상태 불일치 — ${truncate(primary.title.replace(/^상태 불일치 — /, ''), 70)}`;
    causalChain = '화면에 표시된 상태가 서버 응답과 달라 사용자가 성공·실패를 오인할 수 있습니다.';
  } else if (primary.rule === 'unhandled_error') {
    rootCauseTitle = `처리되지 않은 예외 — ${truncate((primaryEvent as { message?: string } | undefined)?.message ?? primary.title, 70)}`;
    causalChain = '실패 응답을 처리하는 코드에서 예외가 나 화면 동작이 중단됐습니다.';
  } else {
    rootCauseTitle = primary.title;
    causalChain = primary.summary;
  }

  const explanation = primary
    ? `${formatClock(primary.t)} 시점 신호: ${primary.evidence[0] ?? primary.summary}. ${causalChain} 규칙 엔진이 이 세션에서 감지한 신호는 ${countText(counts)}으로, 시간 순서상 하나의 흐름으로 이어집니다.`
    : '세션 이벤트 전반에서 규칙 엔진 기준의 장애 패턴이 발견되지 않았습니다. 고객 제보 내용과 함께 브라우저 개발자 도구의 Network 탭을 다시 확인해 주세요.';

  const timelineHighlights = detected.slice(0, 12).map((finding) => ({
    eventId: finding.eventId,
    t: finding.t,
    label: finding.title,
    why: finding.summary,
  }));

  const base: DiagnosisCoreBase = {
    headline,
    severity: headlineSeverity(detected),
    csSummary,
    rootCause: {
      title: rootCauseTitle,
      confidence: confidenceFor(detected, presence),
      explanation,
      primaryEventId: primary?.eventId ?? '',
    },
    developer: {
      reproductionSteps: buildReproductionSteps(session, detected, byId),
      suspectedCauses: buildSuspectedCauses(presence, detected, byId),
    },
    recommendedActions: buildRecommendedActions(presence, detected, byId),
    timelineHighlights,
  };

  // 결정론적 실무 산출물: 수정 패치 · 회귀 테스트 · GitHub Issue 초안 · CS 회신 문안
  const workflow = buildFallbackWorkflow(session, detected, base, primary);
  return { ...base, ...workflow };
}


