// The built package (npm run build first), imported by its name and run in Node without maplibre-gl on the way: npm run test:package.
// The other tests read src, so they do not see a wrong path in "exports" or a declaration file that does not resolve.

import assert from "node:assert/strict"
import { type KazaStyle, StyleError, ToMaplibreStyle } from "@kazamap/style"
import { AddLayers, LoadKazamapMap, SetBasemap, SetStyle } from "@kazamap/style/maplibre"

/** Fails to compile when T is any, which is what a type becomes when its declaration file is not found */
type NotAny<T> = 0 extends 1 & T ? never : T
const style: NotAny<KazaStyle> = { version: 8, sources: {}, layers: [{ id: "background", type: "background", color: "#f8f8f8" }] }
const setStyle: NotAny<typeof SetStyle> = SetStyle

assert.deepEqual(ToMaplibreStyle(style).layers, [{ id: "background", type: "background", paint: { "background-color": "#f8f8f8" } }])
for (const f of [AddLayers, LoadKazamapMap, SetBasemap]) assert.equal(typeof f, "function")

// Both entries share one StyleError, so that instanceof works on what the adapter throws
const map = { setStyle: () => assert.fail("the map must not change") } as unknown as Parameters<typeof SetStyle>[0]
assert.throws(() => setStyle(map, { version: 8, sources: {}, layers: [{ id: "a", type: "nope" }] }), StyleError)
