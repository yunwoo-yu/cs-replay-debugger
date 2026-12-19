import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSessionExport,
  downloadSessionJson,
  exportSessionJson,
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
  });
});
