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
    // The application and campus publications run independently. A push changing only
    // client code does not schedule another publication of the campus edition.
    const repository = 'https://github.com/' + product.repository + '.git';
    const remote = git(['ls-remote', '--exit-code', repository, branch]);
    const [latest, ref] = remote.stdout.trim().split('\t');
    if (checkout.status !== 0 || checkout.stdout.trim() !== revision || remote.status !== 0
        || !latest || !commit.test(latest) || ref !== branch) throw new Error('Cannot verify the publishing checkout and main');
    if (revision === latest) return;
    const fetch = git(['fetch', '--no-tags', '--depth=1', repository, latest]);
    if (fetch.status !== 0 || git(['diff', '--quiet', '--no-renames', revision, latest, '--',
        'campus', 'scripts/data', 'scripts/release/makers.ts', '.github/workflows/data.yml', 'web/campus/world/guide.ts',
        'web/campus/world/release.ts', 'web/campus/world/formats.ts', 'web/pwa/release.ts']).status !== 0) {
        throw new Error('Campus publication inputs changed on main; check the new publication before retrying');
    }
}
