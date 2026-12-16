import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { runInNewContext } from "node:vm"
import { setup } from "./obsidian-fixture.mjs"

// Run after npm run setup. Read generated files directly so a running preview
// on the developer's usual HTTP and WebSocket ports doesn't affect this test.
test("実際のQuartzの再ビルド結果をプラグインで表示し、スクロールを同期する", async t => {
  const root = await mkdtemp(join(tmpdir(), "quartz-preview-"))
  const vault = join(root, "vault")
  const out = join(root, "preview")
  const app = await setup()
  const path = app.editor.file.path
  await mkdir(join(vault, "notes"), { recursive: true })
  await mkdir(join(vault, "private"))
  await writeFile(join(vault, "index.md"), "# Home")
  await writeFile(join(vault, "private/hidden.md"), "# Hidden")
  const edit = permalink => writeFile(join(vault, path),
    "---\ntitle: Test\ndraft: true\n" + (permalink ? "permalink: " + permalink + "\n" : "") + "---\nBody")
  await edit()
  const child = spawn(process.execPath, [
    "quartz/bootstrap-cli.mjs", "build", "--serve", "--config", "quartz.preview.yaml",
    "-d", vault, "-o", out, "--port", "0", "--wsPort", "0",
  ], { cwd: ".quartz-runtime/engine", windowsHide: true })
  const closed = once(child, "close")
  t.after(async () => {
    child.kill()
    await closed
    await rm(root, { recursive: true, force: true })
  })
  let log = ""
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { log += chunk })

  async function waitForBuild(message) {
    const deadline = Date.now() + 30000
    while (!log.includes(message)) {
      if (child.exitCode !== null || Date.now() > deadline) assert.fail("Quartz: " + log)
      await delay(100)
    }
    log = ""
    const routes = JSON.parse(await readFile(join(out, "static/obsidian-routes.json"), "utf8"))
    assert.equal(routes["private/hidden.md"], undefined)
    app.frame?.onload()
    app.requests.at(-1).respond(routes)
  }

  await app.command("show-preview")
  await waitForBuild("Started a Quartz server")
  const original = "http://localhost:8080/notes/" + encodeURIComponent("日本-語")
  assert.equal(app.frame.src, original)
  await edit("/custom/article/")
  await waitForBuild("Done rebuilding")
  assert.equal(app.frame.src, "http://localhost:8080/custom/article")

  // Execute the listener actually linked from the generated article.
  const page = join(out, "custom/article.html")
  const html = await readFile(page, "utf8")
  const slug = html.match(/<body[^>]*data-slug="([^"]+)"/)[1]
  const scripts = await Promise.all([...html.matchAll(/<script[^>]* src="([^"]+)"/g)]
    .filter(([, src]) => src.startsWith("../static/resource-"))
    .map(([, src]) => readFile(resolve(page, "..", src), "utf8")))
  const listener = scripts.find(script => script.includes("fukasawah-scroll"))
  assert.ok(listener, "同期スクリプトが記事にありません")
  const parent = {}
  let receive
  const positions = []
  runInNewContext(listener, {
    window: { parent, addEventListener(type, fn) { if (type === "message") receive = fn },
      scrollTo(x, y) { positions.push(y) } },
    document: { body: { dataset: { slug } }, documentElement: { scrollHeight: 1200 } },
    innerHeight: 400,
  })
  app.frame.contentWindow = { postMessage: data => receive({ source: parent, data }) }
  app.scroll(100)
  receive({ source: parent, data: { type: "fukasawah-scroll", slug: "other", ratio: 1 } })
  assert.deepEqual(positions, [200])

  await edit()
  await waitForBuild("Done rebuilding")
  assert.equal(app.frame.src, original)
})
