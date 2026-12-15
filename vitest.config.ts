import { fileURLToPath } from 'node:url';
import { semester } from './web/site/build/semester.mjs';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    define: semester(),
    resolve: {
        alias: { '@': fileURLToPath(new URL('./web/campus', import.meta.url)) },
    },
    test: {
        include: ['web/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}'],
    },
});
