import { APPROVED_FROZEN_45_SHA256, captureFrozen45, frozen45Directory, verifyFrozen45 } from './frozen-45.ts';
import product from '../../product.json' with { type: 'json' };

const directory = frozen45Directory();
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--verify-only')) throw new Error('Usage: node scripts/data/freeze-45.ts [--verify-only]');
const manifest = args.length
    ? (await verifyFrozen45(directory, product.campusOrigin, APPROVED_FROZEN_45_SHA256)).manifest
    : await captureFrozen45(directory, product.campusOrigin);
console.log(`${args.length ? 'verified' : 'captured'} ${manifest.files.length} frozen 4.5 files at ${directory}`);
