import { checkCampusUpdate } from '@/world/config';

export interface FetchOptions {
    signal?: AbortSignal;
}

export class NetworkUnavailable extends Error {}

const request = async (url: string, options: FetchOptions = {}): Promise<Response> => {
    const timeout = AbortSignal.timeout(10_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const response = await fetch(url, { signal }).catch((cause: unknown) => {
        if (cause instanceof TypeError || cause instanceof DOMException && cause.name === 'TimeoutError') {
            throw new NetworkUnavailable('无法连接校园数据服务', { cause });
        }
        throw cause;
    });
    if (!response.ok) {
        if (response.status === 404) void checkCampusUpdate();
        throw new Error(`数据请求失败: ${url} HTTP ${response.status}`);
    }
    return response;
};

export const fetchJson = async <T = unknown>(url: string, options: FetchOptions = {}): Promise<T> =>
    (await request(url, options)).json() as Promise<T>;

export const fetchText = async (url: string, options: FetchOptions = {}): Promise<string> =>
    (await request(url, options)).text();
