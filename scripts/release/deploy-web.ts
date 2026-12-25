import { execFileSync } from 'node:child_process';
import { Makers, ValidationError } from '@edgeone/makers-sdk';
import product from '../../product.json' with { type: 'json' };
import { deployDirectory, publicationError, publishArchive, readMakers } from './makers.ts';

const project = { name: 'studev', id: 'makers-y6jpnwm3oqfa' };
const revision = process.env.GITHUB_SHA;
const ref = 'refs/heads/main';

function requireCurrentWebBuild() {
    const { GITHUB_ACTIONS, GITHUB_REPOSITORY, GITHUB_WORKFLOW_REF, GITHUB_REF } = process.env;
    if (GITHUB_ACTIONS !== 'true' || GITHUB_REPOSITORY !== product.repository
        || GITHUB_WORKFLOW_REF !== product.repository + '/.github/workflows/deploy.yml@' + GITHUB_REF
        || !revision || !/^[a-f0-9]{40}$/.test(revision)) {
        throw new Error('Use the StuDev production Deploy workflow.');
    }
    const git = (args: string[]) => execFileSync('git', args, {
        encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (git(['rev-parse', 'HEAD']) !== revision) throw new Error('Web build checkout changed.');
    const [head, branch] = git(['ls-remote', '--exit-code', 'origin', ref]).split('\t');
    if (branch !== ref || !head || !/^[a-f0-9]{40}$/.test(head)) throw new Error('Could not verify main.');
    if (head !== revision) {
        git(['fetch', '--no-tags', '--depth=1', 'origin', head]);
        // Campus copy has its own publication and does not change this web build.
        git(['diff', '--quiet', '--no-renames', revision, head, '--', '.', ':(exclude)campus/guide.json']);
    }
}

const archive = process.argv[2];
const temp = process.env.RUNNER_TEMP;
const token = process.env.EDGEONE_API_TOKEN;
if (!archive || !temp || !token) throw new Error('Web publication is missing its archive or publishing credential.');
requireCurrentWebBuild();
const makers = new Makers({ token, region: 'china', timeout: 180 });
try {
    const actual = await readMakers(() => makers.projects.get({ projectId: project.id }));
    if (actual.projectId !== project.id || actual.name !== project.name || actual.provider !== 'Upload') {
        throw new ValidationError('Unexpected web deployment target.');
    }
} catch (error) {
    throw publicationError(error, 'look up project');
}
const deployment = await deployDirectory(makers.deployments, () => {
    requireCurrentWebBuild();
    return publishArchive(archive, temp, project, token);
}, project.id, requireCurrentWebBuild);
console.log('Makers confirmed StuDev production deployment:', deployment);
