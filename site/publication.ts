import fs from "node:fs/promises"
import path from "node:path"
import { visit } from "unist-util-visit"
import { escapeHTML } from "../quartz/util/escape"
import { findUnresolvedLinks } from "../quartz/util/linkReport"
import { simplifySlug, type FilePath } from "../quartz/util/path"
import type { QuartzEmitterPlugin } from "../quartz/plugins/types"
import { findArticles, sortArticles, type Article } from "./articles"

function referencePath(pathname: string) {
  return decodeURIComponent(pathname).replace(/^\/+|\/+$/g, "")
    .replace(/\.(?:md|html)$/i, "").replace(/\/index$/, "")
}

const atom = "http://www.w3.org/2005/Atom"
const tagMatches = (tag: string, article: Article) =>
  article.tags.some((candidate) => candidate === tag || candidate.startsWith(tag + "/"))

export const Publication: QuartzEmitterPlugin = () => ({
  name: "Publication",
  externalResources(ctx) {
    if (!ctx.argv.serve) return
    return {
      js: [{
        loadTime: "afterDOMReady",
        contentType: "inline",
        spaPreserve: true,
        script: `
          if (window.parent !== window) {
            window.addEventListener("message", (event) => {
              if (event.source !== window.parent || event.data?.type !== "fukasawah-scroll") return
              const { slug, ratio } = event.data
              if (document.body.dataset.slug !== slug || !Number.isFinite(ratio)) return
              window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * ratio)
            })
          }
        `,
      }],
    }
  },
  async *emit(ctx, content) {
    const base = new URL("https://" + ctx.cfg.configuration.baseUrl + "/")
    const absolute = (url: string) => new URL(url, base).href
    const unresolved = findUnresolvedLinks(ctx, content).filter(({ reason }) => !ctx.argv.serve || reason)
    const failures = new Set(unresolved.map(({ from, to, reason }) => from + " → " + to + (reason ? " (" + reason + ")" : "")))
    const removed = new Set([...(ctx.removedPages?.keys() ?? [])].map(referencePath))
    const localHosts = new Set([base.hostname, "fukasawah.github.io"])
    for (const [tree, file] of content) {
      if (!file.data.slug) continue
      const pageUrl = absolute(simplifySlug(file.data.slug))
      visit(tree, "element", (element) => {
        const references = ["href", "src", "poster", "data"].map((key) => element.properties[key])
        if (typeof element.properties.srcSet === "string") {
          references.push(...element.properties.srcSet.split(",").map((part) => part.trim().split(/\s+/)[0]))
        }
        for (const ref of references) {
          if (typeof ref !== "string" || !ref || ref.startsWith("#")) continue
          const url = URL.parse(ref, pageUrl)
          if (!url || !localHosts.has(url.hostname)) continue
          const target = referencePath(url.pathname)
          if (removed.has(target) || target.split("/").includes("private")) {
            failures.add(file.data.slug + " → " + target + " (unpublished content)")
          }
        }
      })
    }
    if (failures.size) throw new Error("Unresolved published links:\n" + [...failures].join("\n"))

    const out = ctx.argv.output
    const files = content.map(([, file]) => file.data)
    const articles = findArticles(files)
    const missingDates = files.filter((file) => file.filePath && file.relativePath?.startsWith("notes/") &&
      !articles.some((article) => article.slug === file.slug))
    if (!ctx.argv.serve && missingDates.length) throw new Error("Notes without a valid publication or creation date: " +
      missingDates.map((file) => file.relativePath).join(", "))

    async function emit(relative: string, data: string | Uint8Array) {
      const target = path.join(out, relative)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, data)
      return target as FilePath
    }

    // Only the local preview needs the final addresses, including unlisted notes.
    if (ctx.argv.serve) {
      const routes = files.filter(file => file.relativePath && file.slug)
        .map(file => [file.relativePath, file.slug])
      yield await emit("static/obsidian-routes.json", JSON.stringify(Object.fromEntries(routes)))
    }

    async function feed(filename: string, label: string, view: string, entries: Article[], order: "published" | "revised") {
      const items = sortArticles(entries, order).slice(0, 30).map((article) => {
        const link = escapeHTML(absolute(simplifySlug(article.slug)))
        const legacy = article.aliases.find((alias) => /^posts\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/index$/.test(alias))
        const guid = escapeHTML(legacy ? new URL(simplifySlug(legacy), "https://fukasawah.github.io").href : absolute(simplifySlug(article.slug)))
        return "<item><title>" + escapeHTML(article.title) + "</title><link>" + link + "</link>" +
          "<guid>" + guid + "</guid><pubDate>" + article[order].toUTCString() + "</pubDate>" +
          "<description>" + escapeHTML(article.description) + "</description></item>"
      }).join("\n")
      return emit(filename,
        '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="' + atom + '"><channel>' +
        "<title>" + escapeHTML(ctx.cfg.configuration.pageTitle + " — " + label) + "</title>" +
        "<link>" + escapeHTML(absolute(view)) + "</link><description>" + escapeHTML(label) + "</description><language>ja</language>" +
        '<atom:link href="' + escapeHTML(absolute(filename)) + '" rel="self" type="application/rss+xml"/>' +
        items + "</channel></rss>\n")
    }

    // The runtime is gitignored, so Quartz's git-aware static glob can skip
    // the two default images referenced by Head.
    for (const name of ["icon.png", "og-image.png"]) {
      yield await emit("static/" + name, await fs.readFile(path.join("quartz", "static", name)))
    }

    yield await feed("index.xml", "新着記事", "", articles, "published")
    yield await feed("posts/index.xml", "新着記事", "", articles, "published")
    yield await feed("updates.xml", "新着・更新記事", "", articles, "revised")
    const tags = new Set<string>()
    for (const article of articles) {
      for (const tag of article.tags) {
        const segments = tag.split("/")
        for (let depth = 1; depth <= segments.length; depth++) {
          const name = segments.slice(0, depth).join("/")
          tags.add(name)
        }
      }
    }
    for (const tag of tags) {
      yield await feed("tags/" + tag + "/index.xml", "#" + tag, "tags/" + tag + "/",
        articles.filter((article) => tagMatches(tag, article)), "published")
    }

  },
})
