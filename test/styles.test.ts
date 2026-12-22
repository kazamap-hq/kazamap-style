// Round trip of real MapLibre styles: MapLibre -> kazamap -> MapLibre. The styles are not kept in this repository; pass files or URLs:
//
//     STYLES="./style.json https://example.com/style.json" npm run test:styles
//
// The result must have no difference (the official `diff`) from the original, except that old-format filters and functions become the expressions
// that the official convertFilter / convertFunction give.

import { convertFilter, convertFunction, diff, expression, isFunction, latest, validateStyleMin } from "@maplibre/maplibre-gl-style-spec"
import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { ToKazamapStyle, ToMaplibreStyle } from "../src"

const STYLES = (process.env.STYLES ?? "").split(/\s+/).filter(Boolean)

const load = async (at: string) => {
    if (!/^https?:/.test(at)) { return JSON.parse(readFileSync(at, "utf8")) }
    const res = await fetch(at)
    if (!res.ok) { throw new Error(`${at}: ${res.status}`) }
    return res.json()
}

/** The original with old-format filters and functions converted */
const expectedOf = (style: any) => {
    const out = structuredClone(style)
    let converted = 0
    for (const layer of out.layers) {
        if (layer.filter && !expression.isExpressionFilter(layer.filter)) {
            layer.filter = convertFilter(layer.filter)
            converted++
        }
        for (const box of ["paint", "layout"]) {
            for (const [name, value] of Object.entries<any>(layer[box] ?? {})) {
                if (!isFunction(value)) { continue }
                layer[box][name] = convertFunction(value, (latest as any)[`${box}_${layer.type}`][name])
                converted++
            }
        }
    }
    return { expected: out, converted }
}

describe.skipIf(STYLES.length === 0)("round trip of real styles", () => {
    test.each(STYLES)("%s", async at => {
        const style = await load(at)
        expect(validateStyleMin(style), "the original is valid").toEqual([])
        const { expected, converted } = expectedOf(style)
        const kaza = ToKazamapStyle(style)
        const back = ToMaplibreStyle(kaza)
        process.stdout.write(`${at}: ${style.layers.length} layers, ${converted} old-format filters and functions, ${diff(style, back).length} differences from the original as written\n`)
        expect(kaza.layers.some(l => "paint" in l || "layout" in l)).toBe(false)
        expect(diff(expected, back)).toEqual([])
    }, 30_000)
})
