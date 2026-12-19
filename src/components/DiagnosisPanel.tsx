import { useState } from 'react';
import { buildCsSummaryText, sourceLabel } from '../lib/diagnosis-format.ts';
import { actorLabel, formatClock, RULE_COLORS, RULE_LABELS } from '../lib/format.ts';
import type { ClientDiagnosisOutcome } from '../lib/diagnose-client.ts';
import type { DiagnosisSeverity, Finding, Session } from '../lib/types.ts';
import { IconAlert, IconCheck, IconCopy, IconDownload, IconRestart, IconSpark } from './icons.tsx';

export interface DiagnosisState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  result?: ClientDiagnosisOutcome;
  error?: string;
}

interface DiagnosisPanelProps {
  session: Session;
  findings: Finding[];
  state: DiagnosisState;
  onRerun: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onSeekEvent: (eventId: string) => void;
}

const SEVERITY_STYLE: Record<DiagnosisSeverity, { label: string; className: string }> = {
  critical: { label: '치명적', className: 'border-rose-400/40 bg-rose-500/15 text-rose-300' },
  high: { label: '높음', className: 'border-amber-400/40 bg-amber-500/15 text-amber-300' },
  medium: { label: '보통', className: 'border-sky-400/40 bg-sky-500/15 text-sky-300' },
  low: { label: '낮음', className: 'border-line-2 bg-panel-2 text-muted' },
};

const LIKELIHOOD_LABEL = { high: '높음', medium: '중간', low: '낮음' } as const;
const LIKELIHOOD_STYLE = {
  high: 'bg-rose-500/15 text-rose-300',
  medium: 'bg-amber-500/15 text-amber-300',
  low: 'bg-slate-500/15 text-slate-300',
} as const;
const PRIORITY_STYLE = {
  P0: 'border-rose-400/40 bg-rose-500/20 text-rose-200',
  P1: 'border-amber-400/40 bg-amber-500/20 text-amber-200',
  P2: 'border-line-2 bg-panel-2 text-muted',
} as const;

function severityFromFindings(findings: Finding[]): DiagnosisSeverity {
  if (findings.some((finding) => finding.severity === 'critical')) return 'critical';
  return findings.length > 0 ? 'high' : 'low';
}

export function DiagnosisPanel({ session, findings, state, onRerun, onExportMarkdown, onExportJson, onSeekEvent }: DiagnosisPanelProps) {
  const [copied, setCopied] = useState(false);
  const result = state.result;
  const diagnosis = result?.diagnosis;

  const copySummary = async () => {
    if (!diagnosis) return;
    try {
      await navigator.clipboard.writeText(buildCsSummaryText(diagnosis));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 클립보드를 쓸 수 없는 환경 */
    }
  };

  const fallbackSeverity = severityFromFindings(findings);
  const severity = diagnosis?.severity ?? fallbackSeverity;
  const severityStyle = SEVERITY_STYLE[severity];
  const ready = state.status === 'ready' && Boolean(result && diagnosis);

  return (
    <section className="flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-xl border border-line bg-panel xl:h-full">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <IconSpark size={14} className="text-sky-400" />
          AI 장애 진단
        </span>
        {result && (
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              result.source === 'gemini' ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-violet-400/30 bg-violet-400/10 text-violet-200'
            }`}
          >
            {sourceLabel(result.source, result.model)}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={onRerun}
            disabled={state.status === 'loading'}
            aria-label="다시 진단"
            title="다시 진단"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-line-2 bg-panel-2 text-muted transition hover:text-ink disabled:opacity-40"
          >
            <IconRestart size={13} />
          </button>
          <button
            type="button"
            onClick={onExportMarkdown}
            disabled={!ready}
            aria-label="Markdown 리포트 내보내기"
            title="Markdown 리포트 내보내기"
            className="flex items-center gap-1 rounded-md border border-line-2 bg-panel-2 px-2 py-1 text-[10.5px] font-medium text-muted transition hover:text-ink disabled:opacity-40"
          >
            <IconDownload size={12} /> MD
          </button>
          <button
            type="button"
            onClick={onExportJson}
            disabled={!ready}
            aria-label="JSON 리포트 내보내기"
            title="JSON 리포트 내보내기"
            className="flex items-center gap-1 rounded-md border border-line-2 bg-panel-2 px-2 py-1 text-[10.5px] font-medium text-muted transition hover:text-ink disabled:opacity-40"
          >
            <IconDownload size={12} /> JSON
          </button>
        </div>
      </header>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-3">
        {(state.status === 'loading' || state.status === 'idle') && (
          <div className="space-y-3" data-testid="diagnosis-loading">
            <div className="flex items-center gap-2 text-[12px] text-sky-300">
              <span className="h-2 w-2 animate-ping rounded-full bg-sky-400" />
              규칙 엔진 탐지 {findings.length}건 · AI가 세션 이벤트 {session.events.length}개를 분석하고 있습니다…
            </div>
            <div className="space-y-2 animate-pulse">
              <div className="h-5 w-24 rounded bg-panel-2" />
              <div className="h-9 w-full rounded bg-panel-2" />
              <div className="h-24 w-full rounded-lg bg-panel-2" />
              <div className="h-16 w-full rounded-lg bg-panel-2" />
              <div className="h-20 w-3/4 rounded-lg bg-panel-2" />
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="rounded-lg border border-rose-400/30 bg-rose-950/30 p-3 text-[12px] text-rose-200">
            <p className="font-semibold">진단을 만들지 못했습니다.</p>
            <p className="mt-1 text-[11px] text-rose-200/80">{state.error}</p>
            <button type="button" onClick={onRerun} className="mt-2 rounded-md border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-medium">
              다시 시도
            </button>
          </div>
        )}

        {ready && result && diagnosis && (
          <div className="space-y-3.5" data-testid="diagnosis-content">
            {/* 헤드라인 */}
            <div>
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${severityStyle.className}`}>
                  <IconAlert size={11} /> {severityStyle.label}
                </span>
                <span className="text-[10.5px] text-dim">
                  신호 {findings.length}건 · {result.source === 'gemini' ? 'AI 요약' : '규칙 기반 결정론적 조합'}
                </span>
              </div>
              <h2 className="text-[14.5px] font-bold leading-snug text-ink" data-testid="diagnosis-headline">
                {diagnosis.headline}
              </h2>
            </div>

            {result.warning && (
              <p className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber-200/90">
                {result.warning}
              </p>
            )}

            {/* CS 3줄 요약 */}
            <div className="rounded-xl border border-sky-400/25 bg-gradient-to-b from-sky-400/10 to-transparent p-3">
              <div className="mb-2 flex items-center gap-2">
                <p className="text-[11.5px] font-semibold text-sky-200">CS·운영팀용 3줄 요약</p>
                <button
                  type="button"
                  onClick={copySummary}
                  aria-label="CS 요약 복사"
                  className="ml-auto flex items-center gap-1 rounded-md border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-200 transition hover:bg-sky-400/20"
                >
                  {copied ? <IconCheck size={11} /> : <IconCopy size={11} />}
                  {copied ? '복사됨' : '복사'}
                </button>
              </div>
              <ol className="space-y-1.5">
                {diagnosis.csSummary.map((line, index) => (
                  <li key={index} className="flex gap-2 text-[12px] leading-relaxed text-slate-100">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-sky-400/20 text-[9.5px] font-bold text-sky-300">
                      {index + 1}
                    </span>
                    <span>{line}</span>
                  </li>
                ))}
              </ol>
            </div>

            {/* 근본 원인 */}
            <div className="rounded-xl border border-line bg-panel-2/60 p-3">
              <div className="mb-1.5 flex items-center gap-2">
                <p className="text-[11.5px] font-semibold text-ink">근본 원인 (추정)</p>
                <div className="ml-auto flex items-center gap-2">
                  <div className="h-1.5 w-20 overflow-hidden rounded-full bg-panel-3">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 to-indigo-400"
                      style={{ width: `${Math.round(diagnosis.rootCause.confidence * 100)}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10.5px] text-sky-300">{Math.round(diagnosis.rootCause.confidence * 100)}%</span>
                </div>
              </div>
              <p className="text-[12.5px] font-semibold leading-snug text-ink">{diagnosis.rootCause.title}</p>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{diagnosis.rootCause.explanation}</p>
            </div>

            {/* 재현 스텝 */}
            <div>
              <p className="mb-1.5 text-[11.5px] font-semibold text-ink">개발자용 재현 스텝</p>
              <ol className="space-y-1 rounded-lg border border-line bg-canvas/50 p-2.5">
                {diagnosis.developer.reproductionSteps.map((step, index) => (
                  <li key={index} className="flex gap-2 text-[11px] leading-relaxed text-slate-200">
                    <span className="w-4 shrink-0 text-right font-mono text-[10px] text-dim">{index + 1}</span>
                    <span className="min-w-0 break-words">{step.replace(/^\d+\.\s*/, '')}</span>
                  </li>
                ))}
              </ol>
            </div>

            {/* 추정 원인 */}
            {diagnosis.developer.suspectedCauses.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11.5px] font-semibold text-ink">추정 원인</p>
                <div className="space-y-1.5">
                  {diagnosis.developer.suspectedCauses.map((cause, index) => (
                    <div key={index} className="rounded-lg border border-line bg-canvas/40 p-2.5">
                      <div className="flex items-start gap-2">
                        <p className="min-w-0 flex-1 text-[11.5px] font-medium leading-snug text-ink">{cause.title}</p>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${LIKELIHOOD_STYLE[cause.likelihood]}`}>
                          가능성 {LIKELIHOOD_LABEL[cause.likelihood]}
                        </span>
                      </div>
                      <p className="mt-1 text-[10.5px] leading-relaxed text-muted">{cause.evidence}</p>
                      {cause.relatedEventIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onSeekEvent(cause.relatedEventIds[0] ?? '')}
                          className="mt-1.5 rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 transition hover:border-sky-400/40"
                        >
                          해당 시점 보기 →
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 권장 대응 액션 */}
            <div>
              <p className="mb-1.5 text-[11.5px] font-semibold text-ink">권장 대응 액션</p>
              <div className="space-y-1.5">
                {diagnosis.recommendedActions.map((action, index) => (
                  <div key={index} className="flex gap-2 rounded-lg border border-line bg-canvas/40 p-2.5">
                    <div className="flex shrink-0 flex-col items-center gap-1">
                      <span className={`rounded border px-1.5 py-0.5 text-[9.5px] font-bold ${PRIORITY_STYLE[action.priority]}`}>{action.priority}</span>
                      <span className="rounded bg-panel-2 px-1.5 py-0.5 text-[9.5px] font-medium text-muted">{actorLabel(action.audience)}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11.5px] font-medium leading-snug text-ink">{action.action}</p>
                      <p className="mt-0.5 text-[10.5px] leading-relaxed text-dim">{action.rationale}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 타임라인 하이라이트 */}
            {diagnosis.timelineHighlights.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11.5px] font-semibold text-ink">타임라인 하이라이트</p>
                <div className="space-y-1">
                  {diagnosis.timelineHighlights.slice(0, 8).map((highlight) => {
                    const finding = findings.find((item) => item.eventId === highlight.eventId);
                    const color = finding ? RULE_COLORS[finding.rule] : '#94a3b8';
                    return (
                      <button
                        key={`${highlight.eventId}-${highlight.t}`}
                        type="button"
                        onClick={() => onSeekEvent(highlight.eventId)}
                        className="flex w-full items-start gap-2 rounded-md border border-transparent px-1.5 py-1 text-left transition hover:border-line-2 hover:bg-canvas/50"
                      >
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                        <span className="w-9 shrink-0 font-mono text-[10px] text-dim">{formatClock(highlight.t)}</span>
                        <span className="min-w-0 flex-1 truncate text-[11px] text-slate-200">{highlight.label}</span>
                        {finding && <span className="shrink-0 text-[9.5px]" style={{ color }}>{RULE_LABELS[finding.rule]}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <p className="border-t border-line pt-2 text-[10px] leading-relaxed text-dim">
              규칙 엔진 7종이 확정한 신호와 이 세션에 기록된 이벤트만 근거로 사용했습니다 · 세션 외 정보·추정 수치 없음
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
