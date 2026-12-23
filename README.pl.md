# Polska z lotu ptaka

[English](README.md)

Wybierz dowolne miejsce w Polsce i przeleć nad jego prawdziwą rzeźbą terenu, w przeglądarce: o wschodzie słońca, nad mgłą albo w śniegu. Teren pochodzi z państwowych pomiarów lidarem, kolory ze zdjęć lotniczych, a słońce stoi dokładnie tam, gdzie stało nad tym miejscem tego ranka.

Bez silnika gier i bez biblioteki map. Jest tylko three.js jako cienka warstwa nad WebGL.

**Leć:** https://byterpp.github.io/polska-z-lotu-ptaka/

![Giewont 22 minuty po wschodzie słońca](docs/giewont.jpg)

## Co można robić

- **Wybrać miejsce:** dziesięć gotowych lotów, wyszukiwarka 4700 miejscowości, szczytów, jezior i zamków albo dowolny punkt na mapie.
- **Zmienić poranek:** czerwcowy wschód, październikowa mgła w dolinach albo styczniowy śnieg. Suwak przesuwa czas od pół godziny przed wschodem do pięciu godzin po nim.
- **Przejąć stery:** myszką, strzałkami albo palcem, a potem wrócić na trasę.
- **Pokazać widok innym:** miejsce i pogoda są w adresie strony. Można też zapisać zdjęcie.

Spacja zatrzymuje lot, przeciąganie pozwala się rozejrzeć, kółko zmienia wysokość, `H` chowa wszystko poza widokiem.

![Kazimierz Dolny w październikowej mgle](docs/mgla.jpg)
![Nad Morskim Okiem w styczniu](docs/snieg.jpg)

## Jak to działa

| Część | Rozwiązanie |
|---|---|
| Teren | Drzewo czwórkowe kafli mapy, poziomy od 8 do 17, wybieranych według wielkości na ekranie. Wszystkie poziomy pobierają się równolegle, większy kafel zostaje, dopóki mniejsze nie są gotowe, a nowe płynnie się pojawiają |
| Kolor | Zdjęcia lotnicze pochodzą z różnych dni i mają wtopione cienie. Każde jest wyrównywane do bezchmurnej mozaiki satelitarnej w skali 100 m: zdjęcie daje szczegół, satelita daje kolor |
| Niebo | Tablice przepuszczalności, wielokrotnego rozpraszania i nieba według Hillaire'a (2020), liczone w każdej klatce. Kolory świtu są wynikiem, a nie paletą |
| Cienie gór | Cień zapisany jako wysokość i liczony podwajaniem: 12 przebiegów zamiast tysięcy kroków na promień. Ta sama mapa daje smugi światła we mgle |
| Mgła | Śledzenie promieni w połowie rozdzielczości, zbierane z kolejnych klatek. Leży na wygładzonej powierzchni den dolin, więc wypełnia doliny, a szczyty zostawia nad sobą |
| Drzewa | Sadzone tam, gdzie mapa ma las i gdzie zdjęcie pokazuje koronę, w kolorze ze zdjęcia |
| Budynki | Obrysy z mapy z wygenerowanymi dachami. Kraków i Kazimierz Dolny mają państwowe modele 3D z prawdziwymi dachami, Gdańsk i Malbork zmierzone wysokości |
| Wczytywanie | Wysokości, normalne i siatki powstają w osobnych wątkach, więc lot się nie zacina |

**Zmierzone** na RTX 4070 SUPER w 1920 × 1080: 5,5 ms na klatkę w wysokiej jakości przy 7,9 mln trójkątów, 1,8 ms w niskiej. Jakość dobiera się sama. Pierwszy widok to około 40 MB pobierania, dalszy lot więcej.

![Zamek w Malborku nad Nogatem](docs/malbork.jpg)

**Uproszczenia:** drzewa są sadzone według reguły, a nie zmierzone pojedynczo. Poza czterema miastami wysokości wielu budynków są zgadywane, bo mapa ich nie zna. Za granicą brakuje zdjęć lotniczych (poza pasem Czech), więc teren jest tam mniej ostry. Wieża zamku w Malborku jest postawiona ręcznie.

## Uruchomienie

```
npm install
npm run dev            # serwer deweloperski
npm test               # 57 testów logiki
npm run test:browser   # prawdziwa strona w Chrome ze zmyślonym terenem, wymaga Chrome
npm run build
```

Test w przeglądarce porównuje cienie z karty graficznej z powolnym obliczeniem na procesorze. Skrypty w `narzedzia/` odtwarzają mapę Polski, spis miejsc i modele miast.

## Dane

- Teren: [Mapterhorn](https://mapterhorn.com/attribution), z GUGiK (Polska), ÚGKK SR (Słowacja), ČÚZK (Czechy) i Copernicusa
- Zdjęcia lotnicze: [GUGiK](https://www.geoportal.gov.pl), ČÚZK. Satelitarne: Copernicus Sentinel-2 przez Mapterhorn
- Budynki 3D: GUGiK. Woda, lasy, obrysy, wieże i nazwy: © autorzy [OpenStreetMap](https://www.openstreetmap.org/copyright), przez OpenFreeMap i OpenMapTiles
- Spis miejsc: [GeoNames](https://www.geonames.org), CC BY 4.0. Granica i rzeki na mapie: Natural Earth

Licencja MIT. Biblioteki: [three.js](https://threejs.org), earcut, pbf, vector-tile. Krój pisma: [Archivo](https://fonts.google.com/specimen/Archivo) (OFL).
