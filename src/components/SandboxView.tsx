import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../lib/format.ts';
import { SANDBOX_SCENARIO_KEYS, sandboxTagForScenarioKey } from '../lib/scenario-playbooks.ts';
import type { Session } from '../lib/types.ts';
import { createSessionRecorder, type RecorderHandle } from '@replay-lens/sdk';
import { runAutoScript } from '../sandbox/auto-script.ts';
import { SandboxRuntime } from '../sandbox/SandboxRuntime.tsx';
import { SANDBOX_SCENARIOS, createSandboxTransport, type SandboxScenarioId } from '../sandbox/transport.ts';
import { IconAlert, IconRecord, IconStop } from './icons.tsx';

interface SandboxViewProps {
  onComplete: (session: Session) => void;
}

export function SandboxView({ onComplete }: SandboxViewProps) {
  const [scenarioId, setScenarioId] = useState<SandboxScenarioId>('checkout');
  const [phase, setPhase] = useState<'idle' | 'recording'>('idle');
  const [recorder, setRecorder] = useState<RecorderHandle | null>(null);
  const [runId, setRunId] = useState(0);
  const [liveCount, setLiveCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoCaptureOn, setAutoCaptureOn] = useState(true);
  const [autoCaptured, setAutoCaptured] = useState<Session | null>(null);

  const appRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<RecorderHandle | null>(null);
  const cancelRef = useRef(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  const scenario = SANDBOX_SCENARIOS.find((item) => item.id === scenarioId) ?? SANDBOX_SCENARIOS[0]!;

  // 언마운트 시 진행 중인 녹화 정리
  useEffect(() => {
    return () => {
      cancelRef.current = true;
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      if (recorderRef.current?.isRecording()) recorderRef.current.stop();
      recorderRef.current = null;
    };
  }, []);

  // 녹화 중 타임 표시용 틱
  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => {
      const rec = recorderRef.current;
      if (rec) setElapsed(rec.snapshot().durationMs);
    }, 100);
    return () => clearInterval(timer);
  }, [phase]);

  // 샌드박스에서 의도적으로 발생시키는 unhandled rejection 이 브라우저 콘솔을 오염시키지 않도록 기본 처리만 막는다.
  // (리코더 SDK의 window unhandledrejection 리스너는 그대로 이벤트를 수집한다)
  useEffect(() => {
    if (phase !== 'recording') return;
    const waiver = (event: PromiseRejectionEvent) => {
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', waiver);
    return () => window.removeEventListener('unhandledrejection', waiver);
  }, [phase]);

  const startRecording = () => {
    if (!appRef.current || phase === 'recording') return;
    cancelRef.current = false;
    setAutoError(null);
    setAutoRunning(false);
    setAutoCaptured(null);
    const scenarioKey = SANDBOX_SCENARIO_KEYS[scenario.id];
    const rec = createSessionRecorder({
      appName: scenario.appName,
      title: `${scenario.title} — 라이브 녹화`,
      scenario: `${scenario.description}`,
      category: '라이브 녹화',
      tags: ['live-recording', scenario.id, ...(scenarioKey ? [sandboxTagForScenarioKey(scenarioKey)] : [])],
      transport: createSandboxTransport(scenario.id),
      root: appRef.current,
      envUrl: scenario.envUrl,
      device: '데스크톱 브라우저 · 라이브 샌드박스',
      maxEvents: 200,
      // 샌드박스 앱이 의도적으로 호출하는 console.error/warn 은 세션에 기록하되 브라우저 콘솔로는 출력하지 않는다
      mirrorConsole: false,
      ...(autoCaptureOn
        ? {
            autoReport: {
              on: ['error', '5xx', '401'] as Array<'error' | '5xx' | '401'>,
              cooldownMs: 8000,
              onCapture: (session: Session) => {
                if (cancelRef.current) return;
                setAutoCaptured(session);
              },
            },
          }
        : {}),
    });
    rec.start();
    recorderRef.current = rec;
    unsubscribeRef.current = rec.subscribe((live) => {
      setLiveCount(live.events.length);
      setElapsed(live.durationMs);
    });
    setRecorder(rec);
    setRunId((value) => value + 1);
    setLiveCount(0);
    setElapsed(0);
    setPhase('recording');
  };

  const finishRecorder = (): RecorderHandle | null => {
    cancelRef.current = true;
    setAutoRunning(false);
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    const rec = recorderRef.current;
    recorderRef.current = null;
    setRecorder(null);
    setPhase('idle');
    setRunId((value) => value + 1);
    return rec;
  };

  const stopRecording = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    const session = finishRecorder()?.stop();
    setAutoCaptured(null);
    if (!session) return;
    if (session.events.length === 0) {
      setAutoError('기록된 이벤트가 없습니다. 녹화를 시작한 뒤 미니 앱을 조작해 주세요.');
      return;
    }
    onComplete(session);
  };

  const openAutoCaptured = () => {
    if (!autoCaptured) return;
    const captured = autoCaptured;
    const rec = recorderRef.current;
    if (rec?.isRecording()) finishRecorder()?.stop();
    else finishRecorder();
    setAutoCaptured(null);
    onComplete(captured);
  };

  const startAuto = async () => {
    if (phase !== 'recording' || !appRef.current || autoRunning) return;
    setAutoRunning(true);
    setAutoError(null);
    try {
      await runAutoScript(scenarioId, appRef.current, () => !cancelRef.current && recorderRef.current?.isRecording() === true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== 'cancelled') setAutoError(`자동 재현 중 문제가 있었습니다: ${message}`);
    } finally {
      setAutoRunning(false);
    }
  };

  const selectScenario = (id: SandboxScenarioId) => {
    if (phase === 'recording') return;
    setScenarioId(id);
    setAutoError(null);
    setAutoCaptured(null);
    setRunId((value) => value + 1);
  };

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-[1320px] flex-col lg:flex-row">
        {/* 왼쪽: 안내·제어 */}
        <aside className="flex w-full shrink-0 flex-col divide-y divide-line border-b border-line bg-panel lg:w-[360px] lg:border-b-0 lg:border-r">
          <div className="px-4 py-4">
            <h1 className="text-[16px] font-semibold tracking-tight text-ink">직접 장애 내보기</h1>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              미니 앱을 직접 눌러 장애를 일으키면 리코더 SDK가 실제 fetch·클릭·입력·상태 스냅샷을 실시간으로 수집합니다.
            </p>
          </div>

          <div className="px-4 py-3">
            <p className="mb-2 text-[11px] font-semibold text-dim">시나리오</p>
            <div className="flex flex-col">
              {SANDBOX_SCENARIOS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectScenario(item.id)}
                  disabled={phase === 'recording'}
                  aria-pressed={scenarioId === item.id}
                  className={`border-l-2 px-3 py-2 text-left transition disabled:opacity-50 ${
                    scenarioId === item.id ? 'border-ink bg-panel-2' : 'border-transparent hover:bg-panel-2'
                  }`}
                >
                  <span className="block text-[12.5px] font-semibold text-ink">{item.name}</span>
                  <span className="mt-0.5 block text-[10.5px] leading-snug text-muted">{item.title}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3">
            <p className="mb-2 text-[11px] font-semibold text-dim">재현 순서</p>
            <ol className="space-y-1.5">
              {scenario.steps.map((step, index) => (
                <li key={index} className="flex gap-2 text-[11.5px] leading-relaxed text-muted">
                  <span className="w-3 shrink-0 font-mono text-[10px] text-dim">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="flex flex-col gap-2.5 px-4 py-3">
            {phase === 'idle' ? (
              <button
                type="button"
                data-testid="sandbox-start"
                onClick={startRecording}
                className="flex items-center justify-center gap-1.5 rounded-md bg-ink px-3 py-2 text-[12.5px] font-semibold text-white transition hover:bg-accent-2"
              >
                <IconRecord size={10} /> 녹화 시작
              </button>
            ) : (
              <button
                type="button"
                data-testid="sandbox-stop"
                onClick={stopRecording}
                className="flex items-center justify-center gap-1.5 rounded-md bg-ink px-3 py-2 text-[12.5px] font-semibold text-white transition hover:bg-accent-2"
              >
                <IconStop size={11} /> 녹화 중지 &amp; 리플레이 열기
              </button>
            )}
            <button
              type="button"
              data-testid="sandbox-auto"
              onClick={startAuto}
              disabled={phase !== 'recording' || autoRunning}
              className="flex items-center justify-center gap-1.5 rounded-md border border-line-2 bg-panel px-3 py-2 text-[12px] font-medium text-ink transition hover:border-ink disabled:opacity-40"
            >
              {autoRunning ? '자동 재현 실행 중…' : scenario.autoLabel}
            </button>

            <label className="flex items-start gap-2 pt-0.5 text-[11.5px] text-ink">
              <input
                type="checkbox"
                data-testid="sandbox-auto-capture"
                checked={autoCaptureOn}
                disabled={phase === 'recording'}
                onChange={(event) => setAutoCaptureOn(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-zinc-900"
              />
              <span>
                장애 발생 시 자동 캡처
                <span className="block text-[10.5px] leading-snug text-muted">
                  error · 5xx · 401이 터지면 최근 이벤트를 자동 캡처합니다 (수동 중지 없이도 리플레이로 전환 가능)
                </span>
              </span>
            </label>

            {autoCaptured && phase === 'recording' && (
              <div
                data-testid="sandbox-auto-captured"
                className="flex flex-wrap items-center gap-2 border-l-2 border-danger bg-danger-soft px-3 py-2 text-[11.5px] text-danger"
              >
                <span className="min-w-0 flex-1">
                  자동 캡처됨 · 이벤트 {autoCaptured.events.length}개 · {formatClock(autoCaptured.durationMs)}
                </span>
                <button
                  type="button"
                  data-testid="sandbox-open-auto-capture"
                  onClick={openAutoCaptured}
                  className="rounded bg-danger px-2 py-1 text-[11px] font-semibold text-white transition hover:opacity-90"
                >
                  리플레이 열기
                </button>
              </div>
            )}

            {autoError && (
              <p className="flex items-start gap-1.5 border-l-2 border-danger bg-danger-soft px-2.5 py-2 text-[11px] text-danger">
                <IconAlert size={13} className="mt-0.5 shrink-0" /> {autoError}
              </p>
            )}
          </div>

          <div className="px-4 py-3 text-[11px] leading-relaxed text-muted">
            <p className="mb-1.5 text-[11.5px] font-semibold text-ink">SDK가 기록하는 것</p>
            <ul className="space-y-0.5">
              <li>· fetch/XHR 요청·응답·상태코드·지연 시간(본문은 JSON 단위로 마스킹)</li>
              <li>· 비밀번호·토큰·전화번호 등 민감 입력은 <code className="bg-panel-2 px-1 font-mono text-[10px]">[REDACTED]</code></li>
              <li>· console.error/warn · Uncaught Error · Unhandled Rejection</li>
              <li>· 클릭·입력·SPA 라우트 이동 · 화면 상태 Diff</li>
              <li>· 최근 200개 이벤트 링 버퍼 · 장애 신호 자동 캡처(autoReport)</li>
            </ul>
          </div>
        </aside>

        {/* 오른쪽: 미니 앱 */}
        <section className="flex min-h-[520px] min-w-0 flex-1 flex-col bg-panel">
          <header className="flex items-center gap-2 border-b border-line px-3 py-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-line-2" />
              <span className="h-2.5 w-2.5 rounded-full bg-line-2" />
              <span className="h-2.5 w-2.5 rounded-full bg-line-2" />
            </div>
            <span className="ml-1 min-w-0 flex-1 truncate rounded bg-panel-2 px-2.5 py-1 font-mono text-[11px] text-muted">{scenario.envUrl}</span>
            {phase === 'recording' ? (
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-danger">
                <span className="h-1.5 w-1.5 rounded-full bg-danger rec-pulse" />
                REC {formatClock(elapsed)} · 이벤트 {liveCount}개
              </span>
            ) : (
              <span className="text-[11px] text-dim">대기 중</span>
            )}
          </header>

          <div ref={appRef} className="relative min-h-0 flex-1" data-testid="sandbox-app">
            <div className="absolute inset-0">
              <SandboxRuntime key={`${scenarioId}-${runId}`} scenarioId={scenarioId} recorder={recorder} />
            </div>
            {phase === 'idle' && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-panel/85 px-6 text-center backdrop-blur-[1px]">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line-2 bg-panel text-ink">
                  <IconRecord size={14} />
                </span>
                <p className="text-[13px] font-semibold text-ink">녹화 시작을 누르면 미니 앱을 직접 조작할 수 있습니다</p>
                <p className="max-w-sm text-[11.5px] leading-relaxed text-muted">
                  녹화가 켜진 동안의 클릭·입력·fetch 요청·콘솔 오류가 리코더 SDK를 통해 실제로 기록됩니다. 왼쪽의 “자동으로 이 장애를 재현하기”로 같은 흐름을 한 번에 돌려도 됩니다.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
