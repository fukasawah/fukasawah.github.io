import { loadQuartzConfig, loadQuartzLayout } from "./quartz/plugins/loader/config-loader"
import { ArticleDates, ArticleIndex, SiteNav } from "./site/layout"
import { Publication } from "./site/publication"
import type { PageGenerator, PluginTypes, VirtualPage } from "./quartz/plugins/types"

const config = await loadQuartzConfig()
const domain = process.env.SITE_BASE_URL || config.configuration.baseUrl
if (!domain || !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/i.test(domain)) {
  throw new Error("SITE_BASE_URL must be a domain without a scheme or path.")
}
config.configuration.baseUrl = domain
config.plugins.emitters.push(Publication())
function addListingPages(plugins: PluginTypes, name: string, listings: (args: Parameters<PageGenerator>[0]) => VirtualPage[]) {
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

addListingPages(config.plugins, "FolderPage", () => [{ slug: "posts/index", title: "記事一覧", data: {} }])
addListingPages(config.plugins, "TagPage", ({ content }) => {
  const tags = new Set(content.flatMap(([, file]) => file.data.frontmatter?.tags ?? []))
  return [...tags].map((tag) => ({ slug: "tags/" + tag + "/index", title: tag, data: {} }))
})
export default config

const defaultLayout = await loadQuartzLayout()
export const layout = await loadQuartzLayout({
  defaults: {
    left: [...(defaultLayout.defaults.left ?? []), SiteNav],
    afterBody: [ArticleIndex, ArticleDates],
  },
})
