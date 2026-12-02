/** A glTF placeholder or missing image must not pass as a photographed building. */
export function hasVworldPhoto(gltf?: { textures?: { source?: { image?: unknown } }[] }): boolean {
  const pixels = (image: unknown): number => {
    if (Array.isArray(image)) return Math.max(0, ...image.map(pixels))
    if (!image || typeof image !== 'object') return 0
    const value = image as { width?: number; height?: number; data?: unknown }
    if (Number.isFinite(value.width) && Number.isFinite(value.height)) return value.width! * value.height!
    return Array.isArray(value.data) ? pixels(value.data) : 0
  }
  return Boolean(gltf?.textures?.some(texture => pixels(texture.source?.image) > 16))
}
