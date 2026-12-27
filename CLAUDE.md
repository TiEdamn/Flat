# Карта «Где мы ищем близняк»

Статическая страница: `npm start` запускает её на http://localhost:8080. `npm run build` пересобирает `data/cities.json`, `zones.geojson`, `shops.geojson`: руками их не править.

## Блок «Воздух и зелень»

Собирается через `npm run build`, руками не править. Первая загрузка воздуха идёт около 10 минут, потом всё берётся из `.cache`.

- Воздух: API GIOŚ, https://api.gios.gov.pl/pjp-api/v1/rest/ (`station/findAll`, `station/sensors/{id}`, `archivalData/getDataBySensor/{id}`). Период: последние полные 12 месяцев с декабря по ноябрь. Берутся станции внутри границы города, среднее по ним. Станция идёт в расчёт, если в каждом сезоне есть хотя бы 60 дней замеров.
- Леса: GUS, показатель P1591. Парки и зелень во дворах: GUS, P3303.
- Нет данных о воздухе: Ostrów Wielkopolski, Lubin, Stargard, Tczew, Świnoujście, Wałcz, Chojnice.
- PM10 и PM2.5 в одном городе могут быть с разных станций (например, в Bielsko-Biała), напрямую их не сравнивать.
- Замеры текущего года предварительные, GIOŚ их ещё проверяет.

## Дома, дорога, паводок, сады, безопасность

Собирается через `npm run build`, руками не править. Чтобы обновить, удалить `.cache`: первая сборка после этого идёт дольше всего.

- Цены домов: реестр сделок RCN, WFS https://mapy.geoportal.gov.pl/wss/service/rcn, слой `ms:budynki`. Берём проданный целиком (доля 1/1) один жилой дом с землёй на свободном рынке, пятно 40–250 м², цена от 50 тыс. zł, в границах зелёной зоны. Близняк от отдельного дома реестр не отличает. Меньше 20 сделок: цену не показываем.
- RCN отвечает только в EPSG:2180 (с 4326 приходит пустой ответ) и обрывает параллельные запросы.
- Паводок: Wody Polskie, WFS https://wody.isok.gov.pl/wss/INSPIRE/INSPIRE_NZ_HY_MZPMRP_WFS, слой `nz-core:HazardArea`, вероятность 0.01. `R2.1`/`M2.1` это река и море, `WZ` это прорыв вала. Доля считается от площади города, без пригородов. У карт в сервисе указан срок действия до 22.12.2025: проверять, не вышли ли новые.
- Машина: OSRM, https://router.project-osrm.org, без пробок. Большой город выбирается по времени в пути.
- Поезд: Transitous, https://api.transitous.org/api/v5/plan, обычный вторник, отправление с 04:00 до 20:00 UTC. Дата лежит в `bigCity.train.date`.
- GUS: ясли P3227, сады P3534, поликлиники P2011, врачи P3173 (повят), преступления P2290 (повят).
- Очереди к врачам: API NFZ (https://api.nfz.gov.pl/app-itl-api/) закрывается от скриптов защитой от ботов, поэтому в карточке только ссылка на поиск.

Пороги фильтра и столбцы таблицы задаёт один список `METRICS` в `app.js`.

## Блок «Документы»

Данные лежат в `data/documents.json` и ведутся руками, сборка их не трогает. Блок рассчитан на человека с дополнительной защитой (ochrona uzupełniająca):

- ДП: polski dokument podróży dla cudzoziemca, выдаёт воевода на 1 год.
- ПМЖ: zezwolenie na pobyt stały.
- Гражданство: только uznanie za obywatela polskiego у воеводы, без nadanie президентом.
- ВНЖ не показываем.

### Как обновить

1. Взять новые средние сроки ПМЖ и записать в `regions[].stayDays`.
2. Проверить места по страницам ужондов и поправить `offices`.
3. Перечитать чаты из раздела «Сроки ДП и гражданства из отзывов» за последние 3–6 месяцев и поправить `dpWait` и `citizenshipWait`: `time` это срок, `basis` это число отзывов и период. Если свежих отзывов нет, поле убрать: карточка сама покажет срок по закону.
4. Проверить `note` и список «Что может измениться».
5. Обновить `updated` и `period`, запустить `npm run check`.

Не добавлять личные сроки и данные: репозиторий лежит на GitHub. Сроки из соцсетей не брать без источника и даты. Имена и ники из чатов сюда не переносить.

### Источники сроков (проверено 26.12.2026)

- ПМЖ, средние по воеводствам: https://krakspire.com/barometer/, вкладка Permanent (данные UdSC). Цифры лежат в HTML страницы, искать `"permanent":{"rows"`. Не путать с Temporary и EU long-term.
- ПМЖ, для сверки: https://mostmedia.pl/nowosci/ile-czeka-sie-na-pobyt-czasowy-staly-i-karte-rezydenta-ue-w-poszczegolnych-wojewodztwach-polski/ и https://migracje.gov.pl
- ДП, до 1 месяца: https://bip.mazowieckie.pl/sprawa-do-zalatwienia/423/wydanie-lub-wymiana-polskiego-dokumentu-podrozy-dla- (это срок по закону, фактические ниже)
- Гражданство, 6 месяцев: https://www.gov.pl/web/mswia/popros-o-uznanie-za-polskiego-obywatela
- Официальных средних по гражданству в разрезе воеводств нет: MSWiA их не ведёт (https://t.me/dzikpic/8866, 17.02.2026).
- Подача на ПМЖ через MOS с 27.04.2026: https://www.gov.pl/web/udsc/info-mos

### Сроки ДП и гражданства из отзывов (собрано 26.12.2026)

Группы открываются в Telegram без вступления. Быстрее всего искать внутри группы по словам «статистика», «отчет», «децизия», «документ подружи», «ПДП». Писать в группы нельзя.

| Источник | Что там | Что взяли |
|---|---|---|
| [@wroclaw_dokument_podrozy](https://t.me/wroclaw_dokument_podrozy) | ДП, Вроцлав | 37 случаев за 26.06–25.12.2026: медиана 14 дней, 34 из 37 не дольше 20, разброс 6–41. Считали от подачи или от окончания старого ДП, если подались раньше, до СМС о готовности. Оттуда же Познань (16.06→19.07.2026, ребёнок 10.04→30.06, «месяц-два»), Гданьск (08.09→25.09.2026), Bielsko-Biała (3 недели, июль), Щецин («до месяца», 05.10) |
| [@obywatelstwopolskie](https://t.me/obywatelstwopolskie) | Гражданство, Вроцлав | Ответ ужонда 05.11.2026: «Aktualnie postępowania trwają 2 lata». Решения: 05.2024→30.11.2026, 10.2024→02.11.2026, 02.2025→09.2026, 05.2025→09.2026, 06.2025→10.2026, часть после жалобы в суд |
| [@obywatelstwopolski](https://t.me/obywatelstwopolski) | Гражданство, темы по воеводствам | Поморское 23.12.2026: 7–9 мес., со штрафами 12–18. Познань 20.12.2026: до 6 мес. Катовице 13.03→07.09.2026. Bielsko-Biała: подача 24.06.2026, продлили до 24.03.2027 |
| [@malopolskadocs](https://t.me/malopolskadocs) | Краков, темы «Гражданство» и General | Гражданство: 10 случаев, 6–10 мес., например 08.04→08.10.2026 и 12.03→17.12.2026. ДП в Nowy Sącz: 08.08→14.09.2026, 19.10→26.11.2026, ещё один около 3 недель |
| [@belarus_gdansk_new](https://t.me/belarus_gdansk_new) | Гданьск | ДП: «за месяц плюс-минус» (03.08.2026), подача почтой. Гражданство, сводка 23.11.2026: половина до 7 мес., 80% до года, 90% до 14 мес. |
| [@belarusyszczecin](https://t.me/belarusyszczecin) | Щецин, тема «Карты, визы» | Гражданство 25.02→18.06.2026. ДП выдают в Щецине (25.06.2026) |
| [@BelPoznan](https://t.me/BelPoznan) | Познань | ДП «плюс-минус месяц» (19.04.2026) |
| [Threads, ветка от 20.09.2026](https://www.threads.com/@artem.aleksandrovv/post/Ddg275QDRz1), [пересказ Dzik Pic](https://t.me/dzikpic/10922) | Гражданство, вся Польша | Познань 25.01→25.05.2026 и 3 мес., Гданьск 30.03→11.09.2026, Быдгощ 2 мес., Щецин около полугода |

Искали и не нашли: ДП в Катовице, Быдгоще, Гожуве и Ополе; гражданство в Гожуве. По гражданству в Ополе отзывы спорят (ужонд обещает до 6 мес., люди пишут о годах), поэтому срок не указан. В Facebook поиск по постам дал только рекламу посредников.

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
- ДП в Koszalin и Katowice: отделы для иностранцев там есть, но ДП отдельно не назван. В карточке у них пометка «лучше уточнить».
- Ближайший филиал для городов без ужонда (Lubin, Świdnica, Ostrów, Kołobrzeg и другие) выбран по географии, кроме Śląskie, где деление по повятам опубликовано.

### Что может измениться

- Сроки по делам о пребывании приостановлены до 04.03.2027 (art. 100d), приостановку уже продлевали.
- Проект MSWiA об ужесточении гражданства (UD491: B2, более долгое проживание) 21.12.2026 ушёл на согласования, ещё не принят.
- Упрощённая выдача ДП беларусам продлена до 30.06.2027, продлевают каждые полгода.
- ДП хотят выдавать на 2–3 года вместо одного, дата не названа.
