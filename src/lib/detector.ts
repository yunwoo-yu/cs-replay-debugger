import { formatClock, formatDuration, maskedPathWithSearchOf, pathnameOf, shortUrl } from './format.ts';
import type {
  Finding,
  FindingSeverity,
  NetworkEvent,
  Session,
  SessionEvent,
  StateEvent,
  UiSnapshot,
} from './types.ts';

/**
 * 결정론적 패턴 탐지기.
 *
 * 같은 세션을 몇 번 넣어도 같은 결과가 나오는 순수 함수다. AI 호출 전에
 * "무엇이 언제 문제였는지"를 코드로 확정해 두어, AI는 이 증거 위에서 요약·해설만 하게 한다.
 * 클라이언트(타임라인 마커)와 서버(진단 프롬프트)가 같은 함수를 사용한다.
 *
 * 핵심 6규칙 + 비인증 4xx:
 *   1. auth_failure      401/403 인증 실패
 *   2. server_error      5xx 서버 오류
 *   3. client_error      401/403 을 제외한 4xx 요청 거절 (만료·재고 부족·중복 접수 등)
 *   4. duplicate_request 같은 요청이 짧은 간격으로 반복 (따닥 클릭·재시도 폭주)
 *   5. network_delay     2초 이상 걸린 응답 (타임아웃·게이트웨이 지연)
 *   6. state_mismatch    서버 응답과 화면 상태 불일치
 *   7. unhandled_error   Uncaught Error / Unhandled Rejection
 */

export const DELAY_THRESHOLD_MS = 2000;
export const DUPLICATE_WINDOW_MS = 1500;
export const DUPLICATE_GET_WINDOW_MS = 800;
export const STATE_MISMATCH_PERSIST_MS = 2500;
const MISMATCH_LOOKBACK_MS = 4000;

const STATE_SUCCESS_VALUES = new Set(['PAID', 'COMPLETED', 'ACTIVE', 'SUCCESS', 'DONE', 'APPROVED']);

const PENDING_TOKENS = ['미반영', '확인 중', '대기', '처리 중', '진행 중', '로딩', 'pending', 'processing', 'in_progress', 'loading'];
const FAILURE_TOKENS = ['실패', '오류', '에러', '미완료', 'failed', 'failure', 'error'];
const SUCCESS_TOKENS = ['완료', '성공', '승인됨', '활성', 'active', 'paid', 'completed', 'success', 'done', 'approved'];

export type ValueClass = 'success' | 'pending' | 'failure' | null;

export function classifyStatusValue(value: string | null | undefined): ValueClass {
  if (!value) return null;
  const normalized = value.toLowerCase();
  if (PENDING_TOKENS.some((token) => normalized.includes(token))) return 'pending';
  if (FAILURE_TOKENS.some((token) => normalized.includes(token))) return 'failure';
  if (SUCCESS_TOKENS.some((token) => normalized.includes(token))) return 'success';
  return null;
}

export function isStatusKey(key: string): boolean {
  return /(상태|status|진행|단계|결과|result|처리|step|state)/i.test(key);
}

function isFailureNetwork(event: NetworkEvent): boolean {
  if (event.status === null) return false;
  return event.status === 0 || event.status >= 400;
}

function completionOf(event: NetworkEvent): number {
  return event.t + (event.durationMs ?? 0);
}

function isWriteMethod(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

function parseJsonObject(text: string | null | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    /* not json — 절단된 JSON 은 아래에서 상태 키만 안전하게 건진다 */
  }
  // sanitizeBody 등으로 잘려 JSON.parse 가 실패해도 상태·메시지 키는 추출한다
  const partial: Record<string, unknown> = {};
  const pair = /"(status|state|result|message|error|detail|paid|approved|completed)"\s*:\s*("(?:[^"\\]|\\.)*"|true|false|null|-?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  let count = 0;
  while ((match = pair.exec(text)) !== null && count < 20) {
    count += 1;
    const key = match[1];
    const rawValue = match[2];
    if (!key || rawValue === undefined) continue;
    try {
      partial[key] = JSON.parse(rawValue) as unknown;
    } catch {
      /* ignore */
    }
  }
  return Object.keys(partial).length > 0 ? partial : null;
}

function responseMessage(body: string | null | undefined): string | null {
  const json = parseJsonObject(body);
  if (!json) return null;
  const message = json.message ?? json.error ?? json.detail;
  return typeof message === 'string' && message.trim() !== '' ? message.trim() : null;
}

/** 2xx 응답 본문이 "처리 완료"를 뜻하는지 판별한다 (status/state/result 또는 불리언 플래그) */
function findSuccessSignal(value: unknown, depth = 0): { ok: boolean; detail: string } {
  if (depth > 4 || value === null || typeof value !== 'object') return { ok: false, detail: '' };
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 50)) {
      const found = findSuccessSignal(item, depth + 1);
      if (found.ok) return found;
    }
    return { ok: false, detail: '' };
  }
  const record = value as Record<string, unknown>;
  for (const key of ['status', 'state', 'result']) {
    const field = record[key];
    if (typeof field === 'string' && STATE_SUCCESS_VALUES.has(field.toUpperCase())) {
      return { ok: true, detail: `${key}=${field.toUpperCase()}` };
    }
  }
  for (const key of ['paid', 'approved', 'completed']) {
    if (record[key] === true) return { ok: true, detail: `${key}=true` };
  }
  // { data: { status: 'PAID' } } 같은 중첩 응답도 확인한다
  for (const child of Object.values(record)) {
    const found = findSuccessSignal(child, depth + 1);
    if (found.ok) return found;
  }
  return { ok: false, detail: '' };
}

export function responseIndicatesSuccess(body: string | null | undefined): { ok: boolean; detail: string } {
  const json = parseJsonObject(body);
  if (!json) return { ok: false, detail: '' };
  return findSuccessSignal(json);
}

/** 완료 응답의 본문을 증거용으로 짧게 자른다 */
function bodySnippet(body: string | null | undefined, max = 120): string {
  if (!body) return '';
  return body.length > max ? `${body.slice(0, max)}…` : body;
}

function networkLine(event: NetworkEvent): string {
  const status = event.status === null ? '진행 중' : event.status === 0 ? '오류' : String(event.status);
  const time = formatClock(completionOf(event));
  return `${time} · ${event.method} ${shortUrl(event.url)} → ${status} (${formatDuration(event.durationMs)})`;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function statusFieldsOf(snapshot: UiSnapshot | null | undefined): Array<{ key: string; value: string }> {
  if (!snapshot) return [];
  return Object.entries(snapshot.fields)
    .filter(([key]) => isStatusKey(key))
    .map(([key, value]) => ({ key, value }));
}

const SEVERITY_RANK: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 };

export function detectFindings(session: Session): Finding[] {
  const events = [...session.events].sort((a, b) => a.t - b.t);
  const networks = events.filter((e): e is NetworkEvent => e.type === 'network');
  const stateEvents = events.filter((e): e is StateEvent => e.type === 'state');
  const findings: Array<Omit<Finding, 'id'>> = [];

  // -------------------------------------------------------------------------
  // 1) auth_failure / 2) server_error / 3) client_error
  // -------------------------------------------------------------------------
  const authCount = networks.filter((e) => e.status === 401 || e.status === 403).length;
  for (const net of networks) {
    if (net.status === null) continue;
    const path = pathnameOf(net.url);
    if (net.status === 401 || net.status === 403) {
      const write = isWriteMethod(net.method);
      const severity: FindingSeverity = net.status === 401 && (write || authCount >= 2) ? 'critical' : 'warning';
      const message = responseMessage(net.responseBody);
      findings.push({
        rule: 'auth_failure',
        severity,
        eventId: net.id,
        t: net.t,
        title: net.status === 401 ? `인증 실패 (401) — ${net.method} ${path}` : `접근 권한 없음 (403) — ${net.method} ${path}`,
        summary:
          net.status === 401
            ? `로그인(토큰)이 만료되었거나 인증 정보가 맞지 않아 ${net.method} ${path} 요청이 거절됐습니다.${message ? ` 서버 메시지: "${message}"` : ''}`
            : `이 계정에는 ${net.method} ${path} 권한이 없어 요청이 거절됐습니다.${message ? ` 서버 메시지: "${message}"` : ''}`,
        evidence: [networkLine(net), ...(net.responseBody ? [`응답: ${bodySnippet(net.responseBody)}`] : [])],
        relatedEventIds: [net.id],
      });
      continue;
    }
    if (net.status >= 500) {
      const message = responseMessage(net.responseBody);
      findings.push({
        rule: 'server_error',
        severity: 'critical',
        eventId: net.id,
        t: net.t,
        title: `서버 오류 (${net.status}) — ${net.method} ${path}`,
        summary: `서버 또는 게이트웨이가 ${net.status} 오류를 반환했습니다.${message ? ` 서버 메시지: "${message}"` : ''} 같은 요청이 재시도됐다면 중복 처리 가능성을 함께 확인해야 합니다.`,
        evidence: [networkLine(net), ...(net.responseBody ? [`응답: ${bodySnippet(net.responseBody)}`] : [])],
        relatedEventIds: [net.id],
      });
      continue;
    }
    if (net.status >= 400) {
      const message = responseMessage(net.responseBody);
      findings.push({
        rule: 'client_error',
        severity: 'warning',
        eventId: net.id,
        t: net.t,
        title: `요청 거절 (${net.status}) — ${net.method} ${path}`,
        summary: `${net.method} ${path} 요청이 ${net.status}로 거절됐습니다.${message ? ` 서버 메시지: "${message}"` : ''}`,
        evidence: [networkLine(net), ...(net.responseBody ? [`응답: ${bodySnippet(net.responseBody)}`] : [])],
        relatedEventIds: [net.id],
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4) duplicate_request — method + path + body 가 같은 요청이 짧은 간격으로 반복
  // -------------------------------------------------------------------------
  const groups = new Map<string, NetworkEvent[]>();
  for (const net of networks) {
    // 경로만이 아니라 (이미 마스킹된) 쿼리스트링까지 키에 포함해 검색·페이지네이션 GET 오탐을 막는다
    const key = `${net.method.toUpperCase()} ${maskedPathWithSearchOf(net.url)} ${net.requestBody ?? ''}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(net);
    groups.set(key, bucket);
  }
  for (const bucket of groups.values()) {
    const windowMs = bucket[0]?.method.toUpperCase() === 'GET' ? DUPLICATE_GET_WINDOW_MS : DUPLICATE_WINDOW_MS;
    let cluster: NetworkEvent[] = [];
    const clusters: NetworkEvent[][] = [];
    for (const net of bucket) {
      const last = cluster[cluster.length - 1];
      if (last && net.t - last.t <= windowMs) {
        cluster.push(net);
      } else {
        if (cluster.length >= 2) clusters.push(cluster);
        cluster = [net];
      }
    }
    if (cluster.length >= 2) clusters.push(cluster);

    for (const group of clusters) {
      const anchor = group[1] ?? group[0];
      if (!anchor) continue;
      const first = group[0] ?? anchor;
      const gap = anchor.t - first.t;
      const method = anchor.method.toUpperCase();
      const path = pathnameOf(anchor.url);
      const severity: FindingSeverity = isWriteMethod(method) ? 'critical' : 'warning';
      findings.push({
        rule: 'duplicate_request',
        severity,
        eventId: anchor.id,
        t: anchor.t,
        title: `중복 요청 — ${method} ${path} ×${group.length} (${Math.round(gap)}ms 간격)`,
        summary: `같은 ${method} ${path} 요청이 ${formatDuration(gap)} 간격으로 ${group.length}번 전송됐습니다. 버튼 따닥 클릭, 자동 재시도와 사용자 재시도가 겹쳤거나 in-flight 잠금이 없는 경우에 발생합니다.`,
        evidence: group.map((net) => networkLine(net)),
        relatedEventIds: group.map((net) => net.id),
      });
    }
  }

  // -------------------------------------------------------------------------
  // 5) network_delay
  // -------------------------------------------------------------------------
  for (const net of networks) {
    if (net.durationMs === null || net.durationMs < DELAY_THRESHOLD_MS) continue;
    const severity: FindingSeverity = net.durationMs >= 4000 || net.status === 0 ? 'critical' : 'warning';
    const path = pathnameOf(net.url);
    findings.push({
      rule: 'network_delay',
      severity,
      eventId: net.id,
      t: net.t,
      title: `응답 지연 (${formatDuration(net.durationMs)}) — ${net.method} ${path}`,
      summary: `응답에 ${(net.durationMs / 1000).toFixed(1)}초가 걸렸습니다(기준 2초 초과). 로딩이 길어지면 사용자가 다시 누르거나 화면이 멈춘 것으로 오인할 수 있습니다.`,
      evidence: [networkLine(net), ...(net.responseBody ? [`응답: ${bodySnippet(net.responseBody)}`] : [])],
      relatedEventIds: [net.id],
    });
  }

  // -------------------------------------------------------------------------
  // 6) state_mismatch — (a) 실패 직후 완료 표시, (b) 서버 완료 후 화면 미반영, (c) 서버 완료 후 화면 실패 표시
  // -------------------------------------------------------------------------
  const completedNetworks = networks
    .filter((net) => net.status !== null)
    .sort((a, b) => completionOf(a) - completionOf(b));

  // (a) 상태 변경이 '성공'으로 바뀌었는데 바로 직전 완료 요청이 실패
  for (const stateEvent of stateEvents) {
    const changedSuccessFields = stateEvent.diff.filter((entry) => {
      if (!entry.path.startsWith('fields.') || entry.after === null) return false;
      return isStatusKey(entry.label) && classifyStatusValue(entry.after) === 'success';
    });
    if (changedSuccessFields.length > 0) {
      const latest = [...completedNetworks].reverse().find((net) => completionOf(net) <= stateEvent.t);
      if (latest && isFailureNetwork(latest) && stateEvent.t - completionOf(latest) <= MISMATCH_LOOKBACK_MS) {
        const field = changedSuccessFields[0];
        const path = pathnameOf(latest.url);
        findings.push({
          rule: 'state_mismatch',
          severity: 'critical',
          eventId: stateEvent.id,
          t: stateEvent.t,
          title: `상태 불일치 — 화면은 "${field?.label}: ${field?.after}"인데 직전 ${latest.method} ${path} 는 ${latest.status} 실패`,
          summary: `"${field?.label}"이(가) "${field?.before ?? '—'}"에서 "${field?.after}"(으)로 바뀌었지만, 바로 직전에 완료된 ${latest.method} ${path} 요청은 ${latest.status}로 실패했습니다. 실패 응답인데도 완료 상태로 표시되어 사용자가 성공으로 오인할 수 있습니다.`,
          evidence: [
            networkLine(latest),
            `${formatClock(stateEvent.t)} · 상태 변경: ${field?.label}: ${field?.before ?? '—'} → ${field?.after ?? '—'}`,
            ...(latest.responseBody ? [`요청 응답: ${bodySnippet(latest.responseBody)}`] : []),
          ],
          relatedEventIds: [stateEvent.id, latest.id],
        });
      }
    }
  }

  // (b)/(c) 2xx 응답이 완료(status=PAID 등)를 알렸는데 화면은 미반영이거나 실패 표시
  const successResponses = completedNetworks.filter(
    (net) => net.status !== null && net.status >= 200 && net.status < 300 && responseIndicatesSuccess(net.responseBody).ok,
  );
  const reportedStateAnchors = new Set<string>();
  for (let i = 0; i < successResponses.length; i += 1) {
    const response = successResponses[i];
    if (!response) continue;
    const comp = completionOf(response);
    const info = responseIndicatesSuccess(response.responseBody);

    // 응답이 도착한 순간 화면에 떠 있던 스냅샷
    let activeState: StateEvent | null = null;
    for (const stateEvent of stateEvents) {
      if (stateEvent.t <= comp) activeState = stateEvent;
    }
    const activeSnapshot: UiSnapshot = activeState ? activeState.snapshot : session.initialState;

    // (b) pending 상태로 머문 시간 계산
    const pendingFields = statusFieldsOf(activeSnapshot).filter((field) => classifyStatusValue(field.value) === 'pending');
    if (pendingFields.length > 0) {
      let minPersist = Infinity;
      for (const field of pendingFields) {
        // 이 필드가 같은 값으로 유지되는 마지막 시점 찾기
        let until = Math.max(session.durationMs, comp);
        for (const stateEvent of stateEvents) {
          if (stateEvent.t <= comp) continue;
          const nextValue = stateEvent.snapshot.fields[field.key];
          if (nextValue !== field.value) {
            until = stateEvent.t;
            break;
          }
        }
        minPersist = Math.min(minPersist, until - comp);
      }
      if (minPersist >= STATE_MISMATCH_PERSIST_MS) {
        const anchorId = activeState?.id ?? response.id;
        if (!reportedStateAnchors.has(anchorId)) {
          reportedStateAnchors.add(anchorId);
          const field = pendingFields[0];
          findings.push({
            rule: 'state_mismatch',
            severity: 'critical',
            eventId: anchorId,
            t: activeState?.t ?? response.t,
            title: `상태 불일치 — 서버는 완료(${info.detail})인데 화면은 "${field?.key}: ${field?.value}"로 머묾`,
            summary: `서버 응답이 이미 완료(${info.detail})를 반환했지만 화면은 "${field?.value}" 상태로 ${(minPersist / 1000).toFixed(1)}초 넘게 머물렀습니다. 성공 응답을 받은 재시도·콜백 경로에서 화면 상태를 갱신하지 않았을 가능성이 높습니다.`,
            evidence: [
              networkLine(response),
              `응답: ${bodySnippet(response.responseBody)}`,
              `${formatClock(activeState?.t ?? response.t)} · 화면 상태: ${field?.key} = ${field?.value} (완료 응답 후 ${(minPersist / 1000).toFixed(1)}초 유지)`,
            ],
            relatedEventIds: [response.id, ...(activeState ? [activeState.id] : [])],
          });
        }
      }
    }

    // (c) 이후 상태가 '실패'로 표시 (다음 완료 응답이 나오기 전까지)
    const nextSuccess = successResponses.slice(i + 1).find((net) => completionOf(net) > comp);
    const nextSuccessComp = nextSuccess ? completionOf(nextSuccess) : Infinity;
    for (const stateEvent of stateEvents) {
      if (stateEvent.t <= comp || stateEvent.t >= nextSuccessComp) continue;
      const failureFields = statusFieldsOf(stateEvent.snapshot).filter((field) => classifyStatusValue(field.value) === 'failure');
      if (failureFields.length === 0) continue;
      const field = failureFields[0];
      if (reportedStateAnchors.has(stateEvent.id)) break;
      reportedStateAnchors.add(stateEvent.id);
      findings.push({
        rule: 'state_mismatch',
        severity: 'critical',
        eventId: stateEvent.id,
        t: stateEvent.t,
        title: `상태 불일치 — 서버는 완료(${info.detail})로 응답했는데 화면은 "${field?.key}: ${field?.value}"`,
        summary: `서버가 ${info.detail} 성공 응답을 보냈는데 이후 화면 상태가 "${field?.value}"로 표시됩니다. 이전 실패 응답을 처리하는 콜백이 뒤늦게 실행되어 성공 상태를 덮어썼을 가능성이 있습니다.`,
        evidence: [
          networkLine(response),
          `응답: ${bodySnippet(response.responseBody)}`,
          `${formatClock(stateEvent.t)} · 화면 상태: ${field?.key} = ${field?.value}`,
        ],
        relatedEventIds: [response.id, stateEvent.id],
      });
      break;
    }
  }

  // -------------------------------------------------------------------------
  // 7) unhandled_error
  // -------------------------------------------------------------------------
  for (const event of events as SessionEvent[]) {
    if (event.type === 'error') {
      const firstStack = event.stack?.split('\n').slice(0, 2).join(' ').trim();
      findings.push({
        rule: 'unhandled_error',
        severity: 'critical',
        eventId: event.id,
        t: event.t,
        title: `Unhandled ${event.kind === 'uncaught' ? 'Error' : 'Rejection'} — ${truncate(event.message, 70)}`,
        summary:
          event.kind === 'uncaught'
            ? '처리되지 않은 예외로 화면 렌더링이 중단되거나 일부 기능이 동작하지 않을 수 있습니다.'
            : '비동기 처리 중 잡히지 않은 예외가 발생했습니다. 실패 응답의 필드가 없는데 접근했거나 방어 코드가 누락됐을 가능성이 있습니다.',
        evidence: [event.message, ...(firstStack ? [firstStack] : [])],
        relatedEventIds: [event.id],
      });
    } else if (event.type === 'console' && event.level === 'error' && /^(uncaught|unhandled)/i.test(event.message)) {
      findings.push({
        rule: 'unhandled_error',
        severity: 'warning',
        eventId: event.id,
        t: event.t,
        title: `콘솔 오류 — ${truncate(event.message, 70)}`,
        summary: '콘솔에 Uncaught/Unhandled 오류가 출력됐습니다. 예외가 상위로 전파되지 않도록 방어 처리가 필요합니다.',
        evidence: [event.message],
        relatedEventIds: [event.id],
      });
    }
  }

  // 정렬: 시간 → 심각도 → 규칙 순
  const sorted = findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => {
      if (a.finding.t !== b.finding.t) return a.finding.t - b.finding.t;
      const sev = SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity];
      if (sev !== 0) return sev;
      return a.index - b.index;
    })
    .map(({ finding }, index) => ({ ...finding, id: `F-${String(index + 1).padStart(2, '0')}` }));

  return sorted;
}

export function summarizeFindings(findings: Finding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const finding of findings) {
    counts[finding.rule] = (counts[finding.rule] ?? 0) + 1;
  }
  return counts;
}

export function findingsBySeverity(findings: Finding[], severity: FindingSeverity): Finding[] {
  return findings.filter((finding) => finding.severity === severity);
}
