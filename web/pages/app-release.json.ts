import type { APIRoute } from 'astro';
import { CAMPUS_RELEASE_V5_PATH } from '../campus/world/release';
import product from '../../product.json';

export const GET: APIRoute = () => new Response(JSON.stringify({ android: { ...product.android, versionName: product.version }, campus_entry: new URL(CAMPUS_RELEASE_V5_PATH, product.campusOrigin).href }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
});
