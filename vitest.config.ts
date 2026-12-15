import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        alias: { '@': fileURLToPath(new URL('./web/campus', import.meta.url)) },
    },
    test: {
        include: ['web/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}'],
    },
});
