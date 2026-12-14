import url from '../../../../schedule/target/wasm32-unknown-unknown/release/studev_schedule.wasm?url';

type Reader = {
    memory: WebAssembly.Memory;
    schedule_alloc(size: number): number;
    schedule_run(ptr: number, size: number): number;
    schedule_free(ptr: number, size: number): void;
};

// One job per worker. Discard the entire memory, including the original file, on completion.
self.onmessage = async ({ data }: MessageEvent<{ request: unknown; file?: ArrayBuffer }>) => {
    try {
        const bytes = await (await fetch(url)).arrayBuffer();
        const { instance } = await WebAssembly.instantiate(bytes);
        const reader = instance.exports as unknown as Reader;
        const json = new TextEncoder().encode(JSON.stringify(data.request));
        const size = 4 + json.length + (data.file?.byteLength ?? 0);
        const input = reader.schedule_alloc(size);
        if (!input) throw Error();
        const buffer = new Uint8Array(reader.memory.buffer, input, size);
        new DataView(buffer.buffer, input).setUint32(0, json.length, true);
        buffer.set(json, 4);
        if (data.file) buffer.set(new Uint8Array(data.file), 4 + json.length);
        const output = reader.schedule_run(input, size);
        reader.schedule_free(input, size);
        if (!output) throw Error();
        const length = new DataView(reader.memory.buffer, output).getUint32(0, true);
        const text = new TextDecoder().decode(new Uint8Array(reader.memory.buffer, output + 4, length));
        reader.schedule_free(output, length + 4);
        self.postMessage(JSON.parse(text));
    } catch {
        self.postMessage({ error: '本机读取失败。请检查是否为教务原文件，或联网刷新后重试。' });
    }
};
