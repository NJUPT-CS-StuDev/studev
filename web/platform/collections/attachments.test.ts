import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadFile } from './attachments';

const signed = 'https://fgws3-ocloud.ihep.ac.cn/bucket/final/object?X-Amz-Signature=test-only';
let answers: { status: number; url?: string }[] = [];
const sent: Record<string, string>[] = [];

class FakeRequest {
    status = 0; responseURL = ''; upload = { onprogress: null }; headers: Record<string, string> = {};
    onload: (() => void) | null = null; onerror: (() => void) | null = null; ontimeout: (() => void) | null = null;
    open() {}
    setRequestHeader(name: string, value: string) { this.headers[name] = value; }
    send() {
        sent.push(this.headers);
        const answer = answers.shift()!;
        queueMicrotask(() => {
            if (answer.status === 0) return this.onerror?.();
            this.status = answer.status; this.responseURL = answer.url ?? signed; this.onload?.();
        });
    }
}

describe('attachment upload', () => {
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); sent.length = 0; });
    const file = new File(['fixture'], '材料.txt', { type: 'text/plain' });
    const upload = { url: signed, headers: { 'Content-Type': 'text/plain', 'Content-MD5': 'qtkLwzQZ1lsWnMZFYBhMhA==' } };

    it('sends the signed headers again after a dropped connection or a storage 5xx', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('XMLHttpRequest', FakeRequest);
        answers = [{ status: 0 }, { status: 503 }, { status: 200 }];
        const retrying = vi.fn();
        const done = uploadFile(file, upload, undefined, retrying);
        await vi.runAllTimersAsync();
        await expect(done).resolves.toBeUndefined();
        expect(sent).toEqual([upload.headers, upload.headers, upload.headers]);
        expect(retrying).toHaveBeenCalledTimes(2);
    });

    it('takes a refusal or an answer from another address as final', async () => {
        vi.stubGlobal('XMLHttpRequest', FakeRequest);
        answers = [{ status: 403 }];
        await expect(uploadFile(file, upload)).rejects.toThrow('附件上传失败');
        answers = [{ status: 200, url: 'https://elsewhere.test/' }];
        await expect(uploadFile(file, upload)).rejects.toThrow('附件上传失败');
        expect(sent).toHaveLength(2);
    });
});
