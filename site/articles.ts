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
