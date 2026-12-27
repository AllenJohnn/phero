import { describe, it, expect, vi, afterEach } from 'vitest';
import { Logger } from '@/shared/logger.js';

describe('Logger Redaction & Default State', () => {
  afterEach(() => {
    Logger.setEnabled(false);
    vi.restoreAllMocks();
  });

  it('defaults to debug logging disabled', () => {
    expect(Logger.enabled).toBe(false);
  });

  it('prints nothing containing message text, ids, or tokens during a normal run', () => {
    Logger.setEnabled(false);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    Logger.info('Captured message', {
      id: 'msg-secret-uuid-999',
      accessToken: 'eyJhbGciOiJIUzI1NiJ9',
      text: 'Private conversation message text'
    });
    Logger.warn('Retry warning', {
      id: 'msg-secret-uuid-999',
      token: 'bearer-secret-xyz'
    });

    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('redacts tokens, cookies, and message content from metadata', () => {
    Logger.setEnabled(true);
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

    Logger.info('Test event', {
      accessToken: 'secret-token-123',
      cookie: 'sessionKey=xyz',
      messages: [{ text: 'private chat' }],
      method: 'API'
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const loggedMeta = spy.mock.calls[0][1];
    expect(loggedMeta.accessToken).toBe('[REDACTED]');
    expect(loggedMeta.cookie).toBe('[REDACTED]');
    expect(loggedMeta.messages).toBe('[REDACTED]');
    expect(loggedMeta.method).toBe('API');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('secret-token-123');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('sessionKey=xyz');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('private chat');
  });
});
