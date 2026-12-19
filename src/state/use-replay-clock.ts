import { useCallback, useEffect, useRef, useState } from 'react';

export interface ReplayClock {
  time: number;
  playing: boolean;
  speed: number;
  setTime: (ms: number) => void;
  seek: (ms: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  setSpeed: (speed: number) => void;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * 리플레이 타임라인 시계.
 * requestAnimationFrame 으로 실제 경과 시간 × 배속을 누적한다.
 * 일시정지·시크·배속 변경에도 현재 시점이 유지된다.
 */
export function useReplayClock(durationMs: number): ReplayClock {
  const [time, setTimeState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const timeRef = useRef(0);
  const speedRef = useRef(1);
  const playingRef = useRef(false);
  const durationRef = useRef(durationMs);

  useEffect(() => {
    durationRef.current = durationMs;
  }, [durationMs]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  const applyTime = useCallback((ms: number) => {
    const next = clamp(ms, 0, Math.max(0, durationRef.current));
    timeRef.current = next;
    setTimeState(next);
  }, []);

  useEffect(() => {
    if (!playing) {
      playingRef.current = false;
      return;
    }
    playingRef.current = true;
    let raf = 0;
    let last = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (now: number) => {
      if (!playingRef.current) return;
      const delta = Math.max(0, now - last);
      last = now;
      const next = timeRef.current + delta * speedRef.current;
      if (next >= durationRef.current) {
        timeRef.current = durationRef.current;
        setTimeState(durationRef.current);
        playingRef.current = false;
        setPlaying(false);
        return;
      }
      timeRef.current = next;
      setTimeState(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      playingRef.current = false;
    };
  }, [playing]);

  const play = useCallback(() => {
    if (timeRef.current >= durationRef.current) {
      timeRef.current = 0;
      setTimeState(0);
    }
    setPlaying(true);
  }, []);

  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => {
    if (playingRef.current) {
      setPlaying(false);
    } else {
      if (timeRef.current >= durationRef.current) {
        timeRef.current = 0;
        setTimeState(0);
      }
      setPlaying(true);
    }
  }, []);

  const seek = useCallback((ms: number) => applyTime(ms), [applyTime]);
  const setTime = useCallback((ms: number) => applyTime(ms), [applyTime]);

  return { time, playing, speed, setTime, seek, play, pause, toggle, setSpeed };
}
