type PreparationEvent = Event & {
    readonly signal: AbortSignal;
    readonly from: URL;
    readonly to: URL;
    loader: () => Promise<void>;
};

let pending: AbortSignal | undefined;

document.addEventListener('astro:before-preparation', (raw) => {
    const event = raw as PreparationEvent;
    const { signal, loader, from, to } = event;
    if (event.defaultPrevented || signal.aborted || from.pathname === to.pathname && from.search === to.search) return;
    const status = document.querySelector<HTMLElement>('[data-navigation-progress]');
    if (!status) return;
    pending = signal;
    status.textContent = '正在切换页面';
    const clear = () => {
        if (pending !== signal) return;
        pending = undefined;
        status.textContent = '';
    };
    signal.addEventListener('abort', clear, { once: true });
    event.loader = async () => {
        try {
            await loader();
        } catch (error) {
            clear();
            throw error;
        } finally {
            if (event.defaultPrevented) clear();
        }
    };
});

document.addEventListener('astro:before-swap', (raw) => {
    if ((raw as Event & { signal: AbortSignal }).signal !== pending) return;
    pending = undefined; // The incoming body has an empty progress status.
});
