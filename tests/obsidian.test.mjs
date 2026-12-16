import assert from "node:assert/strict"
import test from "node:test"
import { note, setup } from "./obsidian-fixture.mjs"

async function preview(data) {
  const app = await setup(data)
  await app.command("show-preview")
  return app
}

test("日本語の記事を開き、再ビルドで permalink を追加・変更・削除すると追従する", async () => {
  const app = await preview()
  const path = app.editor.file.path
  for (const [slug, expected] of [
    ["notes/日本-語", "notes/" + encodeURIComponent("日本-語")],
    ["custom/index", "custom/"],
    ["v1.2", "v1.2.html"],
    ["notes/日本-語", "notes/" + encodeURIComponent("日本-語")],
  ]) {
    app.frame?.onload()
    app.requests.at(-1).respond({ [path]: slug })
    assert.equal(app.frame.src, "http://localhost:8080/" + expected)
  }
})

test("記事を切り替えた後に前の記事の応答が届いても表示が戻らない", async () => {
  const app = await preview()
  app.open(note("notes/new.md"))
  const [old, current] = app.requests
  assert.ok(old.destroyed)
  current.respond({ "notes/new.md": "new" })
  old.respond({ "notes/new.md": "stale" })
  assert.equal(app.frame.src, "http://localhost:8080/new")
})

test("テンプレートと非公開ノートではトップに戻り、下書き操作も無効になる", async () => {
  for (const path of ["templates/Note.md", "notes/private/secret.md"]) {
    const app = await preview()
    app.open(note(path))
    app.requests.at(-1).respond({ "index.md": "index", [path]: "secret" })
    assert.equal(app.frame.src, "http://localhost:8080/")
    assert.equal(app.plugin.draftButton.style.display, "none")
    await app.plugin.toggleDraft()
    assert.equal(app.frontmatter.draft, true)
  }
})

test("起動中の接続失敗と、まだ生成されていない新規記事を再試行する", async () => {
  const app = await preview()
  app.requests[0].emit("error", new Error("ECONNREFUSED"))
  app.retry()
  app.requests[1].respond({})
  app.retry()
  app.requests[2].respond({ [app.editor.file.path]: "ready" })
  assert.equal(app.frame.src, "http://localhost:8080/ready")
  assert.equal(app.timers.size, 0)
})

test("タブを閉じると再試行だけを止め、再表示してもサーバーを二重起動しない", async () => {
  const app = await preview()
  assert.equal(app.launches[0].windowsHide, true)
  await app.command("show-preview")
  app.requests[0].respond({})
  await app.close()
  assert.equal(app.timers.size, 0)
  assert.equal(app.stops.length, 0)
  await app.command("show-preview")
  assert.equal(app.launches.length, 1)
  assert.equal(app.requests.length, 2)
  app.unload()
  assert.equal(app.stops[0].cmd, "taskkill.exe")
  assert.deepEqual([...app.stops[0].args], ["/PID", "123", "/T", "/F"])
})

test("前面起動の設定を尊重し、停止失敗後も再度停止できる", async () => {
  const app = await preview({ backgroundPreview: false })
  assert.equal(app.launches[0].windowsHide, false)
  app.command("start-preview")
  app.command("start-preview")
  assert.equal(app.stops.length, 1)
  app.stops[0].done(new Error("taskkill failed"))
  assert.equal(app.plugin.previewButton.disabled, false)
  app.command("start-preview")
  assert.equal(app.stops.length, 2)
  app.terminal.emit("exit", 1)
  app.requests[0].respond({ [app.editor.file.path]: "late" })
  assert.equal(app.frame, undefined)
  assert.equal(app.plugin.previewButton.textContent, "プレビュー起動")
})

test("PC は縮小し、スマホは中央に配置し、自動幅でサイドバー幅に戻る", async () => {
  const app = await preview()
  app.requests[0].respond({ [app.editor.file.path]: "page" })
  const select = app.panel.find("select")
  for (const [value, width, left, scale] of [
    ["1280", "1280px", "0px", "scale(0.5)"],
    ["390", "390px", "125px", "scale(1)"],
    ["0", "640px", "0px", "scale(1)"],
  ]) {
    select.value = value
    select.onchange()
    const style = app.frame.style
    assert.deepEqual([style.width, style.left, style.transform], [width, left, scale])
  }
})

test("同期先を編集中の記事に限定し、同期オフではスクロールを送らない", async () => {
  const app = await preview()
  app.requests[0].respond({ [app.editor.file.path]: "custom" })
  const messages = []
  app.frame.contentWindow = { postMessage: (data, origin) => messages.push({ ...data, origin }) }
  app.scroll(100)
  assert.deepEqual(messages, [{ type: "fukasawah-scroll", slug: "custom", ratio: 0.25, origin: "http://localhost:8080/" }])
  const checkbox = app.panel.find("input")
  checkbox.checked = false
  checkbox.onchange()
  app.scroll(400)
  assert.equal(messages.length, 1)
})

test("下書きの連打で二重に反転せず、保存後も他のプロパティを保つ", async () => {
  const { plugin, frontmatter } = await setup()
  const original = structuredClone(frontmatter)
  await Promise.all([plugin.toggleDraft(), plugin.toggleDraft()])
  assert.deepEqual(frontmatter, { ...original, draft: false })
  assert.equal(plugin.draftButton.textContent, "公開対象")
  await plugin.toggleDraft()
  assert.deepEqual(frontmatter, original)
})

test("貼り付けた画像だけを日時で命名し、無効化すると元の処理に戻す", async () => {
  const { plugin, unload } = await setup()
  const name = "Pasted image 20261214010203"
  const app = plugin.app
  assert.equal(app.saveAttachment(name, "png"), "2026-12-14-01-02-03.png")
  assert.equal(app.saveAttachment(name, "pdf"), name + ".pdf")
  assert.equal(app.saveAttachment("photo", "jpg"), "photo.jpg")
  unload()
  assert.equal(app.saveAttachment(name, "png"), name + ".png")
})

test("最も近いフォルダのテンプレートを選び、未保存の入力を上書きしない", async () => {
  const { plugin, editor, vault } = await setup({ templateRules: [
    { folder: "notes", template: "general.md" },
    { folder: "notes/sub", template: "specific.md" },
  ] })
  const file = editor.file = note("notes/sub/new.md", { path: "notes/sub", parent: { path: "notes" } })
  vault.getAbstractFileByPath = path => path === file.path ? file : note(path)
  vault.read = async template => template.path
  let result
  vault.process = async (target, update) => { result = update("") }
  await plugin.applyFolderTemplate(file)
  assert.equal(result, "specific.md")
  editor.editor = { getValue: () => "書きかけ" }
  await plugin.applyFolderTemplate(file)
  assert.equal(result, "")
})
