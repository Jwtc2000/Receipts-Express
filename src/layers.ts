/**
 * What is open over the current screen (a menu, the export popover, a
 * full-size receipt), innermost last. useModal adds and removes them; App
 * gives each a history entry, so Back closes it instead of leaving the screen
 * underneath.
 */
interface Layer {
  close: () => void
}

const layers: Layer[] = []
let opened: ((depth: number) => void) | null = null

/** App's side: called with how many are open each time one opens. */
export function onLayerOpened(listener: (depth: number) => void): () => void {
  opened = listener
  return () => {
    if (opened === listener) opened = null
  }
}

/** Say a layer is open. Returns what to call when it closes. */
export function addLayer(close: () => void): () => void {
  const layer = { close }
  layers.push(layer)
  opened?.(layers.length)
  return () => {
    const at = layers.indexOf(layer)
    if (at >= 0) layers.splice(at, 1)
  }
}

export const openLayers = () => layers.length

/** Ask the innermost one to close. It may stay, over a date that can't be saved. */
export const closeTopLayer = () => layers[layers.length - 1]?.close()
