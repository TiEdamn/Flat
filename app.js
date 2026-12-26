const $ = id => document.getElementById(id);
const root = document.documentElement;
const num = new Intl.NumberFormat('ru-RU');
const none = 'нет данных';
// Для поиска: без диакритики, пробелов, дефисов и мягких знаков
const plain = s => s.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/[\p{M}\s\-ьъ]/gu, '');

const load = async url => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
};
let updated, cities, zones, shops, documents;
try {
  [{ updated, cities }, zones, shops, documents] = await Promise.all(['cities.json', 'zones.geojson', 'shops.geojson', 'documents.json'].map(f => load(`data/${f}`)));
} catch (e) {
  $('card').hidden = false;
  $('card').textContent = 'Не удалось загрузить данные карты. Обновите страницу.';
  throw e;
}
const byId = Object.fromEntries(cities.map(c => [c.id, c]));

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
  ? { top: 150, bottom: selected ? innerHeight * 0.48 : 40, left: 16, right: 16 }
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
  const all = showAll ? 'all' : '';
  for (const kind of ['fill', 'line']) {
    map.setFilter(`all-${kind}`, ['==', ['get', 'id'], all]);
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
    </dl>
    ${documentRows(c)}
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
    <h3>Расстояния по прямой</h3>
    <dl class="facts">
      ${row('Аэропорт', `${c.airport.km} км`, c.airport.name)}
      ${c.bigCity ? row('Большой город', `${c.bigCity.km} км`, c.bigCity.name) : ''}
    </dl>
    <h3>Природа</h3><p>${c.nature}</p>
    ${c.includes ? `<h3>Состав</h3><p>${c.includes.join(', ')}</p>` : ''}
    ${c.nearby ? `<h3>Соседи по агломерации</h3><p>${c.nearby.join(', ')}</p>` : ''}
    <footer>${people || c.wage ? `Статистика: GUS. ${district} ` : ''}Документы: сайты ужондов, сроки ПМЖ по данным UdSC (${documents.period}), сроки ДП и гражданства по отзывам в Telegram и Threads, проверено ${documents.updated.split('-').reverse().join('.')}. Магазины: списки сетей через All The Places. Инфраструктура и границы: OpenStreetMap. Возможны пропуски и повторы, поэтому числа годятся только для примерного сравнения. Данные собраны ${updated.split('-').reverse().join('.')}.</footer>`;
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
  const starts = cities.filter(c => keys.get(c).some(k => k.startsWith(q)));
  const found = starts.length ? starts : cities.filter(c => keys.get(c).some(k => k.includes(q)));
  list.innerHTML = Object.entries(GROUPS).map(([tier, title]) => {
    const items = found.filter(c => c.tier === tier).sort((a, b) => a.name.localeCompare(b.name, 'pl'));
    return items.length ? `<div role="group" aria-label="${title}"><h3 aria-hidden="true">${title}</h3>${items.map(c =>
      `<div role="option" id="o-${c.id}" data-id="${c.id}" aria-selected="${c === selected}"><span>${c.name}</span><small>${c.ru}</small></div>`).join('')}</div>` : '';
  }).join('') || '<p>Такого города на карте нет</p>';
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
