import { exportSessionJson } from './session-export.ts';
import type { Session } from './types.ts';

/**
 * ReplayLens SDK 자동 캡처·전송 옵션.
 *
 * 장애 신호가 발생하면 쿨다운을 두고 최근 링 버퍼(maxEvents)를 포함한 세션을 자동 스냅샷해
 * onCapture 콜백과 endpoint(sendBeacon → fetch keepalive)로 내보낸다.
 */
export type AutoReportTrigger = 'error' | '5xx' | '401';

export interface AutoReportOptions {
  /** 자동 캡처를 실행할 장애 신호 (기본: ['error', '5xx', '401']) */
  on?: AutoReportTrigger[];
  /** 설정하면 캡처된 세션을 이 주소로 자동 전송한다 (navigator.sendBeacon → fetch keepalive) */
  endpoint?: string;
  /** 같은 장애가 연달아 터질 때 중복 전송을 막는 최소 간격 ms (기본 10000) */
  cooldownMs?: number;
  /** 캡처 세션이 만들어질 때 호출된다. 앱 내 배너·백그라운드 전송 등에 사용 */
  onCapture?: (session: Session) => void;
}

export const DEFAULT_AUTO_REPORT_TRIGGERS: AutoReportTrigger[] = ['error', '5xx', '401'];
export const DEFAULT_AUTO_REPORT_COOLDOWN_MS = 10_000;

export interface SendSessionOptions {
  fetchImpl?: typeof fetch;
  win?: Window & typeof globalThis;
}

/**
 * 캡처된 세션을 endpoint 로 전송한다.
 * 1) navigator.sendBeacon 이 있으면 우선 사용(페이지 이탈 중에도 전송됨)
 * 2) 없거나 실패하면 fetch(keepalive: true) 로 POST
 */
export async function sendSession(session: Session, endpoint: string, options: SendSessionOptions = {}): Promise<boolean> {
  const payload = exportSessionJson(session);
  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const beacon =
    win && win.navigator && typeof win.navigator.sendBeacon === 'function' ? win.navigator.sendBeacon.bind(win.navigator) : undefined;
  if (beacon) {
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
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      keepalive: true,
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}
