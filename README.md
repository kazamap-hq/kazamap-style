# @kazamap/style

The kazamap style format for [MapLibre](https://maplibre.org/): MapLibre layers that are flat, with short camelCase keys. This package reads the format, converts it to and from MapLibre layers and styles, and validates it.

```bash
npm install @kazamap/style maplibre-gl
```

> Version 0.x: the API may still change.

```ts
// MapLibre
{ id: "road", type: "line", source: "s", "source-layer": "road", minzoom: 8,
  layout: { "line-cap": "round" },
  paint: { "line-color": "#f5b800", "line-width": 2 } }

// kazamap
{ id: "road", type: "line", minZoom: 8, cap: "round", color: "#f5b800", width: 2 }
```

## The format

- `paint` and `layout` are gone: their properties sit directly on the layer.
- The prefix that repeats the layer type is dropped (`line-color` → `color`). Other prefixes stay (`text-color` of a symbol → `textColor`). When dropping it would collide with another key, it stays.
- Keys are camelCase (`fill-outline-color` → `outlineColor`, `minzoom` → `minZoom`).
- `visibility` is a boolean, or an expression.
- `source` and `sourceLayer` may be left out, as above: they are given when the layers are converted.
- Values are those of the MapLibre style spec. Expressions are written as they are.

The names come from the spec that `@maplibre/maplibre-gl-style-spec` ships, not from a table written by hand, so a new property of the spec can be used as soon as that package has it.

MapLibre's own notation is read too, and the two can be mixed in one layer, so a layer copied from a MapLibre style works unchanged. Writing the same property twice (`color` and `paint["line-color"]`) is an error, even with the same value.

## Usage

There are three ways in, from the smallest piece to the largest:

- [Layers](#layers) of your own, for a source you already have
- [Whole styles](#whole-styles), such as a basemap
- [Maps and layers saved in kazamap](#maps-and-layers-saved-in-kazamap)

### Layers

A page with a basemap and two layers of its own. `#map` is an element with a height (with Vite, see [Requirements](#requirements) for the worker of maplibre-gl):

```ts
import { AddLayers, SetBasemap } from "@kazamap/style/maplibre"
import { Map } from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"

const map = new Map({ container: "map", center: [139.75, 35.68], zoom: 12 })
SetBasemap(map, "https://tiles.openfreemap.org/styles/liberty")

map.once("load", () => {
    map.addSource("area", {
        type: "geojson",
        data: { type: "Polygon", coordinates: [[[139.74, 35.67], [139.77, 35.67], [139.77, 35.69], [139.74, 35.69], [139.74, 35.67]]] },
    })
    AddLayers(map, [
        { id: "fill", type: "fill", color: "#1976d2", opacity: 0.25 },
        { id: "outline", type: "line", color: "#1976d2", width: ["interpolate", ["linear"], ["zoom"], 10, 1, 16, 4] },
    ], { source: "area" })
})
```

[On a MapLibre map](#on-a-maplibre-map) has the rest of these functions. Without a map (in Node, or to call `map.addLayer` yourself), convert the layers:

```ts
import { NormalizeLayer, ToMaplibreLayers, ValidateLayers } from "@kazamap/style"

const layers = [
    { id: "area", type: "fill", color: "#1976d2", opacity: 0.25 },
    { id: "outline", type: "line", color: "#1976d2", width: 1.25 },
]

// kazamap format -> MapLibre layers. The source is given here, not in the layers
for (const layer of ToMaplibreLayers(layers, { sourceId: "parcels", sourceLayer: "parcels" })) map.addLayer(layer)

// MapLibre format (or a mix) -> kazamap format
NormalizeLayer({ id: "a", type: "line", paint: { "line-color": "#f00" } }) // { id: "a", type: "line", color: "#f00" }

// Problems, with their position in kazamap keys: [{ layer: 0, path: ["color"], code: "spec", message: "..." }]
ValidateLayers([{ id: "a", type: "line", color: 3 }])
```

`NormalizeLayer` and `ToMaplibreLayers` throw a `StyleError` (its `issues` has the list) when a layer has no known `type` or writes a property twice. A key that is not in the spec is kept in the kazamap format; `ToMaplibreLayers` leaves it out and says so with `console.warn`.

### Whole styles

A style document can have its layers in the kazamap format. Only `layers` changes: `version`, `sources`, `glyphs`, `sprite`, `terrain` and everything else outside it are written exactly as in MapLibre, and each layer names its own `source` and `sourceLayer`.

```ts
import { type KazaStyle, ToKazamapStyle, ToMaplibreStyle } from "@kazamap/style"
import { Map } from "maplibre-gl"

const style = {
    version: 8,
    center: [139.75, 35.68],
    zoom: 10,
    sources: { openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
    layers: [
        { id: "background", type: "background", color: "#f8f8f8" },
        { id: "water", type: "fill", source: "openmaptiles", sourceLayer: "water", color: "#a0c8f0" },
        { id: "road", type: "line", source: "openmaptiles", sourceLayer: "transportation", minZoom: 8, cap: "round", color: "#f5b800", width: 2 },
    ],
} satisfies KazaStyle

// kazamap format -> MapLibre style
const map = new Map({ container: "map", style: ToMaplibreStyle(style) })

// MapLibre style -> the same style with its layers in the kazamap format
const res = await fetch("https://tiles.openfreemap.org/styles/liberty")
console.log(ToKazamapStyle(await res.json()).layers)
```

`ToMaplibreStyle` also takes a MapLibre style, or one that mixes the two notations. It validates the result with the spec's `validateStyleMin` and throws a `StyleError` when there is a problem, which MapLibre would not load either. A problem outside the layers has `layer: -1` in `issues`.

### On a MapLibre map

`@kazamap/style/maplibre` has thin functions for a map of maplibre-gl. They use its public API only; nothing is patched.

```ts
// Another basemap under the layers of the first example
SetBasemap(map, "https://tiles.openfreemap.org/styles/dark")
```

- `SetStyle(map, style, options?)` converts a whole style and gives it to `map.setStyle`. Everything on the map is replaced.
- `SetBasemap(map, style, options?)` replaces the basemap and keeps the layers and sources added after it, on top of the new one. That is everything that did not come with the last `SetStyle` or `SetBasemap`. If the current style was set in another way (the `style` option of `Map`, `map.setStyle`), only the layers added with `AddLayers` are kept, with their sources. The icons of the old basemap's sprite go with it.
- `AddLayers(map, layers, { source, sourceLayer?, before? })` adds layers that draw a source already on the map, and returns their ids. If one has a problem, none is added.
- `GlyphRouter(glyphs, served, basemapGlyphs)` makes a `transformRequest` for when your labels and those of the basemap use fonts from two servers, since a style can have only one `glyphs`.

`SetStyle` and `SetBasemap` take a style in either notation, or the URL of one. The options are those of `map.setStyle`; `diff` is on by default. A problem throws a `StyleError` before the map changes. When it is found only later (a style from a URL), the map stays as it is and fires its `error` event.

`SetBasemap` writes the ids of the basemap in the style's `metadata` (`kazamap:basemap`), and `AddLayers` marks its layers there (`kazamap:added`).

Protocols are not registered for you. If your sources use `pmtiles://` or `cog://`, install the package and add it before the map is created:

```ts
import * as maplibregl from "maplibre-gl"

// npm install pmtiles
import { Protocol } from "pmtiles"
maplibregl.addProtocol("pmtiles", new Protocol().tile)

// npm install @geomatico/maplibre-cog-protocol
import { cogProtocol } from "@geomatico/maplibre-cog-protocol"
maplibregl.addProtocol("cog", cogProtocol)
```

### Maps and layers saved in kazamap

If you run [kazamap](https://github.com/kazamap-hq/kazamap), these read what was saved there.

```ts
import { LoadKazamapMap } from "@kazamap/style/maplibre"
import { Map } from "maplibre-gl"

// The whole map with its basemap, from a public link (https://map.example.com/p/<token>)
const map = new Map({ container: "map" })
await LoadKazamapMap(map, { server: "https://map.example.com", token: "<token>" })
```

```ts
import { LoadKazamapLayer } from "@kazamap/style/maplibre"
import { Map } from "maplibre-gl"

// One layer, on a map of your own. Its style must be loaded first
const map = new Map({ container: "map", style: "https://tiles.openfreemap.org/styles/liberty" })
map.once("load", async () => {
    await LoadKazamapLayer(map, { server: "https://map.example.com", token: "<token>" })
})
```

- With `token`, the part after `/p/` of a public link, no sign-in is needed, and it works from a page on any site.
- With `uid` instead, kazamap checks who asks, as on its own screen. The page must be on the same site as kazamap, or its `cors` setting must allow it. `request` is passed on to `fetch` (headers, signal). Do not put an API key in a page that others can open: they can take it.
- `LoadKazamapMap` also takes the options of `map.setStyle`. `LoadKazamapLayer` returns the ids it added; `SetBasemap` keeps them.
- They reject when the map or layer cannot be read. The map then stays as it is. What kazamap had to leave out is a warning in the console.

### Reading a style

There are also functions that read a style: `RepresentativeColor` and `LegendSymbolOf` (what to show in a list or a legend), `ParseZoom` and `ParseData` (zoom and data-driven expressions), `ApplyOpacity` (one opacity for a whole layer), `ResolveTextFont` (fonts that the glyph server has) and `InitialStyle` (a default style for a geometry type).

## Requirements

`@maplibre/maplibre-gl-style-spec` 27.2 or later is a peer dependency, so that it is the same copy as the one your app uses. maplibre-gl is needed only for `@kazamap/style/maplibre` (6.21 or later, the first with that version of the spec); the rest runs in Node without it.

The package is ES modules only, with type declarations.

maplibre-gl 6 loads its worker from a file next to it, which Vite does not copy ("Worker failed to load"). Give it the address once, before the first map:

```ts
import { setWorkerUrl } from "maplibre-gl"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"

setWorkerUrl(workerUrl)
```

## Development

```bash
npm ci
npm run typecheck
npm run build           # dist/, what npm gets
npm run test:package    # the built package, imported by its name in Node
npm test                # compares with test/golden.json
npm run test:update     # rewrites test/golden.json after a change made on purpose

# the MapLibre adapter on a real map in Chromium
npx playwright install chromium
npm run test:e2e

# round trip of real MapLibre styles (files or URLs)
STYLES="https://tiles.openfreemap.org/styles/liberty" npm run test:styles
```

### Releasing

`scripts/release.sh prepare [patch|minor|major]` opens the pull request that raises the version. After it is merged, `scripts/release.sh publish` tags main, which stages the version on npm, and says what to do next.

A change to the format itself (a key that is written differently from before) is a major version.

## License

[Apache-2.0](LICENSE)
