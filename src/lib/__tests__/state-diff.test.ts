import { describe, expect, it } from 'vitest';
import { diffSnapshots, flattenSnapshot, labelForStatePath } from '../state-diff.ts';
import type { UiSnapshot } from '../types.ts';

const base: UiSnapshot = {
  screen: '주문 결제',
  path: '/pay',
  fields: { '결제 금액': '0원', '진행 상태': '입력 중' },
  flags: [],
};

describe('state-diff', () => {
  it('스냅샷을 플랫 맵으로 펼친다', () => {
    const flat = flattenSnapshot({ ...base, fields: { 금액: '100,000원' }, flags: ['toast: 저장됨'] });
    expect(flat).toEqual({
      screen: '주문 결제',
      path: '/pay',
      flags: 'toast: 저장됨',
      'fields.금액': '100,000원',
    });
  });

  it('초기 스냅샷(previous=null)에서는 필드 추가만 기록한다', () => {
    const diff = diffSnapshots(null, base);
    expect(diff.map((d) => d.path)).toEqual(['fields.결제 금액', 'fields.진행 상태']);
    expect(diff[0]).toEqual({
      path: 'fields.결제 금액',
      label: '결제 금액',
      before: null,
      after: '0원',
      kind: 'added',
    });
  });

  it('변경·추가·삭제를 구분해 기록한다', () => {
    const next: UiSnapshot = {
      screen: '결제 결과 확인',
      path: '/pay/complete',
      fields: { '결제 금액': '0원', '진행 상태': '완료 확인 중...', '결제 내역': '미반영' },
      flags: ['toast: 인증 만료'],
    };
    const diff = diffSnapshots(base, next);
    const byPath = Object.fromEntries(diff.map((entry) => [entry.path, entry]));
    expect(byPath.screen?.kind).toBe('changed');
    expect(byPath.path?.after).toBe('/pay/complete');
    expect(byPath['fields.진행 상태']).toMatchObject({ before: '입력 중', after: '완료 확인 중...', kind: 'changed' });
    expect(byPath['fields.결제 내역']).toMatchObject({ before: null, after: '미반영', kind: 'added' });
    expect(byPath.flags?.kind).toBe('changed');
    expect(byPath['fields.결제 금액']).toBeUndefined();
  });

  it('키가 사라지면 removed 로 기록한다', () => {
    const next: UiSnapshot = { screen: base.screen, path: base.path, fields: { '결제 금액': '0원' }, flags: [] };
    const diff = diffSnapshots(base, next);
    expect(diff).toContainEqual({ path: 'fields.진행 상태', label: '진행 상태', before: '입력 중', after: null, kind: 'removed' });
  });

  it('같은 스냅샷은 빈 diff', () => {
    expect(diffSnapshots(base, { ...base, fields: { ...base.fields } })).toEqual([]);
  });

  it('경로 라벨을 사람이 읽게 바꾼다', () => {
    expect(labelForStatePath('fields.결제 금액')).toBe('결제 금액');
    expect(labelForStatePath('screen')).toBe('화면');
    expect(labelForStatePath('flags')).toBe('표시/토스트');
  });
});
