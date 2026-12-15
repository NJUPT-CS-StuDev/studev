import { useEffect, useState } from 'react';

const idle = { state: 'idle' } as const;
const loading = { state: 'loading' } as const;

/** Query one immutable public resource. A failed or in-flight read is not a negative answer.
 * A result belongs to the reader and its subject, including after an account or class change. */
export function useSource<T>(read: ((subject: string) => Promise<T>) | undefined, subject = '') {
    type Entry = { read: typeof read; subject: string } & (
        { state: 'available'; value: T } | { state: 'unavailable'; retry: () => void }
    );
    const [result, set] = useState<Entry>();
    useEffect(() => {
        if (!read) return;
        let live = true;
        const load = () => {
            if (!live) return;
            window.removeEventListener('online', load);
            set(undefined);
            read(subject).then(value => {
                if (live) set({ read, subject, state: 'available', value });
            }, () => {
                if (!live) return;
                set({ read, subject, state: 'unavailable', retry: load });
                window.addEventListener('online', load, { once: true });
            });
        };
        load();
        return () => { live = false; window.removeEventListener('online', load); };
    }, [read, subject]);
    if (!read) return idle;
    if (!result || result.read !== read || result.subject !== subject) return loading;
    return result;
}
