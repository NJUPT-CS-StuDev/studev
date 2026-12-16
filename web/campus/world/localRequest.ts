type Reader = {
    memory: WebAssembly.Memory;
    studev_alloc(size: number): number;
    studev_run(ptr: number, size: number): number;
    studev_free(ptr: number, size: number): void;
};

/** Local calendar and document queries use the same length-prefixed JSON ABI. */
export function localRequest(instance: WebAssembly.Instance, request: unknown, file?: ArrayBuffer): unknown {
    const reader = instance.exports as unknown as Reader;
    const json = new TextEncoder().encode(JSON.stringify(request));
    const size = 4 + json.length + (file?.byteLength ?? 0);
    const input = reader.studev_alloc(size);
    if (!input) throw Error();
    const buffer = new Uint8Array(reader.memory.buffer, input, size);
    new DataView(buffer.buffer, input).setUint32(0, json.length, true);
    buffer.set(json, 4);
    if (file) buffer.set(new Uint8Array(file), 4 + json.length);
    const output = reader.studev_run(input, size);
    reader.studev_free(input, size);
    if (!output) throw Error();
    const length = new DataView(reader.memory.buffer, output).getUint32(0, true);
    const text = new TextDecoder().decode(new Uint8Array(reader.memory.buffer, output + 4, length));
    reader.studev_free(output, length + 4);
    return JSON.parse(text);
}
