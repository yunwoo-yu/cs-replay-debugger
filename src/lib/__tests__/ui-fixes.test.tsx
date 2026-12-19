import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryView } from '../../components/LibraryView.tsx';
import { ScreenPreview } from '../../components/ScreenPreview.tsx';
import { prerecordedSessions } from '../../data/sessions.ts';
import { copyTextToClipboard } from '../clipboard.ts';
import { downloadOutcomeMessage, downloadTextFile, isInAppBrowser } from '../download.ts';
import { fetchReceivedSessions } from '../sessions-client.ts';
import type { Session } from '../types.ts';

const KAKAO_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 11.0.0';

function externalSessionWithoutCaptureState(): Session {
  return {
    id: 'external-no-state',
    title: '외부 앱 세션',
    appName: 'Shop App',
    category: '라이브 녹화',
    tags: ['live-recording'],
    scenario: '',
    startedAt: '2026-12-20T00:00:00.000Z',
    durationMs: 1000,
    env: { url: 'https://shop.example.com/', source: 'live' },
    initialState: { screen: '(초기화 전)', path: '/', fields: {}, flags: [] },
    events: [
      { id: 'ev-1', t: 100, type: 'route', path: '/checkout' },
      { id: 'ev-2', t: 500, type: 'route', path: '/done' },
    ],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('L-2 ScreenPreview — captureState 미호출 외부 세션 안내', () => {
  it('스냅샷이 없으면 (초기화 전) 대신 안내 문구와 route 기반 경로를 보여준다', () => {
    const session = externalSessionWithoutCaptureState();
    render(<ScreenPreview session={session} time={600} snapshot={session.initialState} lastState={null} />);
    expect(screen.getByTestId('screen-preview-no-snapshot')).toBeInTheDocument();
    expect(screen.getByTestId('screen-preview-no-snapshot').textContent).toContain('captureState');
    expect(screen.getByText('화면 스냅샷 미수집')).toBeInTheDocument();
    expect(screen.getByText('/done')).toBeInTheDocument();
    expect(screen.queryByText('(초기화 전)')).not.toBeInTheDocument();
    expect(screen.queryByText('표시할 화면 필드가 없습니다.')).not.toBeInTheDocument();
  });

  it('captureState 를 기록한 세션은 기존대로 스냅샷 화면을 보여준다', () => {
    const session = prerecordedSessions[0] as Session;
    render(<ScreenPreview session={session} time={0} snapshot={session.initialState} lastState={null} />);
    expect(screen.queryByTestId('screen-preview-no-snapshot')).not.toBeInTheDocument();
    expect(screen.getByText(session.initialState.screen)).toBeInTheDocument();
  });
});

describe('수신된 세션 목록 UI·클라이언트', () => {
  it('LibraryView 는 서버로 수신된 세션 카드를 렌더링하고 클릭 시 연다', async () => {
    const user = userEvent.setup();
    const received = { receivedAt: '2026-12-20T01:00:00.000Z', session: { ...prerecordedSessions[0]!, title: '수신된 자동 캡처 세션' } };
    const onOpenReceived = vi.fn();
    const onRefresh = vi.fn();
    render(
      <LibraryView
        sessions={[...prerecordedSessions]}
        onOpen={() => {}}
        onStartSandbox={() => {}}
        onUploadClick={() => {}}
        onLoadSampleLog={() => {}}
        receivedSessions={[received]}
        onOpenReceived={onOpenReceived}
        onRefreshReceived={onRefresh}
        refreshingReceived={false}
      />,
    );
    const card = screen.getByTestId('received-session-card');
    expect(card.textContent).toContain('수신된 자동 캡처 세션');
    await user.click(card);
    expect(onOpenReceived).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId('refresh-received-sessions'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // 사전 녹화 세션 카드 수는 그대로 5개
    expect(screen.getAllByRole('button', { name: /^세션 열기: / })).toHaveLength(5);
  });

  it('fetchReceivedSessions 는 정상 세션만 골라 반환하고 오류에는 빈 배열을 돌려준다', async () => {
    const valid = prerecordedSessions[0]!;
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ ok: true, sessions: [{ receivedAt: '2026-12-20T01:00:00.000Z', session: valid }, { receivedAt: 'x', session: { bad: true } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    const items = await fetchReceivedSessions(fetchImpl);
    expect(items).toHaveLength(1);
    expect(items[0]?.session.id).toBe(valid.id);

    const broken = (async () => new Response('not json', { status: 500 })) as unknown as typeof fetch;
    await expect(fetchReceivedSessions(broken)).resolves.toEqual([]);
    const offline = (async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    await expect(fetchReceivedSessions(offline)).resolves.toEqual([]);
  });
});

describe('웹뷰·인앱 브라우저 다운로드/클립보드 폴백', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const originalExecCommand = document.execCommand;

  function mockObjectUrl() {
    const create = vi.fn((_blob: Blob) => 'blob:app-test');
    const revoke = vi.fn();
    URL.createObjectURL = create as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revoke as unknown as typeof URL.revokeObjectURL;
    return { create, revoke };
  }

  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    document.execCommand = originalExecCommand;
    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'share');
    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'canShare');
    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'clipboard');
    document.querySelector('[data-testid="clipboard-fallback"]')?.remove();
  });

  it('isInAppBrowser 는 인앱/웹뷰 UA 를 판별한다', () => {
    expect(isInAppBrowser(KAKAO_UA)).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36')).toBe(false);
  });

  it('인앱 브라우저에서 navigator.share(File) → 새 탭 → 클립보드 순으로 폴백한다', async () => {
    mockObjectUrl();
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    Object.defineProperty(navigator, 'canShare', { value: vi.fn(() => true), configurable: true, writable: true });
    await expect(downloadTextFile('report.md', '# 리포트', 'text/markdown', { userAgent: KAKAO_UA })).resolves.toBe('share');
    expect(share).toHaveBeenCalledTimes(1);
    const arg = (share.mock.calls[0] as unknown as [{ files: File[] }])[0];
    expect(arg.files[0]?.name).toBe('report.md');

    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'share');
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    await expect(downloadTextFile('report.md', '# 리포트', 'text/markdown', { userAgent: KAKAO_UA })).resolves.toBe('new-tab');
    expect(openSpy).toHaveBeenCalledWith('blob:app-test', '_blank');

    openSpy.mockReturnValue(null);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true, writable: true });
    await expect(downloadTextFile('report.md', '# 리포트', 'text/markdown', { userAgent: KAKAO_UA })).resolves.toBe('clipboard');
    expect(writeText).toHaveBeenCalledWith('# 리포트');
    expect(downloadOutcomeMessage('share')?.tone).toBe('info');
    expect(downloadOutcomeMessage('download')).toBeNull();
    expect(downloadOutcomeMessage('failed')?.tone).toBe('error');
  });

  it('일반 브라우저는 기존 <a download> 다운로드를 유지한다', async () => {
    mockObjectUrl();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await expect(
      downloadTextFile('report.json', '{"a":1}', 'application/json', { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/120 Safari/537.36' }),
    ).resolves.toBe('download');
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('클립보드 API 가 막힌 WebView 에서 execCommand 실패 시 선택 가능한 텍스트 폴백을 띄운다', async () => {
    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'clipboard');
    document.execCommand = vi.fn(() => false) as unknown as typeof document.execCommand;
    await expect(copyTextToClipboard('복사할 텍스트 token=SECRET')).resolves.toBe(false);
    const overlay = screen.getByTestId('clipboard-fallback');
    expect(overlay).toBeInTheDocument();
    const textarea = screen.getByTestId('clipboard-fallback-text') as HTMLTextAreaElement;
    expect(textarea.value).toBe('복사할 텍스트 token=SECRET');
    screen.getByRole('button', { name: '복사 폴백 닫기' }).click();
    expect(screen.queryByTestId('clipboard-fallback')).not.toBeInTheDocument();
    // userEvent 가 클립보드 스텁을 설치하지 않았으므로 다시 비운다
    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'clipboard');

    // execCommand 가 성공하면 폴백 오버레이 없이 true
    document.execCommand = vi.fn(() => true) as unknown as typeof document.execCommand;
    await expect(copyTextToClipboard('ok')).resolves.toBe(true);
    expect(screen.queryByTestId('clipboard-fallback')).not.toBeInTheDocument();

    // 모두 실패하면 다운로드도 failed 를 돌려주고 텍스트 폴백을 남긴다
    mockObjectUrl();
    document.execCommand = vi.fn(() => false) as unknown as typeof document.execCommand;
    vi.spyOn(window, 'open').mockReturnValue(null);
    await expect(downloadTextFile('report.md', '# 리포트', 'text/markdown', { userAgent: KAKAO_UA })).resolves.toBe('failed');
    expect(screen.getByTestId('clipboard-fallback')).toBeInTheDocument();
  });
});
