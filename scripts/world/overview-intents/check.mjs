/** Read-only oracle preflight, not a replacement runtime or a simulated PASS. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [coreDir, releaseFile] = process.argv.slice(2);
assert.ok(coreDir && releaseFile, 'usage: node check.mjs CORE_DIRECTORY RELEASE_JSON');
const { baseline, cases } = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url)));
function checked(path, sha) {
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, path);
  return JSON.parse(bytes);
}
const release = checked(resolve(releaseFile), baseline.releaseSha256);
assert.equal(release.version, baseline.release);
assert.equal(release.map_version, baseline.map);
const entities = new Map(checked(join(coreDir, 'entities.json'), baseline.entitiesSha256).map(e => [e.id, e]));
const model = checked(join(coreDir, 'model.json'), baseline.modelSha256);
checked(join(coreDir, 'network.json'), baseline.networkSha256);
const report = [];
for (const c of cases) {
  const link = new URL('/map/', 'https://example.invalid');
  link.search = new URLSearchParams(c.input);
  const params = new URL(link.href).searchParams;
  assert.deepEqual([...params], c.input, c.id);
  const selected = entities.get(params.get('place'));
  if ('selected' in c) assert.equal(selected?.id ?? null, c.selected, c.id);
  if (c.floor) {
    assert.ok(model.floors[c.floor], c.id);
    const registered = entities.get(c.floor);
    assert.equal(registered?.kind, 'floor', c.id);
    assert.equal(registered?.parent, selected.kind === 'room' ? entities.get(selected.parent)?.parent : selected.id, c.id);
    if (selected.kind === 'room') assert.equal(selected.parent, c.floor, c.id);
    else assert.equal(String(model.floors[c.floor].level), params.get('f'), c.id);
  }
  if (c.forbiddenFloor) {
    assert.ok(!Object.hasOwn(model.floors, c.forbiddenFloor));
    assert.ok(!entities.has(c.forbiddenFloor));
  }
  if (c.destination) {
    const destination = entities.get(params.get('nav'));
    assert.equal(destination?.id, c.destination, c.id);
    assert.equal(entities.get(params.get('from'))?.id ?? null, c.origin, c.id);
    if (c.route === 'planner') assert.ok(destination.routing && entities.get(c.origin)?.routing, c.id);
    if (c.mode) assert.equal(params.get('mode'), c.mode, c.id);
  }
  if (c.queryTime) {
    assert.equal(params.get('t'), c.queryTime);
    const iso = new Date(c.queryTime + ':00+08:00');
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone:c.zone, hour:'2-digit', minute:'2-digit', hourCycle:'h23',
    }).format(iso);
    assert.equal(parts, '09:42');
    assert.equal(iso.toISOString(), '2026-12-11T01:42:00.000Z');
  }
  report.push({id:c.id, baselineUrl:link.pathname+link.search, publishedInputsVerified:true});
}
console.log(JSON.stringify({release:baseline.release,map:baseline.map,
  status:'oracle-inputs-only',cases:report},null,2));
