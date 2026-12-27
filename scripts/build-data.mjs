// Выгружает открытые данные и считает зоны: BDL_KEY=... npm run build
// Без BDL_KEY показатели GUS остаются null. Ответы лежат в .cache; удалите её, чтобы обновить данные.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as turf from '@turf/turf';
import { CITIES, AIRPORTS, RU } from './cities.mjs';

const KM = { big: [15, 20], mid: [5, 10], scenic: [5, 10] };
const BBOX = '49,14,55,20.5';
const YEARS = 21;
const TIMEOUT = Number(process.env.TIMEOUT ?? 60000);
const MAX_WAIT = Number(process.env.MAX_WAIT ?? 60000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fc = features => turf.featureCollection(features);
const root = new URL('../', import.meta.url);
mkdirSync(new URL('.cache/', root), { recursive: true });

async function cached(key, load) {
  const file = new URL(`.cache/${createHash('sha1').update(key).digest('hex')}.json`, root);
  if (existsSync(file)) return JSON.parse(readFileSync(file));
  const data = await load();
  writeFileSync(file, JSON.stringify(data));
  return data;
}

// Публичные серверы Overpass часто перегружены, поэтому чередуем два
const OVERPASS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter'];
const overpass = query => cached(query, async () => {
  for (let wait = 1000, n = 0; ; wait *= 2, n++) {
    const res = await fetch(OVERPASS[n % 2], {
      method: 'POST',
      headers: { 'User-Agent': 'city-map-research/1.0' },
      body: new URLSearchParams({ data: `[out:json][timeout:60];${query}` }),
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch(e => new Response(e.message, { status: 599 }));
    // Об ошибке Overpass может сообщить и при статусе 200: в поле remark или XML-страницей
    const text = await res.text();
    const json = text.startsWith('{') ? JSON.parse(text) : null;
    if (res.ok && json && !json.remark) return json.elements;
    const reason = json?.remark ?? text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 200);
    if (wait > MAX_WAIT) throw new Error(`Overpass ${res.status}: ${reason}`);
    console.log(`Overpass ${res.status}, пауза ${wait / 1000} с: ${reason}`);
    await sleep(wait);
  }
});

// Склеивает линии границы OSM в замкнутые кольца
function rings(members, role) {
  const ways = members.filter(m => m.type === 'way' && m.role === role)
    .map(m => m.geometry.map(p => [p.lon, p.lat]));
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const out = [];
  while (ways.length) {
    const ring = ways.pop();
    while (!same(ring[0], ring.at(-1))) {
      const i = ways.findIndex(w => same(w[0], ring.at(-1)) || same(w.at(-1), ring.at(-1)));
      assert(i >= 0, 'разорванная граница');
      const [w] = ways.splice(i, 1);
      ring.push(...(same(w[0], ring.at(-1)) ? w : w.reverse()).slice(1));
    }
    out.push([ring]);
  }
  return out;
}

function toPolygon(rel) {
  const outer = turf.multiPolygon(rings(rel.members, 'outer'));
  const inner = rings(rel.members, 'inner');
  return inner.length ? turf.difference(fc([outer, turf.multiPolygon(inner)])) : outer;
}

const union = list => (list.length > 1 ? turf.union(fc(list)) : list[0]);

// turf.buffer на некоторых контурах вырезает куски, поэтому проверяем расстояние от каждой точки зоны
// до города и при сбое пробуем другую детализацию
function buffer(shape, km, name) {
  const border = turf.simplify(shape, { tolerance: 0.0003 });
  for (const tolerance of [0.0003, 0.0005, 0.0008, 0.0002, 0.001]) {
    const zone = turf.buffer(turf.simplify(shape, { tolerance }), km, { units: 'kilometers', steps: 32 });
    if (turf.coordAll(zone).every(p => Math.abs(turf.pointToPolygonDistance(p, border) - km) < 0.15)) return zone;
  }
  throw new Error(`${name}: не удалось построить зону ${km} км`);
}

// --- Контуры ---
const names = CITIES.flatMap(c => c.units.map(u => u[0]));
const [relations, country] = await Promise.all([
  overpass(`relation[boundary=administrative][admin_level=8]["name:prefix"=miasto][name~"^(${names.join('|')})$"](${BBOX});out geom;`),
  overpass('relation(49715);out geom;'),
]);
const poland = turf.simplify(toPolygon(country[0]), { tolerance: 0.001 });

// У части городов в OSM размечена только городская гмина, её граница совпадает с городом
const missing = CITIES.flatMap(c => c.units).filter(([name]) => !relations.some(r => r.tags.name === name));
if (missing.length) {
  relations.push(...await overpass(`relation[boundary=administrative][admin_level=7]["teryt:terc"~"^(${missing.map(u => u[1]).join('|')})$"](${BBOX});out geom;`));
}

const outline = {};
for (const name of names) {
  const found = relations.filter(r => r.tags.name === name);
  assert.equal(found.length, 1, `${name}: контуров ${found.length}`);
  outline[name] = toPolygon(found[0]);
}

// Границы приморских городов заходят далеко в море (у Гданьска это половина площади), зона нужна от суши
const coast = await cached('land', async () => {
  const res = await fetch('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson');
  if (!res.ok) throw new Error(`Контур суши: ${res.status}`);
  const parts = (await res.json()).features.map(f => turf.bboxClip(f, [13.5, 53.3, 20.5, 55.2]).geometry);
  return turf.multiPolygon(parts.flatMap(g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates)).filter(p => p.length));
});
const seaside = {};
for (const name of ['Gdańsk', 'Gdynia', 'Sopot', 'Świnoujście', 'Kołobrzeg']) {
  outline[name] = turf.intersect(fc([outline[name], coast]));
  seaside[name] = true;
}

// --- Объекты OSM ---
const poi = {
  hospitals: t => t.amenity === 'hospital',
  universities: t => t.amenity === 'university',
  schools: t => t.amenity === 'school',
  malls: t => t.shop === 'mall',
  stations: t => t.railway === 'station' && t.station !== 'subway',
};
// Только прямоугольники городов, пачками по очереди: запрос на всю страну серверы не выдерживают
async function loadPoints() {
  const found = new Map();
  for (let i = 0; i < names.length; i += 10) {
    const parts = names.slice(i, i + 10).map(name => {
      const [w, s, e, n] = turf.bbox(outline[name]).map(v => v.toFixed(4));
      const box = `(${s},${w},${n},${e})`;
      return `nwr[amenity~"^(hospital|university|school)$"]${box};nwr[shop=mall]${box};nwr[railway=station]${box};`;
    });
    for (const e of await overpass(`(${parts.join('')});out tags center;`)) {
      found.set(e.type + e.id, { tags: e.tags, at: [e.lon ?? e.center.lon, e.lat ?? e.center.lat] });
    }
  }
  return [...found.values()];
}

// --- Магазины ---
// Списки с сайтов сетей, собранные проектом All The Places (лицензия CC0): [сеть, файл]
const CHAINS = [
  ['Żabka', 'zabka_pl'], ['Biedronka', 'biedronka_pl'], ['Lidl', 'lidl_pl'], ['Dino', 'dino_pl'], ['Kaufland', 'kaufland'],
  ['Netto', 'netto_salling'], ['Aldi', 'aldi_nord_pl'], ['Auchan', 'auchan_pl'], ['Carrefour', 'carrefour_pl'],
  ['Stokrotka', 'stokrotka_pl'], ['POLOmarket', 'polomarket_pl'], ['Lewiatan', 'lewiatan_pl'],
  ['Delikatesy Centrum', 'delikatesy_centrum_pl'], ['Topaz', 'topaz_pl'],
];

// Государственный геокодер GUGiK: у части магазинов в списках есть только адрес
async function geocode(p) {
  const city = p['addr:city'].replace('Wlkp.', 'Wielkopolski');
  // Номер иногда записан прямо в улице; в сёлах вместо улицы стоит название села
  const [, name, tail] = p['addr:street'].match(/^(.*?)(?:\s+(\d+\S*))?$/);
  const number = p['addr:housenumber'] ?? tail ?? '';
  const street = p['addr:housenumber'] ? p['addr:street'] : name;
  for (const n of new Set([number, number.split(/[/,\- ]/)[0], number.match(/^\d+/)?.[0]])) {
    if (!n) continue;
    const address = street === p['addr:city'] ? `${city} ${n}` : `${city}, ${street} ${n}`;
    const { results } = await cached(`gugik ${address}`, async () => {
      const res = await fetch(`https://services.gugik.gov.pl/uug/?request=GetAddress&srid=4326&address=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`GUGiK: ${res.status}`);
      const text = await res.text();
      if (text.startsWith('{')) return JSON.parse(text);
      console.log(`GUGiK не понял адрес «${address}»: ${text.slice(0, 60)}`);
      return {};
    });
    // Первые две цифры индекса отсекают одноимённые города
    const hit = Object.values(results ?? {}).find(r => r.code?.slice(0, 2) === p['addr:postcode']?.slice(0, 2));
    if (hit) return [Number(hit.x), Number(hit.y)];
  }
  return null;
}

const loadChain = ([chain, file]) => cached(`chain ${file}`, async () => {
  const res = await fetch(`https://data.alltheplaces.xyz/runs/latest/output/${file}.geojson`, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`All The Places, ${file}: ${res.status}`);
  const features = (await res.json()).features.filter(f => (f.properties['addr:country'] ?? 'PL') === 'PL');
  const places = features.filter(f => f.geometry).map(f => f.geometry.coordinates);
  const queue = features.filter(f => !f.geometry && f.properties['addr:street']);
  const total = queue.length;
  let lost = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f; (f = queue.shift());) {
      const at = await geocode(f.properties);
      if (at) places.push(at); else lost++;
    }
  }));
  if (total) console.log(`${chain}: без координат ${total}, по адресу не найдено ${lost}`);
  return [...new Map(places.map(p => [p.map(v => v.toFixed(5)).join(), p])).values()];
});
const loadShops = async () => (await Promise.all(CHAINS.map(async c => (await loadChain(c)).map(at => ({ chain: c[0], at }))))).flat();

// --- GUS ---
let slot = 0; // не чаще одного запроса в 150 мс: у GUS лимит на секунду
async function bdl(path) {
  return cached(`bdl ${path}`, async () => {
    const start = Math.max(Date.now(), slot);
    slot = start + 150;
    await sleep(start - Date.now());
    const res = await fetch(`https://bdl.stat.gov.pl/api/v1/${path}`, { headers: { 'X-ClientId': process.env.BDL_KEY } });
    const json = await res.json();
    if (!res.ok || json.errorResult) throw new Error(`GUS ${path}: ${json.errorResult ?? res.status}`);
    return json;
  });
}

async function variable(subject, test) {
  const { results } = await bdl(`variables?subject-id=${subject}&format=json&page-size=100`);
  const found = results.filter(v => test([v.n1, v.n2, v.n3, v.n4].filter(Boolean).join(' | ')));
  assert.equal(found.length, 1, `${subject}: нужен один показатель, есть: ${results.map(v => `${v.id} ${v.n1} | ${v.n2 ?? ''}`).join('; ')}`);
  return found[0].id;
}

async function unitId(name, teryt) {
  const { results } = await bdl(`units/search?name=${encodeURIComponent(name)}&level=6&format=json&page-size=100`);
  const unit = results.find(u => u.id.slice(2, 4) + u.id.slice(7) === teryt);
  assert(unit, `${name}: нет в GUS`);
  return unit;
}

async function series(unit, id) {
  const now = new Date().getFullYear();
  const years = Array.from({ length: YEARS + 1 }, (_, i) => `year=${now - i}`).join('&');
  const { results } = await bdl(`data/by-unit/${unit}?var-id=${id}&${years}&format=json&page-size=100`);
  return (results[0]?.values ?? []).map(v => [Number(v.year), v.val]).sort((a, b) => a[0] - b[0]);
}

let vars;
if (process.env.BDL_KEY) {
  const population = await bdl('variables/72305?format=json');
  assert(/ogółem/.test(population.n1), `72305 не население: ${JSON.stringify(population)}`);
  const all = s => s.split(' | ').every(p => p === 'ogółem');
  vars = {
    population: 72305,
    unemployment: await variable('P2392', all),
    wage: await variable('P2497', s => /^ogółem/.test(s)),
    price: await variable('P3788', all),
    forest: await variable('P1591', s => /^lesistość/.test(s)),
    parks: await variable('P3303', s => /^udział parków/.test(s)),
    nursery: await variable('P3227', s => /^miejsca w żłobkach i klubach/.test(s)),
    preschool: await variable('P3534', s => /^dzieci w przedszkolach.*3-5 lat$/.test(s)),
    clinics: await variable('P2011', s => /^przychodnie na 10 tys/.test(s)),
    doctors: await variable('P3173', s => /^lekarze pracujący/.test(s)),
    crime: await variable('P2290', s => /ogółem na 1000/.test(s)),
    theft: await variable('P2290', s => /przeciwko mieniu na 1000/.test(s)),
  };
} else console.log('BDL_KEY не задан: показателей GUS не будет');

async function gus(city) {
  if (!vars) return { population: null, unemployment: null, wage: null, price: null, forest: null, parks: null, nursery: null, preschool: null, clinics: null, doctors: null, crime: null, theft: null };
  const units = await Promise.all(city.units.map(u => unitId(...u)));
  const byUnit = await Promise.all(units.map(u => series(u.id, vars.population)));
  const population = byUnit[0]
    .filter(([y]) => byUnit.every(s => s.some(p => p[0] === y)))
    .map(([y]) => [y, byUnit.reduce((sum, s) => sum + s.find(p => p[0] === y)[1], 0)]);
  // Сверяем контур OSM с официальной площадью (показатель 1, га); у приморских городов GUS считает и воду
  if (!seaside[city.units[0][0]]) {
    const [year, hectares] = (await series(units[0].id, 1)).at(-1);
    const official = hectares / 100;
    const ours = turf.area(outline[city.units[0][0]]) / 1e6;
    // Если город расширился позже последнего года GUS, сравнивать не с чем
    assert(city.since > year || Math.abs(ours / official - 1) < 0.05, `${city.name}: площадь ${ours.toFixed(1)} км², по GUS ${official} км²`);
  }
  // Доля от площади города; у Труймяста складываем три города с учётом их площади
  const share = async id => {
    const last = await Promise.all(units.map(async u => (await series(u.id, id)).at(-1)));
    if (last.some(v => !v)) return null;
    const areas = city.units.map(u => turf.area(outline[u[0]]));
    return [last[0][0], round1(last.reduce((s, v, i) => s + v[1] * areas[i], 0) / areas.reduce((a, b) => a + b))];
  };
  // parentId не годится: у города в городско-сельской гмине это гмина, а не повят
  const county = `${units[0].id.slice(0, 9)}000`;
  const last = async id => (await series(county, id)).at(-1) ?? null;
  // По самому городу, не по повяту. Ноль у GUS здесь значит «нет данных», а часть показателей у города
  // в городско-сельской гмине (код на 4) есть только по всей гмине (код на 3). Берём самый свежий год
  const own = async id => {
    const ids = [units[0].id, ...(units[0].id.endsWith('4') ? [`${units[0].id.slice(0, -1)}3`] : [])];
    return (await Promise.all(ids.map(u => series(u, id)))).flat().filter(v => v[1]).reduce((a, b) => (a && a[0] >= b[0] ? a : b), null);
  };
  return {
    population, unemployment: await last(vars.unemployment), wage: await last(vars.wage), price: await last(vars.price), forest: await share(vars.forest), parks: await share(vars.parks),
    nursery: await own(vars.nursery), preschool: await own(vars.preschool), clinics: await own(vars.clinics),
    doctors: await last(vars.doctors), crime: await last(vars.crime), theft: await last(vars.theft),
  };
}

// В 2020 году GUS пересчитал население по переписи, и ряд скачет (Wrocław +4,8 % за год).
// Поэтому сравниваем только годы с 2020-го.
function trend(population) {
  const first = population?.find(([y]) => y === 2020);
  const last = population?.at(-1);
  if (!first || first === last) return null;
  const pct = Math.round((last[1] / first[1] - 1) * 1000) / 10;
  return { from: 2020, pct, status: pct > 1.5 ? 'up' : pct >= -1.5 ? 'flat' : pct >= -5 ? 'down' : 'fast' };
}
assert.deepEqual(trend([[2015, 50], [2020, 100], [2025, 102]]), { from: 2020, pct: 2, status: 'up' });
assert.equal(trend([[2020, 1000], [2025, 985]]).status, 'flat');
assert.equal(trend([[2020, 100], [2025, 95]]).status, 'down');
assert.equal(trend([[2020, 100], [2025, 94]]).status, 'fast');
assert.equal(trend(null), null);

// --- Воздух ---
// Замеры GIOŚ за последние полные 12 месяцев с декабря по ноябрь, чтобы зима вошла целиком
const lastYear = new Date().getFullYear() - (new Date().getMonth() === 11 ? 0 : 1);
const AIR = { from: `${lastYear - 1}-12-01`, to: `${lastYear}-11-30` };
const SEASONS = { winter: [12, 1, 2], spring: [3, 4, 5], summer: [6, 7, 8], autumn: [9, 10, 11] };
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
const round1 = n => Math.round(n * 10) / 10;

let active = 0; // не больше 4 запросов сразу, чтобы не нагружать сервер
const gios = path => cached(`gios ${path}`, async () => {
  while (active >= 4) await sleep(50);
  active++;
  try {
    for (let wait = 2000; ; wait *= 2) {
      const res = await fetch(`https://api.gios.gov.pl/pjp-api/v1/rest/${path}`, { signal: AbortSignal.timeout(TIMEOUT) })
        .catch(e => new Response(e.message, { status: 599 }));
      if (res.ok) {
        const json = await res.json();
        // Список лежит под длинным польским ключом, у каждого запроса своим
        return { pages: json.totalPages, list: Object.values(json).find(Array.isArray) ?? [] };
      }
      if (wait > MAX_WAIT) throw new Error(`GIOŚ ${path}: ${res.status}`);
      await sleep(wait);
    }
  } finally { active--; }
});

// Замеры датчика → средние за сутки. Ручной датчик даёт одно число в день, автоматический 24, из них нужно хотя бы 18
function daily(rows) {
  const days = {};
  for (const x of rows) if (x['Wartość'] !== null) (days[x.Data.slice(0, 10)] ??= []).push(x['Wartość']);
  const min = /-24g$/.test(rows[0]?.['Kod stanowiska']) ? 1 : 18;
  return Object.entries(days).filter(([, v]) => v.length >= min).map(([day, v]) => [day, mean(v)]);
}

// Средние по сезонам; null, если в каком-то сезоне меньше 60 дней с замерами
function seasons(days) {
  const parts = Object.entries(SEASONS).map(([name, months]) => [name, days.filter(([d]) => months.includes(Number(d.slice(5, 7)))).map(d => d[1])]);
  if (parts.some(([, v]) => v.length < 60)) return null;
  const out = Object.fromEntries(parts.map(([name, v]) => [name, mean(v)]));
  return { ...out, year: mean(Object.values(out)), over: (days.filter(d => d[1] > 50).length / days.length) * 365 };
}
const flat = [1, 4, 7, 10].flatMap((m, i) => Array.from({ length: 70 }, (_, d) => [`2025-${String(m).padStart(2, '0')}-${d}`, i ? 10 : 60]));
assert.deepEqual(seasons(flat), { winter: 60, spring: 10, summer: 10, autumn: 10, year: 22.5, over: 91.25 });
assert.equal(seasons(flat.slice(70)), null);

async function stationAir(station, code) {
  const { list } = await gios(`station/sensors/${station}?size=100`);
  const load = (id, page) => gios(`archivalData/getDataBySensor/${id}?size=2000&page=${page}&dateFrom=${AIR.from}%2000:00&dateTo=${AIR.to}%2023:00`);
  const firsts = await Promise.all(list.filter(x => x['Wskaźnik - kod'] === code)
    .map(async x => ({ id: x['Identyfikator stanowiska'], ...await load(x['Identyfikator stanowiska'], 0) })));
  // Сначала ручные датчики (одна страница): они точнее, автоматические берём на замену
  for (const { id, pages, list: rows } of firsts.sort((a, b) => a.pages - b.pages)) {
    const rest = await Promise.all(Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => load(id, i + 1)));
    const result = seasons(daily([...rows, ...rest.flatMap(r => r.list)]));
    if (result) return result;
  }
  return null;
}

async function air(city) {
  const shape = union(city.units.map(u => outline[u[0]]));
  const { list } = await gios('station/findAll?size=500');
  const ids = list.filter(s => turf.booleanPointInPolygon([Number(s['WGS84 λ E']), Number(s['WGS84 φ N'])], shape)).map(s => s['Identyfikator stacji']);
  const [pm10, pm25] = await Promise.all(['PM10', 'PM2.5'].map(async code => (await Promise.all(ids.map(id => stationAir(id, code)))).filter(Boolean)));
  if (!pm10.length) return null;
  const average = key => round1(mean(pm10.map(s => s[key])));
  return {
    stations: pm10.length, year: average('year'), over: Math.round(average('over')),
    ...Object.fromEntries(Object.keys(SEASONS).map(k => [k, average(k)])),
    pm25: pm25.length ? round1(mean(pm25.map(s => s.year))) : null,
  };
}

async function request(url) {
  for (let wait = 2000; ; wait *= 2) {
    const res = await fetch(url, { headers: { 'User-Agent': 'city-map-research/1.0' }, signal: AbortSignal.timeout(TIMEOUT * 2) })
      .catch(e => new Response(e.message, { status: 599 }));
    const text = await res.text().catch(() => '');
    if (res.ok && text && !text.includes('ExceptionReport')) return text;
    if (wait > MAX_WAIT) throw new Error(`${new URL(url).host} ${res.status}: ${text.slice(0, 200)}`);
    await sleep(wait);
  }
}
async function pool(size, list, run) {
  const out = [], queue = [...list.entries()];
  await Promise.all(Array.from({ length: size }, async () => { for (let e; (e = queue.shift());) out[e[0]] = await run(e[1]); }));
  return out;
}
const cityShape = city => union(city.units.map(u => outline[u[0]]));
const compare = (op, field, value) => `<fes:${op}><fes:ValueReference>${field}</fes:ValueReference><fes:Literal>${value}</fes:Literal></fes:${op}>`;
// Прямоугольник везде в порядке «север восток»: так его ждут оба сервера
const wfsFilter = (conditions, field, srs, [s, w, n, e]) => `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:nz-core="http://inspire.ec.europa.eu/schemas/nz-core/4.0"><fes:And>${conditions}<fes:BBOX><fes:ValueReference>${field}</fes:ValueReference><gml:Envelope srsName="urn:ogc:def:crs:EPSG::${srs}"><gml:lowerCorner>${s} ${w}</gml:lowerCorner><gml:upperCorner>${n} ${e}</gml:upperCorner></gml:Envelope></fes:BBOX></fes:And></fes:Filter>`;
const wfs = (url, typeNames, filter, extra) => request(`${url}?${new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames, count: 5000, filter, ...extra })}`);

// --- Паводок ---
// Карты Wody Polskie: зона, которую заливает раз в 100 лет, и отдельно то, что зальёт при прорыве вала
const PROBABILITY = 'nz-core:likelihoodOfOccurrence/nz-core:LikelihoodOfOccurrence/nz-core:quantitativeLikelihood/nz-core:QuantitativeLikelihood/nz-core:probabilityOfOccurrence';
const flood = city => cached(`mzp ${city.id}`, async () => {
  const shape = cityShape(city);
  const [w, s, e, n] = turf.bbox(shape);
  const { features } = JSON.parse(await wfs('https://wody.isok.gov.pl/wss/INSPIRE/INSPIRE_NZ_HY_MZPMRP_WFS', 'nz-core:HazardArea',
    wfsFilter(compare('PropertyIsEqualTo', PROBABILITY, '0.01'), 'nz-core:geometry', 4258, [s, w, n, e]), { outputFormat: 'application/json' }));
  const inside = kind => features.filter(f => kind.test(f.properties.inspireId.localId))
    .map(f => turf.bboxClip(turf.simplify(turf.feature(f.geometry), { tolerance: 0.00005 }), [w, s, e, n]))
    .filter(f => turf.area(f) > 0).map(f => turf.intersect(fc([f, shape]))).filter(Boolean);
  const river = inside(/^ID_[RM]2\.1-/), levee = inside(/^ID_[RM]2\.WZ-/);
  const pct = list => (list.length ? round1((turf.area(union(list)) / turf.area(shape)) * 100) : 0);
  return { year100: pct(river), levee: round1(pct([...river, ...levee]) - pct(river)) };
});

// --- Цены домов ---
// Реестр сделок отвечает только в координатах EPSG:2180 (метры), поэтому переводим в них зону города
function toMetres([lon, lat]) {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ep = e2 / (1 - e2), rad = Math.PI / 180;
  const p = lat * rad, t = Math.tan(p) ** 2, c = ep * Math.cos(p) ** 2, A = (lon - 19) * rad * Math.cos(p);
  const N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * p - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * p)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * p) - (35 * e2 ** 3 / 3072) * Math.sin(6 * p));
  return [500000 + 0.9993 * N * (A + (1 - t + c) * A ** 3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * ep) * A ** 5 / 120),
    -5300000 + 0.9993 * (M + N * Math.tan(p) * (A * A / 2 + (5 - t + 9 * c + 4 * c * c) * A ** 4 / 24 + (61 - 58 * t + t * t + 600 * c - 330 * ep) * A ** 6 / 720))];
}
const HOUSES_FROM = `${lastYear - 2}-12-01`;
const quantile = (sorted, q) => sorted[Math.round((sorted.length - 1) * q)];
const ringArea = r => Math.abs(r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + x * v - u * y; }, 0) / 2);
assert.equal(ringArea([[0, 0], [10, 0], [10, 8], [0, 8], [0, 0]]), 80);

// Сделка подходит, если продан целиком один жилой дом с землёй на свободном рынке. Пятно от 40 до 250 м²
// отсекает сараи и многоэтажки; цены ниже 50 тыс. zł обычно условные
function houseSales(xml) {
  const field = (b, k) => b.match(new RegExp(`<ms:${k}[^>]*>(?:<gml:timePosition>)?([^<]*)`))?.[1] ?? '';
  const deals = Map.groupBy(xml.match(/<ms:budynki .*?<\/ms:budynki>/gs) ?? [], b => field(b, 'TRAN_LOKALNY_ID_IIP'));
  return [...deals.values()].filter(d => new Set(d.map(b => field(b, 'BUD_ID_BUDYNKU'))).size === 1).map(([b]) => {
    const numbers = (b.match(/<gml:posList[^>]*>([^<]*)/)?.[1] ?? '').trim().split(/\s+/).map(Number);
    const ring = Array.from({ length: numbers.length >> 1 }, (_, i) => [numbers[i * 2 + 1], numbers[i * 2]]);
    return { price: Number(field(b, 'TRAN_CENA_BRUTTO')), area: ringArea(ring), at: ring[0], share: field(b, 'NIER_UDZIAL'), kind: field(b, 'TRAN_RODZAJ_TRANS') };
  }).filter(d => d.at && d.share === '1/1' && d.kind === 'wolnyRynek' && d.price >= 50000 && d.area >= 40 && d.area <= 250);
}
const deal = (id, building, share, side) => `<ms:budynki gml:id="b"><gml:posList>0 0 0 ${side} 10 ${side} 10 0 0 0</gml:posList><ms:TRAN_LOKALNY_ID_IIP>${id}</ms:TRAN_LOKALNY_ID_IIP><ms:BUD_ID_BUDYNKU>${building}</ms:BUD_ID_BUDYNKU><ms:NIER_UDZIAL>${share}</ms:NIER_UDZIAL><ms:TRAN_RODZAJ_TRANS>wolnyRynek</ms:TRAN_RODZAJ_TRANS><ms:TRAN_CENA_BRUTTO>500000</ms:TRAN_CENA_BRUTTO></ms:budynki>`;
assert.deepEqual(houseSales([deal(1, 'a', '1/1', 9), deal(2, 'a', '1/2', 9), deal(3, 'a', '1/1', 90), deal(4, 'a', '1/1', 9), deal(4, 'b', '1/1', 9)].join('')).map(d => d.area), [90]);

const houses = (city, green) => cached(`rcn ${city.id} ${HOUSES_FROM}`, async () => {
  const zone = { ...green.geometry, coordinates: turf.clone(green).geometry.coordinates };
  turf.coordEach(zone, p => { [p[0], p[1]] = toMetres(p); });
  const [w, s, e, n] = turf.bbox(zone).map(Math.round);
  const xml = await wfs('https://mapy.geoportal.gov.pl/wss/service/rcn', 'ms:budynki', wfsFilter(
    compare('PropertyIsEqualTo', 'BUD_RODZAJ', 'mieszkalny') + compare('PropertyIsEqualTo', 'NIER_RODZAJ', 'nieruchomoscGruntowaZabudowana')
    + compare('PropertyIsGreaterThanOrEqualTo', 'DOK_DATA', HOUSES_FROM), 'GEOMETRIA', 2180, [s, w, n, e]), { count: 50000 });
  await sleep(1000); // реестр обрывает частые запросы
  const prices = houseSales(xml).filter(d => turf.booleanPointInPolygon(d.at, zone)).map(d => d.price).sort((a, b) => a - b);
  console.log(`Дома, ${city.name}: ${prices.length} сделок`);
  // По десятку сделок медиана случайна, такие города оставляем без цены
  return { deals: prices.length, ...(prices.length >= 20 && { median: quantile(prices, 0.5), low: quantile(prices, 0.25), high: quantile(prices, 0.75) }) };
});

// --- Дорога до большого города ---
// Считаем от центра города (точка OSM), а не от середины контура: она бывает в лесу
async function travel() {
  const list = CITIES.map(c => c.units[0][0]);
  const nodes = await overpass(`node[place~"^(city|town)$"][name~"^(${list.join('|')})$"](${BBOX});out;`);
  const at = list.map(name => {
    const hit = nodes.find(n => n.tags.name === name && turf.booleanPointInPolygon([n.lon, n.lat], outline[name]));
    assert(hit, `${name}: нет центра города в OSM`);
    return [hit.lon, hit.lat];
  });
  const { durations, distances } = JSON.parse(await cached('osrm', () => request(`https://router.project-osrm.org/table/v1/driving/${at.map(p => p.join()).join(';')}?annotations=duration,distance`)));
  const big = CITIES.flatMap((c, i) => (c.tier === 'big' ? [i] : []));
  // Обычный вторник не раньше чем через 10 дней: на праздники расписание другое
  const day = new Date(Date.now() + 10 * 864e5);
  day.setDate(day.getDate() + ((9 - day.getDay()) % 7));
  const date = day.toISOString().slice(0, 10);
  return pool(2, CITIES.map((c, i) => [c, i]), async ([city, i]) => {
    if (city.tier === 'big') return null;
    const to = big.toSorted((a, b) => durations[i][a] - durations[i][b])[0];
    const train = await cached(`train ${city.id} ${CITIES[to].id}`, async () => {
      const query = new URLSearchParams({ fromPlace: at[i].toReversed().join(), toPlace: at[to].toReversed().join(), time: `${date}T04:00:00Z`, searchWindow: 57600, numItineraries: 1, transitModes: 'RAIL', maxPreTransitTime: 2700, maxPostTransitTime: 2700 });
      const { itineraries } = JSON.parse(await request(`https://api.transitous.org/api/v5/plan?${query}`));
      const trips = itineraries.map(t => ({ rides: t.legs.filter(l => l.mode !== 'WALK'), transfers: t.transfers })).filter(t => t.rides.length);
      const minutes = t => Math.round((new Date(t.rides.at(-1).endTime) - new Date(t.rides[0].startTime)) / 60000);
      return { date, trips: trips.length, direct: trips.filter(t => !t.transfers).length, min: trips.length ? Math.min(...trips.map(minutes)) : null };
    });
    return { name: CITIES[to].name, km: Math.round(distances[i][to] / 1000), car: Math.round(durations[i][to] / 60), train };
  });
}

// --- Сборка ---
const skip = what => e => { console.warn(`${what} НЕ БУДЕТ, повторите сборку позже: ${e.message}`); return null; };
const [floods, roads, shops, points, airs, ...allStats] = await Promise.all([
  pool(2, CITIES, flood).catch(skip('ПАВОДКА')),
  travel().catch(skip('ДОРОГИ')),
  loadShops().catch(e => { console.warn(`МАГАЗИНОВ НЕ БУДЕТ, повторите сборку позже: ${e.message}`); return null; }),
  loadPoints().catch(e => { console.warn(`ИНФРАСТРУКТУРЫ НЕ БУДЕТ, повторите сборку позже: ${e.message}`); return null; }),
  Promise.all(CITIES.map(air)).catch(e => { console.warn(`ВОЗДУХА НЕ БУДЕТ, повторите сборку позже: ${e.message}`); return null; }),
  ...CITIES.map(gus),
]);
const shopCities = new Map(); // магазин → города, в чью зелёную зону он попал
const cities = [], zones = [], greens = [], yellows = [];
const nearest = (from, list) => list
  .map(([name, lon, lat]) => ({ name, km: Math.round(turf.distance(from, [lon, lat])) }))
  .sort((a, b) => a.km - b.km)[0];
const centers = Object.fromEntries(CITIES.map(c => [c.id, turf.centerOfMass(outline[c.units[0][0]]).geometry.coordinates]));

for (const [i, city] of CITIES.entries()) {
  const shape = union(city.units.map(u => outline[u[0]]));
  const [near, far] = KM[city.tier];
  const base = turf.simplify(shape, { tolerance: 0.0003 });
  const clip = km => {
    const zone = turf.intersect(fc([buffer(shape, km, city.name), poland]));
    return city.exclude ? turf.difference(fc([zone, turf.polygon([city.exclude])])) : zone;
  };
  const green = clip(near);
  const wide = clip(far);
  const yellow = turf.difference(fc([wide, green]));
  const [lon, lat] = centers[city.id];

  const outside = turf.difference(fc([shape, green]));
  assert(!outside || turf.area(outside) < 2e5, `${city.name}: город выходит за зелёную зону`);
  const overlap = turf.intersect(fc([green, yellow]));
  assert(!overlap || turf.area(overlap) < 5e4, `${city.name}: зоны пересекаются`);

  for (const [zone, g] of [['city', base], ['green', green], ['yellow', yellow]]) {
    zones.push(turf.feature(g.geometry, { id: city.id, zone }));
  }
  greens.push(green);
  yellows.push(wide);

  const sales = await houses(city, green).catch(skip(`ЦЕН ДОМОВ, ${city.name},`));
  const local = points?.filter(p => turf.booleanPointInPolygon(p.at, shape));
  const count = Object.fromEntries(Object.entries(poi).map(([key, test]) => [key, local ? local.filter(p => test(p.tags)).length : null]));
  const chains = {}; // сеть → [в городе, в зелёной зоне за городом]
  for (const shop of shops ?? []) {
    if (!turf.booleanPointInPolygon(shop.at, green)) continue;
    shopCities.set(shop, [...(shopCities.get(shop) ?? []), city.id]);
    chains[shop.chain] ??= [0, 0];
    chains[shop.chain][turf.booleanPointInPolygon(shop.at, shape) ? 0 : 1]++;
  }
  const { Żabka: [cityShops, suburb] = [0, 0], ...others } = chains;
  const stats = allStats[i];
  cities.push({
    id: city.id, name: city.name, ru: RU[city.id][0], alt: RU[city.id].slice(1), tier: city.tier, lon, lat,
    nature: city.nature, since: city.since, resort: city.resort, includes: city.includes, nearby: city.nearby,
    statUnit: city.units[0][0],
    landArea: seaside[city.units[0][0]],
    area: Math.round(turf.area(shape) / 1e5) / 10,
    ...stats, trend: trend(stats.population),
    air: airs?.[i] ?? null,
    hospitals: count.hospitals,
    schools: count.schools,
    universities: count.universities,
    malls: count.malls,
    station: local ? count.stations > 0 : null,
    shops: shops && { city: cityShops, suburb },
    groceries: shops && Object.fromEntries(CHAINS.map(c => c[0]).filter(n => others[n]).map(n => [n, others[n]])),
    airport: nearest([lon, lat], AIRPORTS),
    bigCity: roads?.[i] ?? null,
    houses: sales,
    flood: floods?.[i] ?? null,
    bounds: turf.bbox(wide).map(n => Math.round(n * 1e4) / 1e4),
  });
}

// Индекс Жабки: магазинов на жителя, 100 = среднее по всем нашим городам
if (shops && vars) {
  const people = c => c.population.at(-1)[1];
  const sum = f => cities.reduce((s, c) => s + f(c), 0);
  const average = sum(c => c.shops.city) / sum(people);
  for (const c of cities) c.shops.index = Math.round((c.shops.city / people(c) / average) * 100);
}
writeFileSync(new URL('data/shops.geojson', root), JSON.stringify(turf.truncate(
  fc([...shopCities].map(([s, ids]) => turf.point(s.at, { chain: s.chain, cities: ids }))), { precision: 5 })));

const allGreen = union(greens);
zones.push(turf.feature(allGreen.geometry, { id: 'all', zone: 'green' }));
zones.push(turf.feature(turf.difference(fc([union(yellows), allGreen])).geometry, { id: 'all', zone: 'yellow' }));

assert.equal(cities.length, 46);
writeFileSync(new URL('data/cities.json', root), JSON.stringify({ updated: new Date().toISOString().slice(0, 10), airPeriod: AIR, housesFrom: HOUSES_FROM, cities }, null, 1));
writeFileSync(new URL('data/zones.geojson', root), JSON.stringify(turf.truncate(fc(zones), { precision: 4 })));
console.table(cities.map(({ name, area, hospitals, schools, universities, malls, station, airport, population, trend, unemployment, wage, price, shops }) =>
  ({ name, area, hospitals, schools, universities, malls, station, airport: `${airport.name} ${airport.km}`, pop: population?.at(-1)?.join(':'), trend: trend?.pct, unemp: unemployment?.join(':'), wage: wage?.join(':'), price: price?.join(':'), shops: shops && `${shops.index}: ${shops.city}+${shops.suburb}` })));
