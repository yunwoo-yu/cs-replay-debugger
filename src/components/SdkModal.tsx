import { useCallback, useEffect, useState } from 'react';
import { SDK_BUILD_COMMAND, SDK_OPTIONAL_SNIPPET, SDK_PACKAGE_NAME, SDK_SNIPPET } from '../lib/sdk-snippet.ts';
import { IconCheck, IconCopy, IconUpload } from './icons.tsx';

interface SdkModalProps {
  open: boolean;
  onClose: () => void;
  /** 세션 JSON 파일 선택 창을 연다 (ReplayLens 업로드로 바로 연결) */
  onUploadClick: () => void;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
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
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function SdkModal({ open, onClose, onUploadClick }: SdkModalProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (!open) return;
    setCopyState('idle');
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(SDK_SNIPPET);
    setCopyState(ok ? 'copied' : 'failed');
    if (ok) setTimeout(() => setCopyState((state) => (state === 'copied' ? 'idle' : state)), 2200);
  }, []);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      data-testid="sdk-modal-backdrop"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sdk-modal-title"
        data-testid="sdk-modal"
        className="scroll-thin flex max-h-[92vh] w-full max-w-2xl flex-col overflow-y-auto rounded-t-2xl border border-line-2 bg-panel shadow-2xl sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400/25 to-indigo-400/25 ring-1 ring-sky-400/40">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="m8 7-5 5 5 5" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="m16 7 5 5-5 5" stroke="#818cf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="m13.5 4.5-3 15" stroke="#f43f5e" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 id="sdk-modal-title" className="text-[16px] font-bold tracking-tight text-ink">
                내 앱에 SDK 붙이기
              </h2>
              <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                Zero-dependency · Pure TypeScript
              </span>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              React·프레임워크 없이 동작하는 <code className="rounded bg-canvas px-1 font-mono text-[11px] text-sky-200">{SDK_PACKAGE_NAME}</code> 리코더를
              내 앱에 붙이고, 내려받은 세션 JSON을 ReplayLens에 올려 리플레이·AI 진단까지 바로 확인하세요.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="SDK 연동 닫기"
            data-testid="sdk-modal-close"
            className="shrink-0 rounded-md border border-line-2 bg-panel-2 px-2 py-1 text-[12px] text-muted transition hover:text-ink"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-4 px-5 py-4">
          {/* 1. 패키지 */}
          <section>
            <h3 className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-400/15 text-[10.5px] font-bold text-sky-300">1</span>
              패키지 가져오기
            </h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              이 저장소의 독립 SDK 패키지(<code className="rounded bg-canvas px-1 font-mono text-[10.5px]">packages/replay-lens-sdk</code>)를 빌드해 내 프로젝트에
              설치합니다. 런타임 의존성은 0개입니다.
            </p>
            <pre className="mt-2 overflow-x-auto rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-[11px] text-sky-100">
              <code>{SDK_BUILD_COMMAND}</code>
            </pre>
          </section>

          {/* 2. 3줄 연동 코드 */}
          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-400/15 text-[10.5px] font-bold text-sky-300">2</span>
                앱에 3줄 붙이기 — <span className="font-mono text-[11px] text-sky-200">start → stop → download JSON</span>
              </h3>
              <button
                type="button"
                onClick={() => void handleCopy()}
                data-testid="sdk-copy-button"
                aria-label="SDK 연동 코드 복사"
                className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                  copyState === 'copied'
                    ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200'
                    : copyState === 'failed'
                      ? 'border-rose-400/50 bg-rose-400/15 text-rose-200'
                      : 'border-line-2 bg-panel-2 text-ink hover:border-accent/50 hover:bg-panel-3'
                }`}
              >
                {copyState === 'copied' ? <IconCheck size={13} /> : <IconCopy size={13} />}
                {copyState === 'copied' ? '복사됨' : copyState === 'failed' ? '복사 실패 — 직접 선택해 주세요' : '연동 코드 복사'}
              </button>
            </div>
            <pre
              data-testid="sdk-snippet"
              className="mt-2 overflow-x-auto rounded-lg border border-line bg-canvas px-3 py-2.5 font-mono text-[11px] leading-relaxed text-slate-200"
            >
              <code>{SDK_SNIPPET}</code>
            </pre>
            <p className="mt-1.5 text-[11px] leading-relaxed text-dim">
              비밀번호·토큰·전화번호 등 민감값은 수집 시점에 <code className="rounded bg-canvas px-1 font-mono text-[10px]">[REDACTED]</code>로 자동 마스킹됩니다.
            </p>
          </section>

          {/* 3. 업로드 연결 */}
          <section className="rounded-xl border border-sky-400/25 bg-sky-400/5 px-3.5 py-3">
            <h3 className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-400/15 text-[10.5px] font-bold text-sky-300">3</span>
              내 세션 JSON 업로드해서 진단하기
            </h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              내려받은 <code className="rounded bg-canvas px-1 font-mono text-[10.5px]">replaylens-session-*.json</code> 파일을 올리면 타임라인 리플레이·규칙 엔진
              탐지·AI 진단이 바로 시작됩니다. 파일 선택 창이 열리지 않으면 라이브러리 화면에 드래그&amp;드롭해도 됩니다.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onUploadClick}
                data-testid="sdk-upload-button"
                className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-indigo-500 px-3 py-1.5 text-[12px] font-semibold text-white shadow-lg shadow-sky-500/20 transition hover:brightness-110"
              >
                <IconUpload size={13} /> 세션 JSON 업로드
              </button>
              <span className="text-[11px] text-dim">또는 라이브러리·화면 아무 곳에나 드래그&amp;드롭</span>
            </div>
          </section>

          {/* 선택 API */}
          <details className="group rounded-lg border border-line bg-canvas/40 px-3.5 py-2.5">
            <summary className="cursor-pointer text-[11.5px] font-medium text-muted hover:text-ink">
              화면 상태 Diff·오류 기록, 문자열 내보내기 같은 선택 API 보기
            </summary>
            <pre className="mt-2 overflow-x-auto rounded-lg border border-line bg-canvas px-3 py-2.5 font-mono text-[10.5px] leading-relaxed text-slate-300">
              <code>{SDK_OPTIONAL_SNIPPET}</code>
            </pre>
          </details>
        </div>
      </div>
    </div>
  );
}
