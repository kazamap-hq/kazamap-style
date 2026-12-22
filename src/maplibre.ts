// The MapLibre adapter (@kazamap/style/maplibre): thin functions that put the kazamap format on a map through MapLibre's public API.
//
// - Nothing here patches or extends Map. maplibre-gl is imported for its types only, so it adds nothing to a bundle by itself.
// - Problems known at the call throw there, before the map changes. Problems found later (a style read from a URL, a map whose first style is still
//   loading) leave the map as it is and arrive as the map's "error" event. transformStyle must not throw: MapLibre would drop the current style first.
// - Which layers belong to the basemap is written in the metadata of the style, so it goes wherever the style goes: a plain map.setStyle drops it,
//   and transformStyle can run twice (MapLibre does so when a style cannot be diffed) with the same result.

import _ from "ansuko"
import type { Map as MaplibreMap, RequestTransformFunction, StyleSpecification, TransformStyleFunction } from "maplibre-gl"
import { ToMaplibreLayers } from "./layers.js"
import { ToMaplibreStyle } from "./style.js"
import { StyleError } from "./types.js"
import type { LayerSpecification, StyleIssue } from "./types.js"

/** Key in the metadata of a style: the ids that came with it ({ layers, sources }). Everything else on the map was added later */
const BASEMAP_META = "kazamap:basemap"
/** Key in the metadata of a layer added with AddLayers. Read only when the style has no BASEMAP_META (it was not set with SetStyle or SetBasemap) */
const ADDED_META = "kazamap:added"

/** The options of map.setStyle, passed on as they are. diff is true unless given */
export type SetStyleOptions = NonNullable<Parameters<MaplibreMap["setStyle"]>[1]>

export interface AddLayersOptions {
    /** id of a source that is already on the map */
    source: string
    /** Layer name inside a vector tile (omit for a geojson source). If omitted, what each layer has is used */
    sourceLayer?: string
    /** id of the layer to put them under. On top of everything if omitted */
    before?: string
}

/** Which map or layer to read, and from where. Exactly one of uid and token */
export type KazamapTarget = {
    /** Address of kazamap (the one its screen opens at, such as https://map.example.com) */
    server: string
    /** Options of the fetch: a signal to cancel it, or headers when the server is asked by uid. Do not put an API key in a page others can open */
    request?: RequestInit
} & (
    /** uid of the map or layer. Read with the permissions of whoever is signed in to kazamap */
    | { uid: string, token?: undefined }
    /** The part after /p/ in the URL of a public link. Needs no sign-in, and works from pages on other sites */
    | { token: string, uid?: undefined }
)

export type LoadKazamapMapOptions = KazamapTarget & SetStyleOptions
export type LoadKazamapLayerOptions = KazamapTarget & Pick<AddLayersOptions, "before">

/** Key in the metadata of a style read from kazamap: what it was made from, and what could not be carried over */
const EXPORT_META = "kazamap:export"

const EMPTY_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] }

const withMeta = (metadata: unknown, key: string, value: unknown) => ({ ...(_.isPlainObject(metadata) ? metadata as object : {}), [key]: value })

/** Converts a document and writes down which ids came with it */
const toBasemap = (doc: unknown): StyleSpecification => {
    const style = ToMaplibreStyle(doc)
    return { ...style, metadata: withMeta(style.metadata, BASEMAP_META, { layers: style.layers.map(l => l.id), sources: Object.keys(style.sources) }) }
}

/** The layers and sources of a style that were added after its basemap */
const addedTo = (style: StyleSpecification): Pick<StyleSpecification, "layers" | "sources"> => {
    const base = (style.metadata as Record<string, { layers: string[], sources: string[] }> | undefined)?.[BASEMAP_META]
    const layers = style.layers.filter(l => base ? !base.layers.includes(l.id) : (l.metadata as Record<string, unknown> | undefined)?.[ADDED_META])
    // A source of the old basemap stays too while an added layer draws from it
    const used = new Set(layers.map(l => "source" in l ? l.source : undefined))
    const sources = Object.fromEntries(Object.entries(style.sources).filter(([id]) => used.has(id) || (base && !base.sources.includes(id))))
    return { layers, sources }
}

/** Puts what was added to previous on top of the basemap. StyleError when an id is used by both */
const mergeAdded = (previous: StyleSpecification | undefined, basemap: StyleSpecification): StyleSpecification => {
    if (!previous) return basemap
    const added = addedTo(previous)
    const ids = new Set(added.layers.map(l => l.id))
    const issues: StyleIssue[] = basemap.layers.flatMap((l, layer): StyleIssue[] =>
        ids.has(l.id) ? [{ layer, path: ["id"], code: "invalid", message: `a layer added to the map already has the id "${l.id}"` }] : [])
    for (const [id, source] of Object.entries(added.sources)) {
        if (id in basemap.sources && !_.isEqual(source, basemap.sources[id])) {
            issues.push({ layer: -1, path: [], code: "invalid", message: `sources.${id}: a layer added to the map draws from another source with this id` })
        }
    }
    if (issues.length > 0) throw new StyleError(issues)
    // Labels of the added layers need glyphs even when the new basemap has none
    const glyphs = basemap.glyphs ?? (added.layers.length > 0 ? previous.glyphs : undefined)
    return {
        ...basemap,
        ...(glyphs === undefined ? {} : { glyphs }),
        sources: { ...basemap.sources, ...added.sources },
        layers: [...basemap.layers, ...added.layers],
    }
}

/** MapLibre's own way to report a problem found after the call: the "error" event, or the console when nobody listens */
const report = (map: MaplibreMap, error: unknown) => {
    if (map.listens("error")) map.fire("error", { error })
    else console.error(error)
}

/** Runs build inside transformStyle, then the caller's transformStyle. If build throws, the map keeps its style */
const transformWith = (map: MaplibreMap, build: TransformStyleFunction, then?: TransformStyleFunction): TransformStyleFunction => (previous, next) => {
    let style: StyleSpecification
    try {
        style = build(previous, next)
    } catch (e) {
        report(map, e)
        return previous ?? EMPTY_STYLE
    }
    return then ? then(previous, style) : style
}

/**
 * Converts a style document (kazamap format, MapLibre format or a mix; or the URL of one, in JSON) and gives it to map.setStyle. The whole style is replaced, added layers included;
 * SetBasemap keeps them. A URL is fetched by MapLibre (transformRequest applies) and converted when it arrives.
 * StyleError if the document has a problem; for a URL, the "error" event of the map.
 */
export const SetStyle = (map: MaplibreMap, doc: unknown, options: SetStyleOptions = {}): void => {
    if (typeof doc === "string") {
        map.setStyle(doc, { diff: true, ...options, transformStyle: transformWith(map, (_previous, next) => toBasemap(next), options.transformStyle) })
    } else {
        map.setStyle(toBasemap(doc), { diff: true, ...options })
    }
}

/**
 * Replaces the basemap and keeps the layers and sources added after it, on top of the new one and in their order. Everything outside layers and sources
 * (terrain, sky, sprite, projection, ...) becomes that of the new basemap; glyphs stay if it has none.
 *
 * "Added" is whatever did not come with the last SetStyle or SetBasemap, by AddLayers or by map.addLayer. A style set in another way (the style option
 * of Map, map.setStyle) does not say what came with it, so only the layers added with AddLayers are kept then, with their sources.
 *
 * StyleError if the document has a problem or shares an id with what was added; for a URL, or while the current style is loading, the "error" event of the map.
 * options.transformStyle receives the merged style. The transformStyle option of Map is not used here.
 * If the first style of the map never loads, neither does this one (MapLibre waits for it): use SetStyle.
 */
export const SetBasemap = (map: MaplibreMap, basemap: unknown, options: SetStyleOptions = {}): void => {
    if (typeof basemap === "string") {
        const build: TransformStyleFunction = (previous, next) => mergeAdded(previous, toBasemap(next))
        map.setStyle(basemap, { diff: true, ...options, transformStyle: transformWith(map, build, options.transformStyle) })
        return
    }
    const style = toBasemap(basemap)
    // Only to throw here: layers may still be added before MapLibre runs transformStyle, so the merge itself is done there
    mergeAdded(map.getStyle(), style)
    map.setStyle(style, { diff: true, ...options, transformStyle: transformWith(map, mergeAdded as TransformStyleFunction, options.transformStyle) })
}

/** The style on the map. Throws if there is none yet, or if the layer to put things under is not in it */
const loadedStyle = (map: MaplibreMap, before: string | undefined): StyleSpecification => {
    const style = map.getStyle() as StyleSpecification | undefined
    if (!style) throw new Error("The map's style is not loaded yet. Wait for its \"load\" or \"style.load\" event")
    if (before !== undefined && !map.getLayer(before)) throw new Error(`Layer "${before}" (before) is not on the map`)
    return style
}

/** Throws if the map already has a layer with one of the ids */
const checkIds = (map: MaplibreMap, layers: readonly LayerSpecification[]) => {
    const taken = layers.flatMap((l, layer): StyleIssue[] => map.getLayer(l.id) ? [{ layer, path: ["id"], code: "invalid", message: `the map already has a layer "${l.id}"` }] : [])
    if (taken.length > 0) throw new StyleError(taken)
}

const addAll = (map: MaplibreMap, layers: readonly LayerSpecification[], before: string | undefined): string[] => {
    for (const l of layers) map.addLayer({ ...l, metadata: withMeta(l.metadata, ADDED_META, true) } as LayerSpecification, before)
    return layers.map(l => l.id)
}

/**
 * Adds layers in kazamap format (MapLibre format or a mix is fine) that draw one source of the map, and returns their ids (to remove them later).
 * All of them are checked first, against that source: on a problem it throws and adds none.
 */
export const AddLayers = (map: MaplibreMap, layers: readonly unknown[], options: AddLayersOptions): string[] => {
    const { source, sourceLayer, before } = options
    const style = loadedStyle(map, before)
    if (!style.sources[source]) throw new Error(`Source "${source}" is not on the map`)
    const out = ToMaplibreStyle({
        version: 8,
        ...(style.glyphs === undefined ? {} : { glyphs: style.glyphs }),
        sources: { [source]: style.sources[source] },
        layers: ToMaplibreLayers(layers, { sourceId: source, sourceLayer }),
    }).layers
    checkIds(map, out)
    return addAll(map, out, before)
}

/** Reads a map or a layer of kazamap (its style.json5). What kazamap had to leave out goes to the console as a warning */
const fetchKazamap = async (kind: "map" | "layer", { server, uid, token, request }: KazamapTarget): Promise<unknown> => {
    if ((uid === undefined) === (token === undefined)) throw new Error("Give either uid or token")
    const path = token === undefined ? `${kind}s/${encodeURIComponent(uid!)}` : `public/${encodeURIComponent(token)}`
    const res = await fetch(`${server.replace(/\/+$/, "")}/api/${path}/style.json5`, request)
    const text = await res.text()
    const doc = _.parseJSON(text) as { reason?: string, metadata?: Record<string, { kind?: string, issues?: { level: string, message: string }[] }> } | null
    // The token is not in the messages: whoever has it can open the link
    if (!res.ok) throw new Error(`Could not read the ${kind} from ${server}: ${res.status}${doc?.reason ? ` ${doc.reason}` : ""}`)
    const meta = doc?.metadata?.[EXPORT_META]
    if (!meta) throw new Error(`Could not read the ${kind} from ${server}: the response is not a style of kazamap`)
    if (meta.kind !== kind) throw new Error(`This link is of a ${meta.kind}, not of a ${kind}. Use ${meta.kind === "map" ? "LoadKazamapMap" : "LoadKazamapLayer"}`)
    for (const issue of meta.issues ?? []) if (issue.level === "warning") console.warn(`[kazamap] ${issue.message}`)
    return doc
}

/**
 * Reads a saved map from kazamap, basemap included, and gives it to SetStyle. The whole style is replaced. As with map.setStyle, the saved view is used
 * only if the map has no center or zoom of its own yet.
 * Rejects if it cannot be read or has a problem (the map then stays as it is).
 */
export const LoadKazamapMap = async (map: MaplibreMap, { server, uid, token, request, ...options }: LoadKazamapMapOptions): Promise<void> => {
    SetStyle(map, await fetchKazamap("map", { server, uid, token, request } as KazamapTarget), options)
}

/**
 * Reads a saved layer from kazamap, adds it with its sources to the style on the map, and returns the ids of the layers. SetBasemap keeps them.
 * If the style on the map has no glyphs, those of kazamap are set; otherwise labels use the ones it has (see GlyphRouter).
 * Rejects, adding nothing, if it cannot be read or an id is taken. The map's style must be loaded by the time the response arrives.
 */
export const LoadKazamapLayer = async (map: MaplibreMap, { server, uid, token, request, before }: LoadKazamapLayerOptions): Promise<string[]> => {
    const { sources, layers, glyphs } = ToMaplibreStyle(await fetchKazamap("layer", { server, uid, token, request } as KazamapTarget))
    const current = loadedStyle(map, before)
    const taken = Object.keys(sources).filter(id => current.sources[id] && !_.isEqual(current.sources[id], sources[id]))
        .map((id): StyleIssue => ({ layer: -1, path: [], code: "invalid", message: `sources.${id}: the map already has another source with this id` }))
    if (taken.length > 0) throw new StyleError(taken)
    checkIds(map, layers)
    if (glyphs && !current.glyphs) map.setGlyphs(glyphs)
    for (const [id, source] of Object.entries(sources)) if (!current.sources[id]) map.addSource(id, source)
    return addAll(map, layers, before)
}

/**
 * A transformRequest for a style whose glyphs are those of one server (`glyphs`, serving the fontstacks `served`) while its basemap's labels use other fonts:
 * requests for fontstacks that are not served go to `basemapGlyphs`, the glyphs URL of the basemap's own style. A style can have only one glyphs URL.
 * MapLibre puts the fontstack into the template as is (without encoding), so it is cut out before and after the template.
 * null when there is nothing to redirect (one of the two is missing). Set it before the style: MapLibre remembers each fontstack and range it fetched.
 */
export const GlyphRouter = (glyphs: string | null | undefined, served: readonly string[], basemapGlyphs: string | null | undefined): RequestTransformFunction | null => {
    const at = glyphs?.indexOf("{fontstack}") ?? -1
    const rangeAt = glyphs?.indexOf("{range}", at) ?? -1
    if (!glyphs || !basemapGlyphs || at < 0 || rangeAt < 0) return null
    const prefix = glyphs.slice(0, at)
    const middle = glyphs.slice(at + "{fontstack}".length, rangeAt)
    const suffix = glyphs.slice(rangeAt + "{range}".length)
    return (url, resourceType) => {
        if (resourceType !== "Glyphs" || !url.startsWith(prefix) || !url.endsWith(suffix)) return undefined
        const inner = url.slice(prefix.length, url.length - suffix.length)
        const split = inner.lastIndexOf(middle)
        const fontstack = inner.slice(0, split)
        // A text-font that lists several fonts (["A", "B"]) is requested as one "A,B". If all are served, the first server is kept
        if (split < 0 || fontstack.split(",").every(f => served.includes(f))) return undefined
        return { url: basemapGlyphs.replace("{fontstack}", fontstack).replace("{range}", inner.slice(split + middle.length)) }
    }
}
