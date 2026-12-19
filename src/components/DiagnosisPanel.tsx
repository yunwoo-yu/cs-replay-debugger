import { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import {
  DEFAULT_GITHUB_REPO_URL,
  buildCsSummaryText,
  buildGitHubIssueUrl,
  buildIssueDraftText,
  sourceLabel,
} from '../lib/diagnosis-format.ts';
import { actorLabel, formatClock, RULE_COLORS, RULE_LABELS } from '../lib/format.ts';
import type { ClientDiagnosisOutcome } from '../lib/diagnose-client.ts';
import type { DiagnosisSeverity, Finding, Session } from '../lib/types.ts';
import {
  IconAlert,
  IconCheck,
  IconCode,
  IconCopy,
  IconDownload,
  IconExternal,
  IconGithub,
  IconRestart,
  IconSpark,
  IconTicket,
} from './icons.tsx';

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

type DiagnosisTab = 'summary' | 'patch' | 'issue';

const TABS: Array<{ id: DiagnosisTab; label: string }> = [
  { id: 'summary', label: '요약·원인' },
  { id: 'patch', label: '패치·테스트' },
  { id: 'issue', label: '이슈·CS 회신' },
];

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

interface CopyButtonProps {
  id: string;
  testId: string;
  text: string;
  label: string;
  copiedId: string | null;
  onCopy: (id: string, text: string) => void;
  tone?: 'default' | 'sky';
  className?: string;
}

function CopyButton({ id, testId, text, label, copiedId, onCopy, tone = 'default', className = '' }: CopyButtonProps) {
  const copied = copiedId === id;
  const toneClass =
    tone === 'sky'
      ? 'border-sky-400/30 bg-sky-400/10 text-sky-200 hover:bg-sky-400/20'
      : 'border-line-2 bg-panel-2 text-muted hover:border-sky-400/40 hover:text-ink';
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      onClick={() => onCopy(id, text)}
      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
        copied ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200' : toneClass
      } ${className}`}
    >
      {copied ? <IconCheck size={11} /> : <IconCopy size={11} />}
      {copied ? '복사됨' : label}
    </button>
  );
}

/** Unified Diff 를 줄 단위로 색칠해 렌더링한다 (가로 스크롤은 부모가 담당) */
function DiffLines({ diff }: { diff: string }) {
  const lines = diff.split('\n');
  return (
    <div className="min-w-max">
      {lines.map((line, index) => {
        const kind = line.startsWith('--- ') || line.startsWith('+++ ')
          ? 'file'
          : line.startsWith('@@')
            ? 'hunk'
            : line.startsWith('+')
              ? 'add'
              : line.startsWith('-')
                ? 'del'
                : 'ctx';
        const className =
          kind === 'file'
            ? 'text-sky-300'
            : kind === 'hunk'
              ? 'ml-0 bg-violet-500/10 px-3 text-violet-300'
              : kind === 'add'
                ? 'bg-emerald-500/10 text-emerald-300'
                : kind === 'del'
                  ? 'bg-rose-500/10 text-rose-300'
                  : 'text-slate-400';
        return (
          <div key={index} className={`px-3 ${kind === 'hunk' ? '' : 'pr-3'} ${className}`}>
            {line === '' ? ' ' : line}
          </div>
        );
      })}
    </div>
  );
}

export function DiagnosisPanel({ session, findings, state, onRerun, onExportMarkdown, onExportJson, onSeekEvent }: DiagnosisPanelProps) {
  const [activeTab, setActiveTab] = useState<DiagnosisTab>('summary');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [issueTitle, setIssueTitle] = useState('');
  const [issueBody, setIssueBody] = useState('');
  const [issueRepo, setIssueRepo] = useState(DEFAULT_GITHUB_REPO_URL);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const result = state.result;
  const diagnosis = result?.diagnosis;

  useEffect(() => {
    if (!diagnosis) return;
    setIssueTitle(diagnosis.issueDraft.title);
    setIssueBody(diagnosis.issueDraft.body);
  }, [diagnosis]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const handleCopy = useCallback((id: string, text: string) => {
    setCopiedId(null);
    void copyTextToClipboard(text).then((ok) => {
      if (!ok) return;
      setCopiedId(id);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1600);
    });
  }, []);

  const fallbackSeverity = severityFromFindings(findings);
  const severity = diagnosis?.severity ?? fallbackSeverity;
  const severityStyle = SEVERITY_STYLE[severity];
  const ready = state.status === 'ready' && Boolean(result && diagnosis);

  const effectiveIssueTitle = issueTitle || diagnosis?.issueDraft.title || '';
  const effectiveIssueBody = issueBody || diagnosis?.issueDraft.body || '';
  const issueUrl = diagnosis
    ? buildGitHubIssueUrl(issueRepo, {
        title: effectiveIssueTitle,
        body: effectiveIssueBody,
        labels: diagnosis.issueDraft.labels,
      })
    : null;

  const eventTime = (eventId: string): number | null => {
    const event = session.events.find((item) => item.id === eventId);
    return event ? event.t : null;
  };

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

      {ready && (
        <div
          role="tablist"
          aria-label="AI 진단 보기"
          data-testid="diagnosis-tabs"
          className="flex shrink-0 items-center gap-1 border-b border-line bg-canvas/30 px-2 py-1.5"
        >
          {TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`diagnosis-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`diagnosis-tabpanel-${tab.id}`}
                data-testid={`tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold transition ${
                  selected
                    ? 'bg-sky-400/15 text-sky-200 ring-1 ring-sky-400/40'
                    : 'text-muted hover:bg-panel-2 hover:text-ink'
                }`}
              >
                {tab.id === 'summary' && <IconSpark size={11} />}
                {tab.id === 'patch' && <IconCode size={11} />}
                {tab.id === 'issue' && <IconTicket size={11} />}
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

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
          <div data-testid="diagnosis-content">
            {activeTab === 'summary' && (
              <div
                role="tabpanel"
                id="diagnosis-tabpanel-summary"
                aria-labelledby="diagnosis-tab-summary"
                data-testid="tab-panel-summary"
                className="space-y-3.5"
              >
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
                    <CopyButton
                      id="cs-summary"
                      testId="copy-cs-summary"
                      text={buildCsSummaryText(diagnosis)}
                      label="복사"
                      copiedId={copiedId}
                      onCopy={handleCopy}
                      tone="sky"
                      className="ml-auto"
                    />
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

            {activeTab === 'patch' && (
              <div
                role="tabpanel"
                id="diagnosis-tabpanel-patch"
                aria-labelledby="diagnosis-tab-patch"
                data-testid="tab-panel-patch"
                className="space-y-3"
              >
                <p className="text-[10.5px] leading-relaxed text-dim">
                  규칙 엔진 근거와 세션 코드 컨텍스트를 바탕으로 만든 수정안입니다. 적용 전에 Diff와 Before/After를 검토하세요.
                </p>

                {/* 수정 패치 제안 */}
                <section className="overflow-hidden rounded-xl border border-line bg-panel-2/60">
                  <div className="border-b border-line p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        수정 패치 제안
                      </span>
                      <code data-testid="fix-patch-file" className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-sky-200">
                        {diagnosis.fixPatch.filePath}
                      </code>
                    </div>
                    <h3 className="mt-1.5 text-[12.5px] font-bold leading-snug text-ink">{diagnosis.fixPatch.title}</h3>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">
                      <span className="font-semibold text-ink">수정 이유 </span>
                      {diagnosis.fixPatch.reason}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <CopyButton
                        id="fix-patch"
                        testId="copy-fix-patch"
                        text={diagnosis.fixPatch.diff}
                        label="Diff 복사"
                        copiedId={copiedId}
                        onCopy={handleCopy}
                      />
                      <CopyButton
                        id="fix-after"
                        testId="copy-fix-after"
                        text={diagnosis.fixPatch.after}
                        label="After 코드 복사"
                        copiedId={copiedId}
                        onCopy={handleCopy}
                      />
                    </div>
                    {diagnosis.fixPatch.relatedEventIds.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] text-dim">관련 이벤트</span>
                        {diagnosis.fixPatch.relatedEventIds.slice(0, 4).map((eventId) => {
                          const t = eventTime(eventId);
                          return (
                            <button
                              key={eventId}
                              type="button"
                              onClick={() => onSeekEvent(eventId)}
                              className="rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 transition hover:border-sky-400/40"
                            >
                              {eventId}
                              {t !== null ? ` · ${formatClock(t)}` : ''}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div
                    data-testid="fix-patch-code"
                    className="scroll-thin max-h-[280px] overflow-auto bg-canvas/70 py-2 font-mono text-[10.5px] leading-[1.55]"
                  >
                    <DiffLines diff={diagnosis.fixPatch.diff} />
                  </div>
                  <details className="border-t border-line">
                    <summary className="cursor-pointer px-3 py-2 text-[11px] font-medium text-muted transition hover:text-ink">
                      Before / After 코드 보기
                    </summary>
                    <div className="space-y-2 px-3 pb-3">
                      <div>
                        <p className="mb-1 text-[10px] font-semibold text-rose-300">Before</p>
                        <pre className="scroll-thin max-h-[220px] overflow-auto rounded-lg border border-line bg-canvas/70 p-2 font-mono text-[10px] leading-relaxed text-slate-300">
                          <code>{diagnosis.fixPatch.before}</code>
                        </pre>
                      </div>
                      <div>
                        <p className="mb-1 text-[10px] font-semibold text-emerald-300">After</p>
                        <pre
                          data-testid="fix-patch-after"
                          className="scroll-thin max-h-[220px] overflow-auto rounded-lg border border-line bg-canvas/70 p-2 font-mono text-[10px] leading-relaxed text-slate-200"
                        >
                          <code>{diagnosis.fixPatch.after}</code>
                        </pre>
                      </div>
                    </div>
                  </details>
                </section>

                {/* 회귀 테스트 초안 */}
                <section className="overflow-hidden rounded-xl border border-line bg-panel-2/60">
                  <div className="border-b border-line p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-violet-400/30 bg-violet-400/10 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                        회귀 테스트 초안
                      </span>
                      <span className="rounded-full border border-line-2 bg-canvas px-2 py-0.5 text-[10px] font-semibold uppercase text-sky-300">
                        {diagnosis.regressionTest.framework === 'playwright' ? 'Playwright' : 'Vitest'}
                      </span>
                      <code data-testid="regression-test-file" className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-sky-200">
                        {diagnosis.regressionTest.filePath}
                      </code>
                    </div>
                    <h3 className="mt-1.5 text-[12.5px] font-bold leading-snug text-ink">{diagnosis.regressionTest.title}</h3>
                    {diagnosis.regressionTest.summary && (
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">{diagnosis.regressionTest.summary}</p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <CopyButton
                        id="regression-test"
                        testId="copy-regression-test"
                        text={diagnosis.regressionTest.code}
                        label="테스트 코드 복사"
                        copiedId={copiedId}
                        onCopy={handleCopy}
                      />
                    </div>
                  </div>
                  <pre
                    data-testid="regression-test-code"
                    className="scroll-thin max-h-[280px] overflow-auto bg-canvas/70 p-3 font-mono text-[10.5px] leading-[1.55] text-slate-200"
                  >
                    <code>{diagnosis.regressionTest.code}</code>
                  </pre>
                </section>

                <p className="border-t border-line pt-2 text-[10px] leading-relaxed text-dim">
                  Unified Diff는 Before/After 코드에서 결정론적으로 계산했습니다 · 회귀 테스트는 수정 전 코드에서 실패하고 After에서 통과하도록 작성했습니다
                </p>
              </div>
            )}

            {activeTab === 'issue' && (
              <div
                role="tabpanel"
                id="diagnosis-tabpanel-issue"
                aria-labelledby="diagnosis-tab-issue"
                data-testid="tab-panel-issue"
                className="space-y-3"
              >
                {/* GitHub Issue 초안 */}
                <section className="rounded-xl border border-line bg-panel-2/60 p-3">
                  <div className="flex items-center gap-2">
                    <IconGithub size={14} className="text-ink" />
                    <p className="text-[11.5px] font-semibold text-ink">GitHub Issue 초안</p>
                    {diagnosis.issueDraft.labels.length > 0 && (
                      <span className="ml-auto flex flex-wrap gap-1">
                        {diagnosis.issueDraft.labels.map((label) => (
                          <span key={label} className="rounded-full border border-line-2 bg-canvas px-1.5 py-0.5 font-mono text-[9.5px] text-muted">
                            {label}
                          </span>
                        ))}
                      </span>
                    )}
                  </div>

                  <label className="mt-2 block text-[10.5px] font-medium text-muted">
                    제목
                    <input
                      type="text"
                      data-testid="issue-title-input"
                      value={issueTitle}
                      onChange={(event) => setIssueTitle(event.target.value)}
                      className="mt-1 w-full rounded-md border border-line-2 bg-canvas px-2 py-1.5 text-[11.5px] text-ink outline-none transition focus:border-sky-400/60"
                    />
                  </label>
                  <label className="mt-2 block text-[10.5px] font-medium text-muted">
                    본문 (Markdown)
                    <textarea
                      data-testid="issue-body-input"
                      rows={8}
                      value={issueBody}
                      onChange={(event) => setIssueBody(event.target.value)}
                      className="scroll-thin mt-1 w-full resize-y rounded-md border border-line-2 bg-canvas p-2 font-mono text-[10.5px] leading-relaxed text-slate-200 outline-none transition focus:border-sky-400/60"
                    />
                  </label>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <CopyButton
                      id="issue-draft"
                      testId="copy-issue-draft"
                      text={buildIssueDraftText({ title: effectiveIssueTitle, body: effectiveIssueBody })}
                      label="이슈 초안 복사"
                      copiedId={copiedId}
                      onCopy={handleCopy}
                    />
                    <a
                      data-testid="open-github-issue"
                      href={issueUrl ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-disabled={issueUrl === null}
                      onClick={(event) => {
                        if (!issueUrl) event.preventDefault();
                      }}
                      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
                        issueUrl
                          ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200 hover:bg-emerald-400/20'
                          : 'pointer-events-none border-line-2 bg-panel-2 text-dim opacity-50'
                      }`}
                    >
                      <IconExternal size={11} /> GitHub Issue 새 창으로 열기
                    </a>
                  </div>

                  <label className="mt-2.5 block text-[10.5px] font-medium text-muted">
                    대상 저장소 (GitHub URL 또는 owner/repo)
                    <input
                      type="text"
                      data-testid="issue-repo-input"
                      value={issueRepo}
                      onChange={(event) => setIssueRepo(event.target.value)}
                      placeholder="https://github.com/owner/repo"
                      spellCheck={false}
                      className="mt-1 w-full rounded-md border border-line-2 bg-canvas px-2 py-1.5 font-mono text-[10.5px] text-ink outline-none transition focus:border-sky-400/60"
                    />
                  </label>
                  {issueUrl ? (
                    <p
                      data-testid="issue-url-preview"
                      title={issueUrl}
                      className="mt-1 truncate font-mono text-[9.5px] leading-relaxed text-dim"
                    >
                      {issueUrl.length > 96 ? `${issueUrl.slice(0, 96)}…` : issueUrl}
                    </p>
                  ) : (
                    <p className="mt-1 text-[10px] leading-relaxed text-amber-300">
                      저장소 형식이 올바르지 않아 링크를 만들 수 없습니다. 예: https://github.com/owner/repo
                    </p>
                  )}
                </section>

                {/* CS 고객 안내 문안 */}
                <section className="rounded-xl border border-sky-400/25 bg-sky-400/5 p-3">
                  <div className="flex items-center gap-2">
                    <p className="text-[11.5px] font-semibold text-sky-200">CS 고객 안내 문안</p>
                    <CopyButton
                      id="cs-reply"
                      testId="copy-cs-reply"
                      text={`${diagnosis.csReply.subject}\n\n${diagnosis.csReply.body}`}
                      label="회신 문안 복사"
                      copiedId={copiedId}
                      onCopy={handleCopy}
                      tone="sky"
                      className="ml-auto"
                    />
                  </div>
                  <p className="mt-2 text-[10px] text-dim">제목</p>
                  <p data-testid="cs-reply-subject" className="text-[12px] font-semibold text-ink">
                    {diagnosis.csReply.subject}
                  </p>
                  <pre
                    data-testid="cs-reply-body"
                    className="scroll-thin mt-2 max-h-[260px] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-canvas/60 p-2.5 font-sans text-[11.5px] leading-relaxed text-slate-100"
                  >
                    {diagnosis.csReply.body}
                  </pre>
                </section>

                <p className="border-t border-line pt-2 text-[10px] leading-relaxed text-dim">
                  이슈 제목·본문은 복사하거나 수정한 뒤 GitHub 새 이슈 작성 화면으로 바로 열 수 있습니다 · CS 문안은 고객에게 보낼 내용만 담았습니다
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
