# Polska z lotu ptaka

[English](README.md)

Wybierz dowolne miejsce w Polsce i przeleć nad jego prawdziwą rzeźbą terenu, w przeglądarce: o wschodzie słońca, nad mgłą albo w śniegu. Teren pochodzi z państwowych pomiarów lidarem, kolory ze zdjęć lotniczych, a słońce stoi dokładnie tam, gdzie stało nad tym miejscem tego ranka.

Bez silnika gier i bez biblioteki map. Jest tylko three.js jako cienka warstwa nad WebGL.

**Leć:** https://byterpp.github.io/polska-z-lotu-ptaka/

![Giewont 22 minuty po wschodzie słońca](docs/giewont.jpg)

## Co można robić

- **Wybrać miejsce:** gotowe loty, centra 20 miast ze ścianami ze zdjęć, dowolny adres („Opole, Rynek 1”), wyszukiwarka 4700 miejscowości, szczytów, jezior i zamków albo punkt na mapie.
- **Rozpoznać okolicę:** z bliska widać nazwy ulic, kościołów i urzędów.
- **Zmienić poranek:** czerwcowy wschód, październikowa mgła w dolinach albo styczniowy śnieg. Suwak przesuwa czas od pół godziny przed wschodem do pięciu godzin po nim.
- **Przejąć stery:** myszką, strzałkami albo palcem, a potem wrócić na trasę.
- **Pokazać widok innym:** miejsce i pogoda są w adresie strony. Można też zapisać zdjęcie.

Spacja zatrzymuje lot, przeciąganie pozwala się rozejrzeć, kółko zmienia wysokość, `H` chowa wszystko poza widokiem.

![Rynek we Wrocławiu ze ścianami ze zdjęć](docs/wroclaw.jpg)
![Kazimierz Dolny w październikowej mgle](docs/mgla.jpg)
![Nad Morskim Okiem w styczniu](docs/snieg.jpg)

## Jak to działa

| Część | Rozwiązanie |
|---|---|
| Teren | Drzewo czwórkowe kafli mapy, poziomy od 8 do 18, wybieranych według wielkości na ekranie. Wszystkie poziomy pobierają się równolegle, większy kafel zostaje, dopóki mniejsze nie są gotowe, a nowe płynnie się pojawiają |
| Kolor | Zdjęcia lotnicze pochodzą z różnych dni i mają wtopione cienie. Każde jest wyrównywane do bezchmurnej mozaiki satelitarnej w skali 100 m: zdjęcie daje szczegół, satelita daje kolor |
| Niebo | Tablice przepuszczalności, wielokrotnego rozpraszania i nieba według Hillaire'a (2020), liczone w każdej klatce. Kolory świtu są wynikiem, a nie paletą |
| Cienie gór | Cień zapisany jako wysokość i liczony podwajaniem: 12 przebiegów zamiast tysięcy kroków na promień, po jednym na klatkę, więc lot się nie zacina. Ta sama mapa daje smugi światła we mgle |
| Mgła | Śledzenie promieni w połowie rozdzielczości, zbierane z kolejnych klatek. Leży na wygładzonej powierzchni den dolin, więc wypełnia doliny, a szczyty zostawia nad sobą |
| Drzewa | Sadzone tam, gdzie mapa ma las i gdzie zdjęcie pokazuje koronę, w kolorze ze zdjęcia. Świerki, sosny, brzozy, drzewa liściaste i krzewy wyrastają z reguł jako modele z gałęziami i liśćmi. Dalej niż 190 m zastępują je dwa trójkąty z obrazkiem tego samego modelu, robionym na starcie z 64 stron razem z normalnymi i głębią, więc światło pada na nie tak samo |
| Grunt | Ostre zdjęcia lotnicze pod kamerą, a na nich faktura trawy, ziemi, ściółki albo spękanej skały, dobrana do tego, co widać na zdjęciu |
| Budynki | Obrysy z mapy, a wysokość, kształt dachu i wieże z państwowego pomiaru 13,4 mln budynków, spakowanego do 105 MB. Kraków, Kazimierz Dolny, Opole i Namysłów mają pełne modele z prawdziwymi dachami |
| Ściany | W centrach 20 miast ze zdjęć: państwowa siatka 3D po odchudzeniu do jednej piątej trójkątów, z ostrymi teksturami tylko blisko kamery. Wszędzie indziej shader rysuje ściany pasujące do rodzaju budynku: blok, kamienicę, dom, halę, kościół |
| Wczytywanie | Wysokości, normalne i siatki powstają w osobnych wątkach, więc lot się nie zacina |

**Zmierzone** na RTX 4070 SUPER w 1920 × 1080: w wysokiej jakości 7,2 ms na klatkę nad Opolem (4 mln trójkątów) i 6 ms nad Morskim Okiem, w niskiej 2 do 3 ms, przy karcie zajętej równolegle innymi obliczeniami. Płaski grunt dostaje rzadszą siatkę, góry pełną. Jakość dobiera się sama. Pierwszy widok to 40 do 65 MB pobierania, w centrum ze zdjęciami do 120 MB, dalszy lot więcej.

![Zamek w Malborku nad Nogatem](docs/malbork.jpg)

**Uproszczenia:** drzewa są sadzone według reguły, a nie zmierzone pojedynczo. Zdjęć ścian nie ma dla całego kraju: państwo nie opublikowało ich między innymi dla centrów Warszawy, Poznania, Opola, Namysłowa i Boguszowa-Gorców. Tam wymiary i dachy są prawdziwe, a wygląd ścian dobrany do rodzaju budynku. Budynki nowsze niż pomiar mają zgadywaną wysokość. Za granicą brakuje zdjęć lotniczych (poza pasem Czech), więc teren jest tam mniej ostry. Iglice katedry w Opolu są postawione ręcznie.

## Uruchomienie

```
npm install
npm run dev            # serwer deweloperski
npm test               # 99 testów logiki
npm run test:browser   # prawdziwa strona w Chrome ze zmyślonym terenem, wymaga Chrome
npm run build
```

Test w przeglądarce porównuje cienie z karty graficznej z powolnym obliczeniem na procesorze. Skrypty w `narzedzia/` odtwarzają mapę Polski, spis miejsc, pomiar budynków i modele miast.

Pomiar budynków i ściany ze zdjęć (razem ok. 800 MB) nie są w gałęzi `main`. Żeby mieć je u siebie, skopiuj foldery `wysokosci/` i `sciany/` z gałęzi `gh-pages` do `public/`. Bez nich strona też działa, tylko z prostszymi budynkami.

## Dane

- Teren: [Mapterhorn](https://mapterhorn.com/attribution), z GUGiK (Polska), ÚGKK SR (Słowacja), ČÚZK (Czechy) i Copernicusa
- Zdjęcia lotnicze: [GUGiK](https://www.geoportal.gov.pl), ČÚZK. Satelitarne: Copernicus Sentinel-2 przez Mapterhorn
- Budynki 3D, siatki ze zdjęciami ścian i adresy: GUGiK. Woda, lasy, obrysy, wieże i nazwy: © autorzy [OpenStreetMap](https://www.openstreetmap.org/copyright), przez OpenFreeMap i OpenMapTiles
- Spis miejsc: [GeoNames](https://www.geonames.org), CC BY 4.0. Granica i rzeki na mapie: Natural Earth

Licencja MIT. Biblioteki: [three.js](https://threejs.org), earcut, meshoptimizer, pbf, vector-tile. Krój pisma: [Archivo](https://fonts.google.com/specimen/Archivo) (OFL).
