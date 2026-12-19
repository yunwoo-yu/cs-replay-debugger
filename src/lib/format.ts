import type { FindingRule, NetworkEvent, Session, SessionEvent, StateEvent, UiSnapshot } from './types.ts';

/** ms → "0:13.2" 형태의 타임코드 */
export function formatClock(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSeconds = safe / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`;
}

/** ms → "2.8초" */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}초`;
}

export function shortUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl, 'http://localhost');
    return url.pathname + (url.search ? url.search : '');
  } catch {
    return rawUrl;
  }
}

export function pathnameOf(rawUrl: string): string {
  try {
    return new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    return rawUrl;
  }
}

/** 경로 + (마스킹된) 쿼리스트링. 중복 요청 판별 키처럼 쿼리 의미가 필요한 곳에 쓴다. */
export function pathWithSearchOf(rawUrl: string): string {
  try {
    const url = new URL(rawUrl, 'http://localhost');
    return `${url.pathname}${url.search}`;
  } catch {
    return rawUrl;
  }
}

/** 민감 쿼리 키 패턴 (SDK masking.ts 와 같은 규칙, 서버 공용 번들용 경량 복제) */
const SENSITIVE_QUERY_KEY_PATTERN =
  /(pass(word|wd|phrase)?|pwd|secret|token|authorization|auth|cookie|session|rrno|resident|ssn|card|cvc|cvv|account|phone|tel|mobile|birth|otp|one[_-]?time|cc-(?:number|name|exp|csc|cvv|type)|credit[_-]?card|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|주민|비밀번호|계좌|카드|인증번호)/i;

/** 경로 + 쿼리스트링 중 민감 키의 값만 [REDACTED] 로 치환한 형태 (중복 요청 판별 키용) */
export function maskedPathWithSearchOf(rawUrl: string): string {
  try {
    const url = new URL(rawUrl, 'http://localhost');
    let search = url.search;
    if (search !== '') {
      search = search.replace(/([?&])([^=&#]+)=([^&#]*)/g, (match, sep: string, rawKey: string) => {
        let key = rawKey;
        try {
          key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
        } catch {
          /* 그대로 사용 */
        }
        if (/^token[_-]?type$/i.test(key)) return match;
        if (!SENSITIVE_QUERY_KEY_PATTERN.test(key)) return match;
        return `${sep}${rawKey}=[REDACTED]`;
      });
    }
    return `${url.pathname}${search}`;
  } catch {
    return rawUrl;
  }
}

export function hostOf(rawUrl: string): string {
  try {
    return new URL(rawUrl, 'http://localhost').host;
  } catch {
    return '';
  }
}

export function statusTone(status: number | null, error?: string | null): 'ok' | 'redirect' | 'client' | 'server' | 'pending' {
  if (status === null) return 'pending';
  if (status === 0 || error || status >= 500) return 'server';
  if (status >= 400) return 'client';
  if (status >= 300) return 'redirect';
  return 'ok';
}

export const RULE_LABELS: Record<FindingRule, string> = {
  auth_failure: '인증 실패',
  server_error: '서버 오류',
  client_error: '요청 거절',
  duplicate_request: '중복 요청',
  network_delay: '지연',
  state_mismatch: '상태 불일치',
  unhandled_error: 'Unhandled Error',
};

export const RULE_COLORS: Record<FindingRule, string> = {
  auth_failure: '#b42318',
  server_error: '#b42318',
  client_error: '#b54708',
  duplicate_request: '#b42318',
  network_delay: '#b54708',
  state_mismatch: '#b42318',
  unhandled_error: '#b42318',
};

export function eventTone(event: SessionEvent): string {
  if (event.type === 'network') {
    const tone = statusTone(event.status, event.error);
    if (tone === 'ok') return '#a1a1aa';
    if (tone === 'redirect') return '#a1a1aa';
    if (tone === 'client') return '#b54708';
    if (tone === 'server') return '#b42318';
    return '#d4d4d8';
  }
  if (event.type === 'console') return event.level === 'error' ? '#b42318' : event.level === 'warn' ? '#b54708' : '#a1a1aa';
  if (event.type === 'error') return '#b42318';
  if (event.type === 'click') return '#71717a';
  if (event.type === 'input') return '#71717a';
  if (event.type === 'route') return '#a1a1aa';
  if (event.type === 'state') return '#a1a1aa';
  return '#a1a1aa';
}

export function describeEvent(event: SessionEvent): string {
  switch (event.type) {
    case 'click':
      return `"${event.label}" 클릭`;
    case 'input':
      return `${event.label} ${event.sensitive ? '입력(마스킹)' : '입력'}: ${event.value}`;
    case 'route':
      return `화면 이동 → ${event.path}`;
    case 'network':
      return `${event.method} ${shortUrl(event.url)}`;
    case 'console':
      return `console.${event.level} — ${event.message}`;
    case 'error':
      return event.kind === 'uncaught' ? `Uncaught Error — ${event.message}` : `Unhandled Rejection — ${event.message}`;
    case 'state':
      return stateEventSummary(event);
  }
}

export function stateEventSummary(event: StateEvent): string {
  if (event.diff.length === 0) return `상태 스냅샷 · ${event.snapshot.screen}`;
  const first = event.diff[0];
  if (!first) return `상태 변경 · ${event.snapshot.screen}`;
  const rest = event.diff.length > 1 ? ` 외 ${event.diff.length - 1}건` : '';
  if (first.kind === 'added') return `${first.label}: ${first.after ?? ''}${rest}`;
  if (first.kind === 'removed') return `${first.label} 제거${rest}`;
  return `${first.label}: ${first.before ?? '—'} → ${first.after ?? '—'}${rest}`;
}

export function networkEventLabel(event: NetworkEvent): string {
  const status = event.status === null ? '진행 중' : event.status === 0 ? '오류' : String(event.status);
  return `${event.method} ${pathnameOf(event.url)} → ${status} (${formatDuration(event.durationMs)})`;
}

/** 시간 t 시점까지의 마지막 상태 스냅샷 (없으면 initialState) */
export function snapshotAt(session: Session, timeMs: number): UiSnapshot {
  let current = session.initialState;
  for (const event of session.events) {
    if (event.type === 'state' && event.t <= timeMs) current = event.snapshot;
  }
  return current;
}

/** 시간 t 시점까지의 마지막 state 이벤트 */
export function lastStateEventAt(session: Session, timeMs: number): StateEvent | null {
  let current: StateEvent | null = null;
  for (const event of session.events) {
    if (event.type === 'state' && event.t <= timeMs) current = event;
  }
  return current;
}

/** 시간 t 시점 이전(포함)의 직전 상태 스냅샷 (diff 표시용) */
export function previousSnapshotBefore(session: Session, timeMs: number): UiSnapshot | null {
  let previous: UiSnapshot | null = null;
  let current: UiSnapshot = session.initialState;
  for (const event of session.events) {
    if (event.type === 'state' && event.t <= timeMs) {
      previous = current;
      current = event.snapshot;
    }
  }
  return previous;
}

export function sessionLastEventT(session: Session): number {
  return session.events.reduce((max, event) => Math.max(max, event.t), 0);
}

export function actorLabel(audience: 'dev' | 'cs' | 'product'): string {
  if (audience === 'dev') return '개발';
  if (audience === 'cs') return 'CS·운영';
  return '기획·모니터링';
}
