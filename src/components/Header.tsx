import { IconCode, IconLayers, IconRecord, IconUpload } from './icons.tsx';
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
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-1.5 border-b border-line bg-panel/90 px-2 backdrop-blur sm:gap-2 md:gap-3 md:px-5">
      <button
        type="button"
        onClick={() => onNavigate('library')}
        className="flex items-center gap-2.5 rounded-lg px-1 py-1 text-left transition hover:bg-panel-2"
        aria-label="ReplayLens 홈"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400/25 to-indigo-400/25 ring-1 ring-sky-400/40">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="5.5" stroke="#38bdf8" strokeWidth="2" />
            <path d="m15 15 4.5 4.5" stroke="#818cf8" strokeWidth="2" strokeLinecap="round" />
            <path d="M9 8.6 12.4 10.5 9 12.4Z" fill="#f43f5e" />
          </svg>
        </span>
        <span className="leading-tight">
          <span className="whitespace-nowrap text-[15px] font-bold tracking-tight text-ink">ReplayLens</span>
          <span className="hidden text-[10.5px] font-medium text-muted md:block">AI 장애·CS 리플레이 진단기</span>
        </span>
      </button>

      <nav className="flex items-center gap-0.5 rounded-lg border border-line bg-canvas/60 p-0.5 md:ml-2 md:gap-1 md:p-1" aria-label="주요 화면">
        <button
          type="button"
          onClick={() => onNavigate('library')}
          aria-label="장애 세션 라이브러리"
          aria-current={view === 'library' ? 'page' : undefined}
          className={`flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[12px] font-medium transition md:gap-1.5 md:px-2.5 ${
            view === 'library' ? 'bg-panel-3 text-ink shadow-sm' : 'text-muted hover:text-ink'
          }`}
        >
          <IconLayers size={14} />
          <span className="hidden sm:inline">장애 세션 라이브러리</span>
          <span className="sm:hidden">라이브러리</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('sandbox')}
          aria-label="직접 장애 내보기"
          aria-current={view === 'sandbox' ? 'page' : undefined}
          className={`flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[12px] font-medium transition md:gap-1.5 md:px-2.5 ${
            view === 'sandbox' ? 'bg-panel-3 text-ink shadow-sm' : 'text-muted hover:text-ink'
          }`}
        >
          <IconRecord size={11} className={view === 'sandbox' ? 'text-rose-400' : 'text-rose-400/80'} />
          <span className="hidden sm:inline">직접 장애 내보기</span>
          <span className="sm:hidden">녹화</span>
        </button>
      </nav>

      {view === 'replay' && (
        <span className="hidden items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 lg:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
          리플레이 분석 중
        </span>
      )}

      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <span
          className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:flex ${
            geminiOn ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-line-2 bg-panel-2 text-muted'
          }`}
          title={geminiOn ? 'Gemini 무료 티어 구조화 출력으로 진단합니다' : 'GEMINI_API_KEY 미설정 — 규칙 엔진 기반 결정론적 진단으로 동작합니다'}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${geminiOn ? 'bg-emerald-400' : 'bg-slate-500'}`} />
          {geminiOn ? `Gemini 연결됨 · ${status?.model ?? 'gemini-2.5-flash'}` : '결정론적 진단 모드 · API 키 미설정'}
        </span>
        <button
          type="button"
          onClick={onSdkClick}
          aria-label="SDK 연동"
          data-testid="sdk-integration-button"
          title="내 앱에 브라우저 리코더 SDK 붙이기"
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-400/10 px-1.5 py-1.5 text-[12px] font-medium text-sky-200 transition hover:border-sky-300/60 hover:bg-sky-400/20 sm:px-2 md:px-2.5"
        >
          <IconCode size={14} />
          <span className="hidden sm:inline">SDK 연동</span>
        </button>
        <button
          type="button"
          onClick={onUploadClick}
          aria-label="JSON 업로드"
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-1.5 py-1.5 text-[12px] font-medium text-ink transition hover:border-accent/50 hover:bg-panel-3 sm:px-2 md:px-2.5"
        >
          <IconUpload size={14} />
          <span className="hidden sm:inline">JSON 업로드</span>
        </button>
      </div>
    </header>
  );
}
