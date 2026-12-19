import { exportSessionJsonCompact } from './session-export.ts';
import type { Session } from './types.ts';

/**
 * ReplayLens SDK 자동 캡처·전송 옵션.
 *
 * 장애 신호가 발생하면 쿨다운을 두고 최근 링 버퍼(maxEvents)를 포함한 세션을 자동 스냅샷해
 * onCapture 콜백과 endpoint(백그라운드 이탈 시 sendBeacon, 그 외 fetch POST)로 내보낸다.
 */
export type AutoReportTrigger = 'error' | '5xx' | '401';

export interface SessionSendError {
  session: Session;
  endpoint: string;
  reason: string;
}

export interface AutoReportOptions {
  /** 자동 캡처를 실행할 장애 신호 (기본: ['error', '5xx', '401']). 빈 배열이면 자동 트리거를 끈다. */
  on?: AutoReportTrigger[];
  /** 설정하면 캡처된 세션을 이 주소로 자동 전송한다 (64KB 이하 백그라운드 이탈 시 sendBeacon, 그 외 fetch POST) */
  endpoint?: string;
  /** 같은 장애가 연달아 터질 때 중복 전송을 막는 최소 간격 ms (기본 10000) */
  cooldownMs?: number;
  /** 캡처 세션이 만들어질 때 호출된다. 앱 내 배너·백그라운드 전송 등에 사용 */
  onCapture?: (session: Session) => void;
  /** 자동 전송이 실패했을 때 호출된다 (세션은 localStorage 보류 큐에 저장되어 다음 기회에 재전송됨) */
  onSendError?: (error: SessionSendError) => void;
  /** true 면 pagehide·visibilitychange(hidden) 시점에 현재 세션도 flush 한다 (기본 false). 보류 큐는 항상 flush 된다. */
  flushOnHide?: boolean;
}

export const DEFAULT_AUTO_REPORT_TRIGGERS: AutoReportTrigger[] = ['error', '5xx', '401'];
export const DEFAULT_AUTO_REPORT_COOLDOWN_MS = 10_000;

/** sendBeacon / fetch keepalive 의 브라우저 공통 페이로드 상한 (64KB) */
export const BEACON_MAX_BYTES = 64 * 1024;

export interface SendSessionOptions {
  fetchImpl?: typeof fetch;
  win?: Window & typeof globalThis;
  /** true(페이지 이탈·백그라운드)일 때만 64KB 이하 페이로드에 sendBeacon 을 사용한다 */
  background?: boolean;
}

export interface PendingQueueOptions {
  win?: Window & typeof globalThis;
  storage?: Storage;
}

export interface PendingSessionEntry {
  id: string;
  endpoint: string;
  queuedAt: string;
  session: Session;
}

export const PENDING_SESSIONS_KEY = 'replaylens:pending-sessions:v1';
export const PENDING_SESSIONS_MAX_ENTRIES = 8;
export const PENDING_SESSIONS_MAX_BYTES = 512 * 1024;

function byteLength(text: string): number {
  try {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  } catch {
    /* ignore */
  }
  try {
    if (typeof Blob !== 'undefined') return new Blob([text]).size;
  } catch {
    /* ignore */
  }
  return text.length;
}

function resolveWin(options: { win?: Window & typeof globalThis }): (Window & typeof globalThis) | undefined {
  return options.win ?? (typeof window !== 'undefined' ? window : undefined);
}

function resolveStorage(options: PendingQueueOptions): Storage | null {
  if (options.storage) return options.storage;
  const win = resolveWin(options);
  if (!win) return null;
  try {
    // Private Mode / 샌드박스 iframe 등에서는 localStorage 접근 자체가 throw 할 수 있다
    return win.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * 캡처된 세션을 endpoint 로 전송한다.
 * 1) background(페이지 이탈·백그라운드)이고 64KB 이하일 때만 navigator.sendBeacon 사용
 * 2) 초과하거나 sendBeacon 이 false/미지원(일부 WebView)이면 fetch POST (64KB 이하는 keepalive: true)
 * 3) keepalive 전송이 예외로 실패하면 keepalive 없이 한 번 더 시도
 */
export async function sendSession(session: Session, endpoint: string, options: SendSessionOptions = {}): Promise<boolean> {
  if (!endpoint) return false;
  let payload: string;
  try {
    payload = exportSessionJsonCompact(session);
  } catch {
    return false;
  }
  const win = resolveWin(options);
  const bytes = byteLength(payload);
  const beacon =
    win && win.navigator && typeof win.navigator.sendBeacon === 'function' ? win.navigator.sendBeacon.bind(win.navigator) : undefined;
  if (options.background === true && beacon && bytes <= BEACON_MAX_BYTES) {
    try {
      const body = typeof Blob !== 'undefined' ? new Blob([payload], { type: 'application/json' }) : payload;
      if (beacon(endpoint, body)) return true;
    } catch {
      /* 전송 실패 시 fetch 로 폴백 */
    }
  }
  const fetchImpl =
    options.fetchImpl ??
    (win && typeof win.fetch === 'function' ? win.fetch.bind(win) : typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) return false;
  const small = bytes <= BEACON_MAX_BYTES;

  const post = async (keepalive: boolean): Promise<{ ok: boolean; threw: boolean }> => {
    try {
      const init: RequestInit = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      };
      if (keepalive) init.keepalive = true;
      const res = await fetchImpl(endpoint, init);
      return { ok: Boolean(res && res.ok), threw: false };
    } catch {
      return { ok: false, threw: true };
    }
  };

  const first = await post(small);
  if (first.ok) return true;
  // keepalive 는 일부 WebView·64KB 경계에서 예외를 던진다 → keepalive 없이 재시도
  if (small && first.threw) {
    const retry = await post(false);
    return retry.ok;
  }
  return false;
}

function readQueue(storage: Storage | null): PendingSessionEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PENDING_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PendingSessionEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as PendingSessionEntry).endpoint === 'string' &&
        typeof (item as PendingSessionEntry).id === 'string' &&
        Boolean((item as PendingSessionEntry).session) &&
        typeof (item as PendingSessionEntry).session === 'object',
    );
  } catch {
    return [];
  }
}

function writeQueue(storage: Storage | null, entries: PendingSessionEntry[]): boolean {
  if (!storage) return false;
  try {
    if (entries.length === 0) storage.removeItem(PENDING_SESSIONS_KEY);
    else storage.setItem(PENDING_SESSIONS_KEY, JSON.stringify(entries));
    return true;
  } catch {
    // QuotaExceeded / Private Mode — 재시도 없이 포기
    return false;
  }
}

/**
 * 전송 실패한 세션을 localStorage 보류 큐에 저장한다.
 * Private Mode·QuotaExceeded·용량 초과는 조용히 실패(false)로 돌려준다.
 */
export function enqueuePendingSession(session: Session, endpoint: string, options: PendingQueueOptions = {}): boolean {
  const storage = resolveStorage(options);
  if (!storage) return false;
  let entry: PendingSessionEntry;
  try {
    entry = {
      id: `${session.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      endpoint,
      queuedAt: new Date().toISOString(),
      session,
    };
    if (byteLength(JSON.stringify(entry)) > PENDING_SESSIONS_MAX_BYTES) return false;
  } catch {
    return false;
  }
  const queue = readQueue(storage).filter((item) => item.session.id !== entry.session.id || item.endpoint !== entry.endpoint);
  queue.push(entry);
  while (queue.length > PENDING_SESSIONS_MAX_ENTRIES) queue.shift();
  const totalBytes = () => {
    try {
      return byteLength(JSON.stringify(queue));
    } catch {
      return PENDING_SESSIONS_MAX_BYTES + 1;
    }
  };
  while (queue.length > 1 && totalBytes() > PENDING_SESSIONS_MAX_BYTES) queue.shift();
  return writeQueue(storage, queue);
}

export function readPendingSessions(options: PendingQueueOptions = {}): PendingSessionEntry[] {
  return readQueue(resolveStorage(options));
}

export function clearPendingSessions(options: PendingQueueOptions = {}): void {
  writeQueue(resolveStorage(options), []);
}

export interface FlushPendingOptions extends PendingQueueOptions {
  fetchImpl?: typeof fetch;
  /** 보류 큐 전송에도 background(beacon 우선) 모드를 쓸지 (기본 true) */
  background?: boolean;
}

/**
 * localStorage 보류 큐에 쌓인 미전송 세션을 flush 한다.
 * 성공한 항목만 큐에서 제거하고, 남은 항목 수를 돌려준다.
 */
export async function flushPendingSessions(endpoint?: string, options: FlushPendingOptions = {}): Promise<number> {
  const storage = resolveStorage(options);
  if (!storage) return 0;
  const queue = readQueue(storage);
  if (queue.length === 0) return 0;
  const remaining: PendingSessionEntry[] = [];
  let sent = 0;
  let failed = false;
  for (const entry of queue) {
    if (endpoint && entry.endpoint !== endpoint) {
      remaining.push(entry);
      continue;
    }
    if (failed) {
      remaining.push(entry);
      continue;
    }
    const ok = await sendSession(entry.session, entry.endpoint, {
      fetchImpl: options.fetchImpl,
      win: options.win,
      background: options.background ?? true,
    });
    if (ok) sent += 1;
    else {
      failed = true;
      remaining.push(entry);
    }
  }
  writeQueue(storage, remaining);
  return sent;
}
