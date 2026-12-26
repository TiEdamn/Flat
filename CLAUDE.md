# Карта «Где мы ищем близняк»

Статическая страница: `npm start` запускает её на http://localhost:8080. `npm run build` пересобирает `data/cities.json`, `zones.geojson`, `shops.geojson`: руками их не править.

## Блок «Документы»

Данные лежат в `data/documents.json` и ведутся руками, сборка их не трогает. Блок рассчитан на человека с дополнительной защитой (ochrona uzupełniająca):

- ДП: polski dokument podróży dla cudzoziemca, выдаёт воевода на 1 год.
- ПМЖ: zezwolenie na pobyt stały.
- Гражданство: только uznanie za obywatela polskiego у воеводы, без nadanie президентом.
- ВНЖ не показываем.

### Как обновить

1. Взять новые средние сроки ПМЖ и записать в `regions[].stayDays`.
2. Проверить места по страницам ужондов и поправить `offices`.
3. Проверить `note` и список «Что может измениться».
4. Обновить `updated` и `period`, запустить `npm run check`.

Не добавлять личные сроки и данные: репозиторий лежит на GitHub. Сроки из соцсетей не брать без источника и даты.

### Источники сроков (проверено 26.12.2026)

- ПМЖ, средние по воеводствам: https://krakspire.com/barometer/, вкладка Permanent (данные UdSC). Цифры лежат в HTML страницы, искать `"permanent":{"rows"`. Не путать с Temporary и EU long-term.
- ПМЖ, для сверки: https://mostmedia.pl/nowosci/ile-czeka-sie-na-pobyt-czasowy-staly-i-karte-rezydenta-ue-w-poszczegolnych-wojewodztwach-polski/ и https://migracje.gov.pl
- ДП, до 1 месяца: https://bip.mazowieckie.pl/sprawa-do-zalatwienia/423/wydanie-lub-wymiana-polskiego-dokumentu-podrozy-dla- (средних по регионам не нашли)
- Гражданство, 6 месяцев: https://www.gov.pl/web/mswia/popros-o-uznanie-za-polskiego-obywatela
- Гражданство, 9–12 месяцев на практике: оценка коммерческих справочников по всей стране, например https://formularze.net/sprawy/wniosek-uznanie-obywatelstwa. Официальных средних не нашли.
- Подача на ПМЖ через MOS с 27.04.2026: https://www.gov.pl/web/udsc/info-mos

### Источники мест

| Воеводство | Страницы |
|---|---|
| Dolnośląskie | [ДП](https://przybysz.duw.pl/cudzoziemcy-pobyt/polskie-dokumenty-wydawane-cudzoziemcom/), [ПМЖ](https://przybysz.duw.pl/cudzoziemcy-pobyt/zezwolenia-na-pobyt-staly/), [гражданство](https://www.gov.pl/web/dolnoslaski-uw/uznanie-za-obywatela-polskiego) |
| Wielkopolskie | [ДП](https://migrant.poznan.uw.gov.pl/pl/procedury/polski-dokument-podrozy), [гражданство](https://www.poznan.uw.gov.pl/obywatelstwo-polskie) |
| Pomorskie | [ДП, Gdańsk и Słupsk](https://wsc.gdansk.uw.gov.pl/pl/kontakt), [гражданство](https://www.gov.pl/web/uw-pomorski/obywatelstwo) |
| Śląskie | [отделения для иностранцев](https://www.katowice.uw.gov.pl/usluga/cudzoziemcy/wazne-5), [гражданство](https://www.katowice.uw.gov.pl/usluga/obywatelstwo/uznanie-za-obywatela-polskiego) |
| Małopolskie | [ДП](https://infoopt.pl/polskie-dokumenty-wydawane-cudzoziemcom-2/), [гражданство](https://malopolska.uw.gov.pl/default.aspx?page=uznanie_za_obywatela_polskiego) |
| Zachodniopomorskie | [иностранцы](https://www.gov.pl/web/uw-zachodniopomorski/informacje-dla-cudzoziemcow), [Koszalin](https://www.gov.pl/web/uw-zachodniopomorski/delegatura-w-koszalinie), [гражданство](https://www.gov.pl/web/uw-zachodniopomorski/uznanie-za-obywatela-polskiego2) |
| Kujawsko-Pomorskie | [ДП](https://bip.bydgoszcz.uw.gov.pl/470/inne-dokumenty-wydawane-cudzoziemcom.html), [гражданство](https://bip.bydgoszcz.uw.gov.pl/310/uznanie-za-obywatela-polskiego.html) |
| Lubuskie | [ДП и ПМЖ](https://bip.lubuskie.uw.gov.pl/sprawy_obywatelskie/oddzial-cudzoziemcow), [гражданство](https://bip.lubuskie.uw.gov.pl/sprawy_obywatelskie/Uznanie_za_obywatela_polskiego) |
| Opolskie | [ДП](https://cudzoziemcy.e-wojewoda.pl/pl/procedury/polski-dokument-podrozy), [гражданство](https://www.gov.pl/web/uw-opolski/uznanie-za-obywatela-polskiego) |

### Не подтверждено страницами ужондов

- Место визита по ПМЖ: ужонды пишут только «укажем в вызове». Указан главный офис, местами с вариантом филиала.
- ДП в Szczecin и Koszalin: отделы для иностранцев там есть, но ДП отдельно не назван. То же в Katowice и Bielsko-Biała. В карточке у них пометка «лучше уточнить».
- Ближайший филиал для городов без ужонда (Lubin, Świdnica, Ostrów, Kołobrzeg и другие) выбран по географии, кроме Śląskie, где деление по повятам опубликовано.

### Что может измениться

- Сроки по делам о пребывании приостановлены до 04.03.2027 (art. 100d), приостановку уже продлевали.
- Проект MSWiA об ужесточении гражданства (UD491: B2, более долгое проживание) на декабрь 2026 не принят.
- ДП хотят выдавать на 2–3 года вместо одного, дата не названа.
