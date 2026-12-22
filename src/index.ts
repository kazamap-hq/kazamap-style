// The kazamap style format: MapLibre layers with paint and layout flattened, the type prefix dropped and camelCase keys.
// This entry does not import maplibre-gl, so it also runs in Node. The functions for a map are in ./maplibre (@kazamap/style/maplibre).

export * from "./types"
export { JOINED_WORDS, LAYER_TYPES, ROOT_KEYS, FindStyleProperty, IsLayerType, KazaKeyOf, LayerTypeOf, NormalizeEnumValue, RootKeyOf, RootSpecNameOf, SpecNameOf, StyleNamesOf, StyleProperties, ToCamelCase } from "./names"
export type { StyleProperty } from "./names"
export { NormalizeLayer, ToMaplibreLayers, ValidateLayers } from "./layers"
export type { ToMaplibreOptions, ValidateOptions } from "./layers"
export { ToKazamapStyle, ToMaplibreStyle } from "./style"
export { FontIssues, ResolveTextFont } from "./fonts"
export { RampColor, RepresentativeColor } from "./color"
export { LegendSymbolOf } from "./symbol"
export type { LegendSymbol, LegendSymbolKind } from "./symbol"
export { IsRampLiteral, ParseData, ParseZoom } from "./ramp"
export type { DataInput, DataRamp, Interpolation, RampLiteral, ZoomRamp } from "./ramp"
export { ApplyOpacity } from "./opacity"
export { DEFAULT_FILL_OPACITY, GeomKindOf, InitialStyle, IsGeometryType, LAYER_SIZES, LINE_TYPES, POINT_STROKE_COLOR, POINT_TYPES, POLYGON_TYPES } from "./initial"
export type { DefaultLayerOptions, GeomKind, InitialStyleOptions } from "./initial"
