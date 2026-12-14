import { spawnSync } from 'node:child_process';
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
    return env.GITHUB_SHA!;
}

export function requireCurrentMain(root: string = process.cwd()) {
    const revision = checkProductionWorkflow();
    const git = (args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 30_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
    const checkout = git(['rev-parse', 'HEAD']);
    // Check the real publisher repo, not an environment-controlled arbitrary origin.
    const remote = git(['ls-remote', '--exit-code', 'https://github.com/' + product.repository + '.git', branch]);
    if (checkout.status !== 0 || checkout.stdout.trim() !== revision
        || remote.status !== 0 || remote.stdout.trim() !== revision + '\t' + branch) {
        throw new Error('main moved during publication; rerun data.yml from its current revision');
    }
}
