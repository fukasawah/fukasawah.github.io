import assert from "node:assert/strict"
import { readFile, readdir, stat } from "node:fs/promises"
import sharp from "sharp"
import { maxImageBytes, maxImageEdge } from "../core/images.mts"
import { join } from "node:path"

const out = process.argv[2] ?? "public"
const read = (...path) => readFile(join(out, ...path), "utf8")
const host = process.env.SITE_BASE_URL || "fukasawah.github.io"
const origin = "https://" + host
// 検索インデックスから公開ページをたどり、サイト内の画像参照が生成物にあるか確認する。
const index = JSON.parse(await read("static/contentIndex.json"))
for (const slug of Object.keys(index)) {
  if (slug.startsWith("tags/") && slug.endsWith("/index")) {
    assert.ok(!index[slug.slice(0, -6)], "Duplicate tag search result: " + slug)
  }
}
const localHosts = new Set([host, "fukasawah.github.io"])
for (const [slug, page] of Object.entries(index)) {
  if (!page.filePath?.endsWith(".md")) continue
  const html = await read(slug + ".html")
  const canonical = slug.endsWith("/index") ? slug.slice(0, -5) : slug === "index" ? "" : slug
  for (const [img, src] of html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"[^>]*>/gi)) {
    const url = URL.parse(src, origin + "/" + canonical)
    if (!url || !localHosts.has(url.hostname)) continue
    const path = decodeURIComponent(url.pathname).split("/").filter(Boolean)
    assert.ok(path.length && !path.some((segment) => segment === "." || segment === ".." || segment.includes("\\")), src)
    assert.ok((await readFile(join(out, ...path))).length, "Missing image on " + slug + ": " + src)
    if (src.startsWith("/static/images/")) {
      assert.match(img, /\sloading="(?:lazy|eager)"/)
      assert.match(img, /\s(?:width|height)="[^"]+"/)
    }
    for (const [, variant] of img.matchAll(/(\/static\/images\/[a-f0-9]+\.webp) \d+w/g)) {
      assert.ok((await readFile(join(out, variant))).length, "Missing variant: " + variant)
    }
  }
}

// 固定のRSSと生成されたタグ別RSSの配信URL・日付順を確認する。
await assert.rejects(read("tags/index.xml"), { code: "ENOENT" })
const feedPaths = ["/index.xml", "/posts/index.xml", "/updates.xml",
  ...(await readdir(out, { recursive: true })).map((file) => file.replaceAll("\\", "/"))
    .filter((file) => /^tags\/.+\/index\.xml$/.test(file)).map((file) => "/" + file)]
for (const path of feedPaths) {
  const xml = await read(path.slice(1))
  assert.match(xml, /<rss version="2\.0"/, path)
  assert.ok(xml.includes('href="' + new URL(path, origin).href + '"'), path)
  const published = [...xml.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((match) => Date.parse(match[1]))
  assert.ok(published.every((date, i) => Number.isFinite(date) && (i === 0 || date <= published[i - 1])), path)
}
// トップとサイトマップを確認し、元のMarkdownが公開物に混ざっていないことを検査する。
const home = await read("index.html")
for (const name of ["icon.png", "og-image.png"]) {
  assert.ok((await readFile(join(out, "static", name))).length, name)
}
assert.match(home, /記事一覧/)
// キーボードでも見た目と同じ順序でヘッダーを移動できるようにする。
const header = home.slice(0, home.indexOf("<main"))
assert.match(header, /class="page-title"[\s\S]*class="site-nav"[\s\S]*class="search-button"[\s\S]*class="darkmode"/)
assert.match(header, /aria-controls="site-links"[\s\S]*id="site-links"[\s\S]*aria-current="page">Posts<\/a>/)
assert.match(home, /load-search/)
assert.doesNotMatch(home, /const fetchData = fetch\(/)
assert.match(home, /class="article-index"/)
// CDNへのフォールバックと検索モジュールの欠落を検出する。
const files = await readdir(out, { recursive: true })
for (const file of files.filter(file => /\.(png|jpe?g|webp)$/i.test(file))) {
  const { size } = await stat(join(out, file))
  assert.ok(size <= maxImageBytes, file + " exceeds image limit: " + size + " bytes")
  const { width, height, pageHeight } = await sharp(join(out, file)).metadata()
  assert.ok(Math.max(width, pageHeight ?? height) <= maxImageEdge, file + " exceeds " + maxImageEdge + "px")
}
const search = files.filter(file => /^static[\\/]search-[a-f0-9]+\.js$/.test(file))
assert.equal(search.length, 1)
assert.match(await read(search[0]), /fetchData/)
for (const file of files.filter(file => /\.(html|js|css)$/.test(file))) {
  const source = await read(file)
  if (file.endsWith(".html")) {
    assert.doesNotMatch(source, /<(?:script|link|img|source|iframe)\b[^>]*\b(?:src|href)="(?:https?:)?\/\/cdn\.jsdelivr\.net\//i, file)
  } else {
    assert.doesNotMatch(source, /cdn\.jsdelivr\.net\//, file)
  }
}
const katex = home.match(/href="\.\/(static\/plugins\/katex-[^"]+)\/katex\.min\.css"/)?.[1]
assert.ok(katex)
assert.ok((await read(katex, "contrib/copy-tex.min.js")).length)
for (const [, font] of (await read(katex, "katex.min.css")).matchAll(/url\((fonts\/[^)]+)\)/g)) {
  assert.ok((await readFile(join(out, katex, font))).length, font)
}
assert.match(await read("posts/index.html"), /rel="canonical"/)
assert.ok((await read("sitemap.xml")).includes(origin + "/"))
assert.ok(!(await readdir(out, { recursive: true })).some((path) => /\.(md|markdown)$/i.test(path)))
console.log("Verified generated images, sitemap and " + feedPaths.length + " feeds.")
