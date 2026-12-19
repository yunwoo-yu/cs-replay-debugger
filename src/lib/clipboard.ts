/**
 * 텍스트를 클립보드에 복사한다.
 * Clipboard API 가 막힌 환경(비HTTPS WebView·권한 없음)에서는 숨은 textarea + execCommand 로 대체하고,
 * 그것도 막히면 선택 가능한 텍스트 폴백 오버레이를 띄운다.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && (typeof window === 'undefined' || window.isSecureContext !== false)) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 권한·비보안 컨텍스트에서는 아래 fallback 으로 */
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    textarea.style.fontSize = '16px';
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
    if (ok) return true;
  } catch {
    /* ignore */
  }
  showSelectableTextFallback(text);
  return false;
}

/** 자동 복사가 모두 차단된 WebView 에서 사용자가 직접 선택·복사할 수 있는 텍스트 오버레이 */
export function showSelectableTextFallback(text: string): void {
  if (typeof document === 'undefined') return;
  try {
    const existing = document.querySelector('[data-testid="clipboard-fallback"]');
    if (existing) existing.remove();
    const overlay = document.createElement('div');
    overlay.setAttribute('data-testid', 'clipboard-fallback');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.position = 'fixed';
    overlay.style.inset = '0';
    overlay.style.zIndex = '9999';
    overlay.style.display = 'flex';
    overlay.style.flexDirection = 'column';
    overlay.style.gap = '8px';
    overlay.style.padding = '16px';
    overlay.style.background = 'rgba(0,0,0,0.55)';

    const note = document.createElement('p');
    note.textContent = '자동 복사가 차단되었습니다. 아래 텍스트를 길게 눌러 직접 복사해 주세요. (Ctrl/Cmd + C)';
    note.style.color = '#fff';
    note.style.fontSize = '12px';
    note.style.fontFamily = 'sans-serif';

    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.setAttribute('data-testid', 'clipboard-fallback-text');
    box.style.flex = '1';
    box.style.width = '100%';
    box.style.fontSize = '12px';
    box.style.padding = '8px';
    box.style.background = '#fff';
    box.style.color = '#111';
    box.style.border = '1px solid #888';

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '닫기';
    close.setAttribute('aria-label', '복사 폴백 닫기');
    close.style.alignSelf = 'flex-end';
    close.style.padding = '6px 12px';
    close.style.border = '1px solid #888';
    close.style.background = '#fff';
    close.style.color = '#111';
    close.addEventListener('click', () => overlay.remove());

    overlay.append(note, box, close);
    document.body.appendChild(overlay);
    try {
      box.focus();
      box.select();
      box.setSelectionRange(0, text.length);
    } catch {
      /* ignore */
    }
  } catch {
    /* ignore */
  }
}
