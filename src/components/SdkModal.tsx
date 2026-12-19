import { useCallback, useEffect, useState } from 'react';
import { SDK_BUILD_COMMAND, SDK_MANUAL_SNIPPET, SDK_OPTIONAL_SNIPPET, SDK_PACKAGE_NAME, SDK_SNIPPET } from '../lib/sdk-snippet.ts';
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      data-testid="sdk-modal-backdrop"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sdk-modal-title"
        data-testid="sdk-modal"
        className="scroll-thin flex max-h-[92vh] w-full max-w-2xl flex-col overflow-y-auto border border-line bg-panel shadow-xl sm:rounded-md"
        onClick={(event) => event.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="sdk-modal-title" className="text-[15px] font-semibold tracking-tight text-ink">
              내 앱에 SDK 붙이기
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              <code className="bg-panel-2 px-1 font-mono text-[11px] text-ink">{SDK_PACKAGE_NAME}</code> 리코더를 내 앱에 붙이면 장애 순간의
              세션을 자동으로 캡처·전송하거나, 내려받은 JSON을 ReplayLens에 올려 리플레이·AI 진단까지 바로 확인할 수 있습니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="SDK 연동 닫기"
            data-testid="sdk-modal-close"
            className="shrink-0 rounded-md px-2 py-1 text-[12px] text-muted transition hover:bg-panel-2 hover:text-ink"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-5 px-5 py-4">
          {/* 1. 패키지 */}
          <section>
            <h3 className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
              <span className="font-mono text-[11px] text-dim">1</span>
              패키지 가져오기
            </h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              이 저장소의 독립 SDK 패키지(<code className="bg-panel-2 px-1 font-mono text-[10.5px] text-ink">packages/replay-lens-sdk</code>)를 빌드해
              내 프로젝트에 설치합니다. 런타임 의존성은 0개입니다.
            </p>
            <pre className="mt-2 overflow-x-auto border border-line bg-panel-2/60 px-3 py-2 font-mono text-[11px] text-ink">
              <code>{SDK_BUILD_COMMAND}</code>
            </pre>
          </section>

          {/* 2. 자동 전송 모드 (권장) */}
          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                <span className="font-mono text-[11px] text-dim">2</span>
                자동 전송 모드 <span className="font-medium text-ok">권장</span>
              </h3>
              <button
                type="button"
                onClick={() => void handleCopy()}
                data-testid="sdk-copy-button"
                aria-label="SDK 연동 코드 복사"
                className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                  copyState === 'copied'
                    ? 'border-ok-line bg-ok-soft text-ok'
                    : copyState === 'failed'
                      ? 'border-danger-line bg-danger-soft text-danger'
                      : 'border-line-2 bg-panel text-ink hover:border-ink'
                }`}
              >
                {copyState === 'copied' ? <IconCheck size={13} /> : <IconCopy size={13} />}
                {copyState === 'copied' ? '복사됨' : copyState === 'failed' ? '복사 실패 — 직접 선택해 주세요' : '연동 코드 복사'}
              </button>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              <code className="bg-panel-2 px-1 font-mono text-[10.5px] text-ink">autoReport</code>를 켜 두면 unhandled error·5xx·401이 터지는 순간
              최근 이벤트(<code className="bg-panel-2 px-1 font-mono text-[10.5px] text-ink">maxEvents: 200</code> 링 버퍼)를 자동 캡처해{' '}
              <code className="bg-panel-2 px-1 font-mono text-[10.5px] text-ink">sendBeacon</code> → <code className="bg-panel-2 px-1 font-mono text-[10.5px] text-ink">fetch keepalive</code>로
              전송합니다. 쿨다운으로 중복 폭주를 막습니다.
            </p>
            <pre
              data-testid="sdk-snippet"
              className="mt-2 overflow-x-auto border border-line bg-panel-2/60 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-ink"
            >
              <code>{SDK_SNIPPET}</code>
            </pre>
            <p className="mt-1.5 text-[11px] leading-relaxed text-dim">
              비밀번호·토큰·전화번호 등 민감값은 수집 시점에 <code className="bg-panel-2 px-1 font-mono text-[10px] text-ink">[REDACTED]</code>로 자동 마스킹됩니다.
            </p>
          </section>

          {/* 2-보조. 수동 다운로드 방식 */}
          <details className="border-y border-line py-3">
            <summary className="cursor-pointer text-[12px] font-medium text-muted transition hover:text-ink">
              수동 다운로드 방식 (보조) — start → stop → downloadSessionJson
            </summary>
            <pre
              data-testid="sdk-manual-snippet"
              className="mt-2 overflow-x-auto border border-line bg-panel-2/60 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-ink"
            >
              <code>{SDK_MANUAL_SNIPPET}</code>
            </pre>
            <p className="mt-1.5 text-[11px] leading-relaxed text-dim">
              자동 전송을 붙이기 어려운 환경에서는 수동으로 JSON을 내려받아 아래 업로드로 연결하세요.
            </p>
          </details>

          {/* 3. 업로드 연결 */}
          <section>
            <h3 className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
              <span className="font-mono text-[11px] text-dim">3</span>
              내 세션 JSON 업로드해서 진단하기
            </h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              내려받은 <code className="bg-panel-2 px-1 font-mono text-[10.5px] text-ink">replaylens-session-*.json</code> 파일을 올리면 타임라인
              리플레이·규칙 엔진 탐지·AI 진단이 바로 시작됩니다. 파일 선택 창이 열리지 않으면 라이브러리 화면에 드래그&amp;드롭해도 됩니다.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onUploadClick}
                data-testid="sdk-upload-button"
                className="flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-accent-2"
              >
                <IconUpload size={13} /> 세션 JSON 업로드
              </button>
              <span className="text-[11px] text-dim">또는 라이브러리·화면 아무 곳에나 드래그&amp;드롭</span>
            </div>
          </section>

          {/* 선택 API */}
          <details className="border-t border-line pt-3">
            <summary className="cursor-pointer text-[11.5px] font-medium text-muted hover:text-ink">
              화면 상태 Diff·오류 기록, sendSession 같은 선택 API 보기
            </summary>
            <pre className="mt-2 overflow-x-auto border border-line bg-panel-2/60 px-3 py-2.5 font-mono text-[10.5px] leading-relaxed text-ink">
              <code>{SDK_OPTIONAL_SNIPPET}</code>
            </pre>
          </details>
        </div>
      </div>
    </div>
  );
}
