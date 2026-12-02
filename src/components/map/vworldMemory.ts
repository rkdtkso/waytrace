/** Compressed texture mip arrays have no top-level width; avoid the loader's NaN fallback. */
export function vworldModelBytes(gltf: { images?: { image?: unknown; bufferView?: unknown }[]; bufferViews?: { byteLength?: number }[] }): number {
  const imageBytes = (image: unknown): number => {
    if (Array.isArray(image)) return image.reduce((sum, level) => sum + imageBytes(level), 0)
    if (!image || typeof image !== 'object') return 0
    const value = image as { width?: number; height?: number; data?: { byteLength?: number } | unknown[] }
    if (Array.isArray(value.data)) return imageBytes(value.data)
    if (Number.isFinite(value.data?.byteLength)) return value.data!.byteLength!
    return Number.isFinite(value.width) && Number.isFinite(value.height) ? Math.ceil(value.width! * value.height! * 4 * 4 / 3) : 0
  }
  const images = gltf.images ?? [], imageViews = new Set(images.map(image => image.bufferView))
  const buffers = (gltf.bufferViews ?? []).filter(view => !imageViews.has(view)).reduce((sum, view) => sum + (view.byteLength ?? 0), 0)
  return Math.max(128 * 1024, buffers + images.reduce((sum, image) => sum + imageBytes(image.image), 0))
}
