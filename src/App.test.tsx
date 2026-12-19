import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import App from './App.tsx';
import { prerecordedSessions } from './data/sessions.ts';
import { SDK_SNIPPET } from './lib/sdk-snippet.ts';

const sampleLogText = readFileSync(resolve(__dirname, '../public/samples/generic-service-log.json'), 'utf8');

describe('ReplayLens App', () => {
  it('라이브러리에 사전 녹화 세션 5종과 업로드 안내를 보여준다', () => {
    render(<App />);
    expect(screen.getByText('ReplayLens')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '장애 세션 라이브러리' })).toBeInTheDocument();
    const cards = screen.getAllByRole('button', { name: /^세션 열기: / });
    expect(cards).toHaveLength(5);
    expect(screen.getByText(/내 로그로 진단해 보기/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /외부 로그 예시 열기/ })).toBeInTheDocument();
    // 탐지 건수가 카드에 미리 계산되어 보인다 (세션1: 7건)
    expect(within(cards[0] as HTMLElement).getByText(/탐지 7건/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'SDK 연동' })).toBeInTheDocument();
  });

  it('SDK 연동 모달에서 3줄 연동 코드를 원클릭 복사하고 세션 JSON 업로드로 연결한다', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'SDK 연동' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('내 앱에 SDK 붙이기')).toBeInTheDocument();
    expect(within(dialog).getByText(/자동 전송 모드/)).toBeInTheDocument();

    const snippet = screen.getByTestId('sdk-snippet').textContent ?? '';
    expect(snippet).toContain('createSessionRecorder');
    expect(snippet).toContain('recorder.start()');
    expect(snippet).toContain('autoReport');
    expect(snippet).toContain("endpoint: '/api/sessions'");
    expect(screen.getByTestId('sdk-manual-snippet').textContent).toContain('downloadSessionJson(recorder.stop())');

    // 원클릭 복사 → 클립보드에 스니펫이 들어가고 버튼이 '복사됨'으로 바뀐다
    await user.click(screen.getByTestId('sdk-copy-button'));
    await expect(navigator.clipboard.readText()).resolves.toBe(SDK_SNIPPET);
    expect(screen.getByTestId('sdk-copy-button')).toHaveTextContent('복사됨');

    // 업로드 버튼 → 모달을 닫고 파일 선택 창을 연다
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    await user.click(screen.getByTestId('sdk-upload-button'));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Escape 로 모달 닫기
    await user.click(screen.getByRole('button', { name: 'SDK 연동' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('세션을 열면 리플레이 워크스페이스와 결정론적 AI 진단이 표시되고, 마커 클릭으로 시점이 이동한다', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: `세션 열기: ${prerecordedSessions[0]?.title}` }));

    expect(await screen.findByTestId('replay-workspace')).toBeInTheDocument();
    expect(screen.getByTestId('session-title')).toHaveTextContent('외부 PG 결제 복귀 후 완료가 화면에 안 뜨고');

    // API 에 닿지 못해도 브라우저에서 결정론적 폴백 진단이 나온다
    const headline = await screen.findByTestId('diagnosis-headline', {}, { timeout: 4000 });
    expect(headline.textContent).toContain('만료');
    expect(screen.getByText('CS·운영팀용 3줄 요약')).toBeInTheDocument();
    expect(screen.getByText('결정론적 폴백 (규칙 엔진)')).toBeInTheDocument();

    // 타임라인 마커: 세션1은 7개
    const markers = screen.getAllByRole('button', { name: /^마커: / });
    expect(markers).toHaveLength(7);
    expect(screen.getByTestId('scrubber-time').textContent).toContain('0:00.0');

    await user.click(markers[0] as HTMLElement);
    expect(screen.getByTestId('scrubber-time').textContent).toContain('0:13');
    // 선택한 401 이벤트의 상세(응답 본문)가 이벤트 타임라인에 열린다
    expect(screen.getAllByText(/TOKEN_EXPIRED/).length).toBeGreaterThan(0);
    expect(screen.getByText('Response Body')).toBeInTheDocument();
    // 당시 화면 프리뷰는 '완료 확인 중' 스냅샷을 보여준다
    expect(screen.getAllByText('결제 결과 확인').length).toBeGreaterThan(0);
    expect(screen.getAllByText('완료 확인 중...').length).toBeGreaterThan(0);
  });

  it('외부 JSON 로그 예시를 불러오면 타임라인 세션으로 변환해 진단한다', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/samples/generic-service-log.json') {
        return new Response(sampleLogText, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      throw new TypeError(`unexpected fetch ${url}`);
    });

    render(<App />);
    await user.click(screen.getByRole('button', { name: /외부 로그 예시 열기/ }));

    expect(await screen.findByTestId('replay-workspace')).toBeInTheDocument();
    expect(screen.getByText(/외부 로그 임포트/)).toBeInTheDocument();
    expect(screen.getByTestId('session-title').textContent).toContain('generic-service-log.json');

    const headline = await screen.findByTestId('diagnosis-headline', {}, { timeout: 4000 });
    expect(headline.textContent.length).toBeGreaterThan(5);
    // 변환된 로그에서 규칙 엔진 마커가 만들어지고, 마커를 누르면 이벤트가 열린다
    const markers = screen.getAllByRole('button', { name: /^마커: / });
    expect(markers.length).toBeGreaterThanOrEqual(4);
    await user.click(markers[0] as HTMLElement);
    expect(screen.getByTestId('scrubber-time').textContent).not.toContain('0:00.0');
  });

  it('진단 패널의 패치·테스트·이슈/CS 탭에서 복사와 GitHub Issue 새 창 링크를 동작시킨다', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: `세션 열기: ${prerecordedSessions[0]?.title}` }));

    await screen.findByTestId('diagnosis-headline', {}, { timeout: 4000 });
    expect(screen.getByTestId('diagnosis-tabs')).toBeInTheDocument();
    expect(screen.getByTestId('tab-summary')).toHaveAttribute('aria-selected', 'true');

    // 패치·테스트 탭: Diff·회귀 테스트·원클릭 복사
    await user.click(screen.getByTestId('tab-patch'));
    expect(screen.getByTestId('tab-patch')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('fix-patch-file')).toHaveTextContent('src/sandbox/SandboxRuntime.tsx');
    expect(screen.getByTestId('fix-patch-code').textContent).toContain('+export async function confirmOrderAfterReturn(');
    expect(screen.getByTestId('regression-test-code').textContent).toContain("describe('Checkout Payment Gateway 결제 복귀 회귀 테스트'");
    expect(screen.queryByTestId('diagnosis-headline')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('copy-fix-patch'));
    await waitFor(() => expect(screen.getByTestId('copy-fix-patch')).toHaveTextContent('복사됨'));
    await expect(navigator.clipboard.readText()).resolves.toContain('--- a/src/sandbox/SandboxRuntime.tsx');

    await user.click(screen.getByTestId('copy-fix-after'));
    await waitFor(() => expect(screen.getByTestId('copy-fix-after')).toHaveTextContent('복사됨'));
    await expect(navigator.clipboard.readText()).resolves.toContain('export async function confirmOrderAfterReturn(');

    await user.click(screen.getByTestId('copy-regression-test'));
    await waitFor(() => expect(screen.getByTestId('copy-regression-test')).toHaveTextContent('복사됨'));
    await expect(navigator.clipboard.readText()).resolves.toContain("from 'vitest'");

    // 이슈·CS 회신 탭: 초안 복사, 저장소 URL 입력 → GitHub Issue 링크 갱신
    await user.click(screen.getByTestId('tab-issue'));
    const titleInput = screen.getByTestId('issue-title-input') as HTMLInputElement;
    expect(titleInput.value).toContain('[결제·PG]');
    const issueLink = screen.getByTestId('open-github-issue');
    expect(issueLink).toHaveAttribute('target', '_blank');
    expect(issueLink.getAttribute('href')).toContain('https://github.com/yunwoo-yu/cs-replay-debugger/issues/new?');
    // 긴 본문은 6KB 이내로 안전 절단하고 복사 후 붙여넣기 안내를 표시한다
    expect((issueLink.getAttribute('href') ?? '').length).toBeLessThanOrEqual(6000);
    expect(screen.getByTestId('issue-url-truncated-note').textContent).toContain('이슈 초안 복사');

    const repoInput = screen.getByTestId('issue-repo-input');
    await user.clear(repoInput);
    await user.type(repoInput, 'https://github.com/acme/web-app');
    expect(screen.getByTestId('open-github-issue').getAttribute('href')).toContain('https://github.com/acme/web-app/issues/new?');

    await user.clear(titleInput);
    await user.type(titleInput, '직접 수정한 이슈 제목');
    expect(screen.getByTestId('open-github-issue').getAttribute('href')).toContain(`title=${encodeURIComponent('직접 수정한 이슈 제목')}`);

    await user.click(screen.getByTestId('copy-issue-draft'));
    await waitFor(() => expect(screen.getByTestId('copy-issue-draft')).toHaveTextContent('복사됨'));
    const issueClipboard = await navigator.clipboard.readText();
    expect(issueClipboard).toContain('직접 수정한 이슈 제목');
    expect(issueClipboard).toContain('## 요약');

    await user.click(screen.getByTestId('copy-cs-reply'));
    await waitFor(() => expect(screen.getByTestId('copy-cs-reply')).toHaveTextContent('복사됨'));
    const csClipboard = await navigator.clipboard.readText();
    expect(csClipboard).toContain('안녕하세요, 고객님.');
    expect(screen.getByTestId('cs-reply-subject').textContent).toContain('Checkout Payment Gateway');

    // 요약 탭으로 돌아오면 헤드라인이 다시 보인다
    await user.click(screen.getByTestId('tab-summary'));
    expect(screen.getByTestId('diagnosis-headline').textContent).toContain('만료');
  });
});
