import { IconCode, IconUpload } from './icons.tsx';
import type { DiagnoseStatus } from '../lib/types.ts';

export type AppView = 'library' | 'replay' | 'sandbox';

interface HeaderProps {
  view: AppView;
  status: DiagnoseStatus | null;
  onNavigate: (view: 'library' | 'sandbox') => void;
  onUploadClick: () => void;
  onSdkClick: () => void;
}

export function Header({ view, status, onNavigate, onUploadClick, onSdkClick }: HeaderProps) {
  const geminiOn = Boolean(status?.geminiConfigured);
  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-1 border-b border-line bg-panel px-3 md:px-5">
      <button
        type="button"
        onClick={() => onNavigate('library')}
        className="flex items-center gap-2 pr-2 text-left"
        aria-label="ReplayLens 홈"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-ink text-white">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="5.5" stroke="currentColor" strokeWidth="2.2" />
            <path d="m15 15 4.5 4.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </span>
        <span className="whitespace-nowrap text-[14px] font-semibold tracking-tight text-ink">ReplayLens</span>
      </button>

      <nav className="flex items-center gap-0.5 border-l border-line pl-2" aria-label="주요 화면">
        <button
          type="button"
          onClick={() => onNavigate('library')}
          aria-label="장애 세션 라이브러리"
          aria-current={view === 'library' ? 'page' : undefined}
          className={`whitespace-nowrap rounded-md px-2 py-1 text-[12px] font-medium transition ${
            view === 'library' ? 'bg-panel-2 text-ink' : 'text-muted hover:text-ink'
          }`}
        >
          세션 전환
        </button>
        <button
          type="button"
          onClick={() => onNavigate('sandbox')}
          aria-label="직접 장애 내보기"
          aria-current={view === 'sandbox' ? 'page' : undefined}
          className={`whitespace-nowrap rounded-md px-2 py-1 text-[12px] font-medium transition ${
            view === 'sandbox' ? 'bg-panel-2 text-ink' : 'text-muted hover:text-ink'
          }`}
        >
          직접 장애 내보기
        </button>
      </nav>

      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        <span
          className="hidden items-center gap-1.5 text-[11px] text-muted md:flex"
          title={
            geminiOn
              ? 'Gemini 무료 티어 구조화 출력으로 진단합니다'
              : 'GEMINI_API_KEY 미설정 — 규칙 엔진 기반 결정론적 진단으로 동작합니다'
          }
        >
          <span className={`h-1.5 w-1.5 rounded-full ${geminiOn ? 'bg-ok' : 'bg-dim'}`} />
          {geminiOn ? `Gemini 연결됨 · ${status?.model ?? 'gemini-2.5-flash'}` : '결정론적 진단 모드'}
        </span>
        <button
          type="button"
          onClick={onSdkClick}
          aria-label="SDK 연동"
          data-testid="sdk-integration-button"
          title="내 앱에 브라우저 리코더 SDK 붙이기"
          className="flex shrink-0 items-center gap-1.5 rounded-md border border-line-2 bg-panel px-2 py-1 text-[12px] font-medium text-ink transition hover:border-ink"
        >
          <IconCode size={13} />
          <span className="hidden sm:inline">SDK 연동</span>
        </button>
        <button
          type="button"
          onClick={onUploadClick}
          aria-label="JSON 업로드"
          className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium text-muted transition hover:bg-panel-2 hover:text-ink"
        >
          <IconUpload size={13} />
          <span className="hidden sm:inline">JSON 업로드</span>
        </button>
      </div>
    </header>
  );
}
