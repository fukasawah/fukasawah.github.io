import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"

const out = process.argv[2] ?? "public"
const read = (...path) => readFile(join(out, ...path), "utf8")
const host = process.env.SITE_BASE_URL || "fukasawah.github.io"
const origin = "https://" + host
const index = JSON.parse(await read("static/contentIndex.json"))
const localHosts = new Set([host, "fukasawah.github.io"])
for (const [slug, page] of Object.entries(index)) {
  if (!page.filePath?.endsWith(".md")) continue
  const html = await read(slug + ".html")
  const canonical = slug.endsWith("/index") ? slug.slice(0, -5) : slug === "index" ? "" : slug
  for (const [, src] of html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/gi)) {
    const url = URL.parse(src, origin + "/" + canonical)
    if (!url || !localHosts.has(url.hostname)) continue
    const path = decodeURIComponent(url.pathname).split("/").filter(Boolean)
    assert.ok(path.length && !path.some((segment) => segment === "." || segment === ".." || segment.includes("\\")), src)
    assert.ok((await readFile(join(out, ...path))).length, "Missing image on " + slug + ": " + src)
  }
}

const feedPaths = ["/index.xml", "/posts/index.xml", "/updates.xml", "/tags/index.xml",
  ...(await readdir(out, { recursive: true })).map((file) => file.replaceAll("\\", "/"))
    .filter((file) => /^tags\/.+\/index\.xml$/.test(file)).map((file) => "/" + file)]
for (const path of feedPaths) {
  const xml = await read(path.slice(1))
  assert.match(xml, /<rss version="2\.0"/, path)
  assert.ok(xml.includes('href="' + new URL(path, origin).href + '"'), path)
  const published = [...xml.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((match) => Date.parse(match[1]))
  assert.ok(published.every((date, i) => Number.isFinite(date) && (i === 0 || date <= published[i - 1])), path)
}
assert.match(await read("index.html"), /新着記事/)
assert.ok((await read("sitemap.xml")).includes(origin + "/"))
assert.ok(!(await readdir(out, { recursive: true })).some((path) => /\.(md|markdown)$/i.test(path)))
console.log("Verified generated images, sitemap and " + feedPaths.length + " feeds.")
