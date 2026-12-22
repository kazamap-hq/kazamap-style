// Golden test of the kazamap style format. The results are compared with golden.json; after a change made on purpose, rewrite it with
// `npm run test:update` and read the diff.
//
// - Name mapping table (built from latest: names with the prefix dropped, names kept, old-name reading, camelCase).
//   Spec keys without `-` are one word or in JOINED_WORDS (this fails when a new spec version adds more)
// - Round trip: MapLibre format -> kazamap format -> MapLibre format (every layer type of the spec: one with all properties at defaults, and samples)
// - Old-format filters and functions, visibility, resampling, duplicates (an error even with the same value), mixed input
// - Reading kebab-case keys and camelCase enum values
// - ValidateLayers maps error positions back to kazamap keys; keys not in the spec are kept, and ToMaplibreLayers drops them with console.warn
// - Whole style documents (ToMaplibreStyle / ToKazamapStyle)
// - Fonts, opacity, representative color, legend symbol, default styles

import _ from "ansuko"
import { diff, latest } from "@maplibre/maplibre-gl-style-spec"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { afterAll, expect, test } from "vitest"
import * as api from "../src"
import {
    type KazaLayer, type KazaStyle, type LayerSpecification, type ToMaplibreOptions, ApplyOpacity, FindStyleProperty, FontIssues, InitialStyle, JOINED_WORDS, KazaKeyOf, LAYER_TYPES,
    LayerTypeOf, LegendSymbolOf, NormalizeLayer, RepresentativeColor, ResolveTextFont, SpecNameOf, StyleError, StyleNamesOf, StyleProperties, ToKazamapStyle, ToMaplibreLayers, ToMaplibreStyle, ValidateLayers,
} from "../src"

const GOLDEN = new URL("./golden.json", import.meta.url)
const UPDATE = process.env.UPDATE_GOLDEN === "1"
const golden: Record<string, unknown> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, "utf8")) : {}

const result: Record<string, unknown> = {}
const check = (label: string, ok: boolean) => {
    expect.soft(ok, label).toBe(true)
    return ok
}

/** Runs one section: it writes into result, and what it wrote must equal golden.json (compared as JSON, so undefined is dropped) */
const section = (title: string, run: () => void) => test(title, () => {
    const before = Object.keys(result)
    run()
    const written = Object.keys(result).filter(k => !before.includes(k))
    expect(written.length).toBeGreaterThan(0)
    if (UPDATE) { return }
    for (const k of written) { expect(JSON.parse(JSON.stringify(result[k])), k).toEqual(golden[k]) }
})

afterAll(() => {
    if (UPDATE) { writeFileSync(GOLDEN, `${JSON.stringify(result, null, 2)}\n`) }
})

/** Turns an exception into its StyleError issues (kept in the golden) */
const attempt = <T>(fn: () => T): T | { error: unknown } => {
    try {
        return fn()
    } catch (e) {
        if (e instanceof StyleError) return { error: e.issues }
        throw e
    }
}

const attemptMessage = (fn: () => unknown): string | undefined => {
    try {
        fn()
        return undefined
    } catch (e) {
        return (e as Error).message
    }
}

const SOURCE = { sourceId: "src", sourceLayer: "L" }
/** raster / hillshade / color-relief have no source-layer. */
const optionsOf = (type: string): ToMaplibreOptions => ["raster", "hillshade", "color-relief"].includes(type) ? { sourceId: "src" } : SOURCE
const roundTrip = (layer: LayerSpecification) => {
    const kaza = NormalizeLayer(layer)
    const back = ToMaplibreLayers([kaza], optionsOf(layer.type))[0]
    return { kaza, back }
}

section("01 name mapping table", () => {
    const table: Record<string, unknown> = {}
    for (const type of LAYER_TYPES) {
        const props = StyleProperties(type).filter(p => !p.transition)
        table[type] = {
            // dropped names (key -> spec)
            stripped: Object.fromEntries(props.filter(p => p.key !== p.spec).map(p => [p.key, p.spec])),
            // names kept as is (no prefix, a prefix different from type, or kept because of a collision)
            kept: props.filter(p => p.key === p.spec).map(p => p.key),
            transitions: StyleProperties(type).filter(p => p.transition).length,
        }
    }
    // every property of the spec is in the mapping table (except visibility)
    for (const type of LAYER_TYPES) {
        for (const box of ["layout", "paint"]) {
            for (const spec of Object.keys((latest as any)[`${box}_${type}`] ?? {})) {
                if (spec === "visibility") continue
                check(`01 ${type}.${spec} is in the mapping table`, FindStyleProperty(type, spec)?.box === box)
            }
        }
    }
    // Spec keys without `-` (lowercase only) are in the one-word key list or the joined-words table (camelCase keys).
    // If this fails after bumping the spec version, check whether the new key is one word or joined words and add it to ONE_WORD or JOINED_WORDS
    const ONE_WORD = [
        // layer, paint, layout
        "id", "type", "metadata", "source", "filter", "layout", "paint", "visibility", "resampling",
        // whole style ($root. The kazamap format has only version / layers)
        "version", "name", "center", "zoom", "bearing", "pitch", "roll", "state", "light", "sky", "projection", "terrain", "sources", "sprite", "glyphs", "transition", "layers",
    ]
    const specNames = _.uniq([
        ...Object.keys(latest.layer),
        ...Object.keys((latest as any).$root),
        ...Object.keys(latest).filter(k => /^(paint|layout)_/.test(k)).flatMap(k => Object.keys((latest as any)[k])),
    ])
    const unknownJoined = specNames.filter(n => /^[a-z0-9]+$/.test(n) && !ONE_WORD.includes(n) && !(n in JOINED_WORDS))
    check("01 every key without `-` is one word or in JOINED_WORDS", unknownJoined.length === 0)
    result["01 name mapping table"] = {
        "keys without `-` that are neither one word nor in JOINED_WORDS": unknownJoined,
        "JOINED_WORDS": JOINED_WORDS,
        table,
        "old name reading (raster-resampling)": { raster: KazaKeyOf("raster", "raster-resampling"), "resampling → spec": SpecNameOf("raster", "resampling") },
        "symbol text-* / icon-* are kept": [KazaKeyOf("symbol", "text-field"), KazaKeyOf("symbol", "icon-image"), KazaKeyOf("symbol", "symbol-placement")],
        "fill and fill-extrusion": [KazaKeyOf("fill", "fill-color"), KazaKeyOf("fill-extrusion", "fill-extrusion-color"), KazaKeyOf("fill", "fill-extrusion-color") ?? null],
        "transition": [KazaKeyOf("line", "line-color-transition"), SpecNameOf("line", "color-transition")],
    }
})

section("02 round trip (all layer types of the spec)", () => {
    // All properties written with spec defaults (those without a default are omitted). Must be the same after a round trip
    const allDefaults: Record<string, unknown> = {}
    for (const type of LAYER_TYPES) {
        const box = (b: string) => Object.fromEntries(Object.entries((latest as any)[`${b}_${type}`] ?? {})
            .filter(([, def]: [string, any]) => def.default !== undefined)
            .map(([k, def]: [string, any]) => [k, def.default]))
        // raster-resampling is read as resampling (checked in 05), so it is not written here
        const paint = _.omit(box("paint"), ["raster-resampling"])
        // visibility goes at the canonical position (last in layout; fill-extrusion is first in spec order since style-spec 27)
        const layout = box("layout")
        const ordered = { ..._.omit(layout, ["visibility"]), ...(layout.visibility !== undefined ? { visibility: layout.visibility } : {}) }
        const layer = { id: type, type, ...(type === "background" ? {} : optionsOf(type).sourceLayer ? { source: "src", "source-layer": "L" } : { source: "src" }), layout: ordered, paint } as LayerSpecification
        const { kaza, back } = roundTrip(layer)
        allDefaults[type] = {
            same: check(`02 ${type} round trip of all properties`, JSON.stringify(back) === JSON.stringify(layer)),
            keys: Object.keys(kaza).length,
        }
    }

    // Samples (commonly used properties, expressions, filter, minzoom, etc.)
    const samples: LayerSpecification[] = [
        { id: "fill", type: "fill", source: "src", "source-layer": "L", minzoom: 4, paint: { "fill-color": ["match", ["get", "kind"], "park", "#8c8", "#ccc"], "fill-opacity": 0.5, "fill-outline-color": "#333" } },
        { id: "line", type: "line", source: "src", "source-layer": "L", filter: ["in", ["get", "highway"], ["literal", ["motorway", "trunk"]]], minzoom: 8, layout: { "line-cap": "round", visibility: "visible" }, paint: { "line-color": "#f5b800", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.5, 18, 12], "line-dasharray": [2, 1] } },
        { id: "symbol", type: "symbol", source: "src", "source-layer": "L", layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12, "icon-image": "dot" }, paint: { "text-color": "#222", "text-halo-color": "#fff", "text-halo-width": 1 } },
        { id: "circle", type: "circle", source: "src", "source-layer": "L", maxzoom: 14, paint: { "circle-radius": 4, "circle-color": "#1976d2", "circle-stroke-color": "#fff", "circle-stroke-width": 1 } },
        { id: "heatmap", type: "heatmap", source: "src", "source-layer": "L", paint: { "heatmap-weight": ["get", "w"], "heatmap-radius": 20, "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(0,0,0,0)", 1, "red"] } },
        { id: "fill-extrusion", type: "fill-extrusion", source: "src", "source-layer": "L", paint: { "fill-extrusion-color": "#aaa", "fill-extrusion-height": ["get", "height"], "fill-extrusion-base": 0 } },
        { id: "raster", type: "raster", source: "src", paint: { "raster-opacity": 0.8, resampling: "nearest" } },
        { id: "hillshade", type: "hillshade", source: "src", paint: { "hillshade-exaggeration": 0.5, "hillshade-shadow-color": "#000" } },
        { id: "color-relief", type: "color-relief", source: "src", paint: { "color-relief-color": ["interpolate", ["linear"], ["elevation"], 0, "blue", 1000, "red"], "color-relief-opacity": 0.7 } },
        { id: "background", type: "background", layout: { visibility: "none" }, paint: { "background-color": "#f8f4f0" } },
        { id: "transition", type: "line", source: "src", "source-layer": "L", metadata: { "kazamap:group": "road" }, paint: { "line-color": "#f00", "line-color-transition": { duration: 300 } } } as LayerSpecification,
    ]
    const sampleResults = samples.map(layer => {
        const { kaza, back } = roundTrip(layer)
        return {
            id: layer.id,
            kaza,
            // Key order follows the spec, so compare by contents
            same: check(`02 sample ${layer.id} round trip`, _.isEqual(back, layer)),
            issues: ValidateLayers([kaza]),
            // Normalizing again changes nothing
            idempotent: check(`02 sample ${layer.id} idempotent`, _.isEqual(NormalizeLayer(kaza), kaza)),
        }
    })
    check("02 sample validation passes", sampleResults.every(r => (r.issues as unknown[]).length === 0))
    result["02 round trip"] = { "all properties with default values": allDefaults, "samples": sampleResults }
})

section("03 old-format filter and functions", () => {
    const base = { id: "x", type: "line", source: "src", "source-layer": "L" }
    const filters = [
        ["==", "class", "road"],
        ["!=", "class", "road"],
        ["in", "class", "primary", "secondary"],
        ["!in", "class", "primary"],
        ["has", "name"],
        ["!has", "name"],
        [">=", "rank", 3],
        ["==", "$type", "LineString"],
        ["all", ["==", "class", "road"], ["<", "rank", 5]],
        ["any", ["==", "class", "a"], ["==", "class", "b"]],
        ["none", ["==", "class", "a"]],
        // Expression filters stay as is (an `in` expression is distinguished from the old format)
        ["in", ["get", "class"], ["literal", ["a", "b"]]],
        ["==", ["get", "class"], "road"],
    ]
    const functions: [string, unknown][] = [
        ["width", { stops: [[5, 1], [10, 3]] }],
        ["width", { base: 1.5, stops: [[5, 1], [10, 3]] }],
        ["color", { property: "kind", type: "categorical", stops: [["a", "#f00"], ["b", "#0f0"]], default: "#000" }],
        ["width", { property: "lanes", type: "exponential", stops: [[1, 1], [4, 6]] }],
        ["width", { property: "w", type: "identity" }],
        ["color", { type: "interval", stops: [[0, "#fff"], [10, "#000"]] }],
        ["cap", { stops: [[5, "butt"], [10, "round"]] }],
    ]
    result["03 old format"] = {
        filter: filters.map(f => {
            const kaza = NormalizeLayer({ ...base, filter: f })
            return { input: f, kaza: (kaza as Record<string, unknown>).filter, issues: ValidateLayers([kaza]) }
        }),
        "functions": functions.map(([key, fn]) => {
            const kaza = NormalizeLayer({ ...base, [key]: fn }) as Record<string, unknown>
            return { key, input: fn, kaza: kaza[key], issues: ValidateLayers([kaza]) }
        }),
        // Writing the old format inside paint is the same
        "inside paint": NormalizeLayer({ ...base, paint: { "line-width": { stops: [[5, 1], [10, 3]] } } }),
        // Even with the same meaning in old format and expression, writing both is a duplicate
        "duplicate of old format and expression (error even with the same meaning)": attempt(() => NormalizeLayer({ ...base, width: ["interpolate", ["linear"], ["zoom"], 5, 1, 10, 3], paint: { "line-width": { stops: [[5, 1], [10, 3]] } } })),
    }
})

section("04 visibility", () => {
    const base = { id: "x", type: "circle", source: "src", "source-layer": "L" }
    const cases: [string, Record<string, unknown>][] = [
        ["layout visible", { layout: { visibility: "visible" } }],
        ["layout none", { layout: { visibility: "none" } }],
        ["top-level true", { visibility: true }],
        ["top-level false", { visibility: false }],
        ["top-level \"none\" (a spec string is accepted too)", { visibility: "none" }],
        ["global-state expression", { visibility: ["case", ["global-state", "show"], "visible", "none"] }],
        ["top-level and layout with the same meaning (duplicate error)", { visibility: false, layout: { visibility: "none" } }],
        ["top-level and layout differ", { visibility: true, layout: { visibility: "none" } }],
        ["not written", {}],
    ]
    result["04 visibility"] = cases.map(([label, extra]) => {
        const kaza = attempt(() => NormalizeLayer({ ...base, ...extra }))
        const back = "error" in kaza ? null : ToMaplibreLayers([kaza], SOURCE)[0].layout ?? null
        return { label, kaza: "error" in kaza ? kaza : (kaza as Record<string, unknown>).visibility ?? null, maplibre: back }
    })
})

section("05 resampling (raster-resampling is the old name of resampling)", () => {
    const base = { id: "r", type: "raster", source: "src" }
    const cases: [string, Record<string, unknown>][] = [
        ["raster-resampling only", { paint: { "raster-resampling": "nearest" } }],
        ["resampling only", { paint: { resampling: "nearest" } }],
        ["both, same value (duplicate error)", { paint: { "raster-resampling": "nearest", resampling: "nearest" } }],
        ["both, different values", { paint: { "raster-resampling": "nearest", resampling: "linear" } }],
        ["top-level raster-resampling", { "raster-resampling": "nearest" }],
    ]
    result["05 resampling"] = {
        raster: cases.map(([label, extra]) => {
            const kaza = attempt(() => NormalizeLayer({ ...base, ...extra }))
            return { label, kaza, maplibre: "error" in kaza ? null : ToMaplibreLayers([kaza], { sourceId: "src" })[0].paint ?? null }
        }),
        // resampling of hillshade and color-relief has no prefix (kept as is)
        hillshade: ToMaplibreLayers([{ id: "h", type: "hillshade", resampling: "nearest" }], { sourceId: "src" })[0].paint,
    }
})

section("06 duplicates and mixed input", () => {
    const base = { id: "x", type: "line", source: "src", "source-layer": "L" }
    const cases: [string, Record<string, unknown>][] = [
        ["color and paint.line-color differ", { color: "#f00", paint: { "line-color": "#00f" } }],
        ["color and paint.line-color are the same (error even with the same value)", { color: "#f00", paint: { "line-color": "#f00" } }],
        ["line-color (top-level official name) and color differ", { "line-color": "#f00", color: "#00f" }],
        ["paint.color (short name inside paint)", { paint: { color: "#f00", width: 2 } }],
        ["layout property in paint (line-cap)", { paint: { "line-cap": "round" } }],
        ["mix of kazamap format and MapLibre format", { width: 3, layout: { "line-join": "round" }, paint: { "line-color": "#f00" } }],
        ["paint is not an object", { paint: [1] }],
    ]
    result["06 duplicates and mixing"] = cases.map(([label, extra]) => {
        const kaza = attempt(() => NormalizeLayer({ ...base, ...extra }))
        return { label, kaza, maplibre: "error" in kaza ? null : ToMaplibreLayers([kaza], SOURCE)[0] }
    })
    result["06 duplicates and mixing"] = [
        ...result["06 duplicates and mixing"] as unknown[],
        { label: "no type", kaza: attempt(() => NormalizeLayer({ id: "x", color: "#f00" })) },
        { label: "type not in spec", kaza: attempt(() => NormalizeLayer({ id: "x", type: "polygon" })) },
        { label: "not an object", kaza: attempt(() => NormalizeLayer("line")) },
        { label: "ToMaplibreLayers reports the position of the second one", kaza: attempt(() => ToMaplibreLayers([{ id: "a", type: "line" }, { id: "b", type: "line", color: "#f00", "line-color": "#0f0" }], SOURCE)) },
    ]
})

section("07 ValidateLayers", () => {
    const L = { source: "src", "source-layer": "L" }
    result["07 ValidateLayers"] = {
        "no problem": ValidateLayers([{ id: "a", type: "line", color: "#f00", width: 2 }]),
        "value type (position is the kazamap key)": ValidateLayers([{ id: "a", type: "line", color: 3, width: "x" }]),
        "position inside an expression": ValidateLayers([{ id: "a", type: "line", width: ["interpolate", ["linear"], ["zoom"], "x", 1, 10, 2] }]),
        "layout value": ValidateLayers([{ id: "a", type: "line", cap: "zz" }]),
        "visibility value": ValidateLayers([{ id: "a", type: "line", visibility: "hidden" }]),
        "filter": ValidateLayers([{ id: "a", type: "line", filter: ["==", ["get", "a"]] }]),
        "as MapLibre format": ValidateLayers([{ id: "a", type: "line", ...L, paint: { "line-color": 3 } }]),
        "duplicate id": ValidateLayers([{ id: "a", type: "line" }, { id: "a", type: "circle" }]),
        "no id": ValidateLayers([{ type: "line" }]),
        "mixed with one without type (positions stay those of the input array)": ValidateLayers([{ id: "a" }, { id: "b", type: "line", color: 3 }]),
        "transition": ValidateLayers([{ id: "a", type: "fill", "color-transition": { duration: "x" } }]),
        "minzoom": ValidateLayers([{ id: "a", type: "fill", minzoom: 30 }]),
        "line-gradient (cannot be used in tile layers)": ValidateLayers([{ id: "a", type: "line", gradient: ["interpolate", ["linear"], ["line-progress"], 0, "red", 1, "blue"] }]),
        "raster": ValidateLayers([{ id: "a", type: "raster", opacity: 2 }]),
        "background": ValidateLayers([{ id: "a", type: "background", color: "#fff" }]),
    }
})

section("07b keys not in the spec (warning only)", () => {
    /** Collects console.warn. */
    const captureWarn = <T>(fn: () => T) => {
        const warnings: unknown[][] = []
        const original = console.warn
        console.warn = (...args: unknown[]) => { warnings.push(args) }
        try {
            return { value: fn(), warnings }
        } finally {
            console.warn = original
        }
    }
    // Changing line to fill keeps color / opacity, and width is dropped because fill has none. It stays in the kazamap format, so switching back to line makes it effective again
    const line = NormalizeLayer({ id: "a", type: "line", color: "#f00", opacity: 0.5, width: 2 })
    const asFill = NormalizeLayer({ ...line, type: "fill" })
    const fill = captureWarn(() => ToMaplibreLayers([asFill], SOURCE))
    const back = captureWarn(() => ToMaplibreLayers([{ ...asFill, type: "line" }], SOURCE))
    check("07b width takes effect when switched back", _.isEqual(back.value, ToMaplibreLayers([line], SOURCE)) && back.warnings.length === 0)
    result["07b keys not in spec"] = {
        "ValidateLayers does not report them": ValidateLayers([{ id: "a", type: "fill", radius: 3, paint: { "fill-radius": 1 } }]),
        "NormalizeLayer keeps them": NormalizeLayer({ id: "a", type: "fill", radius: 3, paint: { "fill-radius": 1 } }),
        "ToMaplibreLayers drops them and warns": captureWarn(() => ToMaplibreLayers([{ id: "a", type: "line" }, { id: "b", type: "fill", radius: 3, paint: { "fill-radius": 1 } }], SOURCE)),
        "type from line to fill": { kaza: asFill, maplibre: fill.value, warnings: fill.warnings },
        "back from fill to line": { maplibre: back.value, warnings: back.warnings },
    }
})

section("08 round trip of the default style (InitialStyle)", () => {
    const out: Record<string, unknown> = {}
    for (const kind of ["point", "line", "polygon", "any"] as const) {
        for (const [label, sourceLayer, options] of [
            ["tile", "LAYERID", {}],
            ["geojson", undefined, {}],
            ["overlay", "LAYERID", { opacity: 0.6, fillOpacity: 0.4 }],
        ] as const) {
            // The stored initial style (kazamap format) -> MapLibre format -> kazamap format gives the same result (there is one canonical form)
            const kaza = InitialStyle(kind, "#1976d2", options)
            const maplibre = ToMaplibreLayers(kaza, { sourceId: "src", sourceLayer })
            const same = _.isEqual(maplibre.map((l, i) => NormalizeLayer(_.omit(l, ["source", "source-layer"]), i)), kaza)
            // feature-state must not be in the initial style (highlighting belongs to the display side)
            const noFeatureState = !JSON.stringify(kaza).includes("feature-state")
            out[`${kind} / ${label}`] = {
                same: check(`08 InitialStyle ${kind} / ${label}`, same),
                no_feature_state: check(`08 InitialStyle ${kind} / ${label} has no feature-state`, noFeatureState),
                issues: ValidateLayers(kaza),
                ...(label === "tile" ? { kaza, maplibre } : {}),
            }
        }
    }
    result["08 round trip of the default style"] = out
})

section("09 fonts (text-font)", () => {
    const fonts = ["Noto Sans CJK JP Regular", "Noto Sans CJK JP Bold"]
    const label = (font: unknown, extra: Record<string, unknown> = {}) =>
        ({ id: "label", type: "symbol", "text-field": ["get", "name"], ...(font === undefined ? {} : { "text-font": font }), ...extra })
    const cases: Record<string, unknown> = {
        served: label(["Noto Sans CJK JP Regular"]),
        not_served: label(["Open Sans Regular"]),
        stack: label(["Noto Sans CJK JP Regular", "Noto Sans CJK JP Bold"]),
        missing: label(undefined),
        zoom_literal: label(["step", ["zoom"], ["literal", ["Noto Sans CJK JP Regular"]], 10, ["literal", ["Arial Bold"]]]),
        data_get: label(["get", "font"]),
        maplibre: { id: "label", type: "symbol", layout: { "text-field": "x", "text-font": ["Roboto Regular"] } },
        not_symbol: { id: "line", type: "line", color: "#f00" },
    }
    const validated = _.mapValues(cases, c => ({ with_fonts: ValidateLayers([c], { fonts }), without: ValidateLayers([c]) }))
    check("09 served fonts pass", validated.served.with_fonts.length === 0)
    check("09 fonts not served give font", validated.not_served.with_fonts.some(i => i.code === "font" && _.isEqual(i.path, ["textFont"])))
    check("09 two together give font", validated.stack.with_fonts.some(i => i.code === "font"))
    check("09 literal inside an expression is checked too", validated.zoom_literal.with_fonts.filter(i => i.code === "font").length === 1)
    // get is not accepted by the spec (the output of a text-font expression is only literal). Font validation does not stack
    check("09 get gives only the spec error; not written is no problem",
        validated.data_get.with_fonts.every(i => i.code === "spec") && validated.missing.with_fonts.length === 0)
    check("09 layout in MapLibre format is checked too", validated.maplibre.with_fonts.some(i => i.code === "font"))
    check("09 without fonts, no check", Object.values(validated).every(v => v.without.every(i => i.code !== "font")))

    const resolve = (layer: LayerSpecification, defaultFont: string | null = fonts[0]) => ResolveTextFont(layer, fonts, defaultFont)
    const symbol = (layout: Record<string, unknown>) => ({ id: "s", type: "symbol", source: "src", layout }) as LayerSpecification
    const warn = console.warn
    const warnings: unknown[] = []
    console.warn = (...args: unknown[]) => { warnings.push(args.join(" ")) }
    const resolved = {
        missing: resolve(symbol({ "text-field": "x" })),
        served: resolve(symbol({ "text-field": "x", "text-font": ["Noto Sans CJK JP Bold"] })),
        not_served: resolve(symbol({ "text-field": "x", "text-font": ["Open Sans Regular"] })),
        expression: resolve(symbol({ "text-field": "x", "text-font": ["step", ["zoom"], ["literal", ["Arial"]], 10, ["literal", ["Arial Bold"]]] })),
        no_default: resolve(symbol({ "text-field": "x" }), null),
        not_symbol: resolve({ id: "l", type: "line", source: "src" } as LayerSpecification),
        warnings,
    }
    console.warn = warn
    check("09 ResolveTextFont: default when not written", _.isEqual(resolved.missing.layout?.["text-font" as never], [fonts[0]]))
    check("09 ResolveTextFont: default with warn when not served", _.isEqual(resolved.not_served.layout?.["text-font" as never], [fonts[0]]) && warnings.length === 1)

    result["09 fonts"] = {
        issues: _.mapValues(validated, v => v.with_fonts),
        font_issues_constant: FontIssues(["Noto Sans CJK JP Regular"], 0, fonts),
        resolved,
    }
})

section("12 camelCase keys", () => {
    const base = { id: "x", type: "fill", source: "src" }
    // The earlier kazamap format (kebab-case with the prefix dropped; keys directly under a layer use spec names)
    const legacy = [
        { id: "fill", type: "fill", "source-layer": "L", minzoom: 4, maxzoom: 12, color: "#f00", "outline-color": "#000", "color-transition": { duration: 300 } },
        { id: "circle", type: "circle", "stroke-color": "#fff", "stroke-width": 1, "sort-key": 3 },
        { id: "symbol", type: "symbol", "text-field": ["get", "name"], "text-halo-color": "#fff", "z-order": "source", "icon-image": "dot" },
        { id: "raster", type: "raster", "raster-resampling": "nearest" },
        { id: "hillshade", type: "hillshade", "shadow-color": "#000", "illumination-anchor": "map" },
    ]
    const read = legacy.map(l => {
        const kaza = NormalizeLayer(l)
        // source / sourceLayer are added by ToMaplibreLayers, so compare without them
        const back = NormalizeLayer(ToMaplibreLayers([kaza], optionsOf(l.type))[0])
        check(`12 previous notation ${l.id} round trip`, _.isEqual(_.omit(back, ["source", "sourceLayer"]), _.omit(kaza, ["source", "sourceLayer"])))
        check(`12 previous notation ${l.id} has no - in keys`, Object.keys(kaza).every(k => !k.includes("-")))
        return { input: l, kaza, issues: ValidateLayers([kaza]) }
    })
    const duplicates: [string, Record<string, unknown>][] = [
        ["outlineColor and outline-color (same value)", { outlineColor: "#000", "outline-color": "#000" }],
        ["outlineColor and paint.fill-outline-color", { outlineColor: "#000", paint: { "fill-outline-color": "#000" } }],
        ["minZoom and minzoom", { minZoom: 3, minzoom: 3 }],
        ["sourceLayer and source-layer", { sourceLayer: "L", "source-layer": "L" }],
        ["colorTransition and color-transition", { colorTransition: { duration: 1 }, "color-transition": { duration: 1 } }],
    ]
    for (const [label, extra] of duplicates) {
        const r = attempt(() => NormalizeLayer({ ...base, ...extra }))
        check(`12 duplicate ${label}`, "error" in r && (r.error as { code: string }[]).every(i => i.code === "duplicate"))
    }
    result["12 camelCase"] = {
        "read previous notation": read,
        "duplicate (error even with the same value)": duplicates.map(([label, extra]) => ({ label, kaza: attempt(() => NormalizeLayer({ ...base, ...extra })) })),
        "readable notation": {
            "fill.outlineColor": StyleNamesOf("fill", "outlineColor"),
            "raster.resampling": StyleNamesOf("raster", "resampling"),
            "symbol.textHaloColor": StyleNamesOf("symbol", "textHaloColor"),
            "line.colorTransition": StyleNamesOf("line", "colorTransition"),
            "minZoom": StyleNamesOf("line", "minZoom"),
            "sourceLayer": StyleNamesOf("line", "sourceLayer"),
        },
        "validation position (top-level layer keys are camelCase too)": ValidateLayers([{ id: "a", type: "fill", minZoom: 30, maxzoom: "x" }]),
    }
})

section("13 camelCase enum values (the canonical form keeps the spec values)", () => {
    const cases: [string, Record<string, unknown>][] = [
        ["textAnchor: topLeft", { id: "a", type: "symbol", textAnchor: "topLeft" }],
        ["placement: lineCenter", { id: "a", type: "symbol", placement: "lineCenter" }],
        ["spec values as they are", { id: "a", type: "symbol", textAnchor: "top-left", placement: "line" }],
        ["list (text-variable-anchor)", { id: "a", type: "symbol", textVariableAnchor: ["topLeft", "center", "bottom-right"] }],
        ["a list with a value outside the value set is left alone", { id: "a", type: "symbol", textVariableAnchor: ["topLeft", "middle"] }],
        ["inside an expression is left alone", { id: "a", type: "symbol", textAnchor: ["step", ["zoom"], "topLeft", 10, "center"], textVariableAnchor: ["literal", ["topLeft"]] }],
        ["non-enum properties are left alone (text-field)", { id: "a", type: "symbol", textField: "topLeft" }],
        ["values outside the value set are left alone (fail validation)", { id: "a", type: "line", cap: "Round", translateAnchor: "viewPort" }],
        ["also inside layout in MapLibre format", { id: "a", type: "symbol", layout: { "text-anchor": "bottomRight", "symbol-z-order": "viewportY" } }],
        ["type: fillExtrusion", { id: "a", type: "fillExtrusion", color: "#aaa" }],
        ["type: colorRelief", { id: "a", type: "colorRelief" }],
    ]
    const out = cases.map(([label, input]) => {
        const kaza = attempt(() => NormalizeLayer(input))
        return { label, kaza, issues: "error" in kaza ? null : ValidateLayers([kaza]) }
    })
    check("13 topLeft → top-left", (out[0].kaza as Record<string, unknown>).textAnchor === "top-left")
    check("13 inside an expression is left alone", _.isEqual((out[5].kaza as Record<string, unknown>).textAnchor, ["step", ["zoom"], "topLeft", 10, "center"]))
    check("13 type: fillExtrusion", (out[9].kaza as Record<string, unknown>).type === "fill-extrusion")
    const anchor = FindStyleProperty("symbol", "textAnchor")!
    result["13 enum values"] = {
        cases: out,
        // completion candidates (spec values, camelCase spelling)
        "symbol.textAnchor values": { values: anchor.values, aliases: Object.fromEntries(anchor.valueAliases) },
        "line.color is not an enum": FindStyleProperty("line", "color")!.values,
        "layer types": [LayerTypeOf("fillExtrusion"), LayerTypeOf("line"), LayerTypeOf("polygon")],
    }
})

section("14 opacity (ApplyOpacity)", () => {
    const zoomWidth = ["interpolate", ["linear"], ["zoom"], 5, 0.2, 10, 1]
    const cases: [string, Record<string, unknown>][] = [
        ["number", { id: "a", type: "fill", color: "#f00", opacity: 0.5 }],
        ["not written (multiplied onto the default 1)", { id: "a", type: "line", color: "#f00" }],
        ["zoom interpolate", { id: "a", type: "line", opacity: zoomWidth }],
        ["zoom step", { id: "a", type: "circle", opacity: ["step", ["zoom"], 0.4, 8, 0.8], strokeOpacity: 1 }],
        ["zoom stop output is a data expression", { id: "a", type: "circle", opacity: ["interpolate", ["linear"], ["zoom"], 5, ["get", "a"], 10, 1] }],
        ["zoom stop inside let", { id: "a", type: "fill", opacity: ["let", "x", 0.5, ["interpolate", ["linear"], ["zoom"], 5, ["var", "x"], 10, 1]] }],
        ["data expression (stepped coloring)", { id: "a", type: "fill", opacity: ["case", ["==", ["get", "v"], null], 0.3, ["step", ["get", "v"], 0.2, 10, 0.8]] }],
        ["symbol (text and icon)", { id: "a", type: "symbol", textField: "x", textOpacity: 0.9 }],
        ["raster", { id: "a", type: "raster", opacity: ["interpolate", ["linear"], ["zoom"], 0, 1, 12, 0.5] }],
        ["heatmap, fill-extrusion, background", { id: "a", type: "heatmap" }],
        ["hillshade has nothing to multiply", { id: "a", type: "hillshade" }],
        ["zoom inside coalesce is not multiplied (warn)", { id: "a", type: "line", opacity: ["coalesce", ["interpolate", ["linear"], ["zoom"], 5, 0.2, 10, 1], 1] }],
    ]
    const warnings: unknown[] = []
    const warn = console.warn
    console.warn = (...args: unknown[]) => { warnings.push(args[0]) }
    const out = cases.map(([label, input]) => {
        const specs = ToMaplibreLayers([input], optionsOf(LayerTypeOf(input.type) as string))
        const applied = ApplyOpacity(specs, 0.5)
        return { label, paint: applied[0].paint ?? null, issues: ValidateLayers(applied) }
    })
    console.warn = warn
    const paintOf = (i: number) => out[i].paint as Record<string, unknown>
    check("14 a number is multiplied", paintOf(0)["fill-opacity"] === 0.25)
    check("14 multiplied onto the default when not written", paintOf(1)["line-opacity"] === 0.5)
    check("14 zoom interpolate applies to each stop output", _.isEqual(paintOf(2)["line-opacity"], ["interpolate", ["linear"], ["zoom"], 5, 0.1, 10, 0.5]))
    check("14 zoom step applies to each stop output, and circle-stroke-opacity too", _.isEqual(paintOf(3)["circle-opacity"], ["step", ["zoom"], 0.2, 8, 0.4]) && paintOf(3)["circle-stroke-opacity"] === 0.5)
    check("14 data expressions are wrapped with *", _.isEqual((paintOf(6)["fill-opacity"] as unknown[])[0], "*"))
    check("14 symbol has text and icon", paintOf(7)["text-opacity"] === 0.45 && paintOf(7)["icon-opacity"] === 0.5)
    check("14 hillshade is unchanged", _.isEmpty(out[10].paint))
    check("14 zoom inside coalesce is unchanged with warn", _.isEqual(paintOf(11)["line-opacity"], cases[11][1].opacity) && warnings.length === 1)
    check("14 multiplied results pass validation", out.every(o => o.issues.length === 0))
    const heat = ApplyOpacity<{ id: string, type: string, paint?: object }>([{ id: "h", type: "heatmap" }, { id: "e", type: "fill-extrusion" }, { id: "b", type: "background" }], 0.5)
    check("14 heatmap, fill-extrusion, background", _.isEqual(heat.map(l => l.paint), [{ "heatmap-opacity": 0.5 }, { "fill-extrusion-opacity": 0.5 }, { "background-opacity": 0.5 }]))
    const original = ToMaplibreLayers([cases[0][1]], SOURCE)
    check("14 1 leaves it as is and the original is not changed", _.isEqual(ApplyOpacity(original, 1), original) && (ApplyOpacity(original, 0.5), original[0].paint as Record<string, unknown>)["fill-opacity"] === 0.5)
    result["14 opacity"] = { cases: out, warnings: warnings.length }
})

section("15 representative color (RepresentativeColor)", () => {
    // A categorized-fill expression starts with the gray for no value, so the stop color is used (first for categories, middle for steps)
    const missing = "#9ca3af"
    const breaks = ["step", ["to-number", ["get", "v"]], "#fee5d9", 10, "#fcae91", 20, "#fb6a4a", 30, "#cb181d"]
    const cases: [string, Record<string, unknown>[]][] = [
        ["fixed color", [{ id: "a", type: "fill", color: "#1976d2", outlineColor: "#000" }]],
        ["stepped (step wrapped in a case for no value)", [{ id: "a", type: "fill", color: ["case", ["==", ["get", "v"], null], missing, breaks] }]],
        ["stepped (unwrapped step)", [{ id: "a", type: "line", color: breaks }]],
        ["stepped (interpolate)", [{ id: "a", type: "circle", color: ["case", ["==", ["get", "v"], null], missing, ["interpolate", ["linear"], ["get", "v"], 0, "#fff", 50, "#888", 100, "#000"]] }]],
        ["category (match; others gray)", [{ id: "a", type: "fill", color: ["match", ["to-string", ["get", "kind"]], "red", "#e41a1c", "park", "#4daf4a", missing] }]],
        ["zoom expression keeps the first color", [{ id: "a", type: "line", color: ["interpolate", ["linear"], ["zoom"], 5, "#f00", 15, "#00f"] }]],
        ["other expressions keep the first color", [{ id: "a", type: "fill", color: ["case", [">", ["get", "v"], 1], "#f00", "#0f0"] }]],
        ["first color of the expression when a stop output is not a color", [{ id: "a", type: "fill", color: ["step", ["get", "v"], "#0f0", 10, "wide", 20, "#00f"] }]],
        ["first color when a stop output is an expression (not read as stepped coloring)", [{ id: "a", type: "fill", color: ["step", ["get", "v"], ["get", "c"], 10, "#0f0"] }]],
        ["hidden sublayers are skipped", [{ id: "a", type: "fill", color: "#f00", visibility: false }, { id: "b", type: "line", color: breaks }]],
    ]
    const out = Object.fromEntries(cases.map(([label, layers]) => [label, RepresentativeColor(layers)]))
    check("15 stepped uses the color of the middle stop", out["stepped (step wrapped in a case for no value)"] === "#fb6a4a" && out["stepped (unwrapped step)"] === "#fb6a4a")
    check("15 interpolate uses the color of the middle stop too", out["stepped (interpolate)"] === "#888")
    check("15 category uses the color of the first stop (not the label red)", out["category (match; others gray)"] === "#e41a1c")
    check("15 the no-value color is not used for stepped coloring", !Object.values(out).includes(missing))
    check("15 first color of the expression when the middle stop is not a color", out["first color of the expression when a stop output is not a color"] === "#0f0")
    result["15 representative color"] = out
})

section("15b legend symbols (LegendSymbolOf)", () => {
    const missing = "#9ca3af"
    const breaks = ["case", ["==", ["get", "v"], null], missing, ["step", ["to-number", ["get", "v"]], "#fee5d9", 1, "#fcbba1", 2, "#fc9272", 3, "#fb6a4a", 4, "#de2d26", 5, "#a50f15"]]
    const cats = ["match", ["to-string", ["get", "kind"]], "a", "#e41a1c", "b", "#377eb8", "c", "#4daf4a", "d", "#984ea3", missing]
    const polygon = InitialStyle("polygon", "#1976d2", { stroke: "#0d47a1" }) as Record<string, unknown>[]
    const cases: [string, unknown[], ("point" | "line" | "polygon" | "any")?][] = [
        ["polygon (initial style)", polygon, "polygon"],
        ["line (initial style)", InitialStyle("line", "#e65100"), "line"],
        ["point (initial style)", InitialStyle("point", "#2e7d32"), "point"],
        ["mixed (initial style, no kind)", InitialStyle("any", "#6a1b9a")],
        ["point layer in a mixed style", InitialStyle("any", "#6a1b9a"), "point"],
        ["polygon category (top 3 colors)", polygon.map(l => l.type === "fill" ? { ...l, color: cats } : l), "polygon"],
        ["polygon stepped (7 stops -> 5 stops)", polygon.map(l => l.type === "fill" ? { ...l, color: breaks } : l), "polygon"],
        ["line dash and width (zoom expression uses the first)", [{ id: "a", type: "line", color: "#333", dasharray: [2, 1], width: ["interpolate", ["linear"], ["zoom"], 10, 1.5, 16, 6] }], "line"],
        ["polygon drawn with outline only", [{ id: "a", type: "line", color: "#c62828", width: 2 }], "polygon"],
        ["point stroke width 0 means no edge", [{ id: "a", type: "circle", color: "#f00", strokeColor: "#fff", strokeWidth: 0 }], "point"],
        ["other expressions use the first color inside", [{ id: "a", type: "fill", color: ["case", [">", ["get", "v"], 1], "#f00", "#0f0"] }], "polygon"],
        ["heatmap only uses the representative color (null if unreadable)", [{ id: "a", type: "heatmap" }], "point"],
        ["text only uses one representative color", [{ id: "a", type: "symbol", textField: ["get", "name"], textColor: "#123456" }], "point"],
        ["hidden sublayers are not looked at", [{ id: "a", type: "fill", color: "#f00", visibility: false }, { id: "b", type: "line", color: "#00f" }]],
    ]
    const out = Object.fromEntries(cases.map(([label, layers, kind]) => [label, LegendSymbolOf(layers, kind)]))
    const at = (label: string) => out[label]!
    check("15b polygon has fill color, outline color and fill opacity", at("polygon (initial style)")?.kind === "polygon" && at("polygon (initial style)").colors[0] === "#1976d2"
        && at("polygon (initial style)").stroke === "#0d47a1" && at("polygon (initial style)").opacity === 0.25)
    check("15b shapes of line and point", at("line (initial style)")?.kind === "line" && at("point (initial style)")?.kind === "point" && at("point (initial style)").stroke === "#ffffff")
    check("15b mixed is polygon without a kind, otherwise that shape", at("mixed (initial style, no kind)")?.kind === "polygon" && at("point layer in a mixed style")?.kind === "point")
    check("15b category uses the top 3 colors (the gray for others is not used)", _.isEqual(at("polygon category (top 3 colors)")?.colors, ["#e41a1c", "#377eb8", "#4daf4a"]) && at("polygon category (top 3 colors)").scheme === "categories")
    check("15b stepped keeps both ends and uses 5 stops", at("polygon stepped (7 stops -> 5 stops)")?.scheme === "steps" && at("polygon stepped (7 stops -> 5 stops)").colors.length === 5
        && at("polygon stepped (7 stops -> 5 stops)").colors[0] === "#fee5d9" && at("polygon stepped (7 stops -> 5 stops)").colors[4] === "#a50f15")
    check("15b line dash and width", at("line dash and width (zoom expression uses the first)")?.dashed === true && at("line dash and width (zoom expression uses the first)").width === 1.5)
    check("15b polygon with outline only has no fill", at("polygon drawn with outline only")?.kind === "polygon" && at("polygon drawn with outline only").opacity === 0)
    check("15b point stroke width 0 means no edge", at("point stroke width 0 means no edge")?.stroke === null)
    check("15b heatmap only is null", at("heatmap only uses the representative color (null if unreadable)") === null)
    check("15b text only uses the representative color", at("text only uses one representative color")?.colors[0] === "#123456")
    check("15b the no-value color is not used", !Object.values(out).some(s => s?.colors.includes(missing)))
    result["15b legend symbols"] = out
})

const typed = [
    { id: "a", type: "line", color: "#f00", width: ["interpolate", ["linear"], ["zoom"], 5, 1, 10, 3], cap: "round", visibility: false, minZoom: 4, sourceLayer: "L" },
    { id: "b", type: "symbol", textField: ["get", "name"], placement: "line", textColor: "#222", textHaloWidth: 1 },
    { id: "c", type: "fill", color: "#0f0", outlineColor: "#000", colorTransition: { duration: 300 } },
] satisfies KazaLayer[]
// @ts-expect-error kebab-case keys cannot be written in the type (they are read at run time)
const kebab: KazaLayer = { id: "x", type: "fill", "outline-color": "#000" }
// @ts-expect-error fill has no width (told apart by type)
const wrong: KazaLayer = { id: "x", type: "fill", width: 3 }
section("16 style documents (ToMaplibreStyle / ToKazamapStyle)", () => {
    /** Everything outside layers must come out as it went in, including a key that is not in the spec */
    const outside = {
        version: 8 as const, name: "doc", metadata: { "my:key": 1 }, center: [139.7, 35.6] as [number, number], zoom: 10,
        glyphs: "https://example.com/fonts/{fontstack}/{range}.pbf", sprite: "https://example.com/sprite",
        sources: {
            v: { type: "vector" as const, tiles: ["https://example.com/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 },
            g: { type: "geojson" as const, lineMetrics: true, data: { type: "FeatureCollection" as const, features: [] } },
            dem: { type: "raster-dem" as const, tiles: ["https://example.com/{z}/{x}/{y}.png"], tileSize: 256 },
        },
        terrain: { source: "dem", exaggeration: 1.5 }, sky: { "sky-color": "#88c" }, projection: { type: "globe" as const }, transition: { duration: 200, delay: 0 },
        "x-unknown": { "keep-me": true },
    }
    const maplibre = {
        ...outside,
        layers: [
            { id: "bg", type: "background", paint: { "background-color": "#fff" } },
            { id: "road", type: "line", source: "v", "source-layer": "road", minzoom: 8, filter: ["==", ["get", "class"], "main"], layout: { "line-cap": "round", visibility: "none" }, paint: { "line-color": "#f5b800", "line-width": 2 } },
            { id: "gradient", type: "line", source: "g", paint: { "line-gradient": ["interpolate", ["linear"], ["line-progress"], 0, "red", 1, "blue"] } },
            { id: "name", type: "symbol", source: "v", "source-layer": "place", layout: { "text-field": "{name}", "text-font": ["Noto Sans Regular"] }, paint: { "text-color": "#222" } },
            { id: "shade", type: "hillshade", source: "dem", paint: { "hillshade-exaggeration": 0.3 } },
        ],
    }
    const kazamap = {
        ...outside,
        layers: [
            { id: "bg", type: "background", color: "#fff" },
            { id: "road", type: "line", source: "v", sourceLayer: "road", minZoom: 8, filter: ["==", ["get", "class"], "main"], visibility: false, cap: "round", color: "#f5b800", width: 2 },
            { id: "gradient", type: "line", source: "g", gradient: ["interpolate", ["linear"], ["line-progress"], 0, "red", 1, "blue"] },
            { id: "name", type: "symbol", source: "v", sourceLayer: "place", textField: "{name}", textFont: ["Noto Sans Regular"], textColor: "#222" },
            { id: "shade", type: "hillshade", source: "dem", exaggeration: 0.3 },
        ],
    } satisfies KazaStyle
    const input = structuredClone(maplibre)
    const kaza = ToKazamapStyle(maplibre)
    check("16 MapLibre -> kazamap", _.isEqual(kaza, kazamap))
    check("16 kazamap -> MapLibre", _.isEqual(ToMaplibreStyle(kazamap), maplibre) && diff(maplibre as any, ToMaplibreStyle(kaza)).length === 0)
    check("16 a MapLibre style goes through unchanged", _.isEqual(ToMaplibreStyle(maplibre), maplibre))
    check("16 both notations in one document", _.isEqual(ToMaplibreStyle({ ...outside, layers: kazamap.layers.map((l, i) => i % 2 ? maplibre.layers[i] : l) }), maplibre))
    check("16 converting twice changes nothing", _.isEqual(ToKazamapStyle(kaza), kaza))
    check("16 the order of the keys is kept", _.isEqual(Object.keys(kaza), Object.keys(maplibre)))
    check("16 the input is not modified", _.isEqual(maplibre, input))

    const parent = maplibre.layers[1]
    const child = { id: "road-2", ref: "road", paint: { "line-color": "#000" } }
    const resolved = { ...parent, id: "road-2", paint: { "line-color": "#000" } }
    check("16 ref takes the parent's keys", _.isEqual(ToMaplibreStyle({ ...outside, layers: [parent, child] }).layers[1], resolved))
    check("16 ref to a parent in kazamap format", _.isEqual(ToMaplibreStyle({ ...outside, layers: [kazamap.layers[1], child] }).layers[1], resolved))

    const withLayers = (...layers: unknown[]) => attempt(() => ToMaplibreStyle({ ...outside, layers }))
    const errors = {
        "not an object": attempt(() => ToMaplibreStyle("https://example.com/style.json")),
        "no layers": attempt(() => ToMaplibreStyle(outside)),
        "the same property twice": withLayers(kazamap.layers[0], { ...kazamap.layers[1], paint: { "line-color": "#f5b800" } }),
        "the same source-layer twice": withLayers({ ...kazamap.layers[1], "source-layer": "road" }),
        "no type": withLayers({ id: "a", source: "v" }),
        "value (position is the kazamap key)": withLayers({ ...kazamap.layers[1], width: "x" }),
        "source not in the document": withLayers({ ...kazamap.layers[1], source: "nowhere" }),
        "vector layer without sourceLayer": withLayers({ id: "a", type: "line", source: "v" }),
        "duplicate id": withLayers(kazamap.layers[0], kazamap.layers[0]),
        "ref to nothing": withLayers({ id: "a", ref: "nowhere" }),
        "outside the layers": attempt(() => ToMaplibreStyle({ ...kazamap, sources: { ...outside.sources, bad: { type: "nope" } } })),
        "no version": attempt(() => ToMaplibreStyle(_.omit(kazamap, ["version"]))),
        "ToKazamapStyle: the same property twice": attempt(() => ToKazamapStyle({ ...outside, layers: [{ ...kazamap.layers[1], paint: { "line-color": "#f5b800" } }] })),
    }
    for (const [label, e] of Object.entries(errors)) check(`16 error: ${label}`, "error" in (e as object))
    const outer = attemptMessage(() => ToMaplibreStyle(_.omit(kazamap, ["version"])))
    check("16 the message of a problem outside the layers has no layer number", !!outer && !outer.includes("layers["))
    result["16 style documents"] = { kazamap: kaza, errors, "message outside the layers": outer }
})

section("types (checked with tsc)", () => {
    result["types"] = { "writable": typed.length, "not writable": [wrong.type, kebab.type] }
})

section("public API", () => {
    result["public API"] = Object.keys(api).sort()
})
