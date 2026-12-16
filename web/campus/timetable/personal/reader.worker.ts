import url from '../../../../core/target/wasm32-unknown-unknown/release/studev_core.wasm?url';

import { localRequest } from '@/world/localRequest';

// One job per worker. Discard the entire memory, including the original file, on completion.
self.onmessage = async ({ data }: MessageEvent<{ request: unknown; file?: ArrayBuffer }>) => {
    try {
        const bytes = await (await fetch(url)).arrayBuffer();
        const { instance } = await WebAssembly.instantiate(bytes);
        self.postMessage(localRequest(instance, data.request, data.file));
    } catch {
        self.postMessage({ error: '本机读取失败。请检查是否为教务原文件，或联网刷新后重试。' });
    }
};
