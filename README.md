# Poland from above

[Polski](README.pl.md)

Pick any place in Poland and fly over its real terrain, in the browser: at sunrise, above the mist, or in snow. The ground comes from the national lidar survey, the colours from aerial photos, and the sun stands exactly where it stood over that place on that morning.

There is no game engine and no map library, only three.js as a thin layer over WebGL. The interface is in Polish.

**Fly:** https://byterpp.github.io/polska-z-lotu-ptaka/

![Giewont in the Tatras 22 minutes after sunrise](docs/giewont.jpg)

## What you can do

- **Choose a place:** ready flights, the centres of 20 cities with photographed walls, any address ("Opole, Rynek 1"), a search over 4,700 towns, peaks, lakes and castles, or a point on the map.
- **Recognise it:** from close by you see the names of streets, churches and offices.
- **Change the morning:** a June sunrise, an October mist lying in the valleys, or January snow. The slider moves the time from half an hour before sunrise to five hours after it.
- **Take the controls:** steer with the mouse, arrow keys or a finger, then return to the route.
- **Share the view:** the place and the weather are in the address. You can also save a photo.

Space pauses, dragging looks around, the wheel changes the height, `H` hides everything but the view.

![The market square of Wrocław with photographed walls](docs/wroclaw.jpg)
![Kazimierz Dolny on the Vistula in October mist](docs/mgla.jpg)
![Above Morskie Oko in January](docs/snieg.jpg)

## How it works

| Part | Solution |
|---|---|
| Terrain | A quadtree of map tiles, zoom 8 to 18, chosen by their size on screen. All levels download side by side, a coarse tile stays until its children are ready, and new ones blend in |
| Colour | Aerial photos come from different days and have shadows burnt in. Each is corrected to a cloudless satellite mosaic at a scale of 100 m, so the photo gives the detail and the satellite gives the colour |
| Sky | Transmittance, multiple scattering and sky tables after Hillaire (2020), recomputed every frame. Dawn colours are a result, not a palette |
| Mountain shadows | A shadow stored as a height, computed by doubling: 12 passes instead of thousands of steps per ray, one pass a frame, so the flight never stutters. The same map puts shafts of light into the mist |
| Mist | Ray marched at half resolution and accumulated over frames. It lies on a smoothed surface of valley floors, so it fills valleys and leaves peaks above it |
| Trees | Planted where the map has a forest and where the photo shows a crown, coloured from the photo. Spruces, pines, birches, broadleaf trees and bushes grow from rules as models with branches and leaves. Beyond 190 m two triangles take their place, with a picture of the same model taken at the start from 64 directions together with normals and depth, so light falls on them the same way |
| Ground | Sharp aerial photos under the camera, continued by a fine structure of grass, soil, forest floor or cracked rock, chosen by what the photo shows |
| Buildings | Map outlines, with heights, roof shapes and towers from the national survey of 13.4 million buildings, packed into 105 MB. Kraków, Kazimierz Dolny, Opole and Namysłów have full models with real roofs |
| Walls | From photos in the centres of 20 cities: the national 3D mesh slimmed to a fifth of its triangles, with sharp textures only near the camera. Elsewhere a shader draws walls that suit the kind of building: a block of flats, a tenement, a house, a hall, a church |
| Loading | Workers decode heights, compute normals and build meshes, so the flight does not stutter |

**Measured** on an RTX 4070 SUPER at 1920 × 1080: at high quality 7.2 ms a frame over Opole (4 million triangles) and 6 ms over Morskie Oko, 2 to 3 ms at low quality, with the card busy with other computations at the same time. Flat ground gets a sparser grid, mountains the full one. Quality adjusts itself. A first view downloads 40 to 65 MB, up to 120 MB in a photographed centre, more as you fly on.

![Malbork castle over the Nogat](docs/malbork.jpg)

**Simplifications:** trees are planted by rule, not surveyed one by one. Photos of walls do not exist for the whole country: the state has not published them for the centres of Warsaw, Poznań, Opole, Namysłów and Boguszów-Gorce, among others. There the dimensions and roofs are real and the look of the walls is chosen by the kind of building. Buildings newer than the survey have guessed heights. Beyond the border aerial photos are missing (except along Czechia), so the ground there is less sharp. The spires of Opole cathedral were placed by hand.

## Run it

```
npm install
npm run dev            # development server
npm test               # 99 tests of the logic
npm run test:browser   # the real page in Chrome with an invented landscape, needs Chrome
npm run build
```

The browser test compares shadows from the graphics card with a slow calculation on the processor. Scripts in `narzedzia/` rebuild the map of Poland, the list of places, the building survey and the city models.

The building survey and the photographed walls (about 800 MB together) are not on the `main` branch. To have them locally, copy the folders `wysokosci/` and `sciany/` from the `gh-pages` branch to `public/`. The page works without them too, with simpler buildings.

## Data

- Terrain: [Mapterhorn](https://mapterhorn.com/attribution), from GUGiK (Poland), ÚGKK SR (Slovakia), ČÚZK (Czechia) and Copernicus
- Aerial photos: [GUGiK](https://www.geoportal.gov.pl), ČÚZK. Satellite: Copernicus Sentinel-2 through Mapterhorn
- 3D buildings, meshes with photographed walls and addresses: GUGiK. Water, forests, outlines, towers and names: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, through OpenFreeMap and OpenMapTiles
- Place list: [GeoNames](https://www.geonames.org), CC BY 4.0. Outline and rivers on the map: Natural Earth

MIT licence. Libraries: [three.js](https://threejs.org), earcut, meshoptimizer, pbf, vector-tile. Typeface: [Archivo](https://fonts.google.com/specimen/Archivo) (OFL).
