import path from "node:path"
import { visit } from "unist-util-visit"
import type { PluginTypes } from "../../quartz/plugins/types"
import type { FilePath } from "../../quartz/util/path"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { optimizeImage, type VariantCache } from "../../core/images.mjs"

type PublishedImage = {
  width: number
  height: number
  variants: { width: number; src: string }[]
}

async function publishImages(out: string, files: string[]) {
  const cache = path.resolve("../image-cache")
  const destination = path.join(out, "static", "images")
  await Promise.all([mkdir(cache, { recursive: true }), mkdir(destination, { recursive: true })])
  const cached: VariantCache = async (name, encode) => {
    const file = path.join(cache, name)
    try {
      return await readFile(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    const data = await encode()
    await writeFile(file, data)
    return data
  }

  const images = new Map<string, PublishedImage>()
  const jobs = files.filter((file) => /\.(png|jpe?g|webp)$/i.test(file))
  async function worker() {
    for (let file = jobs.pop(); file; file = jobs.pop()) {
      const target = path.join(out, file)
      const image = await optimizeImage(await readFile(target), cached).catch((cause) => {
        throw new Error("Failed to optimize " + file, { cause })
      })
      if (!image) continue
      if (image.attachment) await writeFile(target, image.attachment)
      const variants = []
      for (const { width, name, data } of image.variants) {
        await writeFile(path.join(destination, name), data)
        variants.push({ width, src: "/static/images/" + name })
      }
      images.set(file, { width: image.width, height: image.height, variants })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return images
}

export function installImagePipeline(plugins: PluginTypes) {
  const assets = plugins.emitters.find((e) => e.name === "Assets")
  const pages = plugins.emitters.find((e) => e.name === "PageTypeDispatcher")
  if (!assets || !pages)
    throw new Error("Quartz image pipeline requires Assets and PageTypeDispatcher")

  // Quartz 5.5 runs the dispatcher before the other emitters. In production,
  // move the native asset pass ahead of rendering, retaining its publication filter.
  const copy = assets.emit
  const render = pages.emit
  let images = new Map<string, PublishedImage>()
  assets.emit = (ctx, content, resources) =>
    ctx.argv.serve ? copy(ctx, content, resources) : Promise.resolve([])

  pages.emit = async function* (ctx, content, resources) {
    images = new Map()
    if (!ctx.argv.serve) {
      const out = ctx.argv.output
      const files = []
      for await (const file of await copy(ctx, content, resources)) {
        files.push(path.relative(out, file).split(path.sep).join("/"))
        yield file
      }
      images = await publishImages(out, files)
      for (const image of images.values()) {
        for (const variant of image.variants) yield path.join(out, variant.src) as FilePath
      }
    }
    yield* await render(ctx, content, resources)
  }

  plugins.transformers.push({
    name: "ResponsiveImages",
    renderTransforms: () => ({
      after: [
        (tree, slug) => {
          const base = new URL(slug, "https://site.invalid/")
          visit(tree, "element", (node, _, parent) => {
            if (node.tagName !== "img") return
            const attrs = node.properties
            attrs.loading ??= "lazy"
            if (parent?.type === "element" && parent.tagName === "picture") return
            if (typeof attrs.src !== "string" || attrs.srcSet || attrs.srcset) return
            const url = URL.parse(attrs.src, base)
            if (!url || url.origin !== base.origin || url.search || url.hash) return
            const image = images.get(decodeURIComponent(url.pathname.slice(1)))
            if (!image) return
            const { width, height, variants } = image
            if (!attrs.width && !attrs.height) Object.assign(attrs, { width, height })
            const full = variants.find((v) => v.width === width)
            if (full) attrs.src = full.src
            const candidates = full ? variants : [...variants, { width, src: url.pathname }]
            if (candidates.length > 1) {
              attrs.srcSet = candidates.map((v) => v.src + " " + v.width + "w").join(", ")
              attrs.sizes ??=
                "auto, (max-width: 712px) calc(100vw - 36px), " + Math.min(width, 672) + "px"
            }
          })
        },
      ],
    }),
  })
}
