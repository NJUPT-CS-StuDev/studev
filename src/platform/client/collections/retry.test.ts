import { describe, expect, it, vi } from 'vitest';
import { persistently, transient, unsettled } from './retry';

describe('submission retries', () => {
    it.each([
        [{ status: 0, code: 'NETWORK_ERROR' }, true],
        [{ status: 503, code: 'SERVICE_UNAVAILABLE' }, true],
        [{ status: 502 }, true],
        [{ status: 500 }, true],
        [{ status: 429, code: 'RATE_LIMITED' }, true],
        [{ status: 503, code: 'NOT_OPEN' }, false],
        [{ status: 409, code: 'UPLOAD_MISMATCH' }, false],
        [{ status: 410, code: 'SUBMISSION_EXPIRED' }, false],
        [{ status: 400 }, false],
        [{ status: 0 }, false],
        [new Error('程序错误'), false],
    ])('treats %o as transient: %s', (error, expected) => {
        expect(transient(error)).toBe(expected);
    });

    it('asks again after a transient failure and returns what the step finally gives', async () => {
        const step = vi.fn()
            .mockRejectedValueOnce({ status: 0, code: 'NETWORK_ERROR' })
            .mockRejectedValueOnce({ status: 503, code: 'SERVICE_UNAVAILABLE' })
            .mockResolvedValue('saved');
        const retrying = vi.fn();
        await expect(persistently(step, retrying, [0, 0])).resolves.toBe('saved');
        expect(step).toHaveBeenCalledTimes(3);
        expect(retrying).toHaveBeenCalledTimes(2);
    });

    it('hands over to the student after the last delay', async () => {
        const step = vi.fn().mockRejectedValue({ status: 502 });
        await expect(persistently(step, () => {}, [0, 0])).rejects.toThrow(unsettled);
        expect(step).toHaveBeenCalledTimes(3);
    });

    it('never repeats an answer', async () => {
        const answer = { status: 409, code: 'UPLOAD_MISMATCH', message: '附件尚未就绪' };
        const step = vi.fn().mockRejectedValue(answer);
        await expect(persistently(step, () => {}, [0, 0])).rejects.toBe(answer);
        expect(step).toHaveBeenCalledTimes(1);
    });
});
