// Whole style documents: a MapLibre style whose layers are written in kazamap format.
//
// - ToMaplibreStyle: such a document (layers in kazamap format, MapLibre format or a mix) -> a MapLibre style, validated.
// - ToKazamapStyle: the opposite direction.
//
// Only layers is converted. Everything outside it (version, sources, glyphs, sprite, terrain, keys not in the spec, ...) is passed through as is,
// with the same names as in MapLibre. source / sourceLayer are the ones written in each layer.
// Layers with `ref` (an old notation MapLibre still loads) are resolved with the official derefLayers.

import _ from "ansuko"
import { derefLayers, validateStyleMin } from "@maplibre/maplibre-gl-style-spec"
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec"
import { EmitLayer, EmitLayers, IssueFromSpec, NormalizeInto } from "./layers.js"
import type { Raw } from "./layers.js"
import { StyleError } from "./types.js"
import type { KazaLayer, KazaStyle, LayerSpecification, StyleIssue, StyleLayerType } from "./types.js"

/** Resolves `ref`. A layer whose parent is missing or broken is left as is (it has no type, so normalization reports it). */
const resolveRefs = (layers: readonly unknown[]): unknown[] => {
    const isObject = (l: unknown): l is Raw => _.isPlainObject(l)
    const byId = new Map(layers.filter(isObject).map(l => [l.id, l]))
    return layers.map(layer => {
        if (!isObject(layer) || !("ref" in layer)) return layer
        // The parent is brought to MapLibre format first: derefLayers copies the spec's keys (minzoom, layout, ...)
        const issues: StyleIssue[] = []
        const parent = NormalizeInto(byId.get(layer.ref), 0, issues)
        if (!parent || issues.length > 0) return layer
        return derefLayers([EmitLayer(parent), layer as unknown as LayerSpecification])[1]
    })
}

/** The document and its normalized layers. StyleError if it is not a style document or a layer cannot be normalized. */
const read = (doc: unknown): { style: Raw, layers: Raw[] } => {
    const fail = (message: string) => new StyleError([{ layer: -1, path: [], code: "invalid", message }])
    if (!_.isPlainObject(doc)) throw fail("style must be an object")
    const style = doc as Raw
    if (!Array.isArray(style.layers)) throw fail("layers must be an array")
    const issues: StyleIssue[] = []
    const layers = resolveRefs(style.layers).map((l, i) => NormalizeInto(l, i, issues))
    if (issues.length > 0) throw new StyleError(issues)
    return { style, layers: layers as Raw[] }
}

/**
 * A style document whose layers are in kazamap format (MapLibre format or a mix is fine) -> a MapLibre style, ready for `map.setStyle`.
 * StyleError if a layer cannot be normalized, or if the result does not pass validateStyleMin (MapLibre does not load such a style either).
 * Keys of a layer that are not in the spec are left out with console.warn. The input is not modified; values outside layers are shared with it.
 */
export const ToMaplibreStyle = (doc: unknown): StyleSpecification => {
    const { style, layers } = read(doc)
    const out = { ...style, layers: EmitLayers(layers) } as unknown as StyleSpecification
    const errors = validateStyleMin(out)
    if (errors.length > 0) {
        const types = layers.map(l => l.type as StyleLayerType)
        throw new StyleError(errors.map(e => IssueFromSpec(e.message, types, [...layers.keys()])))
    }
    return out
}

/**
 * A MapLibre style -> the same document with its layers in kazamap format. Everything outside layers stays as is.
 * StyleError if a layer cannot be normalized. Values are not validated (ToMaplibreStyle does that).
 */
export const ToKazamapStyle = (doc: unknown): KazaStyle => {
    const { style, layers } = read(doc)
    return { ...style, layers: layers as unknown as KazaLayer[] } as unknown as KazaStyle
}
