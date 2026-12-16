import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Script } from "node:vm"

const source = new URL("../obsidian-plugins/fukasawah-vault/main.js", import.meta.url)
const script = new Script(readFileSync(source, "utf8"), { filename: source.pathname })

class Element {
  style = {}
  children = []
  clientWidth = 640
  clientHeight = 800
  createEl(tag, options) {
    const child = Object.assign(new Element(), { tag }, options)
    this.children.push(child)
    return child
  }
  createDiv() { return this.createEl("div") }
  empty() { this.children = [] }
  appendText() {}
  setAttribute(key, value) { this[key] = value }
  find(tag) {
    if (this.tag === tag) return this
    for (const child of this.children) {
      const match = child.find(tag)
      if (match) return match
    }
  }
}

class MarkdownView {}
class TFile {}
export function note(filePath, parent) {
  return Object.assign(new TFile(), { path: filePath, extension: "md", parent, stat: { size: 0 } })
}

// Each run loads the actual CommonJS entry point in its own Windows-like environment.
// No global patches, network, child processes or access to the user's vault.
export async function setup(data = {}) {
  const commands = {}
  const requests = []
  const launches = []
  const stops = []
  const timers = new Set()
  const cleanup = []
  const document = new EventEmitter()
  const terminal = Object.assign(new EventEmitter(), { pid: 123, exitCode: null, unref() {} })
  const scroller = { matches: selector => selector === ".cm-scroller", scrollTop: 100, clientHeight: 200, scrollHeight: 600 }
  const editor = Object.assign(new MarkdownView(), {
    file: note("notes/日本 語.md"),
    contentEl: { querySelector: () => scroller, contains: el => el === scroller },
    async save() {},
  })
  const frontmatter = { title: "記事", draft: true, tags: ["test"] }
  const vault = Object.assign(new EventEmitter(), { adapter: { getBasePath: () => "/project/vault" } })
  const metadataCache = Object.assign(new EventEmitter(), { getFileCache: () => ({ frontmatter }) })
  let factory
  let leaf
  const workspace = Object.assign(new EventEmitter(), {
    getActiveViewOfType: () => editor,
    getMostRecentLeaf: () => ({ view: editor }),
    getLeavesOfType(type) {
      if (type === "markdown") return [{ view: editor }]
      return leaf?.view.getViewType() === type ? [leaf] : []
    },
    getRightLeaf() {
      assert.equal(leaf, undefined, "既存のタブを再利用する")
      leaf = { async setViewState() {
        this.view = factory(this)
        await this.view.onOpen()
      } }
      return leaf
    },
    revealLeaf(target) { assert.equal(target, leaf) },
  })

  class Plugin {
    loadData() { return data }
    register(fn) { cleanup.push(fn) }
    registerEvent() {}
    registerDomEvent(target, type, callback) {
      if (target === document) document.on(type, callback)
      else target["on" + type] = callback
    }
    registerView(type, create) { factory = create }
    addStatusBarItem() { return new Element() }
    addSettingTab() {}
    addCommand(command) { commands[command.id] = command }
  }
  const modules = {
    obsidian: {
      Plugin, MarkdownView, TFile, Platform: { isDesktopApp: true },
      ItemView: class { contentEl = new Element() },
      PluginSettingTab: class {}, Modal: class {}, Notice: class {},
    },
    "node:path": path.win32,
    "node:fs": { existsSync: () => true },
    "node:child_process": {
      spawn(cmd, args, options) { launches.push(options); return terminal },
      execFile(cmd, args, options, done) { stops.push({ cmd, args, done }) },
    },
    "node:http": {
      get(url) {
        assert.equal(url, "http://localhost:8080/static/obsidian-routes.json")
        const request = Object.assign(new EventEmitter(), {
          destroy() { this.destroyed = true },
          respond(routes) {
            const response = Object.assign(new EventEmitter(), { setEncoding() {} })
            this.emit("response", response)
            response.emit("data", JSON.stringify(routes))
            response.emit("end")
          },
        })
        requests.push(request)
        return request
      },
    },
  }
  const module = {}
  script.runInNewContext({
    module, document, console, AbortSignal,
    process: { platform: "win32", env: {} },
    require(name) { assert.ok(Object.hasOwn(modules, name), name); return modules[name] },
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout(fn) { timers.add(fn); return fn },
    clearTimeout(fn) { timers.delete(fn) },
  })
  const plugin = new module.exports()
  plugin.app = {
    vault, workspace, metadataCache,
    fileManager: { processFrontMatter: (file, update) => update(frontmatter) },
    saveAttachment: (name, extension) => name + "." + extension,
  }
  await plugin.onload()
  return {
    plugin, editor, frontmatter, workspace, vault, launches, stops, terminal, requests, timers,
    get panel() { return leaf.view.contentEl },
    get frame() { return this.panel.find("iframe") },
    command: id => commands[id].callback(),
    open(file) { editor.file = file; workspace.emit("file-open", file) },
    scroll(top) { scroller.scrollTop = top; document.emit("scroll", { target: scroller }) },
    async close() { await leaf.view.onClose(); leaf = undefined },
    unload() { for (const fn of cleanup) fn() },
    retry() {
      assert.equal(timers.size, 1)
      const [fn] = timers
      timers.delete(fn)
      fn()
    },
  }
}
