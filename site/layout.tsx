import type { QuartzComponent } from "../quartz/components/types"
import { type FullSlug, pathToRoot, resolveRelative } from "../quartz/util/path"

import { findArticles, sortArticles } from "./articles"

const links = [
  ["ホーム", "index"],
  ["タグ", "tags/index"],
  ["About", "about/index"],
] as const

export const SiteNav: QuartzComponent = ({ fileData }) => {
  const slug = fileData.slug ?? ("index" as FullSlug)
  return (
    <nav class="site-nav" aria-label="サイト内の移動">
      {links.map(([label, target]) => (
        <a href={resolveRelative(slug, target as FullSlug)} aria-current={slug === target ? "page" : undefined}>
          {label}
        </a>
      ))}
    </nav>
  )
}

SiteNav.afterDOMLoaded = `
document.addEventListener("nav", () => {
  const search = document.querySelector(".search-bar")
  if (search) {
    search.placeholder = "記事を検索"
    search.setAttribute("aria-label", "記事を検索")
  }
})
`

const dateFormatter = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeZone: "Asia/Tokyo",
})

export const ArticleDates: QuartzComponent = ({ fileData }) => {
  const { created, modified } = fileData.dates ?? {}
  if (!fileData.frontmatter?.created || !created || !modified) return null

  return (
    <dl class="article-dates">
      <div><dt>作成日</dt><dd><time dateTime={created.toISOString()}>{dateFormatter.format(created)}</time></dd></div>
      <div><dt>更新日</dt><dd><time dateTime={modified.toISOString()}>{dateFormatter.format(modified)}</time></dd></div>
    </dl>
  )
}


export const ArticleIndex: QuartzComponent = ({ fileData, allFiles }) => {
  const slug = fileData.slug
  if (!slug) return null
  const archive = slug === "posts/index"
  const tag = slug.startsWith("tags/") && slug !== "tags/index"
  if (slug !== "index" && !archive && !tag) return null
  const tagPath = slug.replace(/\/index$/, "")
  if (tag) {
    return (
      <p class="feed-links">
        <a href={pathToRoot(slug) + "/" + tagPath + "/index.xml"}>このタグのRSS</a>
      </p>
    )
  }
  const articles = sortArticles(findArticles(allFiles), "published").slice(0, archive ? undefined : 8)
  const root = pathToRoot(slug)
  return (
    <section class="article-index">
      {!archive && <h2>新着記事</h2>}
      <ul>
        {articles.map((article) => (
          <li>
            <time dateTime={article.published.toISOString()}>{dateFormatter.format(article.published)}</time>
            <a href={resolveRelative(slug, article.slug)}>{article.title}</a>
          </li>
        ))}
      </ul>
      <p class="feed-links">
        <a href={root + "/index.xml"}>新着RSS</a>
        <a href={root + "/updates.xml"}>新着・更新RSS</a>
      </p>
    </section>
  )
}

