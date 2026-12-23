# Poland from above

[Polski](README.pl.md)

Pick any place in Poland and fly over its real terrain, in the browser: at sunrise, above the mist, or in snow. The ground comes from the national lidar survey, the colours from aerial photos, and the sun stands exactly where it stood over that place on that morning.

There is no game engine and no map library, only three.js as a thin layer over WebGL. The interface is in Polish.

**Fly:** https://byterpp.github.io/polska-z-lotu-ptaka/

![Giewont in the Tatras 22 minutes after sunrise](docs/giewont.jpg)

## What you can do

- **Choose a place:** ten ready flights, a search over 4,700 towns, peaks, lakes and castles, or any point on the map.
- **Change the morning:** a June sunrise, an October mist lying in the valleys, or January snow. The slider moves the time from half an hour before sunrise to five hours after it.
- **Take the controls:** steer with the mouse, arrow keys or a finger, then return to the route.
- **Share the view:** the place and the weather are in the address. You can also save a photo.

Space pauses, dragging looks around, the wheel changes the height, `H` hides everything but the view.

![Kazimierz Dolny on the Vistula in October mist](docs/mgla.jpg)
![Above Morskie Oko in January](docs/snieg.jpg)

## How it works

| Part | Solution |
|---|---|
| Terrain | A quadtree of map tiles, zoom 8 to 17, chosen by their size on screen. All levels download side by side, a coarse tile stays until its children are ready, and new ones blend in |
| Colour | Aerial photos come from different days and have shadows burnt in. Each is corrected to a cloudless satellite mosaic at a scale of 100 m, so the photo gives the detail and the satellite gives the colour |
| Sky | Transmittance, multiple scattering and sky tables after Hillaire (2020), recomputed every frame. Dawn colours are a result, not a palette |
| Mountain shadows | A shadow stored as a height, computed by doubling: 12 passes instead of thousands of steps per ray. The same map puts shafts of light into the mist |
| Mist | Ray marched at half resolution and accumulated over frames. It lies on a smoothed surface of valley floors, so it fills valleys and leaves peaks above it |
| Trees | Planted where the map has a forest and where the photo shows a crown, coloured from the photo |
| Buildings | Map outlines with generated roofs. Kraków and Kazimierz Dolny use national 3D models with real roofs, Gdańsk and Malbork surveyed heights |
| Loading | Workers decode heights, compute normals and build meshes, so the flight does not stutter |

**Measured** on an RTX 4070 SUPER at 1920 × 1080: 5.5 ms a frame at high quality with 7.9 million triangles, 1.8 ms at low quality. Quality adjusts itself. A first visit downloads about 40 MB for one view, more as you fly on.

![Malbork castle over the Nogat](docs/malbork.jpg)

**Simplifications:** trees are planted by rule, not surveyed one by one. Outside the four cities many building heights are guesses, because the map does not know them. Beyond the border aerial photos are missing (except along Czechia), so the ground there is less sharp. The tower of Malbork castle was placed by hand.

## Run it

```
npm install
npm run dev            # development server
npm test               # 63 tests of the logic
npm run test:browser   # the real page in Chrome with an invented landscape, needs Chrome
npm run build
```

The browser test compares shadows from the graphics card with a slow calculation on the processor. Scripts in `narzedzia/` rebuild the map of Poland, the list of places and the city models.

## Data

- Terrain: [Mapterhorn](https://mapterhorn.com/attribution), from GUGiK (Poland), ÚGKK SR (Slovakia), ČÚZK (Czechia) and Copernicus
- Aerial photos: [GUGiK](https://www.geoportal.gov.pl), ČÚZK. Satellite: Copernicus Sentinel-2 through Mapterhorn
- 3D buildings: GUGiK. Water, forests, outlines, towers and names: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, through OpenFreeMap and OpenMapTiles
- Place list: [GeoNames](https://www.geonames.org), CC BY 4.0. Outline and rivers on the map: Natural Earth

MIT licence. Libraries: [three.js](https://threejs.org), earcut, pbf, vector-tile. Typeface: [Archivo](https://fonts.google.com/specimen/Archivo) (OFL).
