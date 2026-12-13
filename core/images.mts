import { createHash } from "node:crypto"
import sharp from "sharp"

export const maxImageBytes = 2 * 1024 * 1024
export const maxImageEdge = 1920

// Keep direct links working with the original MIME type. Only the staged copy
// is replaced. Encode responsive variants separately from the original pixels.
async function fitAttachment(input: Buffer, format: string, width: number, height: number) {
  let size = Math.min(Math.max(width, height), maxImageEdge)
  while (size > 0) {
    const pipeline = sharp(input)
      .autoOrient()
      .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
    if (format === "png") {
      // Retain full colour for screenshots that only exceed the dimension limit.
      if (input.length <= maxImageBytes) {
        const lossless = await pipeline.clone().png().toBuffer({ resolveWithObject: true })
        if (lossless.data.length <= maxImageBytes) return lossless
      }
      pipeline.png({ palette: true, colours: 256, dither: 0, effort: 3 })
    } else if (format === "jpeg") pipeline.jpeg({ quality: 85, mozjpeg: true })
    else pipeline.webp({ quality: 85, smartSubsample: true })
    const result = await pipeline.toBuffer({ resolveWithObject: true })
    if (result.data.length <= maxImageBytes) return result
    size = Math.floor(size * 0.8)
  }
  throw new Error("Cannot fit image into the publication size limit")
}

export type ImageVariant = { width: number; name: string; data: Buffer }
export type OptimizedImage = {
  width: number
  height: number
  attachment?: Buffer
  variants: ImageVariant[]
}

export type VariantCache = (name: string, encode: () => Promise<Buffer>) => Promise<Buffer>

// An omitted attachment means the original bytes already satisfy both limits.
export async function optimizeImage(
  input: Buffer,
  cache: VariantCache = (_, encode) => encode(),
): Promise<OptimizedImage | undefined> {
  const meta = await sharp(input).metadata()
  const oversized = input.length > maxImageBytes || Math.max(meta.width, meta.height) > maxImageEdge
  if (
    !meta.width ||
    !meta.height ||
    (meta.pages ?? 1) > 1 ||
    !["png", "jpeg", "webp"].includes(meta.format)
  ) {
    if (oversized) throw new Error("Oversized unsupported or animated image")
    return
  }
  const { width, height } = meta.autoOrient ?? meta
  let fallback = { width, height }
  let attachment: Buffer | undefined
  if (oversized) {
    const { info, data } = await fitAttachment(input, meta.format, width, height)
    attachment = data
    fallback = { width: info.width, height: info.height }
  }
  if (meta.format === "webp") return { ...fallback, attachment, variants: [] }
  const png = meta.format === "png"
  const variants: ImageVariant[] = []
  let limit = Math.min(input.length, maxImageBytes + 1)
  const maxWidth = Math.min(
    width,
    Math.max(1, Math.floor((width * maxImageEdge) / Math.max(width, height))),
  )
  // Each smaller candidate must also save bytes over the next larger one.
  for (const size of [...new Set([maxWidth, 1440, 720, 480])]
    .filter((w) => w <= maxWidth)
    .sort((a, b) => b - a)) {
    const options =
      png && size === width && !oversized
        ? { lossless: true }
        : { quality: 88, smartSubsample: true }
    const hash = createHash("sha256")
      .update(input)
      .update(JSON.stringify([sharp.versions, size, maxImageEdge, options]))
      .digest("hex")
      .slice(0, 24)
    const name = hash + ".webp"
    const buffer = await cache(name, () =>
      sharp(input)
        .autoOrient()
        .resize({ width: size, height: maxImageEdge, fit: "inside", withoutEnlargement: true })
        .webp(options)
        .toBuffer(),
    )
    if (buffer.length >= limit) continue
    limit = buffer.length
    variants.unshift({ width: size, name, data: buffer })
  }
  const largest = variants.at(-1)
  if (largest && largest.width >= fallback.width) {
    fallback = {
      width: largest.width,
      height: Math.max(1, Math.round((height * largest.width) / width)),
    }
  }
  return { ...fallback, attachment, variants }
}
