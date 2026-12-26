// Каждый город карты описан в documents.json ровно один раз, все поля заполнены
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CITIES } from './cities.mjs';

const { regions } = JSON.parse(readFileSync(new URL('../data/documents.json', import.meta.url)));
const offices = regions.flatMap(r => r.offices);
assert.deepEqual(offices.flatMap(o => o.cities).sort(), CITIES.map(c => c.id).sort());
for (const r of regions) assert(r.stayDays > 0, r.name);
for (const r of regions) for (const w of [r.dpWait, r.citizenshipWait]) assert(!w || (w.time && w.basis), r.name);
for (const o of offices) assert(o.dp && o.stay && o.citizenship, o.cities.join());
console.log(`Документы: ${CITIES.length} городов, всё заполнено`);
