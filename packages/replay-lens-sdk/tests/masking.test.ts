import { describe, expect, it } from 'vitest';
import {
  REDACTED,
  formatConsoleArgs,
  isSensitiveInputElement,
  isSensitiveKey,
  maskValue,
  sanitizeBody,
  stripSensitiveQuery,
} from '../src/masking.ts';

describe('masking', () => {
  it('민감 키 이름을 판별한다', () => {
    for (const key of ['password', 'accessToken', 'refresh_token', 'authorization', 'rrno', 'cardNumber', 'phone', '주민번호']) {
      expect(isSensitiveKey(key), key).toBe(true);
    }
    for (const key of ['amount', 'orderId', 'email', 'region', 'status']) {
      expect(isSensitiveKey(key), key).toBe(false);
    }
  });

  it('객체에서 민감 키 값만 [REDACTED]로 바꾸고 일반 값은 유지한다', () => {
    const masked = maskValue({
      orderId: 'DN-1',
      amount: 100000,
      accessToken: 'eyJ.abc.def',
      nested: { password: 'hunter2', user: { name: '김윤우', phone: '010-0000-0000' } },
      items: [{ name: '버섯', cardNumber: '4111111111111111' }],
    }) as Record<string, unknown>;

    expect(masked.orderId).toBe('DN-1');
    expect(masked.amount).toBe(100000);
    expect(masked.accessToken).toBe(REDACTED);
    const nested = masked.nested as Record<string, unknown>;
    expect(nested.password).toBe(REDACTED);
    expect((nested.user as Record<string, unknown>).name).toBe('김윤우');
    expect((nested.user as Record<string, unknown>).phone).toBe(REDACTED);
    expect((masked.items as Array<Record<string, unknown>>)[0]?.name).toBe('버섯');
    expect((masked.items as Array<Record<string, unknown>>)[0]?.cardNumber).toBe(REDACTED);
  });

  it('URL 쿼리스트링의 민감 키만 마스킹한다', () => {
    expect(stripSensitiveQuery('https://a.test/cb?token=abc123&page=2&refreshToken=xyz')).toBe(
      'https://a.test/cb?token=%5BREDACTED%5D&page=2&refreshToken=%5BREDACTED%5D',
    );
    expect(stripSensitiveQuery('/api/donations?id=77&mode=list')).toBe('/api/donations?id=77&mode=list');
  });

  it('JSON 본문을 마스킹하고 길이를 자른다', () => {
    const body = JSON.stringify({ email: 'a@b.c', password: 'pw', nested: { token: 't' } });
    const sanitized = sanitizeBody(body);
    expect(sanitized).toContain('"email":"a@b.c"');
    expect(sanitized).toContain('"password":"[REDACTED]"');
    expect(sanitized).toContain('"token":"[REDACTED]"');
    expect(sanitizeBody('x'.repeat(50), 10)).toBe('xxxxxxxxxx…');
    expect(sanitizeBody('   ')).toBeNull();
    expect(sanitizeBody(undefined)).toBeNull();
  });

  it('입력 요소 민감 여부: password 타입, data-sensitive, 이름 패턴', () => {
    const make = (attrs: Record<string, string>) => ({
      type: attrs.type,
      name: attrs.name,
      id: attrs.id,
      autocomplete: attrs.autocomplete,
      getAttribute: (n: string) => attrs[n] ?? null,
    });
    expect(isSensitiveInputElement(make({ type: 'password', name: 'x' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', 'data-sensitive': 'true' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', name: 'userPassword' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', name: 'amount', id: 'amount' }))).toBe(false);
  });

  it('콘솔 인자를 안전한 문자열로 만든다', () => {
    expect(formatConsoleArgs(['결제 실패', new Error('boom'), { token: 'abc', ok: true }])).toBe(
      '결제 실패 Error: boom {"token":"[REDACTED]","ok":true}',
    );
  });
});
