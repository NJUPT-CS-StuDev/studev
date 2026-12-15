// The first paint needs only numerical queries. Loading the personal schedule reader
// belongs to the worker, and happens only when a file or plan is opened.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const target = 'wasm32-unknown-unknown';
function build(out, ...options) {
    execFileSync('cargo', ['build', '--manifest-path', 'core/Cargo.toml', '--target-dir', out, '--locked', '--release', '--target', target, ...options], { stdio: 'inherit' });
}
build('core/target');
build('core/target/browser', '--no-default-features');
const binary = readFileSync('core/target/browser/' + target + '/release/studev_core.wasm');
writeFileSync('core/target/runtime.mjs', "export default '" + binary.toString('base64') + "';\n");
console.log('Campus queries: ' + binary.byteLength + ' bytes');
