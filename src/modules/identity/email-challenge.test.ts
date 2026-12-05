import { describe, expect, it, vi } from 'vitest';
import { safeReturnTo, takeEmailChallenge } from './email-challenge';

describe('email challenge and return destination', () => {
  it('takes the token once and strips the fragment while preserving history state', () => {
    const token = 'a'.repeat(43);
    const location = { pathname: '/auth/verify-email', search: '', hash: `#token=${token}` };
    const history = { state: { position: 1 }, replaceState: vi.fn() };
    expect(takeEmailChallenge(location, history)).toBe(token);
    expect(history.replaceState).toHaveBeenCalledWith(history.state, '', '/auth/verify-email');
  });
  it('strips malformed fragments and rejects open redirects or credential URLs', () => {
    const history = { state: null, replaceState: vi.fn() };
    expect(
      takeEmailChallenge(
        { pathname: '/auth/reset-password', search: '', hash: '#token=bad' },
        history,
      ),
    ).toBeNull();
    for (const value of [
      'https://example.com',
      '//example.com',
      '/projects#token=secret',
      '/settings/account?token=secret',
      '/projects/2147483648',
      '/projects/01',
      '/projects/1?token=secret',
      '/projects/1#token=secret',
      '/projects/1/proposals/2147483648',
      '/projects/1/proposals/2?token=secret',
      '/projects/kursova-robota?token=secret',
      '/projects/kursova%2Frobota',
      `/oauth/interaction/${'a'.repeat(21)}/details`,
      `/oauth/interaction/${'a'.repeat(21)}?next=https://example.com`,
      `/oauth/interaction/${'a'.repeat(20)}`,
      undefined,
    ])
      expect(safeReturnTo(value)).toBe('/projects');
    expect(safeReturnTo('/settings/account')).toBe('/settings/account');
    expect(safeReturnTo('/projects/1')).toBe('/projects/1');
    expect(safeReturnTo('/projects/1/proposals')).toBe('/projects/1/proposals');
    expect(safeReturnTo('/projects/1/proposals/2')).toBe('/projects/1/proposals/2');
    expect(safeReturnTo('/projects/kursova-robota/settings/backup')).toBe(
      '/projects/kursova-robota/settings/backup',
    );
    const consent = `/oauth/interaction/${'a'.repeat(21)}`;
    expect(safeReturnTo(consent)).toBe(consent);
  });
});
