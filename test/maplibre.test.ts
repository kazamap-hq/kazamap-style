// The parts of the adapter that need no map. The rest is in e2e/maplibre.test.ts

import { readFileSync, readdirSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { GlyphRouter } from "../src/maplibre"

describe("GlyphRouter", () => {
    const OWN = "https://own.example/fonts/{fontstack}/{range}.pbf"
    const BASE = "https://base.example/glyphs/{fontstack}/{range}.pbf?key=a"
    const route = GlyphRouter(OWN, ["Noto Sans Regular", "Noto Sans Bold"], BASE)!

    it("leaves the served fontstacks where they are", () => {
        expect(route("https://own.example/fonts/Noto Sans Regular/0-255.pbf", "Glyphs")).toBeUndefined()
        expect(route("https://own.example/fonts/Noto Sans Regular,Noto Sans Bold/0-255.pbf", "Glyphs")).toBeUndefined()
    })

    it("sends the others to the glyphs of the basemap", () => {
        expect(route("https://own.example/fonts/Roboto/256-511.pbf", "Glyphs")).toEqual({ url: "https://base.example/glyphs/Roboto/256-511.pbf?key=a" })
        expect(route("https://own.example/fonts/Noto Sans Regular,Roboto/0-255.pbf", "Glyphs"))
            .toEqual({ url: "https://base.example/glyphs/Noto Sans Regular,Roboto/0-255.pbf?key=a" })
    })

    it("does not touch other requests", () => {
        expect(route("https://own.example/fonts/Roboto/0-255.pbf", "Tile")).toBeUndefined()
        expect(route("https://other.example/Roboto/0-255.pbf", "Glyphs")).toBeUndefined()
    })

    it("is null when there is nothing to redirect", () => {
        expect(GlyphRouter(null, [], BASE)).toBeNull()
        expect(GlyphRouter(OWN, [], null)).toBeNull()
        expect(GlyphRouter("https://own.example/fonts.pbf", [], BASE)).toBeNull()
    })
})

it("only the adapter names maplibre-gl, and only for its types", () => {
    const src = new URL("../src/", import.meta.url)
    const imports = readdirSync(src).flatMap(file =>
        [...readFileSync(new URL(file, src), "utf8").matchAll(/^(?:import|export) .*from "maplibre-gl.*"$/gm)].map(m => `${file}: ${m[0]}`))
    expect(imports).toHaveLength(1)
    expect(imports[0]).toMatch(/^maplibre\.ts: import type /)
    expect(readFileSync(new URL("index.ts", src), "utf8")).not.toContain("./maplibre\"")
})
