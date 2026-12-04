import { spawnSync } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import product from '../../product.json' with { type: 'json' };

const branch = 'refs/heads/main';
const workflow = product.repository + '/.github/workflows/data.yml@' + branch;
const commit = /^[a-f0-9]{40}$/;

export function checkProductionWorkflow(env: NodeJS.ProcessEnv = process.env) {
    if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== product.repository
        || env.GITHUB_REF !== branch || env.GITHUB_WORKFLOW_REF !== workflow
        || !commit.test(env.GITHUB_SHA || '') || !/^\d+$/.test(env.GITHUB_RUN_ID || '')
        || !/^\d+$/.test(env.GITHUB_RUN_ATTEMPT || '') || !env.RUNNER_TEMP) {
        throw new Error('publish campus data via the serialized data.yml workflow on main');
    }
    return { revision: env.GITHUB_SHA!, temp: resolve(env.RUNNER_TEMP), run: env.GITHUB_RUN_ID!, attempt: env.GITHUB_RUN_ATTEMPT! };
}

export async function publicationDirectory() {
    const run = checkProductionWorkflow();
    if (!(await lstat(run.temp)).isDirectory() || await realpath(run.temp) !== run.temp) throw new Error('invalid runner temporary directory');
    return join(run.temp, 'legacy-45-' + run.run + '-' + run.attempt);
}

export function requireCurrentMain(root: string = process.cwd()) {
    const run = checkProductionWorkflow();
    const git = (args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 30_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
    const checkout = git(['rev-parse', 'HEAD']);
    // Check the real publisher repo, not an environment-controlled arbitrary origin.
    const remote = git(['ls-remote', '--exit-code', 'https://github.com/' + product.repository + '.git', branch]);
    if (checkout.status !== 0 || checkout.stdout.trim() !== run.revision
        || remote.status !== 0 || remote.stdout.trim() !== run.revision + '\t' + branch) {
        throw new Error('main moved during publication; rerun data.yml from its current revision');
    }
}
