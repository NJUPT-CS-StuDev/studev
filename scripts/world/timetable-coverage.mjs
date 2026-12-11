// Audit the public files actually staged for the site's selected terms. Emit counts only.
// node scripts/world/timetable-coverage.mjs [staged site checkout]
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { parseRelease, resolvePlace } from '../../src/campus/game/protocol.ts';

const root = resolve(process.argv[2] || '.');
const read = path => readFileSync(join(root, path));
const json = path => JSON.parse(read(path));
const campus = json('src/data/campus-release.json');
const game = parseRelease(json('public/world/release.json'));
const bytes = read(`public/world/assets/${game.places}/places.json`);
if (createHash('sha256').update(bytes).digest('hex') !== game.places) throw Error('Mismatched game arrival digest');
const index = JSON.parse(bytes);
const approved = new Set(Object.keys(index.places).filter(id => 'position' in resolvePlace(index, id, game.world)));
const report = { campus: campus.version, game: game.world, arrivalIndex: game.places, approved: approved.size, records: {} };
const ids = new Set();
for (const [group, file] of [['teaching', 'meetings'], ['labs', 'labs'], ['exams', 'exams']]) {
    const term = campus[group];
    if (!term) continue;
    const rows = json(`public${campus.base}/${group}/${term}/${file}.json`);
    const rooms = rows.map(r => r.room).filter(Boolean);
    for (const room of rooms) ids.add(room);
    report.records[group] = { term, rows: rows.length, withRoom: rooms.length, distinctRooms: new Set(rooms).size,
        exactApproved: rooms.filter(room => approved.has(room)).length };
}
console.log(JSON.stringify({ ...report, distinctRooms: ids.size }, null, 2));
