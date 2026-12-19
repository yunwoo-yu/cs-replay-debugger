import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSessionExport,
  downloadSessionJson,
  downloadTextWithFallback,
  exportSessionJson,
  exportSessionJsonCompact,
  isInAppBrowser,
  sessionFileName,
  slugifyForFilename,
} from '../src/session-export.ts';
import type { Session } from '../src/types.ts';

function sampleSession(): Session {
  return {
    id: 'sess-test',
    title: '결제 실패 세션',
    appName: 'My Shop',
    category: '라이브 녹화',
    tags: ['live-recording'],
    scenario: '결제 버튼을 눌렀는데 실패했습니다.',
    startedAt: '2026-12-20T00:00:00.000Z',
    durationMs: 1200,
    env: { url: 'https://shop.example/checkout', browser: 'Chrome', source: 'live' },
    initialState: { screen: '결제', path: '/checkout', fields: { 상태: '대기' }, flags: [] },
    events: [{ id: 'ev-001', t: 10, type: 'click', label: '결제하기' }],
  };
}

describe('session export', () => {
  it('exportSessionJson 은 ReplayLens 업로드 래퍼(format/version/exportedAt/session)를 JSON 문자열로 만든다', () => {
    const session = sampleSession();
    const json = exportSessionJson(session, '2026-12-20T01:00:00.000Z');
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(parsed.format).toBe('cs-replay-session');
    expect(parsed.version).toBe(1);
    expect(parsed.exportedAt).toBe('2026-12-20T01:00:00.000Z');
    expect(parsed.session).toEqual(session);
    expect(json.startsWith('{\n')).toBe(true);
  });

  it('exportSessionJsonCompact 는 들여쓰기 없는 한 줄 JSON 이다 (H-3)', () => {
    const session = sampleSession();
    const compact = exportSessionJsonCompact(session, '2026-12-20T01:00:00.000Z');
    expect(compact).not.toContain('\n');
    expect(compact.length).toBeLessThan(exportSessionJson(session, '2026-12-20T01:00:00.000Z').length);
    const parsed = JSON.parse(compact) as { format: string; session: Session };
    expect(parsed.format).toBe('cs-replay-session');
    expect(parsed.session).toEqual(session);
  });

  it('isInAppBrowser 는 카카오/인스타/네이버 인앱과 iOS WKWebView·Android WebView 를 판별한다', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 11.0.0')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 340.0')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NAVER(inapp; search; 1.0)')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36')).toBe(false);
    expect(isInAppBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36')).toBe(false);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe(false);
  });

  it('buildSessionExport 는 순수 래퍼 객체를 반환하고 exportedAt 기본값은 ISO 문자열이다', () => {
    const exported = buildSessionExport(sampleSession());
    expect(exported.format).toBe('cs-replay-session');
    expect(exported.version).toBe(1);
    expect(Number.isNaN(Date.parse(exported.exportedAt))).toBe(false);
  });

  it('파일명은 앱 이름을 slug 로 바꿔 replaylens-session-<slug>.json 을 만든다', () => {
    expect(slugifyForFilename('My Shop!!')).toBe('my-shop');
    expect(sessionFileName({ appName: 'Checkout Payments' })).toBe('replaylens-session-checkout-payments.json');
    expect(slugifyForFilename('   ')).toBe('session');
  });

  describe('downloadSessionJson', () => {
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;

    afterEach(() => {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      document.body.innerHTML = '';
      vi.useRealTimers();
    });

    it('Blob URL 로 앵커를 만들어 클릭하고 URL 을 해제한다', () => {
      const createObjectURL = vi.fn((_blob: Blob) => 'blob:replaylens-test');
      const revokeObjectURL = vi.fn();
      URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;

      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const appended: HTMLAnchorElement[] = [];
      const appendSpy = vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
        if (node instanceof HTMLAnchorElement) appended.push(node);
        return node;
      });

      downloadSessionJson(sampleSession(), 'my-session.json', '2026-12-20T01:00:00.000Z');

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0]?.[0] as unknown as Blob;
      expect(blob.type).toContain('application/json');
      expect(appended[0]?.download).toBe('my-session.json');
      expect(appended[0]?.href).toBe('blob:replaylens-test');
      expect(clickSpy).toHaveBeenCalledTimes(1);

      appendSpy.mockRestore();
      clickSpy.mockRestore();
    });

    it('인앱 브라우저에서는 navigator.share(File) → 새 탭 → 클립보드 순으로 폴백한다', async () => {
      const createObjectURL = vi.fn((_blob: Blob) => 'blob:inapp-test');
      const revokeObjectURL = vi.fn();
      URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
      const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 11.0.0';
      const session = sampleSession();

      // 1) share 성공
      const share = vi.fn(async () => {});
      const canShare = vi.fn(() => true);
      Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
      Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true, writable: true });
      const result1 = await downloadSessionJson(session, 'my-session.json', '2026-12-20T01:00:00.000Z', { userAgent: ua, win: window });
      expect(result1).toBe('share');
      expect(share).toHaveBeenCalledTimes(1);
      const shareArg = (share.mock.calls[0] as unknown as [{ files: File[]; title: string }])[0];
      expect(shareArg.files[0]?.name).toBe('my-session.json');
      expect(shareArg.files[0]?.type).toBe('application/json');

      // 2) share 없음 → 새 탭
      Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'share');
      const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
      const result2 = await downloadTextWithFallback('a.json', '{}', 'application/json', { userAgent: ua, win: window });
      expect(result2).toBe('new-tab');
      expect(openSpy).toHaveBeenCalledWith('blob:inapp-test', '_blank');

      // 3) 새 탭도 차단 → 클립보드
      openSpy.mockReturnValue(null);
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true, writable: true });
      const result3 = await downloadTextWithFallback('a.json', '{"a":1}', 'application/json', { userAgent: ua, win: window });
      expect(result3).toBe('clipboard');
      expect(writeText).toHaveBeenCalledWith('{"a":1}');
      openSpy.mockRestore();
      Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'clipboard');
      Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'canShare');
    });
  });
});
