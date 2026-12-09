import { afterEach, describe, expect, it, vi } from 'vitest';
import { logError } from './log';

describe('logError', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs one plain string with the status and message', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logError('Bill reading failed', Object.assign(new Error('denied'), { status: 403 }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toHaveLength(1);
    expect(spy.mock.calls[0][0]).toMatch(/^Bill reading failed \[status 403\]: denied/);
  });

  it('never throws, even if console.error does', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      throw new Error('overlay broke');
    });
    expect(() => logError('x', 'plain')).not.toThrow();
  });
});
