import fs from "node:fs/promises"
import path from "node:path"
import { pathToRoot, type FilePath } from "./quartz/util/path"
import { loadQuartzConfig, loadQuartzLayout } from "./quartz/plugins/loader/config-loader"
import {
  SiteTitle,
  TagDirectory,
  Connections,
  ArticleDates,
  ArticleIndex,
  DraftNotice,
  SiteNav,
} from "./site/layout"
import { archivePages, archiveSlug, isDraftPreview } from "./site/articles"
import { Publication } from "./site/publication"
import type { PageGenerator, PluginTypes, VirtualPage } from "./quartz/plugins/types"

const config = await loadQuartzConfig()
const domain = process.env.SITE_BASE_URL || config.configuration.baseUrl
if (!domain || !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/i.test(domain)) {
  throw new Error("SITE_BASE_URL must be a domain without a scheme or path.")
}
config.configuration.baseUrl = domain
// The engine runs from .quartz-runtime/engine. Only publish the browser assets.
const katexRoot = path.resolve("../../node_modules/katex")
const { version } = JSON.parse(await fs.readFile(path.join(katexRoot, "package.json"), "utf8"))
const katexDir = "katex-" + version
const latex = config.plugins.transformers.find((plugin) => plugin.name === "Latex")
if (!latex) throw new Error("Missing Quartz Latex plugin")
latex.externalResources = () => ({
  assets: ["dist/katex.min.css", "dist/contrib/copy-tex.min.js", "dist/fonts", "LICENSE"].map(
    (file) => ({
      from: path.join(katexRoot, file),
      to: katexDir + "/" + file.replace(/^dist\//, ""),
    }),
  ),
})
config.plugins.transformers.push({
  name: "LocalMathAssets",
  renderTransforms: () => ({
    before: [
      (_tree, slug, { externalResources }) => {
        const dir = pathToRoot(slug) + "/static/plugins/" + katexDir
        externalResources.css.push({ content: dir + "/katex.min.css", spaPreserve: true })
        externalResources.js.push({
          contentType: "external",
          src: dir + "/contrib/copy-tex.min.js",
          loadTime: "afterDOMReady",
          spaPreserve: true,
        })
      },
    ],
  }),
})

// Quartz already ships Pele locally. Keep its legacy fallback on the same origin too.
const obsidian = config.plugins.transformers.find(
  (plugin) => plugin.name === "ObsidianFlavoredMarkdown",
)
const resources = obsidian?.externalResources
if (obsidian && resources) {
  obsidian.externalResources = (ctx) => {
    const result = resources(ctx)
    for (const js of result?.js ?? []) {
      if (js.contentType === "inline")
        js.script = js.script.replace(
          /["']https:\/\/cdn\.jsdelivr\.net\/npm\/pele@[^"']+\/lazy\.js["']/g,
          'new URL("plugins/obsidian-flavored-markdown/pele/lazy.js",window.quartzStaticUrl).href',
        )
    }
    return result
  }
}

config.plugins.emitters.push(Publication())
function addListingPages(
  plugins: PluginTypes,
  name: string,
  listings: (args: Parameters<PageGenerator>[0]) => VirtualPage[],
) {
  const pageType = plugins.pageTypes?.find((type) => type.name === name)
  if (!pageType?.generate) throw new Error("Missing Quartz page generator: " + name)
  const original = pageType.generate as PageGenerator
  pageType.generate = async (args: Parameters<PageGenerator>[0]) => {
    const generated = await original(args)
    const existing = new Set([
      ...args.content.map(([, file]) => file.data.slug as string | undefined),
      ...generated.map((page) => page.slug),
    ])
    return [...generated, ...listings(args).filter(({ slug }) => !existing.has(slug))]
  }
}

addListingPages(config.plugins, "FolderPage", ({ content, cfg }) =>
  archivePages(
    content.map(([, file]) => file.data),
    isDraftPreview(cfg.drafts),
  )
    .map((_, index) => ({
      slug: archiveSlug(index + 1),
      title: "記事一覧 (" + (index + 1) + ")",
      data: { unlisted: true },
    }))
    .slice(1),
)
addListingPages(config.plugins, "TagPage", ({ content }) => {
  const tags = new Set(content.flatMap(([, file]) => file.data.frontmatter?.tags ?? []))
  // Keep directory URLs for tag feeds without indexing Quartz's leaf tags twice.
  return [...tags].map((tag) => ({
    slug: "tags/" + tag + "/index",
    title: tag,
    data: { unlisted: true },
  }))
})
const tagPage = config.plugins.pageTypes?.find((page) => page.name === "TagPage")
if (tagPage) tagPage.body = () => TagDirectory
export default config

const defaultLayout = await loadQuartzLayout()
export const layout = await loadQuartzLayout({
  defaults: {
    left: [...(defaultLayout.defaults.left ?? []), SiteNav],
    beforeBody: [SiteTitle, DraftNotice, ...(defaultLayout.defaults.beforeBody ?? [])],
    afterBody: [ArticleIndex, ArticleDates, Connections],
  },
})
