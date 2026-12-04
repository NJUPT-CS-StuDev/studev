import { join } from 'node:path';
import { captureFrozen45, checkFrozen45Locators, frozen45Directory, verifyFrozen45 } from './frozen-45.ts';
import product from '../../product.json' with { type: 'json' };

const directory = frozen45Directory();
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && !['--verify-only', '--check-live'].includes(args[0]!))) {
    throw new Error('Usage: node scripts/data/freeze-45.ts [--verify-only | --check-live]');
}
if (args[0] === '--check-live') {
    const file = join(directory, 'manifest.json');
    await checkFrozen45Locators(file, product.campusOrigin);
    console.log('Both live legacy locators match the supplied audit copy. No immutable assets were downloaded and nothing was published.');
} else {
    const manifest = args.length
        ? (await verifyFrozen45(directory, product.campusOrigin)).manifest
        : await captureFrozen45(directory, product.campusOrigin);
    console.log(`${args.length ? 'verified' : 'captured'} ${manifest.files.length} frozen 4.5 files at ${directory}`);
}
