import type { StateDiffEntry, UiSnapshot } from './types.ts';

/** 스냅샷을 평평한 key → string 맵으로 펼친다. diff 의 원천. */
export function flattenSnapshot(snapshot: UiSnapshot): Record<string, string> {
  const flat: Record<string, string> = {
    screen: snapshot.screen,
    path: snapshot.path ?? '',
    flags: snapshot.flags.join(' · '),
  };
  for (const [key, value] of Object.entries(snapshot.fields)) {
    flat[`fields.${key}`] = value;
  }
  return flat;
}

/** 내부 플랫 키를 사람이 읽는 라벨로 바꾼다. */
export function labelForStatePath(path: string): string {
  if (path === 'screen') return '화면';
  if (path === 'path') return '경로';
  if (path === 'flags') return '표시/토스트';
  if (path.startsWith('fields.')) return path.slice('fields.'.length);
  return path;
}

/**
 * 이전 스냅샷 → 다음 스냅샷의 차이를 계산한다.
 * 필드 순서(추가된 키는 다음 스냅샷 순서)를 유지해 화면 표시가 안정적이게 한다.
 */
export function diffSnapshots(previous: UiSnapshot | null, next: UiSnapshot): StateDiffEntry[] {
  const before = previous ? flattenSnapshot(previous) : {};
  const after = flattenSnapshot(next);
  const orderedKeys = [...Object.keys(after), ...Object.keys(before).filter((k) => !(k in after))];
  const entries: StateDiffEntry[] = [];

  for (const path of orderedKeys) {
    const hadBefore = Object.prototype.hasOwnProperty.call(before, path);
    const hasAfter = Object.prototype.hasOwnProperty.call(after, path);
    const beforeValue = hadBefore ? before[path] : null;
    const afterValue = hasAfter ? after[path] : null;

    // 초기 스냅샷(previous=null)에서는 모든 키를 'added'로 기록하되 screen/path/flags 는 빼고 필드만 남긴다.
    if (previous === null) {
      if (path.startsWith('fields.') && hasAfter) {
        entries.push({
          path,
          label: labelForStatePath(path),
          before: null,
          after: afterValue ?? '',
          kind: 'added',
        });
      }
      continue;
    }

    if (beforeValue === afterValue) continue;
    if (!hadBefore && hasAfter) {
      entries.push({ path, label: labelForStatePath(path), before: null, after: afterValue, kind: 'added' });
    } else if (hadBefore && !hasAfter) {
      entries.push({ path, label: labelForStatePath(path), before: beforeValue, after: null, kind: 'removed' });
    } else {
      entries.push({ path, label: labelForStatePath(path), before: beforeValue, after: afterValue, kind: 'changed' });
    }
  }
  return entries;
}
