/** The account last confirmed on this device. Unattributed local data stays with the guest. */
export function accountId(): string {
    try {
        const id = JSON.parse(localStorage.getItem('studev_auth_user') ?? 'null')?.id;
        return typeof id === 'string' ? id : '';
    } catch { return ''; }
}

export const localKey = (name: string, account = accountId()) => account ? `${name}:${account}` : name;

/** A sign-in on this page or in another tab replaces the entire visible record. */
export function subscribeRecord(name: string, event: string, listener: () => void) {
    let key = localKey(name);
    const refresh = (e: Event) => {
        const next = localKey(name);
        if (next === key && (e.type === 'studev:account' || (e.type === 'storage' && (e as StorageEvent).key !== null && (e as StorageEvent).key !== key))) return;
        key = next;
        listener();
    };
    const events = [event, 'studev:account', 'storage'];
    for (const type of events) window.addEventListener(type, refresh);
    return () => { for (const type of events) window.removeEventListener(type, refresh); };
}
