import type { QuartzComponent } from "../quartz/components/types"
import { simplifySlug, type FullSlug, pathToRoot, resolveRelative } from "../quartz/util/path"

import { findArticles, sortArticles, archivePages, archiveSlug, isDraftPreview } from "./articles"

const links = [
  ["記事一覧", "index"],
  ["About", "about/index"],
  ["Tags", "tags/index"],
] as const

export const SiteNav: QuartzComponent = ({ fileData }) => {
  const slug = fileData.slug ?? ("index" as FullSlug)
  return (
    <nav class="site-nav" aria-label="サイト内の移動">
      {links.map(([label, target]) => (
        <a
          href={resolveRelative(slug, target as FullSlug)}
          aria-current={slug === target ? "page" : undefined}
        >
          {label}
        </a>
      ))}
    </nav>
  )
}

SiteNav.afterDOMLoaded = `
document.addEventListener("nav", () => {
  const prompt = document.querySelector(".search-button p")
  if (prompt) prompt.textContent = "記事を検索"
  const search = document.querySelector(".search-bar")
  if (search) {
    search.placeholder = "記事を検索"
    search.setAttribute("aria-label", "記事を検索")
  }
})

// Search results can appear beneath a stationary pointer as the query changes.
// Opt out before Quartz's bubbling prefetch listeners inspect the new anchor.
for (const type of ["pointerover", "pointerdown", "focusin"]) {
  document.addEventListener(type, event => {
    const result = event.target.closest?.(".search a")
    if (result) result.dataset.noPrefetch = "true"
  }, true)
}

// Let Quartz handle the preview and the shared SPA cache after a deliberate hover.
let previewTimer
let previewLink
function cancelPreview() {
  clearTimeout(previewTimer)
  previewLink?.removeEventListener("pointerleave", cancelPreview)
  previewLink = undefined
}
document.addEventListener("pointermove", event => {
  if (event.pointerType !== "mouse" || event.buttons || document.querySelector(".search-container.active")) return
  const link = event.target.closest?.("main .article-link")
  if (!link || link === previewLink) return
  cancelPreview()
  previewLink = link
  link.addEventListener("pointerleave", cancelPreview, {once:true})
  previewTimer = setTimeout(() => {
    if (!link.isConnected || !link.matches(":hover")) return
    link.dataset.noPopover = "false"
    link.dispatchEvent(new MouseEvent("mouseenter", event))
    link.dataset.noPopover = "true"
  }, 350)
})
document.addEventListener("pointerdown", cancelPreview)
document.addEventListener("nav", cancelPreview)
document.addEventListener("scroll", cancelPreview, {passive:true})

// The search plugin installs its listeners after the index has been parsed.
function requestSearch(event) {
  const shortcut = event.type === "keydown"
  if (shortcut && (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k")) return
  if (!shortcut && !event.target.closest?.(".search-button")) return
  const search = document.querySelector(".search")
  if (!search || search.querySelector(".results-container")) return
  event.preventDefault()
  cancelPreview()
  if (search.hasAttribute("aria-busy")) return
  search.setAttribute("aria-busy", "true")
  const observer = new MutationObserver(() => {
    if (!search.querySelector(".results-container")) return
    observer.disconnect()
    search.removeAttribute("aria-busy")
    if (shortcut) document.dispatchEvent(new KeyboardEvent("keydown", event))
    else search.querySelector(".search-button").click()
  })
  observer.observe(search, { childList:true, subtree:true })
  document.dispatchEvent(new Event("load-search"))
}
document.addEventListener("click", requestSearch, true)
document.addEventListener("keydown", requestSearch, true)
`

const dateFormatter = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Tokyo",
})

export const ArticleDates: QuartzComponent = ({ fileData }) => {
  const { created, modified } = fileData.dates ?? {}
  if (!fileData.frontmatter?.created || !created || !modified) return null

  return (
    <dl class="article-dates">
      <div>
        <dt>作成日</dt>
        <dd>
          <time dateTime={created.toISOString()}>{dateFormatter.format(created)}</time>
        </dd>
      </div>
      <div>
        <dt>更新日</dt>
        <dd>
          <time dateTime={modified.toISOString()}>{dateFormatter.format(modified)}</time>
        </dd>
      </div>
    </dl>
  )
}

const DraftBadge = () => <span class="draft-badge">下書き</span>

export const DraftNotice: QuartzComponent = ({ fileData }) =>
  String(fileData.frontmatter?.draft) === "true" ? <DraftBadge /> : null

const archiveYear = new Intl.DateTimeFormat("ja-JP", { year: "numeric", timeZone: "Asia/Tokyo" })

function ArticleRows({
  slug,
  entries,
}: {
  slug: FullSlug
  entries: ReturnType<typeof archivePages>[number]
}) {
  return (
    <ul class="article-rows">
      {entries.map((entry) => (
        <li>
          {entry.published && (
            <time dateTime={entry.published.toISOString()}>
              {dateFormatter.format(entry.published)}
            </time>
          )}
          <span class="article-row-title">
            <a
              class="internal article-link"
              data-no-prefetch="true"
              data-no-popover="true"
              href={resolveRelative(slug, entry.slug)}
            >
              {entry.title}
            </a>
            {entry.draft && (
              <>
                {" "}
                <DraftBadge />
              </>
            )}
          </span>
          {entry.tags.length > 0 && (
            <span class="row-tags">
              {entry.tags.map((tag) => (
                <a
                  data-no-prefetch="true"
                  href={resolveRelative(slug, ("tags/" + tag + "/index") as FullSlug)}
                >
                  #{tag}
                </a>
              ))}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

export const ArticleIndex: QuartzComponent = ({ fileData, allFiles, cfg }) => {
  const slug = fileData.slug
  if (!slug) return null
  const archivePage = slug === "index" ? 1 : Number(slug.match(/^posts\/page\/(\d+)\/index$/)?.[1])
  if (!Number.isFinite(archivePage)) return null
  const pages = archivePages(allFiles, isDraftPreview(cfg.drafts))
  const entries = pages[archivePage - 1] ?? []
  const groups = new Map<string, typeof entries>()
  for (const entry of entries) {
    const label = entry.published ? archiveYear.format(entry.published) : "下書き"
    const group = groups.get(label)
    if (group) group.push(entry)
    else groups.set(label, [entry])
  }
  return (
    <section class="article-index">
      {[...groups].map(([label, group]) => (
        <div class="archive-group">
          {label && <h2>{label}</h2>}
          <ArticleRows slug={slug} entries={group} />
        </div>
      ))}
      {pages.length > 1 && (
        <nav class="archive-pagination" aria-label="記事一覧のページ">
          {archivePage > 1 && (
            <a rel="prev" href={resolveRelative(slug, archiveSlug(archivePage - 1))}>
              前へ
            </a>
          )}
          <span>
            {archivePage} / {pages.length}
          </span>
          {archivePage < pages.length && (
            <a rel="next" href={resolveRelative(slug, archiveSlug(archivePage + 1))}>
              次へ
            </a>
          )}
        </nav>
      )}
    </section>
  )
}

export const SiteTitle: QuartzComponent = (props) => {
  const { slug, frontmatter } = props.fileData
  if (!slug) return null
  const archive = slug.startsWith("posts/")
  const tag = slug.startsWith("tags/") && slug !== "tags/index"
  const feed =
    slug === "index"
      ? "index.xml"
      : archive
        ? "posts/index.xml"
        : tag
          ? slug.replace(/\/index$/, "") + "/index.xml"
          : null
  const label = tag ? "このタグのRSS" : "新着RSS"
  return (
    <>
      <h1 class="article-title inline-title">
        {slug === "index" ? "記事一覧" : frontmatter?.title}
        {feed && (
          <a
            class="rss"
            href={pathToRoot(slug) + "/" + feed}
            data-router-ignore="true"
            aria-label={label}
            title={label}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="5" cy="19" r="2.4" fill="currentColor" />
              <path
                d="M3 11a10 10 0 0 1 10 10M3 4a17 17 0 0 1 17 17"
                stroke="currentColor"
                stroke-width="2.7"
                fill="none"
              />
            </svg>
          </a>
        )}
      </h1>
      <div class="preview-dates">
        <ArticleDates {...props} />
      </div>
    </>
  )
}

export const TagDirectory: QuartzComponent = ({ fileData, allFiles }) => {
  const slug = fileData.slug!
  const articles = sortArticles(findArticles(allFiles), "published")
  if (slug === "tags/index") {
    const counts = new Map<string, number>()
    for (const article of articles) {
      const topics = new Set<string>()
      for (const tag of article.tags) {
        const parts = tag.split("/")
        for (let i = 1; i <= parts.length; i++) topics.add(parts.slice(0, i).join("/"))
      }
      for (const topic of topics) counts.set(topic, (counts.get(topic) ?? 0) + 1)
    }
    return (
      <ul class="tag-directory">
        {[...counts]
          .sort(([a], [b]) => a.localeCompare(b, "ja"))
          .map(([tag, count]) => (
            <li>
              <a
                class="internal"
                href={resolveRelative(slug, ("tags/" + tag + "/index") as FullSlug)}
              >
                <span>#{tag}</span>
                <small>{count}件</small>
              </a>
            </li>
          ))}
      </ul>
    )
  }
  const tag = slug.slice(5).replace(/\/index$/, "")
  return (
    <div class="popover-hint article-index">
      <ArticleRows
        slug={slug}
        entries={articles.filter((a) => a.tags.some((t) => t === tag || t.startsWith(tag + "/")))}
      />
    </div>
  )
}

export const Connections: QuartzComponent = ({ fileData, allFiles }) => {
  const slug = fileData.slug
  if (!slug?.startsWith("notes/")) return null
  const notes = allFiles.filter(
    (f) => f.slug !== slug && f.relativePath?.startsWith("notes/") && f.slug,
  )
  function section(label: string, items: typeof notes) {
    if (!items.length) return null
    return (
      <section>
        <h2>{label}</h2>
        <ul>
          {items.map((note) => (
            <li>
              <a class="internal" href={resolveRelative(slug!, note.slug!)}>
                {note.frontmatter?.title}
              </a>
            </li>
          ))}
        </ul>
      </section>
    )
  }
  const outgoing = notes.filter((n) => fileData.links?.includes(simplifySlug(n.slug!)))
  const incoming = notes.filter((n) => n.links?.includes(simplifySlug(slug)))
  if (!outgoing.length && !incoming.length) return null
  return (
    <aside class="connections">
      {section("この記事からのリンク", outgoing)}
      {section("この記事へのリンク", incoming)}
    </aside>
  )
}
