import { copyTextToClipboard } from './clipboard.ts';

/** 인앱 브라우저(카카오톡·인스타그램·네이버 인앱, iOS WKWebView, Android WebView) 판별 */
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

export type DownloadOutcome = 'download' | 'share' | 'new-tab' | 'clipboard' | 'cancelled' | 'failed';

interface DownloadOptions {
  userAgent?: string | null;
  /** true 면 일반 브라우저에서도 공유 API 를 먼저 시도한다 */
  preferShare?: boolean;
}

/**
 * 브라우저에서 문자열을 파일로 다운로드시킨다.
 * - 일반 브라우저: `<a download>` + Blob URL
 * - 인앱 브라우저/WebView: navigator.share(File) → Blob URL 새 탭 → 클립보드 순으로 폴백
 */
export async function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string,
  options: DownloadOptions = {},
): Promise<DownloadOutcome> {
  if (typeof document === 'undefined') return 'failed';
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const ua = options.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : null);
  const inApp = isInAppBrowser(ua);

  if (inApp || options.preferShare) {
    // 1) Web Share API (파일 공유)
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const shareFile = typeof File !== 'undefined' ? new File([blob], filename, { type: mimeType.split(';')[0] || mimeType }) : null;
        const canShareFile = !shareFile || typeof navigator.canShare !== 'function' || navigator.canShare({ files: [shareFile] });
        if (shareFile && canShareFile) {
          await navigator.share({ files: [shareFile], title: filename });
          URL.revokeObjectURL(url);
          return 'share';
        }
      }
    } catch (error) {
      if (error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError') {
        URL.revokeObjectURL(url);
        return 'cancelled';
      }
      /* 공유 실패 → 다음 폴백 */
    }
    // 2) 새 탭에서 Blob URL 열기
    try {
      const opened = typeof window !== 'undefined' && typeof window.open === 'function' ? window.open(url, '_blank') : null;
      if (opened) {
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return 'new-tab';
      }
    } catch {
      /* ignore */
    }
    URL.revokeObjectURL(url);
    // 3) 클립보드 복사
    if (await copyTextToClipboard(content)) return 'clipboard';
    return 'failed';
  }

  if (typeof HTMLAnchorElement !== 'undefined' && !('download' in HTMLAnchorElement.prototype)) {
    URL.revokeObjectURL(url);
    if (await copyTextToClipboard(content)) return 'clipboard';
    return 'failed';
  }
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'download';
}

export function slugifyForFilename(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9가-힣]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'session'
  );
}

/** 다운로드 폴백 결과를 사용자에게 알려 줄 안내 문구 (정상 다운로드는 null) */
export function downloadOutcomeMessage(outcome: DownloadOutcome): { tone: 'ok' | 'info' | 'error'; text: string } | null {
  switch (outcome) {
    case 'share':
      return { tone: 'info', text: '공유 시트로 파일을 전달했습니다. 저장할 앱을 선택해 주세요.' };
    case 'new-tab':
      return { tone: 'info', text: '새 탭에서 파일을 열었습니다. 공유·저장 버튼을 이용해 주세요.' };
    case 'clipboard':
      return { tone: 'info', text: '이 브라우저에서는 파일 다운로드가 제한되어 파일 내용을 클립보드에 복사했습니다.' };
    case 'failed':
      return { tone: 'error', text: '파일을 저장하지 못했습니다. 인앱 브라우저라면 기본 브라우저에서 다시 시도해 주세요.' };
    default:
      return null;
  }
}
