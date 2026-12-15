// Every step of a submission repeats safely: starting it is settled by the attempt id, an upload can only write the
// declared bytes, and confirming is settled by the receipt. So a failure that says nothing about the request itself is
// asked again before the student sees it.

export const retryDelays = [1000, 3000];

/** A dropped connection, a busy or failing server, or the platform's own storage giving up; not an answer. */
export function transient(error: unknown): boolean {
    const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
    return code === 'NETWORK_ERROR' || code === 'SERVICE_UNAVAILABLE' || status === 429 || (typeof status === 'number' && status >= 500 && !code);
}

export const unsettled = '网络不稳定，这次没有提交成功。填写的内容还在，请稍后点“重试提交”。';

/** Runs the step, asking again after each delay while it fails transiently; then the student retries by hand. */
export async function persistently<T>(step: () => Promise<T>, retrying: () => void = () => {}, delays = retryDelays): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try { return await step(); }
        catch (error) {
            if (!transient(error)) throw error;
            if (attempt >= delays.length) throw new Error(unsettled);
            retrying();
            await new Promise(resume => setTimeout(resume, delays[attempt]));
        }
    }
}
