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
 * 세션을 ReplayLens 업로드용 JSON 문자열로 직렬화한다 (사람이 읽기 좋은 pretty JSON).
 * 이 문자열을 파일로 저장해 ReplayLens에 올리거나 드래그&드롭하면 그대로 리플레이·진단된다.
 */
export function exportSessionJson(session: Session, exportedAt: string = new Date().toISOString()): string {
  return JSON.stringify(buildSessionExport(session, exportedAt), null, 2);
}

/**
 * 자동 전송(sendSession)용 compact JSON. pretty-print 대비 30~60% 작아 64KB 한도에 유리하다.
 */
export function exportSessionJsonCompact(session: Session, exportedAt: string = new Date().toISOString()): string {
  return JSON.stringify(buildSessionExport(session, exportedAt));
}

export type DownloadResult = 'download' | 'share' | 'new-tab' | 'clipboard' | 'cancelled' | 'failed';

/** 인앱 브라우저(카카오톡·인스타그램·네이버·네이버 웨일 인앱, iOS WKWebView, Android WebView) 판별 */
export function isInAppBrowser(userAgent?: string | null): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '') ?? '';
  if (ua === '') return false;
  if (/KAKAOTALK|Instagram|FBAN|FBAV|NAVER\(inapp|NAVER\(|Line\/|MicroMessenger|DaumApps|everytime/i.test(ua)) return true;
  // Android WebView: UA 에 '; wv)' 가 있거나 "Version/4.0 Chrome/.. Mobile Safari/.." 형태를 쓴다
  if (/; wv\)/i.test(ua) || (/Android/i.test(ua) && /\bVersion\/\d/.test(ua) && /Chrome\//i.test(ua))) return true;
  // iOS WKWebView: AppleWebKit 이 있지만 Safari/ 가 없다
  if (/iPhone|iPad|iPod/i.test(ua) && /AppleWebKit/i.test(ua) && !/Safari\//i.test(ua)) return true;
  return false;
}

function copyViaExecCommand(text: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
      textarea.setSelectionRange(0, text.length);
    } catch {
      /* ignore */
    }
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 비HTTPS WebView 등 */
  }
  return copyViaExecCommand(text);
}

/**
 * 텍스트를 파일로 내려받는다.
 * - 일반 브라우저: `<a download>` + Blob URL
 * - 인앱 브라우저/WebView: `<a download>` 가 동작하지 않는 경우가 많아
 *   navigator.share(File) → Blob URL 새 탭 → 클립보드 순으로 폴백한다.
 */
export async function downloadTextWithFallback(
  fileName: string,
  content: string,
  mimeType: string,
  options: { userAgent?: string; win?: Window & typeof globalThis } = {},
): Promise<DownloadResult> {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return 'failed';
  }
  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const blob = new Blob([content], { type: mimeType });
  const inApp = isInAppBrowser(options.userAgent ?? win?.navigator?.userAgent ?? null);

  if (inApp) {
    // 1) Web Share API (파일 공유)
    try {
      const nav = win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined);
      if (nav && typeof nav.share === 'function') {
        const file =
          typeof File !== 'undefined' ? new File([blob], fileName, { type: mimeType.split(';')[0] ?? mimeType }) : null;
        const canShareFile = !file || typeof nav.canShare !== 'function' || nav.canShare({ files: [file] });
        if (file && canShareFile) {
          await nav.share({ files: [file], title: fileName });
          return 'share';
        }
      }
    } catch (error) {
      if (error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError') return 'cancelled';
      /* 공유 실패 → 다음 폴백 */
    }
    // 2) Blob URL 새 탭
    try {
      const url = URL.createObjectURL(blob);
      const opened = win && typeof win.open === 'function' ? win.open(url, '_blank') : null;
      if (opened) {
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return 'new-tab';
      }
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
    // 3) 클립보드
    if (await copyText(content)) return 'clipboard';
    return 'failed';
  }

  // 일반 브라우저: <a download>
  if (typeof HTMLAnchorElement !== 'undefined' && !('download' in HTMLAnchorElement.prototype)) {
    if (await copyText(content)) return 'clipboard';
    return 'failed';
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'download';
}

/**
 * 브라우저에서 세션 JSON 파일을 내려받는다.
 * 인앱 브라우저(카카오/인스타/네이버 인앱, iOS WKWebView, Android WebView)에서는
 * navigator.share → 새 탭 → 클립보드 순으로 폴백한다.
 */
export async function downloadSessionJson(
  session: Session,
  fileName: string = sessionFileName(session),
  exportedAt?: string,
  options: { userAgent?: string; win?: Window & typeof globalThis } = {},
): Promise<DownloadResult> {
  const safeName = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
  return downloadTextWithFallback(safeName, exportSessionJson(session, exportedAt), 'application/json;charset=utf-8', options);
}
