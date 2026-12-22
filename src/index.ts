// The kazamap style format: MapLibre layers with paint and layout flattened, the type prefix dropped and camelCase keys.
// This entry does not import maplibre-gl, so it also runs in Node. The functions for a map are in ./maplibre (@kazamap/style/maplibre).

export * from "./types.js"
export { JOINED_WORDS, LAYER_TYPES, ROOT_KEYS, FindStyleProperty, IsLayerType, KazaKeyOf, LayerTypeOf, NormalizeEnumValue, RootKeyOf, RootSpecNameOf, SpecNameOf, StyleNamesOf, StyleProperties, ToCamelCase } from "./names.js"
export type { StyleProperty } from "./names.js"
export { NormalizeLayer, ToMaplibreLayers, ValidateLayers } from "./layers.js"
export type { ToMaplibreOptions, ValidateOptions } from "./layers.js"
export { ToKazamapStyle, ToMaplibreStyle } from "./style.js"
export { FontIssues, ResolveTextFont } from "./fonts.js"
export { RampColor, RepresentativeColor } from "./color.js"
export { LegendSymbolOf } from "./symbol.js"
export type { LegendSymbol, LegendSymbolKind } from "./symbol.js"
export { IsRampLiteral, ParseData, ParseZoom } from "./ramp.js"
export type { DataInput, DataRamp, Interpolation, RampLiteral, ZoomRamp } from "./ramp.js"
export { ApplyOpacity } from "./opacity.js"
export { DEFAULT_FILL_OPACITY, GeomKindOf, InitialStyle, IsGeometryType, LAYER_SIZES, LINE_TYPES, POINT_STROKE_COLOR, POINT_TYPES, POLYGON_TYPES } from "./initial.js"
export type { DefaultLayerOptions, GeomKind, InitialStyleOptions } from "./initial.js"
