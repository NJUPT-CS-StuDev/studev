// MD5 (RFC 1321) over a file read in slices. Web Crypto offers no MD5, and object storage checks an upload against the
// Content-MD5 its signature binds, so the page computes it before asking for the upload.

const SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const SINES = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);

function compress(state: Int32Array, words: Int32Array) {
    let [a, b, c, d] = state as unknown as [number, number, number, number];
    for (let i = 0; i < 64; i++) {
        const round = i >> 4;
        const mixed = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
        const index = round === 0 ? i : round === 1 ? (5 * i + 1) & 15 : round === 2 ? (3 * i + 5) & 15 : (7 * i) & 15;
        const sum = (a + mixed + SINES[i]! + words[index]!) | 0;
        const shift = SHIFTS[(round << 2) | (i & 3)]!;
        a = d; d = c; c = b;
        b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
    }
    state[0] = (state[0]! + a) | 0; state[1] = (state[1]! + b) | 0; state[2] = (state[2]! + c) | 0; state[3] = (state[3]! + d) | 0;
}

/** The MD5 of the bytes, fed in any number of pieces. */
export class Md5 {
    private state = Int32Array.of(0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476);
    private block = new Uint8Array(64);
    private words = new Int32Array(this.block.buffer);
    private filled = 0;
    private length = 0;

    update(bytes: Uint8Array) {
        this.length += bytes.length;
        let offset = 0;
        while (offset < bytes.length) {
            const taken = Math.min(64 - this.filled, bytes.length - offset);
            this.block.set(bytes.subarray(offset, offset + taken), this.filled);
            this.filled += taken; offset += taken;
            if (this.filled === 64) { compress(this.state, this.words); this.filled = 0; }
        }
        return this;
    }

    digest(): Uint8Array {
        const bits = this.length * 8;
        const padding = new Uint8Array(((this.filled < 56 ? 56 : 120) - this.filled) + 8);
        padding[0] = 0x80;
        const view = new DataView(padding.buffer);
        view.setUint32(padding.length - 8, bits >>> 0, true);
        view.setUint32(padding.length - 4, Math.floor(bits / 2 ** 32), true);
        this.update(padding);
        return new Uint8Array(this.state.buffer.slice(0));
    }
}

/** A file's MD5 in base64, as Content-MD5 carries it, read 4 MiB at a time. */
export async function fileMd5(file: Blob): Promise<string> {
    const md5 = new Md5();
    for (let start = 0; start < file.size; start += 4 << 20) md5.update(new Uint8Array(await file.slice(start, start + (4 << 20)).arrayBuffer()));
    return btoa(String.fromCharCode(...md5.digest()));
}
