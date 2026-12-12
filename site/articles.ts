import type { QuartzPluginData } from "../quartz/plugins/vfile"
import { realDate } from "../quartz/util/dates"
import type { FullSlug } from "../quartz/util/path"

export function findArticles(files: QuartzPluginData[]) {
  return files.flatMap((file) => {
    if (!file.filePath || !file.relativePath?.startsWith("notes/") || !file.slug || !file.frontmatter?.title) return []
    const published = realDate(file, "published") ?? realDate(file, "created")
    if (!published) return []
    const updated = realDate(file, "modified") ?? published
    return [{
      slug: file.slug as FullSlug,
      title: file.frontmatter.title,
      draft: String(file.frontmatter.draft) === "true",
      tags: file.frontmatter.tags ?? [],
      aliases: file.aliases ?? [],
      published,
      revised: updated > published ? updated : published,
      description: file.description ?? "",
    }]
  })
}

export type Article = ReturnType<typeof findArticles>[number]

export function sortArticles(articles: Article[], date: "published" | "revised") {
  return [...articles].sort((a, b) => b[date].getTime() - a[date].getTime() || a.slug.localeCompare(b.slug))
}

export function archiveSlug(page: number): FullSlug {
  return (page === 1 ? "index" : "posts/page/" + page + "/index") as FullSlug
}

export function archivePages(files: QuartzPluginData[], preview: boolean) {
  const drafts = files.flatMap((file) => {
    if (!file.slug || !file.relativePath?.startsWith("notes/") ||
      String(file.frontmatter?.draft) !== "true" ||
      realDate(file, "published") || realDate(file, "created")) return []
    return [{ slug: file.slug, title: file.frontmatter?.title ?? "無題", tags: file.frontmatter?.tags ?? [], draft: true, published: undefined }]
  })
  const entries = [...drafts, ...sortArticles(findArticles(files), "published")]
  const size = preview ? 10 : 100
  return Array.from({ length: Math.max(1, Math.ceil(entries.length / size)) }, (_, i) =>
    entries.slice(i * size, (i + 1) * size))
}

export function isDraftPreview(drafts: unknown): boolean {
  return typeof drafts === "object" && drafts !== null && "publish" in drafts && drafts.publish === true
}
