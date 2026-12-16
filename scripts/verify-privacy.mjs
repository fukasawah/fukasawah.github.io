import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { tmpdir } from "node:os"

// 一時Vaultを使い、普段の記事や公開用の出力に触れずに検証する。
const parent = await realpath(tmpdir())
const root = await mkdtemp(join(parent, "quartz-privacy-"))
const vault = join(root, "vault")
const out = join(root, "public")
function build() {
  return spawnSync(process.execPath, ["scripts/quartz.mjs", "build", vault, out],
    { encoding: "utf8", env: { ...process.env, CI: "true" } })
}
try {
  await mkdir(vault)
  await writeFile(join(vault, "index.md"), "---\ntitle: Public\n---\n\nPublic content.\n")
  await writeFile(join(vault, "private-fixture.md"), "---\ntitle: QUARTZ_PRIVATE_SENTINEL\ndraft: true\n---\n\n" +
    "QUARTZ_PRIVATE_SENTINEL\n\n[[index]]\n\n![[draft-attachment.txt]]\n")
  await writeFile(join(vault, "draft-attachment.txt"), "QUARTZ_PRIVATE_SENTINEL")
  await mkdir(join(vault, "templates"))
  await writeFile(join(vault, "templates", "obsidian-template.md"), "---\ntitle: QUARTZ_TEMPLATE_SENTINEL\n---\n\nQUARTZ_TEMPLATE_SENTINEL\n")
  // 下書き・専用添付・テンプレートが成果物に混ざっていないことを確認する。
  let result = build()
  assert.equal(result.status, 0, result.stderr + result.stdout)
  for (const file of await readdir(out, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const full = join(file.parentPath, file.name)
    const content = await readFile(full, "utf8")
    assert.notEqual(file.name, "obsidian-routes.json")
    if (file.name.endsWith(".js") || file.name.endsWith(".html")) {
      assert.doesNotMatch(content, /fukasawah-scroll/)
    }
    assert.doesNotMatch(file.name, /draft-attachment|private-fixture|obsidian-template/)
    assert.doesNotMatch(content, /QUARTZ_PRIVATE_SENTINEL|private-fixture|QUARTZ_TEMPLATE_SENTINEL|obsidian-template/)
  }
  // Wiki埋め込みとHTML埋め込みを試し、ビルドが失敗して直前の出力が残ることを確認する。
  const priorPage = await readFile(join(out, "index.html"))
  await writeFile(join(vault, "index.md"), "---\ntitle: Public\n---\n\n![[private-fixture]]\n")
  result = build()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr + result.stdout, /Unresolved published links:[\s\S]*private-fixture/)
  assert.deepEqual(await readFile(join(out, "index.html")), priorPage)

  await writeFile(join(vault, "index.md"), "---\ntitle: Public\n---\n\n<iframe src=\"/private-fixture.html\"></iframe>\n")
  result = build()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr + result.stdout, /Unresolved published links:[\s\S]*private-fixture/)
  assert.deepEqual(await readFile(join(out, "index.html")), priorPage)
  console.log("Draft and template files are excluded, wiki and HTML draft embeds are rejected, and failed builds keep the last valid output.")
} finally {
  const resolved = await realpath(root)
  assert.equal(dirname(resolved), parent)
  assert.ok(basename(resolved).startsWith("quartz-privacy-"))
  await rm(resolved, { recursive: true })
}
