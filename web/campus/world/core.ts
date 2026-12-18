import binary from '../../../core/target/runtime.mjs';

interface Runtime {
    studev_tones(ptr: number, length: number): number;
    studev_week_frame(ptr: number, length: number): number;
    studev_week_axis(ptr: number, length: number): number;
    studev_room_info(ptr: number, length: number): number;
    studev_place_scores(ptr: number, length: number): number;
    studev_hours(ptr: number, length: number): number;
    studev_run_scope(ptr: number, length: number): number;
    studev_run_window(ptr: number, length: number): number;
    studev_mornings(ptr: number, length: number): number;
    studev_class_exam(ptr: number, length: number): number;
    studev_exam_agenda(ptr: number, length: number): number;
    studev_slots(ptr: number, length: number): number;
    studev_visits(ptr: number, length: number): number;
    studev_history(ptr: number, length: number): number;
    studev_reminders(ptr: number, length: number): number;
    studev_calendar_layers(ptr: number, length: number): number;
    studev_layers(ptr: number, length: number): number;
    memory: WebAssembly.Memory;
    studev_words(length: number): number;
    studev_drop_words(ptr: number, length: number): void;
    studev_rooms(ptr: number, length: number): number;
    studev_term_grid(ptr: number, length: number): number;
    studev_calendar(ptr: number, length: number): number;
    studev_lessons(ptr: number, length: number): number;
}

let runtime: Runtime | undefined;
function instance(): Runtime {
    if (!runtime) {
        const module = new WebAssembly.Module(Uint8Array.from(atob(binary), value => value.charCodeAt(0)));
        runtime = new WebAssembly.Instance(module).exports as unknown as Runtime;
    }
    return runtime;
}

/** In-place numeric queries. The document parser is loaded separately in a worker. */
export function query(name: Exclude<keyof Runtime, 'memory' | 'studev_words' | 'studev_drop_words'>, values: number[]) {
    const kernel = instance();
    const ptr = kernel.studev_words(values.length);
    if (!ptr) throw new RangeError('校园数据超出可读取的范围。');
    try {
        new Int32Array(kernel.memory.buffer, ptr, values.length).set(values);
        if (!kernel[name](ptr, values.length)) throw new Error('校园数据不完整，请刷新后重试。');
        return new Int32Array(kernel.memory.buffer, ptr, values.length).slice();
    } finally {
        kernel.studev_drop_words(ptr, values.length);
    }
}
