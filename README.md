# @kazamap/style

The kazamap style format for [MapLibre](https://maplibre.org/): MapLibre layers that are flat, with short camelCase keys. This package reads the format, converts it to and from MapLibre layers and styles, and validates it.

> Not on npm yet. The API may still change.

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

const style = {
    version: 8,
    sources: { parcels: { type: "vector", url: "https://example.com/parcels.json" } },
    layers: [
        { id: "background", type: "background", color: "#f8f8f8" },
        { id: "area", type: "fill", source: "parcels", sourceLayer: "parcels", color: "#1976d2", opacity: 0.25 },
    ],
} satisfies KazaStyle

// kazamap format -> MapLibre style
map.setStyle(ToMaplibreStyle(style))

// MapLibre style -> the same style with its layers in the kazamap format
const res = await fetch("https://tiles.openfreemap.org/styles/liberty")
ToKazamapStyle(await res.json())
```

`ToMaplibreStyle` also takes a MapLibre style, or one that mixes the two notations. It validates the result with the spec's `validateStyleMin` and throws a `StyleError` when there is a problem, which MapLibre would not load either. A problem outside the layers has `layer: -1` in `issues`.

### Reading a style

There are also functions that read a style: `RepresentativeColor` and `LegendSymbolOf` (what to show in a list or a legend), `ParseZoom` and `ParseData` (zoom and data-driven expressions), `ApplyOpacity` (one opacity for a whole layer), `ResolveTextFont` (fonts that the glyph server has) and `InitialStyle` (a default style for a geometry type).

## Requirements

`@maplibre/maplibre-gl-style-spec` 27.2 or later is a peer dependency, so that it is the same copy as the one your app uses. maplibre-gl itself is not needed, and the package runs in Node.

The package is TypeScript source for now: use it through a bundler, `tsx` or `tsc` (Node does not run TypeScript inside `node_modules`).

## Development

```bash
npm ci
npm run typecheck
npm test                # compares with test/golden.json
npm run test:update     # rewrites test/golden.json after a change made on purpose

# round trip of real MapLibre styles (files or URLs)
STYLES="https://tiles.openfreemap.org/styles/liberty" npm run test:styles
```

## License

[Apache-2.0](LICENSE)
