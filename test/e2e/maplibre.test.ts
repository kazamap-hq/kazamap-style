// The adapter on a real map. Everything is drawn from inline data and the map's pixels are compared, so nothing is fetched.

import type { StyleSpecification } from "maplibre-gl"
import { Map as MaplibreMap } from "maplibre-gl"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AddLayers, LoadKazamapLayer, LoadKazamapMap, SetBasemap, SetStyle } from "../../src/maplibre"
import { type KazaStyle, StyleError } from "../../src"

const box = (west: number, south: number, east: number, north: number) => ({
    type: "geojson" as const,
    data: { type: "Feature" as const, properties: { rank: 3 }, geometry: { type: "Polygon" as const, coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] } },
})
const LAND = box(-20, -15, 5, 15)
const PARCELS = box(-5, -10, 20, 10)

const DAY: KazaStyle = {
    version: 8,
    sources: { land: LAND },
    layers: [
        { id: "background", type: "background", color: "#cce0ff" },
        { id: "land", type: "fill", source: "land", color: "#e0e8c8" },
    ],
}
const NIGHT: KazaStyle = {
    version: 8,
    sources: { land: LAND },
    layers: [
        { id: "background", type: "background", color: "#101820" },
        { id: "ground", type: "fill", source: "land", color: "#304030" },
        { id: "coast", type: "line", source: "land", color: "#ffffff", width: 2 },
    ],
}
const AREA = { id: "area", type: "fill", color: "#d02020", opacity: 0.5 } as const
const OUTLINE = { id: "outline", type: "line", color: "#000000", width: ["interpolate", ["linear"], ["zoom"], 0, 1, 4, 9], cap: "round" } as const

const maps: MaplibreMap[] = []
const urls: string[] = []

const open = (style?: StyleSpecification) => {
    const container = document.createElement("div")
    container.style.cssText = "position:absolute;left:0;top:0;width:400px;height:300px"
    document.body.append(container)
    const map = new MaplibreMap({ container, style, center: [0, 0], zoom: 2, fadeDuration: 0, attributionControl: false, canvasContextAttributes: { preserveDrawingBuffer: true } })
    maps.push(map)
    return map
}
const opened = async (style: StyleSpecification = { version: 8, sources: {}, layers: [] }) => {
    const map = open(style)
    await map.once("load")
    return map
}
const drawn = async (map: MaplibreMap) => {
    const idle = map.once("idle")
    map.triggerRepaint()
    await idle
}
const pixels = async (map: MaplibreMap) => {
    await drawn(map)
    return map.getCanvas().toDataURL()
}
/** The color in the middle of the map, over both boxes */
const middle = async (map: MaplibreMap) => {
    await drawn(map)
    const source = map.getCanvas()
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 1
    const context = canvas.getContext("2d")!
    context.drawImage(source, source.width / 2, source.height / 2, 1, 1, 0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
}
const urlOf = (doc: unknown) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc)], { type: "application/json" }))
    urls.push(url)
    return url
}
const ids = (map: MaplibreMap) => map.getStyle().layers.map(l => l.id)
const errorOf = (map: MaplibreMap) => map.once("error").then(e => (e as unknown as { error: unknown }).error)

afterEach(() => {
    for (const map of maps.splice(0)) {
        const container = map.getContainer()
        map.remove()
        container.remove()
    }
    urls.splice(0).forEach(u => URL.revokeObjectURL(u))
    vi.restoreAllMocks()
})

/** DAY with AREA and OUTLINE over it, written by hand for MapLibre */
const EXPECTED: StyleSpecification = {
    version: 8,
    sources: { land: LAND, parcels: PARCELS },
    layers: [
        { id: "background", type: "background", paint: { "background-color": "#cce0ff" } },
        { id: "land", type: "fill", source: "land", paint: { "fill-color": "#e0e8c8" } },
        { id: "area", type: "fill", source: "parcels", paint: { "fill-color": "#d02020", "fill-opacity": 0.5 } },
        { id: "outline", type: "line", source: "parcels", layout: { "line-cap": "round" }, paint: { "line-color": "#000000", "line-width": ["interpolate", ["linear"], ["zoom"], 0, 1, 4, 9] } },
    ],
}

describe("draws the same as a MapLibre style", () => {
    it("SetStyle and AddLayers", async () => {
        const expected = await pixels(await opened(EXPECTED))
        const map = await opened()
        const blank = await pixels(map)

        SetStyle(map, { ...DAY, sources: { ...DAY.sources, parcels: PARCELS }, layers: [...DAY.layers, { ...AREA, source: "parcels" }, { ...OUTLINE, source: "parcels" }] })
        expect(await pixels(map)).toBe(expected)
        expect(expected).not.toBe(blank)

        SetStyle(map, DAY)
        expect(await pixels(map)).not.toBe(expected)
        map.addSource("parcels", PARCELS)
        expect(AddLayers(map, [AREA, OUTLINE], { source: "parcels" })).toEqual(["area", "outline"])
        expect(await pixels(map)).toBe(expected)
    })

    it("SetStyle on a map created without a style, and from a URL", async () => {
        const expected = await pixels(await opened(EXPECTED))
        const map = open()
        SetStyle(map, urlOf(EXPECTED))
        await map.once("load")
        expect(await pixels(map)).toBe(expected)
    })
})

describe("SetBasemap", () => {
    it("keeps what was added, and draws it over the new basemap", async () => {
        const map = await opened()
        SetBasemap(map, DAY)
        map.addSource("parcels", PARCELS)
        map.addSource("unused", PARCELS)
        AddLayers(map, [AREA], { source: "parcels" })
        map.addLayer({ id: "direct", type: "line", source: "parcels" })
        const day = await middle(map)

        SetBasemap(map, NIGHT)
        expect(ids(map)).toEqual(["background", "ground", "coast", "area", "direct"])
        expect(Object.keys(map.getStyle().sources).sort()).toEqual(["land", "parcels", "unused"])
        const night = await middle(map)
        expect(night).not.toEqual(day)
        expect(night[0]).toBeGreaterThan(night[2] + 50) // AREA's red over the dark ground

        SetBasemap(map, DAY)
        expect(ids(map)).toEqual(["background", "land", "area", "direct"])
        expect(await middle(map)).toEqual(day)
    })

    it("keeps what AddLayers added to a style that was set in another way", async () => {
        const map = await opened({ ...EXPECTED, layers: EXPECTED.layers.slice(0, 2) })
        AddLayers(map, [AREA], { source: "parcels" })
        SetBasemap(map, NIGHT)
        expect(ids(map)).toEqual(["background", "ground", "coast", "area"])

        // A plain setStyle starts over: its layers are not taken for added ones
        map.setStyle({ ...EXPECTED, layers: EXPECTED.layers.map(l => ({ ...l, id: `other-${l.id}` })) })
        SetBasemap(map, NIGHT)
        expect(ids(map)).toEqual(["background", "ground", "coast"])
    })

    it("keeps a source of the old basemap while an added layer draws from it, and its glyphs", async () => {
        const map = await opened()
        const glyphs = "https://glyphs.invalid/{fontstack}/{range}.pbf"
        SetBasemap(map, { ...DAY, glyphs })
        AddLayers(map, [{ ...AREA, id: "on-land" }], { source: "land" })
        SetBasemap(map, { version: 8, sources: {}, layers: [NIGHT.layers[0]] })
        expect(ids(map)).toEqual(["background", "on-land"])
        expect(Object.keys(map.getStyle().sources)).toEqual(["land"])
        expect(map.getStyle().glyphs).toBe(glyphs)
        AddLayers(map, [AREA], { source: "land", before: "on-land" })
        expect(ids(map)).toEqual(["background", "area", "on-land"])
    })

    it("works when MapLibre rebuilds the style, and while a style is loading", async () => {
        const map = await opened()
        SetBasemap(map, DAY)
        map.addSource("parcels", PARCELS)
        AddLayers(map, [AREA], { source: "parcels" })
        const setBasemap = async (doc: KazaStyle, options = {}) => {
            const loaded = map.once("style.load")
            SetBasemap(map, doc, options)
            await loaded
        }
        await setBasemap(NIGHT, { diff: false })
        expect(ids(map)).toEqual(["background", "ground", "coast", "area"])

        SetBasemap(map, DAY, { diff: false })
        expect(map.getStyle()).toBeUndefined() // still loading
        SetBasemap(map, NIGHT)
        await vi.waitFor(() => expect(map.getStyle() && ids(map)).toEqual(["background", "ground", "coast", "area"]))
    })

    it("reads a URL, and gives transformStyle the merged style", async () => {
        const map = await opened()
        SetBasemap(map, DAY)
        map.addSource("parcels", PARCELS)
        AddLayers(map, [AREA], { source: "parcels" })
        const seen: string[][] = []
        SetBasemap(map, urlOf(NIGHT), {
            transformStyle: (_previous, next) => {
                seen.push(next.layers.map(l => l.id))
                return { ...next, layers: next.layers.filter(l => l.id !== "coast") }
            },
        })
        await vi.waitFor(() => expect(ids(map)).toEqual(["background", "ground", "area"]))
        expect(seen).toEqual([["background", "ground", "coast", "area"]])
    })

    it("does not change the map when an id is used by both, or the document has a problem", async () => {
        const map = await opened()
        SetBasemap(map, DAY)
        map.addSource("parcels", PARCELS)
        AddLayers(map, [{ ...AREA, id: "coast" }], { source: "parcels" })
        const before = map.getStyle()
        expect(() => SetBasemap(map, NIGHT)).toThrow("a layer added to the map already has the id \"coast\"")
        expect(() => SetBasemap(map, { ...DAY, sources: { ...DAY.sources, parcels: LAND } })).toThrow("sources.parcels")
        const broken = { ...DAY, layers: [{ id: "a", type: "background", color: 3 }] }
        expect(() => SetBasemap(map, broken)).toThrow(StyleError)
        expect(() => SetStyle(map, broken)).toThrow(StyleError)
        expect(map.getStyle()).toEqual(before)

        // From a URL the problem is known later
        for (const set of [() => SetBasemap(map, urlOf(NIGHT)), () => SetBasemap(map, urlOf(broken)), () => SetStyle(map, urlOf(broken))]) {
            const error = errorOf(map)
            set()
            expect(await error).toBeInstanceOf(StyleError)
            expect(map.getStyle()).toEqual(before)
        }
        const logged = vi.spyOn(console, "error").mockImplementation(() => {})
        SetBasemap(map, urlOf(broken))
        await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.any(StyleError)))
    })
})

describe("AddLayers", () => {
    it("adds none when one of them has a problem", async () => {
        const map = await opened()
        SetBasemap(map, DAY)
        const before = ids(map)
        const add = (layer: object, options: object = {}) => () => AddLayers(map, [AREA, layer], { source: "land", ...options })
        expect(add({ id: "b", type: "line", width: "wide" })).toThrow("layers[1].width")
        expect(add({ id: "b", type: "line", gradient: ["interpolate", ["linear"], ["line-progress"], 0, "red", 1, "blue"] })).toThrow("lineMetrics")
        expect(add(AREA)).toThrow("duplicate layer id")
        expect(add({ id: "land", type: "line" })).toThrow("the map already has a layer \"land\"")
        expect(add({ id: "b", type: "line" }, { source: "nowhere" })).toThrow("Source \"nowhere\" is not on the map")
        expect(add({ id: "b", type: "line" }, { before: "nowhere" })).toThrow("Layer \"nowhere\" (before) is not on the map")
        expect(ids(map)).toEqual(before)
        expect(() => AddLayers(open(), [AREA], { source: "land" })).toThrow("not loaded")
    })
})

describe("LoadKazamapMap, LoadKazamapLayer", () => {
    const SERVER = "https://map.example.com"
    const exported = <T extends object>(kind: string, doc: T, issues: object[] = []) => ({ ...doc, metadata: { "kazamap:export": { kind, issues } } })
    /** Answers in JSON5, as kazamap does */
    const answer = (doc: unknown, status = 200) => {
        const fetched = vi.fn<typeof fetch>(async () => new Response(`// a comment\n${JSON.stringify(doc).replace(/"version":/, "version:")}`, { status }))
        vi.stubGlobal("fetch", fetched)
        return fetched
    }
    const LAYER = exported("layer", { version: 8, glyphs: "https://map.example.com/fonts/{fontstack}/{range}.pbf", sources: { "kz-a": PARCELS }, layers: [{ ...AREA, id: "kz-a-fill", source: "kz-a" }] })
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

    it("loads a map by uid, the same as SetStyle, with its saved view", async () => {
        const doc = exported("map", { ...NIGHT, center: [10, 5], zoom: 3 })
        const fetched = answer(doc)
        const container = document.createElement("div")
        container.style.cssText = "position:absolute;left:0;top:0;width:400px;height:300px"
        document.body.append(container)
        const map = new MaplibreMap({ container, fadeDuration: 0, canvasContextAttributes: { preserveDrawingBuffer: true } })
        maps.push(map)
        const request = { headers: { "X-Test": "1" } }
        await LoadKazamapMap(map, { server: `${SERVER}/`, uid: "ABCD-1", request })
        expect(fetched).toHaveBeenCalledExactlyOnceWith(`${SERVER}/api/maps/ABCD-1/style.json5`, request)
        await map.once("load")
        expect(ids(map)).toEqual(["background", "ground", "coast"])
        expect([map.getCenter().lng, map.getCenter().lat, map.getZoom()]).toEqual([10, 5, 3])
    })

    it("adds a layer by the token of a public link, and SetBasemap keeps it", async () => {
        const fetched = answer(LAYER)
        const map = await opened()
        SetStyle(map, DAY)
        expect(await LoadKazamapLayer(map, { server: SERVER, token: "tok", before: "land" })).toEqual(["kz-a-fill"])
        expect(fetched.mock.calls[0][0]).toBe(`${SERVER}/api/public/tok/style.json5`)
        expect(ids(map)).toEqual(["background", "kz-a-fill", "land"])
        expect(map.getStyle().glyphs).toBe(LAYER.glyphs)
        SetBasemap(map, NIGHT)
        expect(ids(map)).toEqual(["background", "ground", "coast", "kz-a-fill"])
        await expect(LoadKazamapLayer(map, { server: SERVER, token: "tok" })).rejects.toThrow("already has a layer")
    })

    it("keeps the glyphs the map has, and refuses another source with the same id", async () => {
        answer(LAYER)
        const glyphs = "https://own.example/{fontstack}/{range}.pbf"
        const map = await opened({ version: 8, glyphs, sources: {}, layers: [] })
        await LoadKazamapLayer(map, { server: SERVER, uid: "L" })
        expect(map.getStyle().glyphs).toBe(glyphs)
        const other = await opened({ version: 8, sources: { "kz-a": LAND }, layers: [] })
        await expect(LoadKazamapLayer(other, { server: SERVER, uid: "L" })).rejects.toThrow("another source")
        expect(ids(other)).toEqual([])
    })

    it("rejects without touching the map, and does not repeat the token", async () => {
        const map = await opened()
        SetStyle(map, DAY)
        const before = map.getStyle()
        answer({ result: false, reason: "public_url_required" }, 409)
        await expect(LoadKazamapMap(map, { server: SERVER, token: "secret-token" })).rejects.toThrow(/^(?!.*secret-token).*409 public_url_required$/)
        answer(LAYER)
        await expect(LoadKazamapMap(map, { server: SERVER, token: "t" })).rejects.toThrow("Use LoadKazamapLayer")
        answer(DAY)
        await expect(LoadKazamapMap(map, { server: SERVER, token: "t" })).rejects.toThrow("not a style of kazamap")
        vi.stubGlobal("fetch", async () => new Response("<html></html>"))
        await expect(LoadKazamapMap(map, { server: SERVER, token: "t" })).rejects.toThrow("not a style of kazamap")
        await expect(LoadKazamapMap(map, { server: SERVER } as never)).rejects.toThrow("either uid or token")
        expect(map.getStyle()).toEqual(before)
    })

    it("warns about what kazamap left out", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
        answer({ ...LAYER, metadata: { "kazamap:export": { kind: "layer", issues: [{ level: "warning", message: "left out" }, { level: "info", message: "fine" }] } } })
        await LoadKazamapLayer(await opened(), { server: SERVER, uid: "L" })
        expect(warn.mock.calls).toEqual([["[kazamap] left out"]])
    })
})
