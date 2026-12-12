import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { dirname, join, sep } from "node:path"

// Only process images already selected by Quartz for publication. The vault
// and the original attachment URLs are untouched. Reuse the pinned engine's tools.
export async function optimizeImages(runtime, out) {
  const require = createRequire(join(runtime, "package.json"))
  const sharp = require("sharp")
  const { parse, serializeOuter } = require("parse5")
  const cache = join(dirname(runtime), "image-cache")
  const destination = join(out, "static", "images")
  await Promise.all([mkdir(cache, { recursive: true }), mkdir(destination, { recursive: true })])
  const built = new Map()
  const files = await readdir(out, { recursive: true })
  const images = new Set(files.filter((p) => /\.(png|jpe?g)$/i.test(p)))
  const jobs = []
  const pages = []
  const origin = "https://site.invalid"

  // Source offsets let us preserve scripts, whitespace and markup outside the img.
  for (const page of files.filter((p) => p.endsWith(".html"))) {
    const html = await readFile(join(out, page), "utf8")
    if (!html.includes("<img")) continue
    const edits = []
    function walk(node) {
      if (node.tagName === "img" && node.parentNode?.tagName !== "picture") {
        const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]))
        if (!attrs.src || "srcset" in attrs) return
        const url = URL.parse(attrs.src, origin + "/" + page.split(sep).join("/"))
        if (!url || url.origin !== origin || url.search || url.hash) return
        const file = decodeURIComponent(url.pathname.slice(1)).split("/").join(sep)
        if (!images.has(file)) return
        if (!built.has(file)) {
          built.set(file, null)
          jobs.push(file)
        }
        edits.push({ node, file, url, attrs })
      }
      for (const child of node.childNodes ?? []) walk(child)
    }
    walk(parse(html, { sourceCodeLocationInfo: true }))
    if (edits.length) pages.push({ page, html, edits })
  }

  async function encode(file) {
    const input = await readFile(join(out, file))
    const meta = await sharp(input).metadata()
    if (!meta.width || !meta.height || meta.pages > 1) return
    const { width, height } = meta.autoOrient ?? meta
    const png = meta.format === "png"
    const variants = []
    let limit = input.length
    // Each smaller candidate must also save bytes over the next larger one.
    for (const size of [...new Set([width, 1440, 720, 480])]
      .filter((w) => w <= width)
      .sort((a, b) => b - a)) {
      const options =
        png && size === width ? { lossless: true } : { quality: 88, smartSubsample: true }
      const hash = createHash("sha256")
        .update(input)
        .update(JSON.stringify([sharp.versions, size, options]))
        .digest("hex")
        .slice(0, 24)
      const name = hash + ".webp"
      const cached = join(cache, name)
      let buffer
      try {
        buffer = await readFile(cached)
      } catch (error) {
        if (error.code !== "ENOENT") throw error
        buffer = await sharp(input)
          .autoOrient()
          .resize({ width: size, withoutEnlargement: true })
          .webp(options)
          .toBuffer()
        await writeFile(cached, buffer)
      }
      if (buffer.length >= limit) continue
      limit = buffer.length
      await copyFile(cached, join(destination, name))
      variants.unshift({ width: size, src: "/static/images/" + name })
    }
    built.set(file, { width, height, variants })
  }

  async function worker() {
    while (jobs.length) await encode(jobs.pop())
  }
  await Promise.all([worker(), worker(), worker()])
  for (const { page, html, edits } of pages) {
    let output = html
    for (const { node, file, url, attrs } of edits.reverse()) {
      const image = built.get(file)
      if (!image) continue
      const { width, height, variants } = image
      if (!attrs.width && !attrs.height) Object.assign(attrs, { width, height })
      attrs.loading ??= "lazy"
      const full = variants.find((v) => v.width === width)
      if (full) attrs.src = full.src
      // Quartz rebases src on SPA navigation and in popovers, but not srcset.
      const candidates = full ? variants : [...variants, { width, src: url.pathname }]
      if (candidates.length > 1) {
        attrs.srcset = candidates.map((v) => v.src + " " + v.width + "w").join(", ")
        attrs.sizes ??=
          "auto, (max-width: 712px) calc(100vw - 36px), " + Math.min(width, 672) + "px"
      }
      node.attrs = Object.entries(attrs).map(([name, value]) => ({ name, value: String(value) }))
      const { startOffset, endOffset } = node.sourceCodeLocation
      output = output.slice(0, startOffset) + serializeOuter(node) + output.slice(endOffset)
    }
    await writeFile(join(out, page), output)
  }
  console.log("Processed " + built.size + " published images.")
}
