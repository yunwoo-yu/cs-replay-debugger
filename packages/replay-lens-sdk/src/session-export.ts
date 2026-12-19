import type { Session, SessionExport } from './types.ts';

/** 내려받기 파일명에 쓸 수 있게 앱 이름을 안전한 slug 로 바꾼다. */
export function slugifyForFilename(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9가-힣]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'session'
  );
}

/** 세션 JSON 의 기본 파일명 (예: `replaylens-session-my-app.json`) */
export function sessionFileName(session: Pick<Session, 'appName'>): string {
  return `replaylens-session-${slugifyForFilename(session.appName)}.json`;
}

/**
 * 세션을 ReplayLens가 그대로 복원할 수 있는 래퍼 객체로 만든다.
 * 형식: `{ format: 'cs-replay-session', version: 1, exportedAt, session }`
 */
export function buildSessionExport(session: Session, exportedAt: string = new Date().toISOString()): SessionExport {
  return {
    format: 'cs-replay-session',
    version: 1,
    exportedAt,
    session,
  };
}

/**
 * 세션을 ReplayLens 업로드용 JSON 문자열로 직렬화한다.
 * 이 문자열을 파일로 저장해 ReplayLens에 올리거나 드래그&드롭하면 그대로 리플레이·진단된다.
 */
export function exportSessionJson(session: Session, exportedAt: string = new Date().toISOString()): string {
  return JSON.stringify(buildSessionExport(session, exportedAt), null, 2);
}

/**
 * 브라우저에서 세션 JSON 파일을 내려받는다.
 * DOM/Blob API가 없는 환경(SSR, Node)에서는 아무 일도 하지 않는다.
 */
export function downloadSessionJson(session: Session, fileName: string = sessionFileName(session), exportedAt?: string): void {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const blob = new Blob([exportSessionJson(session, exportedAt)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
