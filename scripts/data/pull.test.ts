import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { pullSnapshot } from './pull';
import { fixtureBytes, v5Fixture } from './test-v5-fixture';

const writes = vi.hoisted(() => ({ after: undefined as undefined | ((file: string) => Promise<void>) }));
const backoff = vi.hoisted(() => ({ entered: undefined as undefined | (() => void), active: 0, aborted: 0 }));
vi.mock('node:fs/promises', async importOriginal => {
    const original = await importOriginal<typeof import('node:fs/promises')>();
    return { ...original, writeFile: async (...args: Parameters<typeof original.writeFile>) => {
        await original.writeFile(...args);
        await writes.after?.(String(args[0]));
    } };
});
vi.mock('node:timers/promises', async importOriginal => {
    const original = await importOriginal<typeof import('node:timers/promises')>();
    return { ...original, setTimeout: async (...args: Parameters<typeof original.setTimeout>) => {
        backoff.active++; backoff.entered?.();
        try { return await original.setTimeout(...args); }
        catch (error) { if (args[2]?.signal?.aborted) backoff.aborted++; throw error; }
        finally { backoff.active--; }
    } };
});

const tempBase = process.platform === 'win32' ? 'D:/Temp/codex' : '/tmp/codex';
const workspaces: string[] = [];
afterEach(() => { vi.unstubAllGlobals(); writes.after = undefined; backoff.entered = undefined; backoff.active = 0; backoff.aborted = 0; });
afterAll(async () => { for (const work of workspaces) if (resolve(work).startsWith(resolve(tempBase) + sep)) await rm(work, { recursive: true, force: true }); });

async function workspace() {
    await mkdir(tempBase, { recursive: true });
    const work = await mkdtemp(join(tempBase, 'studev-pull-')); workspaces.push(work);
    await mkdir(join(work, 'src/data'), { recursive: true });
    await writeFile(join(work, 'src/data/campus-release.json'), 'previous complete snapshot');
    return work;
}

const pointer = (version: string) => v5Fixture(version).snapshot;
const releasePath = '/campus-release-v5.json';
const entry = 'https://moved-data.example' + releasePath;
const urlPath = (input: string | URL) => decodeURIComponent(new URL(input).pathname);
const resource = (path: string) => {
    const bytes = fixtureBytes(path);
    return new Response(typeof bytes === 'string' ? bytes : new Uint8Array(bytes));
};

it('bounds a persistent resource 503 to three requests without activating an incomplete snapshot', async () => {
    const snapshot = pointer('busy'), work = await workspace(), target = `${snapshot.base}/rooms/index.json`;
    const fetch = vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        return path === releasePath ? Response.json(snapshot) : path === target ? new Response(null, { status: 503 }) : resource(path);
    });
    vi.stubGlobal('fetch', fetch);
    await expect(pullSnapshot(entry, work)).rejects.toThrow('503');
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
    expect(fetch.mock.calls.map(([url]) => urlPath(url)).filter(path => path === releasePath || path === target))
        .toEqual([releasePath, ...Array(3).fill(target)]);
});

it('drains cancelled requests and pending writes before adopting a newer complete publication', async () => {
    const work = await workspace(), old = await pointer('old'), current = await pointer('current');
    const shared = old.all[0]!, missing = `${old.base}/rooms/retired.json`, blocked = `${old.base}/rooms/blocked.json`;
    old.all = [shared!, missing, blocked, ...old.all.slice(1)];
    let opened!: () => void, release!: () => void, missingReturned!: () => void, blockedSent!: () => void;
    const writing = new Promise<void>(resolve => { opened = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const retired = new Promise<void>(resolve => { missingReturned = resolve; });
    // The retired attempt fails only once the blocked request is in flight, so its cancellation is what gets drained.
    const inFlight = new Promise<void>(resolve => { blockedSent = resolve; });
    let pending = 0, reads = 0, aborted = 0;
    writes.after = async file => {
        if (file === join(work, 'public', shared) + `.pending-${process.pid}`) {
            pending++; opened(); await hold; pending--;
        }
    };
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
        const path = urlPath(input); calls.push(path);
        if (path === releasePath) {
            reads++;
            if (reads > 1) {
                expect(pending).toBe(0);
                expect(aborted).toBe(1);
                expect((await readdir(join(work, 'public'), { recursive: true })).some(path => path.includes('.pending-'))).toBe(false);
            }
            return Response.json(reads === 1 ? old : current);
        }
        if (path === missing) { await Promise.all([writing, inFlight]); missingReturned(); return new Response(null, { status: 404 }); }
        if (path === blocked) return await new Promise<Response>((_, reject) => {
            blockedSent();
            init!.signal!.addEventListener('abort', () => { aborted++; reject(init!.signal!.reason); }, { once: true });
        });
        return resource(path);
    }));
    const pull = pullSnapshot(entry, work);
    try {
        await retired;
        await new Promise(resolve => setImmediate(resolve));
        expect(reads).toBe(1);
        expect(pending).toBe(1);
        expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
    } finally { release(); }
    await expect(pull).resolves.toMatchObject({ version: current.version });
    expect(JSON.parse(await readFile(join(work, 'src/data/campus-release.json'), 'utf8'))).toEqual(current);
    for (const path of current.all) expect(await readFile(join(work, 'public', path))).toEqual(Buffer.from(fixtureBytes(path)));
    expect(calls.filter(path => path === shared)).toHaveLength(1); // Complete immutable work survives the retired attempt.
    const nextRead = calls.indexOf(releasePath, 1);
    expect(calls.slice(nextRead + 1).some(path => path.startsWith(old.base + '/'))).toBe(false);
});

it('reads a publication again while its files appear on the edge, and fails a resource still missing', async () => {
    const work = await workspace(), snapshot = await pointer('unchanged');
    const missing = `${snapshot.base}/rooms/index.json`;
    let reads = 0;
    const fetch = vi.fn(async (input: string | URL) => {
        if (urlPath(input) === releasePath) { reads++; return Response.json({ ...snapshot, built_at: String(reads) }); }
        return urlPath(input) === missing ? new Response(null, { status: 404 }) : resource(urlPath(input));
    });
    vi.stubGlobal('fetch', fetch);
    await expect(pullSnapshot(entry, work, 0)).rejects.toThrow('404');
    expect(reads).toBe(3);
    expect(fetch.mock.calls.filter(([input]) => urlPath(input) === missing)).toHaveLength(3);
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});

it.each([502, 503, 504])('retries a temporary resource %s at the same URL without re-discovering the snapshot', async status => {
    const work = await workspace(), snapshot = await pointer(`temporary-${status}`);
    const target = `${snapshot.base}/rooms/index.json`;
    let reads = 0, requests = 0, cancelled = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) { reads++; return Response.json(snapshot); }
        if (path === target && ++requests === 1) return new Response(new ReadableStream({ cancel() { cancelled++; } }), { status });
        return resource(path);
    }));
    await expect(pullSnapshot(entry, work)).resolves.toMatchObject({ version: snapshot.version });
    expect({ reads, requests, cancelled }).toEqual({ reads: 1, requests: 2, cancelled: 1 });
    expect(JSON.parse(await readFile(join(work, 'src/data/campus-release.json'), 'utf8'))).toEqual(snapshot);
});

it('cancels a resource backoff immediately when another worker stops the snapshot', async () => {
    const work = await workspace(), snapshot = await pointer('cancel-backoff');
    const target = snapshot.all[0]!, missing = `${snapshot.base}/rooms/index.json`;
    let entered!: () => void;
    const sleeping = new Promise<void>(resolve => { entered = resolve; });
    backoff.entered = entered;
    let reads = 0, requests = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) { reads++; return Response.json(snapshot); }
        if (path === target) { requests++; return new Response(null, { status: 502 }); }
        if (path === missing) { await sleeping; return new Response(null, { status: 404 }); }
        return resource(path);
    }));
    await expect(pullSnapshot(entry, work)).rejects.toThrow('502');
    expect({ reads, requests, sleeping: backoff.active, aborted: backoff.aborted }).toEqual({ reads: 1, requests: 1, sleeping: 0, aborted: 1 });
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});

it('shares an EdgeOne cooldown across the batch, then retries only the limited file', async () => {
    const work = await workspace(), snapshot = await pointer('shared-limit');
    const target = snapshot.all[0]!;
    let limited = 0, released = 0;
    const seen = new Set<string>();
    const early: string[] = [];
    let waiting!: () => void;
    const paused = new Promise<void>(resolve => { waiting = resolve; });
    backoff.entered = waiting;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) return Response.json(snapshot);
        if (path === target && ++limited === 1) {
            released = Date.now() + 1000;
            return new Response(null, { status: 570 });
        }
        // Responses already in flight can finish. Subsequent requests must wait.
        if (released && Date.now() < released && backoff.active) early.push(path);
        await paused;
        seen.add(path);
        return resource(path);
    }));
    await expect(pullSnapshot(entry, work)).resolves.toMatchObject({ version: snapshot.version });
    expect(early).toEqual([]);
    expect(limited).toBe(2);
    expect(seen.size).toBe(snapshot.all.length);
});

it('honours a long Retry-After by stopping without installing any files', async () => {
    const work = await workspace();
    const fetch = vi.fn(async () => new Response(null, { status: 571, headers: { 'Retry-After': '120' } }));
    vi.stubGlobal('fetch', fetch);
    await expect(pullSnapshot(entry, work)).rejects.toThrow('571');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});

it('does not treat an HTTP429 as a transient CDN error', async () => {
    const work = await workspace(), snapshot = await pointer('limited');
    const target = snapshot.all[0]!;
    let reads = 0, requests = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        if (urlPath(input) === releasePath) { reads++; return Response.json(snapshot); }
        if (urlPath(input) === target) { requests++; return new Response(null, { status: 429 }); }
        return resource(urlPath(input));
    }));
    await expect(pullSnapshot(entry, work)).rejects.toThrow('429');
    expect({ reads, requests }).toEqual({ reads: 1, requests: 1 });
});

it.each(['fetch', 'body', 'timeout'] as const)('retries a temporary network failure during %s only for that resource', async kind => {
    const work = await workspace(), snapshot = await pointer(`network-${kind}`);
    const target = `${snapshot.base}/rooms/index.json`;
    let reads = 0, requests = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) { reads++; return Response.json(snapshot); }
        if (path === target && ++requests === 1) {
            if (kind === 'fetch') throw new TypeError('connection interrupted');
            if (kind === 'timeout') throw new DOMException('request timed out', 'TimeoutError');
            const response = resource(path);
            vi.spyOn(response, 'arrayBuffer').mockRejectedValueOnce(new TypeError('response stream interrupted'));
            return response;
        }
        return resource(path);
    }));
    await expect(pullSnapshot(entry, work)).resolves.toMatchObject({ version: snapshot.version });
    expect({ reads, requests }).toEqual({ reads: 1, requests: 2 });
});

it.each(['JSON', 'filesystem'] as const)('does not retry an invalid %s result as a network failure', async kind => {
    const work = await workspace(), snapshot = await pointer(`invalid-${kind}`);
    const target = `${snapshot.base}/rooms/index.json`;
    let reads = 0, requests = 0;
    writes.after = async file => {
        if (kind === 'filesystem' && file === join(work, 'public', target) + `.pending-${process.pid}`) throw new TypeError('disk write failed');
    };
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) { reads++; return Response.json(snapshot); }
        if (path === target) { requests++; return new Response(kind === 'JSON' ? 'invalid JSON' : '{}'); }
        return resource(path);
    }));
    await expect(pullSnapshot(entry, work)).rejects.toThrow(kind === 'JSON' ? 'JSON' : 'disk write failed');
    expect({ reads, requests }).toEqual({ reads: 1, requests: 1 });
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});

it('preserves the original network failure after its bounded resource retries', async () => {
    const work = await workspace(), snapshot = await pointer('network-down');
    const target = snapshot.all[0]!;
    const failure = new TypeError('connection interrupted');
    let reads = 0, requests = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        if (urlPath(input) === releasePath) { reads++; return Response.json(snapshot); }
        if (urlPath(input) === target) { requests++; throw failure; }
        return resource(urlPath(input));
    }));
    await expect(pullSnapshot(entry, work)).rejects.toBe(failure);
    expect({ reads, requests }).toEqual({ reads: 1, requests: 3 });
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});

it('can re-discover a changed component set without relying only on the facts version', async () => {
    const work = await workspace(), old = await pointer('facts');
    const replacement = pointer('replacement');
    const map = replacement.map_base;
    const current = { ...old, map_base: map, twin: replacement.twin, core: replacement.core, all: old.all.map(path => path.replace(old.map_base, map)) };
    let reads = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) { reads++; return Response.json(reads === 1 ? old : current); }
        return path.startsWith(old.map_base + '/') ? new Response(null, { status: 404 }) : resource(path);
    }));
    await expect(pullSnapshot(entry, work)).resolves.toMatchObject({ version: old.version, map_base: map });
    expect(reads).toBe(2);
    expect(JSON.parse(await readFile(join(work, 'src/data/campus-release.json'), 'utf8'))).toEqual(current);
});

it('does not retry another HTTP failure just because a concurrent resource returned 404', async () => {
    const work = await workspace(), snapshot = await pointer('failed');
    let reads = 0, saw503!: () => void;
    const failing = new Promise<void>(resolve => { saw503 = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) { reads++; return Response.json(snapshot); }
        if (path.startsWith(snapshot.base + '/')) {
            saw503();
            return new Response(null, { status: 503 });
        }
        await failing;
        return new Response(null, { status: 404 });
    }));
    await expect(pullSnapshot(entry, work, 0)).rejects.toThrow('503');
    expect(reads).toBe(1);
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});

it('bounds a publication race to three fixed snapshot attempts', async () => {
    const work = await workspace(), snapshots = await Promise.all(['first', 'second', 'third'].map(pointer));
    const requests: string[] = [];
    let reads = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const path = urlPath(input);
        if (path === releasePath) return Response.json(snapshots[reads++]);
        requests.push(path);
        return path.endsWith('/rooms/index.json') ? new Response(null, { status: 404 }) : resource(path);
    }));
    await expect(pullSnapshot(entry, work)).rejects.toThrow('404');
    expect(reads).toBe(3);
    expect(snapshots.every(snapshot => requests.includes(`${snapshot.base}/rooms/index.json`))).toBe(true);
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});

it('mirrors only the inventoried v5 map assets and leaves previously installed legacy bytes and mtime untouched', async () => {
    const work = await workspace(), snapshot = pointer('strict-mirror');
    const legacy = join(work, 'public/space/map-v4/仙林/models.bin.gzip');
    const unlisted = join(work, 'public', snapshot.map_base, '仙林/models.json');
    await mkdir(join(legacy, '..'), { recursive: true });
    await mkdir(join(unlisted, '..'), { recursive: true });
    await writeFile(legacy, 'preserve exact bytes');
    await writeFile(unlisted, 'an unlisted leftover from an experimental build');
    const before = (await stat(legacy)).mtimeMs;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => urlPath(input) === releasePath ? Response.json(snapshot) : resource(urlPath(input))));
    await pullSnapshot(entry, work, 0);
    expect(await readFile(legacy, 'utf8')).toBe('preserve exact bytes');
    expect((await stat(legacy)).mtimeMs).toBe(before);
    const mirror = join(work, 'public', snapshot.base, 'space/仙林');
    expect((await readdir(mirror)).sort()).toEqual(['entities.json', 'model.json', 'network.json', 'twin']);
});

it('rejects a v5 local component alias to legacy files without mutating them or activating', async () => {
    const work = await workspace(), snapshot = pointer('alias');
    const legacy = join(work, 'public/space/map-v4');
    await mkdir(legacy, { recursive: true });
    const frozen = join(legacy, 'unchanged.json');
    await writeFile(frozen, 'exact legacy');
    const before = (await stat(frozen)).mtimeMs;
    await symlink(legacy, join(work, 'public', snapshot.map_base), 'junction');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => urlPath(input) === releasePath ? Response.json(snapshot) : resource(urlPath(input))));
    await expect(pullSnapshot(entry, work, 0)).rejects.toThrow('v5 path is not a directory');
    expect(await readdir(legacy)).toEqual(['unchanged.json']);
    expect(await readFile(frozen, 'utf8')).toBe('exact legacy');
    expect((await stat(frozen)).mtimeMs).toBe(before);
    expect(await readFile(join(work, 'src/data/campus-release.json'), 'utf8')).toBe('previous complete snapshot');
});
