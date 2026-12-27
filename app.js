const $ = id => document.getElementById(id);
const root = document.documentElement;
const num = new Intl.NumberFormat('ru-RU');
const none = 'нет данных';
const ruDate = d => d.split('-').reverse().join('.');
// Для поиска: без диакритики, пробелов, дефисов и мягких знаков
const plain = s => s.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/[\p{M}\s\-ьъ]/gu, '');

const load = async url => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
};
let updated, airPeriod, housesFrom, cities, zones, shops, documents;
try {
  [{ updated, airPeriod, housesFrom, cities }, zones, shops, documents] = await Promise.all(['cities.json', 'zones.geojson', 'shops.geojson', 'documents.json'].map(f => load(`data/${f}`)));
} catch (e) {
  $('card').hidden = false;
  $('card').textContent = 'Не удалось загрузить данные карты. Обновите страницу.';
  throw e;
}
const byId = Object.fromEntries(cities.map(c => [c.id, c]));

const duration = min => [min >= 60 && `${Math.floor(min / 60)} ч`, (min % 60 || !min) && `${min % 60} мин`].filter(Boolean).join(' ');
const toBig = key => c => (c.tier === 'big' ? 0 : key(c.bigCity)); // большому городу ехать никуда не нужно
// Показатели таблицы и фильтра. max и min: варианты порога в фильтре; high: чем больше, тем лучше
const METRICS = [
  { id: 'people', name: 'Жителей', value: c => c.population?.at(-1)[1], high: true, min: [50000, 100000, 200000] },
  { id: 'trend', name: 'Население с 2020, %', value: c => c.trend?.pct, high: true, min: [-5, -3, 0] },
  { id: 'house', name: 'Дом, zł', value: c => c.houses?.median, max: [500000, 600000, 700000, 800000, 1000000], show: v => thousands(v) },
  { id: 'price', name: 'Квартира, zł за м²', value: c => c.price?.[1], max: [6000, 7000, 8000, 10000] },
  { id: 'wage', name: 'Зарплата, zł', value: c => c.wage && Math.round(c.wage[1]), high: true, min: [7000, 8000, 9000] },
  { id: 'unemployment', name: 'Безработица, %', value: c => c.unemployment?.[1], max: [3, 5, 8] },
  { id: 'car', name: 'На машине до большого города', value: toBig(b => b?.car), max: [30, 60, 90, 120], show: duration },
  { id: 'train', name: 'На поезде до большого города', value: toBig(b => b?.train.min), max: [30, 60, 90, 120], show: duration },
  { id: 'air', name: 'Пыль PM10', value: c => c.air?.year, max: [15, 20, 25] },
  { id: 'flood', name: 'Зона паводка, %', value: c => c.flood?.year100, max: [1, 3, 5, 10] },
  { id: 'crime', name: 'Преступлений на 1000', value: c => c.crime?.[1], max: [15, 20, 25] },
  { id: 'nursery', name: 'Мест в яслях на 1000', value: c => c.nursery?.[1], high: true, min: [300, 400, 500] },
  { id: 'doctors', name: 'Врачей на 10 тыс.', value: c => c.doctors?.[1], high: true, min: [20, 40, 60] },
];
const thousands = v => num.format(Math.round(v / 1000) * 1000);
const show = (m, v) => (m.show ?? num.format)(v);
let limits = []; // включённые пункты фильтра: [показатель, порог]
let tiers = null; // отмеченные типы городов, null = все
const passes = c => (!tiers || tiers.includes(c.tier))
  && limits.every(([m, limit]) => { const v = m.value(c) ?? null; return v !== null && (m.max ? v <= limit : v >= limit); });

let selected = byId[location.hash.slice(1)] ?? null;
let showAll = false;
let showShops = false;
let showGroceries = false;
const CHAIN_COLORS = { Biedronka: '#d4213d', Lidl: '#1f5fd0', Dino: '#8a3fc7', Kaufland: '#0b8a9e', Netto: '#e8710a' };
const OTHER_COLOR = '#6b7280';

const styleUrl = () => `https://tiles.openfreemap.org/styles/${root.dataset.theme === 'dark' ? 'dark' : 'positron'}`;
const css = name => getComputedStyle(root).getPropertyValue(name).trim();
const narrow = () => matchMedia('(max-width: 760px)').matches;
const HOME = [[14.1, 49.2], [20.3, 54.85]];
const padding = () => (narrow()
  ? { top: 210, bottom: selected ? innerHeight * 0.48 : 40, left: 16, right: 16 }
  : { top: 40, bottom: 40, left: 340, right: selected ? 380 : 40 });

const map = new maplibregl.Map({
  container: 'map',
  style: styleUrl(),
  bounds: HOME,
  fitBoundsOptions: { padding: padding() },
  maxBounds: [[8, 46.5], [27, 57.5]],
  dragRotate: false,
  attributionControl: { compact: true },
});
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-left');
map.addControl(new maplibregl.ScaleControl(), 'bottom-left');

// Стиль загружается заново при смене темы, вместе с ним пропадают и наши слои
map.on('style.load', () => {
  const base = map.getStyle().layers;
  const names = cities.map(c => c.name); // их подписываем сами
  for (const l of base.filter(l => l['source-layer'] === 'place')) {
    map.setLayoutProperty(l.id, 'icon-image', undefined); // точки только у наших городов
    if (root.dataset.theme === 'dark') { // родной серый не читается поверх зон
      map.setPaintProperty(l.id, 'text-color', '#b4c0ba');
      map.setPaintProperty(l.id, 'text-halo-color', '#161b19');
    }
    if (l.id.endsWith('_state')) map.setLayoutProperty(l.id, 'visibility', 'none');
    else map.setLayoutProperty(l.id, 'text-field', ['case', ['in', ['get', 'name'], ['literal', names]], '', ['coalesce', ['get', 'name:pl'], ['get', 'name']]]);
  }
  const layers = base.map(l => l.id);
  const above = layers[layers.indexOf('waterway')];
  // Зоны ложатся под воду, чтобы не закрашивать море и озёра
  map.moveLayer('water', above);
  map.addSource('zones', { type: 'geojson', data: zones });
  map.addSource('cities', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: cities.map(c => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
        properties: { id: c.id, name: c.name, tier: c.tier, rank: c.tier === 'big' ? 0 : 1 },
      })),
    },
  });
  const color = ['match', ['get', 'zone'], 'green', css('--green'), css('--yellow')];
  for (const id of ['all', 'selected']) {
    map.addLayer({ id: `${id}-fill`, type: 'fill', source: 'zones', filter: ['==', 'id', ''], paint: { 'fill-color': color } }, 'water');
    map.addLayer({ id: `${id}-line`, type: 'line', source: 'zones', filter: ['==', 'id', ''], paint: { 'line-color': color, 'line-width': 1.5 } }, 'water');
  }
  map.addLayer({ id: 'city-line', type: 'line', source: 'zones', filter: ['==', 'id', ''], paint: { 'line-color': css('--good'), 'line-width': 1.5, 'line-dasharray': [3, 2] } });
  map.addSource('shops', { type: 'geojson', data: shops });
  map.addLayer({
    id: 'groceries', type: 'circle', source: 'shops', filter: ['==', 'cities', ''],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3, 11, 5, 14, 8],
      'circle-color': ['match', ['get', 'chain'], ...Object.entries(CHAIN_COLORS).flat(), OTHER_COLOR],
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 1,
    },
  });
  map.addLayer({
    id: 'shops', type: 'circle', source: 'shops', filter: ['==', 'cities', ''],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 2, 11, 4, 14, 7],
      'circle-color': css('--shop'),
      'circle-stroke-color': root.dataset.theme === 'dark' ? '#161b19' : '#fff',
      'circle-stroke-width': 1,
    },
  });
  map.addLayer({
    id: 'dots', type: 'circle', source: 'cities',
    paint: {
      'circle-radius': ['match', ['get', 'tier'], 'big', 8, 5],
      'circle-color': ['match', ['get', 'tier'], 'scenic', '#3b82c4', css('--text')],
      'circle-stroke-color': root.dataset.theme === 'dark' ? '#161b19' : '#fff',
      'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'names', type: 'symbol', source: 'cities',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['match', ['get', 'tier'], 'big', ['literal', ['Noto Sans Bold']], ['literal', ['Noto Sans Regular']]],
      'text-size': ['match', ['get', 'tier'], 'big', 16, 13],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': 0.7,
      'symbol-sort-key': ['get', 'rank'],
    },
    paint: {
      'text-color': css('--text'),
      'text-halo-color': root.dataset.theme === 'dark' ? '#161b19' : '#fff',
      'text-halo-width': 1.6,
    },
  });
  paintZones();
});

function paintZones() {
  if (!map.getLayer('names')) return;
  const id = selected?.id ?? '';
  const filtered = Boolean(tiers || limits.length);
  const ids = cities.filter(passes).map(c => c.id);
  // Общая зона склеена из всех городов, поэтому с фильтром рисуем зоны городов по отдельности
  const all = !showAll ? ['==', ['get', 'id'], ''] : filtered
    ? ['all', ['in', ['get', 'id'], ['literal', ids]], ['!=', ['get', 'zone'], 'city']] : ['==', ['get', 'id'], 'all'];
  for (const layer of ['dots', 'names']) map.setFilter(layer, ['in', ['get', 'id'], ['literal', [...ids, id]]]);
  for (const kind of ['fill', 'line']) {
    map.setFilter(`all-${kind}`, all);
    map.setFilter(`selected-${kind}`, ['all', ['==', ['get', 'id'], id], ['!=', ['get', 'zone'], 'city']]);
  }
  map.setFilter('city-line', ['all', ['==', ['get', 'id'], id], ['==', ['get', 'zone'], 'city']]);
  const near = ['in', id || '-', ['get', 'cities']];
  const zabka = ['==', ['get', 'chain'], 'Żabka'];
  map.setFilter('shops', ['all', showShops, near, zabka]);
  map.setFilter('groceries', ['all', showGroceries, near, ['!', zabka]]);
  map.setPaintProperty('all-fill', 'fill-opacity', selected ? 0.13 : 0.34);
  map.setPaintProperty('all-line', 'line-opacity', selected ? 0.3 : 0.9);
  map.setPaintProperty('selected-fill', 'fill-opacity', 0.38);
}

const TREND = {
  up: ['up', 'растёт'], flat: ['', 'стабильно'],
  down: ['down', 'сокращается'], fast: ['down', 'быстро сокращается'],
};
const KIND = { big: 'Большой город', mid: 'Средний город', scenic: 'Небольшой город у воды или гор' };

function chart(points) {
  const w = 300, h = 84, top = 6, bottom = 24;
  const values = points.map(p => p[1]);
  const min = Math.min(...values), span = Math.max(...values) - min || 1;
  const [first, last] = [points[0], points.at(-1)];
  const x = year => ((year - first[0]) / (last[0] - first[0] || 1)) * w;
  const y = v => top + (1 - (v - min) / span) * (h - top - bottom);
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Население: ${first[0]} год ${num.format(first[1])}, ${last[0]} год ${num.format(last[1])}">
    <polyline points="${points.map(([yr, v]) => `${x(yr).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>
    <text x="0" y="${h - 4}">${first[0]}: ${num.format(first[1])}</text>
    <text x="${w}" y="${h - 4}" text-anchor="end">${last[0]}: ${num.format(last[1])}</text>
  </svg>`;
}

const found = n => (n === null ? none : n || 'не найдены');
const row = (name, value, note = '') => `<div><dt>${name}</dt><dd>${value}${note && `<small>${note}</small>`}</dd></div>`;

function documentRows(c) {
  const region = documents.regions.find(r => r.offices.some(o => o.cities.includes(c.id)));
  if (!region) return '';
  const { dp, stay, citizenship } = region.offices.find(o => o.cities.includes(c.id));
  const wait = (place, w, law) => w ? [`${place}, ${w.time}`, `${w.basis}; ${law}`] : [place, `${law}, надёжных отзывов нет`];
  return `<h3>Документы: где и сколько ждать</h3>
    <dl class="facts">
      ${row('ДП (проездной)', ...wait(dp, region.dpWait, 'по закону до 1 месяца'))}
      ${row('ПМЖ', `${stay}, ${region.stayDays} дней`, 'средний срок; по закону 6 месяцев')}
      ${row('Гражданство', ...wait(citizenship, region.citizenshipWait, 'по закону 6 месяцев'))}
    </dl>
    <p class="note docs">${documents.note}</p>`;
}

const SEASONS = { winter: 'Зима', spring: 'Весна', summer: 'Лето', autumn: 'Осень' };
function airRows(c) {
  const all = cities.filter(x => x.air).map(x => x.air);
  const average = all.reduce((s, a) => s + a.year, 0) / all.length;
  const top = Math.max(...all.flatMap(a => Object.keys(SEASONS).map(k => a[k])));
  const a = c.air;
  const pct = a && Math.round((a.year / average - 1) * 100);
  const [cls, word] = pct <= -10 ? ['up', 'Чище среднего'] : pct >= 10 ? ['down', 'Грязнее среднего'] : ['', 'Около среднего'];
  const share = v => (v ? [`${num.format(v[1])} %`, `площади, ${v[0]} год`] : [none]);
  return `<h3>Воздух и зелень</h3>
    ${a ? `<p class="trend ${cls}">${word} по городам карты: ${pct > 0 ? '+' : ''}${pct} %</p>
    <p class="note docs">Пыль PM10 по сезонам, мкг/м³</p>
    <dl class="facts seasons">${Object.entries(SEASONS).map(([k, name]) =>
      `<div><dt>${name}</dt><dd><i style="width:${(a[k] / top) * 100}%"></i></dd><dd>${num.format(a[k])}</dd></div>`).join('')}</dl>` : ''}
    <dl class="facts">
      ${a ? row('PM10 за год', num.format(a.year), `станций: ${a.stations}; норма ЕС с 2030 года 20, ВОЗ советует до 15`)
        + row('Мелкая пыль PM2.5 за год', a.pm25 === null ? none : num.format(a.pm25), 'норма ЕС с 2030 года 10, ВОЗ советует до 5')
        + row('Дней со смогом', a.over, 'PM10 выше 50 за сутки; допустимо 35 в год')
        : row('Загрязнение воздуха', none, 'в городе нет станции с полными замерами')}
      ${row('Леса', ...share(c.forest))}
      ${row('Парки и зелень во дворах', ...share(c.parks))}
    </dl>`;
}

const versus = (key, c) => {
  const all = cities.map(x => x[key]?.[1]).filter(v => v != null);
  const pct = Math.round((c[key][1] / (all.reduce((a, b) => a + b, 0) / all.length) - 1) * 100);
  return `${pct > 0 ? '+' : ''}${pct} % к среднему по карте`;
};
function lifeRows(c) {
  const stat = (key, note) => (c[key] ? [num.format(c[key][1]), `${note}, ${c[key][0]} год`] : [none]);
  const f = c.flood;
  return `<h3>Дети и врачи</h3>
    <dl class="facts">
      ${row('Места в яслях', ...stat('nursery', 'на 1000 детей до 3 лет'))}
      ${row('Дети в садах', ...stat('preschool', 'на 1000 детей 3–5 лет; больше 1000, если возят из пригородов'))}
      ${row('Поликлиники', ...stat('clinics', 'на 10 тыс. жителей'))}
      ${row('Врачи', ...stat('doctors', 'на 10 тыс. жителей повята'))}
    </dl>
    <p class="note docs">Очереди к врачам: <a href="https://terminyleczenia.nfz.gov.pl" target="_blank" rel="noopener">поиск NFZ</a></p>
    <h3>Безопасность</h3>
    <dl class="facts">
      ${row('Преступления', ...(c.crime ? stat('crime', `на 1000 жителей повята, ${versus('crime', c)}`) : [none]))}
      ${row('Кражи и порча имущества', ...(c.theft ? stat('theft', `на 1000 жителей повята, ${versus('theft', c)}`) : [none]))}
    </dl>
    <h3>Риск паводка</h3>
    <dl class="facts">
      ${row('Зальёт раз в 100 лет', f ? `${num.format(f.year100)} %` : none, f ? 'площади города, вместе с руслом рек' : '')}
      ${f?.levee ? row('Ещё зальёт, если прорвёт вал', `${num.format(f.levee)} %`, 'площади города') : ''}
    </dl>
    <p class="note docs">Малые ручьи на картах есть не везде. Конкретный адрес проверяйте на <a href="https://wody.isok.gov.pl/hydroportal.html" target="_blank" rel="noopener">Hydroportal</a></p>`;
}
function roadRows(c) {
  const b = c.bigCity;
  const t = b?.train;
  const train = t?.trips ? [`от ${duration(t.min)}`, `${t.trips} поездов в будний день, без пересадок ${t.direct}`] : ['нет', 'поездов в расписании не нашли'];
  return `<h3>Дорога</h3>
    <dl class="facts">
      ${c.tier === 'big' ? '' : b ? row(`${b.name} на машине`, duration(b.car), `${b.km} км, без пробок`) + row(`${b.name} на поезде`, ...train) : row('Большой город', none)}
      ${row('Аэропорт', `${c.airport.km} км`, `${c.airport.name}, по прямой`)}
    </dl>`;
}

function shopRows(c) {
  if (!c.shops) return '';
  const { index, city, suburb } = c.shops;
  const per10k = c.population ? `${num.format(Math.round((city / c.population.at(-1)[1]) * 1e5) / 10)} на 10 тыс. жителей` : '';
  return `<h3>🐸 Индекс Жабки</h3>
    <dl class="facts">
      ${row('Индекс, 100 = среднее', index ?? none, c.resort ? 'завышен: магазины для туристов' : '')}
      ${row('Жабок в городе', city, per10k)}
      ${row('В зелёной зоне за городом', suburb)}
    </dl>
    <button type="button" id="shops" aria-pressed="${showShops}">${showShops ? 'Скрыть Жабки на карте' : 'Показать Жабки на карте'}</button>`;
}

function groceryRows(c) {
  if (!c.groceries) return '';
  const list = Object.entries(c.groceries);
  const total = list.reduce((s, [, [a, b]]) => s + a + b, 0);
  const rows = list.map(([name, [city, suburb]]) =>
    row(`<i style="background:${CHAIN_COLORS[name] ?? OTHER_COLOR}"></i>${name}`, city, suburb ? `и ${suburb} за городом` : '')).join('');
  return `<h3>Другие магазины: ${total}</h3>
    ${showGroceries ? `<dl class="facts chains">${rows}</dl>` : ''}
    <button type="button" id="toggle-groceries" aria-pressed="${showGroceries}">${showGroceries ? 'Скрыть другие магазины' : 'Показать другие магазины'}</button>`;
}
function showGroceryRows() {
  $('groceries').innerHTML = groceryRows(selected);
  if (!selected.groceries) return;
  $('toggle-groceries').onclick = () => {
    showGroceries = !showGroceries;
    paintZones();
    showGroceryRows();
    $('toggle-groceries').focus();
  };
}

function showCard() {
  const c = selected;
  $('card').hidden = !c;
  if (!c) return;
  const people = c.population?.at(-1);
  const stat = (v, unit) => (v ? [`${num.format(v[1])} ${unit}`, `${v[0]} год`] : [none]);
  const [cls, word] = c.trend ? TREND[c.trend.status] : [];
  const area = c.includes || !people ? '' : `${num.format(Math.round(people[1] / c.area))} чел./км²`;
  const district = c.includes ? `Экономика и цены: ${c.statUnit}.` : 'Экономика и цены: по повяту города.';

  $('card').innerHTML = `
    <header><div><h2 tabindex="-1">${c.name}</h2><p class="kind">${KIND[c.tier]}</p></div>
      <button type="button" id="close" aria-label="Закрыть карточку">✕</button></header>
    <h3>Население</h3>
    ${c.trend ? `<p class="trend ${cls}">${word}: ${c.trend.pct > 0 ? '+' : ''}${num.format(c.trend.pct)} % с ${c.trend.from} года</p>` : ''}
    ${c.population?.length > 1 ? chart(c.population) : ''}
    <p class="note">${people ? 'В 2020 году население пересчитали по переписи, поэтому тренд считаем с него.' : ''}${c.since ? ` В ${c.since} году город расширил границы.` : ''}</p>
    <dl class="facts">
      ${row('Жителей', ...(people ? [num.format(people[1]), `${people[0]} год`] : [none]))}
      ${row(c.landArea ? 'Площадь суши' : 'Площадь', `${num.format(c.area)} км²`, area)}
    </dl>
    <h3>Экономика и жильё</h3>
    <dl class="facts">
      ${row('Безработица', ...stat(c.unemployment, '%'))}
      ${row('Средняя зарплата, брутто', ...stat(c.wage && [c.wage[0], Math.round(c.wage[1])], 'zł'))}
      ${row('Квартиры, цена за м²', ...stat(c.price, 'zł'))}
      ${row('Дом с участком, целиком', ...(c.houses?.median ? [`${thousands(c.houses.median)} zł`, `половина сделок от ${thousands(c.houses.low)} до ${thousands(c.houses.high)}; ${c.houses.deals} сделок в городе и зелёной зоне с ${ruDate(housesFrom)}`]
    : [none, c.houses ? `в реестре мало сделок: ${c.houses.deals}` : '']))}
    </dl>
    ${documentRows(c)}
    ${roadRows(c)}
    ${airRows(c)}
    ${lifeRows(c)}
    <h3>Инфраструктура в городе</h3>
    <dl class="facts">
      ${row('Больницы и их корпуса', found(c.hospitals))}
      ${row('Школы, включая отделения', found(c.schools))}
      ${row('Вузы', c.universities ? 'есть' : found(c.universities))}
      ${row('Торговые центры и галереи', found(c.malls))}
      ${row('Ж/д вокзал', c.station === null ? none : c.station ? 'есть' : 'не найден')}
    </dl>
    ${shopRows(c)}
    <div id="groceries"></div>
    <h3>Природа</h3><p>${c.nature}</p>
    ${c.includes ? `<h3>Состав</h3><p>${c.includes.join(', ')}</p>` : ''}
    ${c.nearby ? `<h3>Соседи по агломерации</h3><p>${c.nearby.join(', ')}</p>` : ''}
    <footer>${people || c.wage ? `Статистика: GUS. ${district} ` : ''}Документы: сайты ужондов, сроки ПМЖ по данным UdSC (${documents.period}), сроки ДП и гражданства по отзывам в Telegram и Threads, проверено ${ruDate(documents.updated)}. Воздух: станции GIOŚ, с ${ruDate(airPeriod.from)} по ${ruDate(airPeriod.to)}, свежие замеры ещё могут уточнить. Цены домов: реестр сделок RCN, дома и близняки вместе. Паводок: карты Wody Polskie. Дорога: OSRM и расписание Transitous. Магазины: списки сетей через All The Places. Инфраструктура и границы: OpenStreetMap. Возможны пропуски и повторы, поэтому числа годятся только для примерного сравнения. Данные собраны ${ruDate(updated)}.</footer>`;
  $('card').scrollTop = 0;
  showGroceryRows();
  if ($('shops')) $('shops').onclick = e => {
    showShops = !showShops;
    e.target.setAttribute('aria-pressed', showShops);
    e.target.textContent = showShops ? 'Скрыть Жабки на карте' : 'Показать Жабки на карте';
    paintZones();
  };
  $('close').onclick = () => { select(null); $('city').focus(); };
}

function legend() {
  const [near, far] = document.querySelectorAll('[data-km]');
  const big = selected?.tier === 'big';
  near.textContent = selected ? `${big ? 15 : 5} км вокруг` : '15 км вокруг большого, 5 км вокруг среднего';
  far.textContent = selected ? `${big ? '15–20' : '5–10'} км от границы` : 'До 20 км от большого, до 10 км от среднего';
}

function select(city, focus) {
  selected = city;
  history.replaceState(null, '', city ? `#${city.id}` : location.pathname + location.search);
  $('city').value = city?.name ?? '';
  update();
  if (focus) $('card').querySelector('h2').focus();
}

function update() {
  paintZones();
  showCard();
  legend();
  const b = selected?.bounds;
  map.fitBounds(b ? [[b[0], b[1]], [b[2], b[3]]] : HOME, { padding: padding() });
}

// --- События ---
// Выпадающий список городов
const GROUPS = { big: 'Большие города', mid: 'Средние города', scenic: 'У воды или гор' };
const keys = new Map(cities.map(c => [c, [c.name, c.ru, ...c.alt, ...(c.includes ?? [])].map(plain)]));
const input = $('city'), list = $('cities');
let active = null;

function setActive(option) {
  active?.classList.remove('active');
  active = option ?? null;
  active?.classList.add('active');
  active?.scrollIntoView({ block: 'nearest' });
  if (active) input.setAttribute('aria-activedescendant', active.id);
  else input.removeAttribute('aria-activedescendant');
}
function openList(text = '') {
  const q = plain(text);
  const pool = cities.filter(passes);
  const starts = pool.filter(c => keys.get(c).some(k => k.startsWith(q)));
  const found = starts.length ? starts : pool.filter(c => keys.get(c).some(k => k.includes(q)));
  list.innerHTML = Object.entries(GROUPS).map(([tier, title]) => {
    const items = found.filter(c => c.tier === tier).sort((a, b) => a.name.localeCompare(b.name, 'pl'));
    return items.length ? `<div role="group" aria-label="${title}"><h3 aria-hidden="true">${title}</h3>${items.map(c =>
      `<div role="option" id="o-${c.id}" data-id="${c.id}" aria-selected="${c === selected}"><span>${c.name}</span><small>${c.ru}</small></div>`).join('')}</div>` : '';
  }).join('') || `<p>${pool.length < cities.length ? 'Среди отобранных фильтром такого города нет' : 'Такого города на карте нет'}</p>`;
  list.hidden = false;
  input.setAttribute('aria-expanded', true);
  list.scrollTop = 0;
  setActive(list.querySelector(q ? '[role=option]' : '[aria-selected=true]'));
}
function closeList() {
  list.hidden = true;
  input.setAttribute('aria-expanded', false);
  setActive(null);
}
function choose(option) {
  closeList();
  select(byId[option.dataset.id], true);
}
input.onclick = () => {
  if (!list.hidden) return;
  openList();
  setTimeout(() => input.select()); // браузер может снять выделение сразу после клика
};
input.oninput = () => openList(input.value);
input.onblur = () => { closeList(); input.value = selected?.name ?? ''; };
input.onkeydown = e => {
  if (e.key === 'Escape') closeList();
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  if (list.hidden) return openList();
  const options = [...list.querySelectorAll('[role=option]')];
  const step = e.key === 'ArrowDown' ? 1 : -1;
  setActive(options.at((options.indexOf(active) + (active || step > 0 ? step : 0)) % options.length));
};
$('search').onsubmit = e => {
  e.preventDefault();
  if (list.hidden) openList();
  else if (active) choose(active);
};
list.onmousedown = e => e.preventDefault(); // иначе поле теряет фокус раньше клика
list.onmousemove = e => { const o = e.target.closest('[role=option]'); if (o && o !== active) setActive(o); };
list.onclick = e => { const o = e.target.closest('[role=option]'); if (o) choose(o); };

$('all').onclick = () => {
  showAll = !showAll;
  $('all').setAttribute('aria-pressed', showAll);
  $('all').textContent = showAll ? 'Скрыть все зоны' : 'Показать все зоны';
  paintZones();
};

// Фильтр
const filters = $('filters');
filters.innerHTML = `<fieldset><legend>Тип города</legend>${Object.entries(GROUPS).map(([tier, title]) =>
  `<label><input type="checkbox" name="tier" value="${tier}" checked>${title}</label>`).join('')}</fieldset>
  ${METRICS.map(m => `<label>${m.name}<select name="${m.id}"><option value="">любое</option>${(m.max ?? m.min).map(v =>
    `<option value="${v}">${m.max ? 'до' : 'от'} ${show(m, v)}</option>`).join('')}</select></label>`).join('')}
  <button type="button" id="clear">Сбросить</button>
  <p class="note docs" id="matched" role="status"></p>`;
function applyFilter() {
  const data = new FormData(filters);
  tiers = data.getAll('tier');
  if (tiers.length === Object.keys(GROUPS).length) tiers = null;
  // Фильтр живёт в адресе, чтобы ссылкой можно было поделиться: ?tier=mid-scenic&house=700000
  const query = new URLSearchParams([...(tiers ? [['tier', tiers.join('-')]] : []), ...METRICS.map(m => [m.id, data.get(m.id)]).filter(p => p[1])]);
  history.replaceState(null, '', location.pathname + (query.size ? `?${query}` : '') + location.hash);
  limits = METRICS.filter(m => data.get(m.id)).map(m => [m, Number(data.get(m.id))]);
  const count = cities.filter(passes).length;
  const unknown = cities.filter(c => (!tiers || tiers.includes(c.tier)) && limits.some(([m]) => m.value(c) == null)).length;
  const on = tiers || limits.length;
  $('filter').firstElementChild.textContent = on ? `Фильтр городов: ${count} из ${cities.length}` : 'Фильтр городов';
  $('matched').textContent = `Подходит ${count} из ${cities.length}.${unknown ? ` Скрыто, потому что нет данных или поездов: ${unknown}.` : ''}`;
  paintZones();
}
filters.onchange = applyFilter;
filters.onsubmit = e => e.preventDefault();
$('clear').onclick = () => { filters.reset(); applyFilter(); };
for (const [name, value] of new URLSearchParams(location.search)) {
  if (name === 'tier') for (const box of filters.querySelectorAll('[name=tier]')) box.checked = value.split('-').includes(box.value);
  const option = [...filters.querySelectorAll('select')].find(x => x.name === name)?.querySelector(`option[value="${CSS.escape(value)}"]`);
  if (option) option.selected = true; // незнакомые пороги из чужой ссылки пропускаем
}
applyFilter();

// Таблица
const table = $('table');
let sort = { id: 'name', dir: 1 };
function showTable() {
  const m = METRICS.find(x => x.id === sort.id);
  const byName = (a, b) => a.name.localeCompare(b.name, 'pl');
  // Города без данных всегда внизу
  const compare = (a, b) => {
    if (!m) return byName(a, b) * sort.dir;
    const [x, y] = [m.value(a) ?? null, m.value(b) ?? null];
    return (x === null) - (y === null) || (x - y) * sort.dir || byName(a, b);
  };
  const head = (id, name) => `<th scope="col" aria-sort="${sort.id !== id ? 'none' : sort.dir > 0 ? 'ascending' : 'descending'}"><button type="button" data-sort="${id}">${name}</button></th>`;
  const list = cities.filter(passes).sort(compare);
  $('table-count').textContent = list.length < cities.length ? `По фильтру: ${list.length} из ${cities.length}` : `Все города: ${cities.length}`;
  table.querySelector('table').innerHTML = `<thead><tr>${head('name', 'Город')}${METRICS.map(x => head(x.id, x.name)).join('')}</tr></thead>
    <tbody>${list.map(c => `<tr><th scope="row"><button type="button" data-id="${c.id}">${c.name}</button></th>${METRICS.map(x => {
      const v = x.value(c) ?? null;
      return `<td>${v === null ? '<span aria-label="нет данных">–</span>' : show(x, v)}</td>`;
    }).join('')}</tr>`).join('')}</tbody>`;
}
$('compare').onclick = () => { showTable(); table.showModal(); };
$('table-close').onclick = () => table.close();
table.onclick = e => {
  const { sort: id, id: city } = e.target.dataset;
  if (city) { table.close(); select(byId[city], true); }
  if (!id) return;
  sort = { id, dir: sort.id === id ? -sort.dir : METRICS.find(m => m.id === id)?.high ? -1 : 1 };
  showTable();
  table.querySelector(`[data-sort=${id}]`).focus();
};

function setTheme(theme) {
  root.dataset.theme = theme;
  map.setStyle(styleUrl(), { diff: false });
}
$('theme').onclick = () => {
  setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');
  localStorage.setItem('theme', root.dataset.theme);
};
// Следуем за системой, пока тему не выбрали кнопкой
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
  if (!localStorage.getItem('theme')) setTheme(e.matches ? 'dark' : 'light');
});
map.on('click', e => {
  const r = 10;
  const hit = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ['dots', 'names'] })[0];
  if (hit) select(byId[hit.properties.id]);
});
const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8 });
const shopLayers = ['shops', 'groceries'];
map.on('mousemove', shopLayers, e => popup.setLngLat(e.features[0].geometry.coordinates).setText(e.features[0].properties.chain).addTo(map));
map.on('mouseleave', shopLayers, () => popup.remove());
for (const layer of ['dots', 'names']) {
  map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
}
addEventListener('hashchange', () => select(byId[location.hash.slice(1)] ?? null));

if (selected) map.once('load', update);
$('city').value = selected?.name ?? '';
showCard();
legend();
