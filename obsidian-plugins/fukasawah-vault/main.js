const {
  ItemView,
  MarkdownView,
  Modal,
  Notice,
  Plugin,
  Platform,
  PluginSettingTab,
  Setting,
  TFile,
  TFolder,
} = require("obsidian");

/** @typedef {{ folder: string, template: string }} TemplateRule */

const DEFAULT_RULES = [{ folder: "notes", template: "templates/Note.md" }];
const PASTED_IMAGE_NAME = /^Pasted image (\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/;
const PASTED_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg"]);

/** @param {unknown} data @returns {TemplateRule[]} */
function loadTemplateRules(data) {
  if (!Array.isArray(data?.templateRules)) {
    return DEFAULT_RULES.map((rule) => ({ ...rule }));
  }

  return data.templateRules.filter((rule) =>
    typeof rule?.folder === "string" &&
    typeof rule.template === "string" &&
    rule.template.length > 0
  );
}

/**
 * @param {TFolder | null} folder
 * @param {TemplateRule[]} rules
 * @returns {TemplateRule | undefined}
 */
function findTemplateRule(folder, rules) {
  for (let current = folder; current; current = current.parent) {
    const rule = rules.find((rule) => rule.folder === current.path);
    if (rule) return rule;
  }
}

function formatPastedImageNames(app) {
  // The editor calls this internal method before resolving the attachment path.
  const original = app.saveAttachment;
  if (typeof original !== "function") return;

  const descriptor = Object.getOwnPropertyDescriptor(app, "saveAttachment");
  let enabled = true;
  function saveAttachment(name, extension, ...args) {
    const formattedName = enabled && typeof name === "string" && PASTED_IMAGE_EXTENSIONS.has(extension)
      ? name.replace(PASTED_IMAGE_NAME, "$1-$2-$3-$4-$5-$6")
      : name;
    return original.call(this, formattedName, extension, ...args);
  }

  app.saveAttachment = saveAttachment;
  return () => {
    enabled = false;
    if (app.saveAttachment !== saveAttachment) return;
    if (descriptor) Object.defineProperty(app, "saveAttachment", descriptor);
    else delete app.saveAttachment;
  };
}

const PREVIEW_VIEW = "fukasawah-quartz-preview";
const PREVIEW_URL = "http://localhost:8080/";

function previewPath(slug) {
  const parts = slug.split("/");
  if (parts.at(-1) === "index") parts[parts.length - 1] = "";
  else if (parts.at(-1).includes(".")) parts[parts.length - 1] += ".html";
  return parts.map(encodeURIComponent).join("/");
}

function isPreviewNote(file) {
  return file?.extension === "md" && !/(^|\/)(private|templates)\//.test(file.path);
}

class QuartzPreviewView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.icon = "globe";
  }

  getViewType() { return PREVIEW_VIEW; }
  getDisplayText() { return "Quartzプレビュー"; }

  async onOpen() {
    Object.assign(this.contentEl.style, { padding: "0", display: "flex", flexDirection: "column" });
    const bar = this.contentEl.createDiv();
    Object.assign(bar.style, { display: "flex", gap: "8px", padding: "6px 8px", alignItems: "center", flexWrap: "wrap" });
    const size = bar.createEl("select", { attr: { "aria-label": "プレビューの表示幅" } });
    for (const [value, text] of [["0", "自動幅"], ["1280", "PC · 1280px"], ["390", "スマホ · 390px"]]) {
      size.createEl("option", { text, value });
    }
    size.onchange = () => {
      this.width = Number(size.value);
      this.resizeFrame();
    };
    const sync = bar.createEl("label");
    const checkbox = sync.createEl("input", { type: "checkbox" });
    checkbox.checked = this.sync = true;
    sync.appendText("スクロール同期");
    checkbox.onchange = () => {
      this.sync = checkbox.checked;
      this.syncScroll();
    };
    bar.createEl("button", { text: "編集中の記事" }).onclick = () => this.follow(true);
    this.viewport = this.contentEl.createDiv();
    Object.assign(this.viewport.style, { flex: "1", overflow: "hidden", position: "relative" });
    this.observer = new ResizeObserver(() => this.resizeFrame());
    this.observer.observe(this.viewport);
    this.renderPreview();
  }

  resizeFrame() {
    if (!this.frame) return;
    const available = this.viewport.clientWidth;
    if (!available) return;
    const width = this.width || available;
    const scale = Math.min(1, available / width);
    Object.assign(this.frame.style, {
      position: "absolute", border: "0", top: "0", left: Math.max(0, (available - width) / 2) + "px",
      width: width + "px", height: this.viewport.clientHeight / scale + "px",
      maxWidth: "none", maxHeight: "none", transformOrigin: "top left", transform: `scale(${scale})`,
    });
  }

  syncScroll() {
    const view = this.plugin.editorView;
    if (!this.sync || !this.frame || !view || view.file?.path !== this.path) return;
    const editor = view.contentEl.querySelector(".cm-scroller");
    if (!editor || !editor.clientHeight) return;
    const range = editor.scrollHeight - editor.clientHeight;
    const ratio = range > 0 ? Math.min(1, Math.max(0, editor.scrollTop / range)) : 0;
    this.frame.contentWindow?.postMessage({ type: "fukasawah-scroll", slug: this.slug, ratio }, PREVIEW_URL);
  }

  async onClose() {
    this.frame = undefined;
    this.observer?.disconnect();
    this.cancelWait();
  }

  cancelWait() {
    clearTimeout(this.retry);
    this.request?.destroy();
    this.request = undefined;
  }

  message(text, action, callback) {
    this.viewport.empty();
    this.frame = undefined;
    const status = this.viewport.createDiv();
    status.style.padding = "var(--size-4-4)";
    status.createEl("p", { text });
    if (action) status.createEl("button", { text: action }).onclick = callback;
  }

  renderPreview() {
    if (!this.viewport) return;
    this.cancelWait();
    if (!this.plugin.previewTerminal) {
      this.message("プレビューサーバーは停止しています。", "プレビュー起動", () => this.plugin.startPreview());
      return;
    }
    this.follow(true);
  }

  follow(force = false) {
    if (!this.plugin.previewTerminal || !this.viewport) return;
    const file = this.plugin.editorView?.file;
    const path = isPreviewNote(file) ? file.path : "index.md";
    if (!force && path === this.path) return;
    this.path = path;
    this.message("Quartzのプレビューを準備しています…");
    this.loadRoute();
  }

  loadRoute() {
    this.cancelWait();
    const deadline = Date.now() + 90000;
    const check = () => {
      const request = require("node:http").get(PREVIEW_URL + "static/obsidian-routes.json", {
        signal: AbortSignal.timeout(3000),
      });
      this.request = request;
      const finish = (slug) => {
        if (this.request !== request) return;
        this.request = undefined;
        if (typeof slug === "string" && slug) {
          if (!this.frame || slug !== this.slug) this.openPage(slug);
          else this.syncScroll();
        } else if (Date.now() < deadline) {
          this.retry = setTimeout(check, 750);
        } else {
          this.message("記事を表示できません。Quartzのビルドと対象ファイルを確認してください。", "再試行", () => this.follow(true));
        }
      };
      request.once("response", (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", chunk => { body += chunk; });
        response.once("error", () => finish());
        response.once("end", () => {
          let routes;
          try { routes = JSON.parse(body); } catch { /* Build in progress. */ }
          finish(routes?.[this.path]);
        });
      });
      request.once("error", () => finish());
    };
    check();
  }

  openPage(slug) {
    this.slug = slug;
    this.viewport.empty();
    const frame = this.frame = this.viewport.createEl("iframe", {
      attr: { title: this.getDisplayText(), sandbox: "allow-scripts allow-same-origin allow-popups" },
    });
    this.resizeFrame();
    // Quartz reloads the frame after rebuilding, including when a permalink moves.
    frame.onload = () => {
      if (this.frame === frame && this.plugin.previewTerminal) this.loadRoute();
    };
    frame.src = PREVIEW_URL + previewPath(slug);
  }
}

class FukasawahVaultPlugin extends Plugin {
  async onload() {
    this.data = await this.loadData();
    this.templateRules = loadTemplateRules(this.data);
    this.addSettingTab(new TemplateSettingsTab(this.app, this));

    if (Platform.isDesktopApp && process.platform === "win32") {
      const { workspace, metadataCache, vault } = this.app;
      const status = this.addStatusBarItem();
      this.draftButton = status.createEl("button", { cls: "clickable-icon", type: "button" });
      this.registerDomEvent(this.draftButton, "click", () => this.toggleDraft());
      this.addCommand({
        id: "toggle-draft", name: "編集中の記事の下書きを切り替え",
        checkCallback: (checking) => {
          if (!this.article()) return false;
          if (!checking) void this.toggleDraft();
          return true;
        },
      });
      const update = () => {
        // A sidebar can have focus while the central Markdown tab stays open.
        const view = workspace.getActiveViewOfType(MarkdownView) ?? workspace.getMostRecentLeaf()?.view;
        this.editorView = view instanceof MarkdownView ? view : null;
        this.updateDraftButton();
        this.eachPreview(view => view.follow());
      };
      this.registerEvent(workspace.on("active-leaf-change", update));
      this.registerEvent(workspace.on("file-open", update));
      this.registerEvent(vault.on("rename", file => {
        if (file === this.editorView?.file) update();
      }));
      this.registerEvent(metadataCache.on("changed", file => {
        if (file === this.editorView?.file) this.updateDraftButton();
      }));
      this.registerDomEvent(document, "scroll", event => {
        if (!this.previewTerminal || !event.target.matches?.(".cm-scroller")) return;
        if (this.editorView?.contentEl.contains(event.target)) this.eachPreview(view => view.syncScroll());
      }, true);
      update();
      this.register(() => {
        if (this.previewTerminal && !this.previewStopping) this.togglePreview();
      });
      this.registerView(PREVIEW_VIEW, (leaf) => new QuartzPreviewView(leaf, this));
      this.addCommand({
        id: "show-preview", name: "Quartzプレビューを表示",
        callback: () => this.previewTerminal ? this.showPreview() : this.startPreview(),
      });
      this.previewButton = status.createEl("button", { cls: "clickable-icon" });
      this.previewButton.type = "button";
      this.registerDomEvent(this.previewButton, "click", () => this.togglePreview());
      this.addCommand({ id: "start-preview", name: "Quartzプレビューを起動／停止", callback: () => this.togglePreview() });
      this.updatePreviewButton();
    }

    const restoreAttachmentSaving = formatPastedImageNames(this.app);
    if (restoreAttachmentSaving) this.register(restoreAttachmentSaving);

    this.registerEvent(this.app.vault.on("create", (file) => {
      // The vault also emits create for existing files during startup.
      if (!this.app.workspace.layoutReady) return;
      void this.applyFolderTemplate(file).catch((error) => {
        console.error("[fukasawah-vault] Could not apply template", file.path, error);
        new Notice(`テンプレートを適用できませんでした（${file.path}）`);
      });
    }));
  }

  article() {
    const file = this.editorView?.file;
    return isPreviewNote(file) && file.path.startsWith("notes/") ? file : null;
  }

  updateDraftButton() {
    const file = this.article();
    this.draftButton.style.display = file ? "" : "none";
    if (!file) return;
    const cache = this.app.metadataCache.getFileCache(file);
    const draft = String(cache?.frontmatter?.draft) === "true";
    this.draftButton.disabled = !cache || this.savingDraft;
    this.draftButton.textContent = !cache ? "確認中…" : draft ? "下書き" : "公開対象";
    const action = draft ? "公開対象にする" : "下書きにする";
    this.draftButton.title = file.basename + " を" + action;
    this.draftButton.setAttribute("aria-label", this.draftButton.title);
  }

  async toggleDraft() {
    const file = this.article();
    if (!file || this.savingDraft || !this.app.metadataCache.getFileCache(file)) return;
    this.savingDraft = true;
    this.updateDraftButton();
    try {
      await this.editorView.save();
      await this.app.fileManager.processFrontMatter(file, frontmatter => {
        frontmatter.draft = String(frontmatter.draft) !== "true";
      });
    } catch (error) {
      console.error("[fukasawah-vault] Could not toggle draft", error);
      new Notice("下書きの状態を変更できませんでした。");
    } finally {
      this.savingDraft = false;
      this.updateDraftButton();
    }
  }

  eachPreview(callback) {
    for (const { view } of this.app.workspace.getLeavesOfType(PREVIEW_VIEW)) {
      if (view instanceof QuartzPreviewView) callback(view);
    }
  }

  async showPreview() {
    const { workspace } = this.app;
    try {
      let [leaf] = workspace.getLeavesOfType(PREVIEW_VIEW);
      if (!leaf) {
        leaf = workspace.getRightLeaf(false);
        if (!leaf) throw new Error("Right sidebar unavailable");
        await leaf.setViewState({ type: PREVIEW_VIEW, active: true });
      }
      await workspace.revealLeaf(leaf);
    } catch (error) {
      console.error("[fukasawah-vault] Could not open preview", error);
      new Notice("Quartzプレビューのタブを開けませんでした。");
    }
  }

  setPreviewTerminal(terminal) {
    this.previewTerminal = terminal;
    this.previewStopping = false;
    this.updatePreviewButton();
    this.eachPreview(view => view.renderPreview());
  }

  updatePreviewButton() {
    const action = this.previewTerminal ? "Quartzプレビューを停止" : "Quartzプレビューを起動";
    this.previewButton.textContent = this.previewStopping ? "プレビュー停止中…" : this.previewTerminal ? "プレビュー停止" : "プレビュー起動";
    this.previewButton.disabled = Boolean(this.previewStopping);
    this.previewButton.setAttribute("aria-label", action);
  }

  togglePreview() {
    if (this.previewStopping) return;
    if (!this.previewTerminal) return this.startPreview();
    const terminal = this.previewTerminal;
    if (!terminal.pid || terminal.exitCode !== null) return;
    this.previewStopping = true;
    this.updatePreviewButton();
    // npm launches Quartz in a child process, so stop the terminal and its process tree.
    const { execFile } = require("node:child_process");
    execFile("taskkill.exe", ["/PID", String(terminal.pid), "/T", "/F"], { windowsHide: true }, (error) => {
      if (!error || this.previewTerminal !== terminal) return;
      this.previewStopping = false;
      this.updatePreviewButton();
      new Notice("プレビューを停止できませんでした。");
    });
  }

  startPreview() {
    if (this.previewTerminal) {
      new Notice("プレビュー用ターミナルは起動済みです。");
      return;
    }
    const { spawn } = require("node:child_process");
    const { existsSync } = require("node:fs");
    const { dirname, join } = require("node:path");
    const project = dirname(this.app.vault.adapter.getBasePath());
    if (!existsSync(join(project, "quartz.preview.yaml"))) {
      new Notice("Vaultの親フォルダにQuartzのプレビュー設定が見つかりません。");
      return;
    }
    const background = this.data?.backgroundPreview ?? true;
    const terminal = spawn(process.env.ComSpec || "cmd.exe", ["/d", "/c", "npm.cmd run preview"], {
      cwd: project, detached: !background, windowsHide: background, stdio: "ignore",
    });
    terminal.once("error", (error) => {
      if (this.previewTerminal !== terminal) return;
      this.setPreviewTerminal(undefined);
      console.error("[fukasawah-vault] Preview launch failed", error);
      new Notice("プレビュー用ターミナルを開けませんでした。");
    });
    terminal.once("exit", (code) => {
      if (this.previewTerminal !== terminal) return;
      if (code && !this.previewStopping) new Notice("Quartzがエラーで終了しました。ターミナルで npm run preview を実行して確認してください。");
      this.setPreviewTerminal(undefined);
    });
    terminal.unref();
    this.setPreviewTerminal(terminal);
    void this.showPreview();
  }

  /** @param {TemplateRule[]} rules */
  async saveTemplateRules(rules) {
    const data = { ...this.data, templateRules: rules };
    await this.saveData(data);
    this.data = data;
    this.templateRules = rules;
  }

  /** @param {import("obsidian").TAbstractFile} file */
  async applyFolderTemplate(file) {
    if (!(file instanceof TFile) || file.extension !== "md" || file.stat.size !== 0) return;

    const rule = findTemplateRule(file.parent, this.templateRules);
    if (!rule || file.path === rule.template) return;

    const { vault, workspace } = this.app;
    const template = vault.getAbstractFileByPath(rule.template);
    if (!(template instanceof TFile) || template.extension !== "md") {
      new Notice(`テンプレートが見つかりません（${rule.template}）`);
      return;
    }

    const folder = file.parent;
    const content = await vault.read(template);
    if (!content || file.parent !== folder || vault.getAbstractFileByPath(file.path) !== file) return;

    await vault.process(file, (currentContent) => {
      if (currentContent !== "" || file.parent !== folder) return currentContent;

      // Also check for input the editor has yet to save.
      const hasEditorInput = workspace.getLeavesOfType("markdown").some(({ view }) =>
        view instanceof MarkdownView && view.file === file && Boolean(view.editor?.getValue())
      );
      return hasEditorInput ? currentContent : content;
    });
  }
}

class TemplateSettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.saving = false;
  }

  display() {
    const { containerEl, plugin } = this;
    containerEl.empty();

    if (Platform.isDesktopApp && process.platform === "win32") {
      new Setting(containerEl)
        .setName("Quartzをバックグラウンドで起動")
        .setDesc("次回起動時から適用します。オフにするとターミナルでビルドログを確認できます。")
        .addToggle(toggle => toggle.setValue(plugin.data?.backgroundPreview ?? true)
          .onChange(async backgroundPreview => {
            const data = { ...plugin.data, backgroundPreview };
            try {
              await plugin.saveData(data);
              plugin.data = data;
            } catch {
              toggle.setValue(!backgroundPreview);
              new Notice("プレビュー設定を保存できませんでした。");
            }
          }));
    }

    new Setting(containerEl)
      .setName("フォルダ別テンプレート")
      .setDesc("新規の空の Markdown ノートに適用します。複数の設定が当てはまる場合は、ノートに最も近いフォルダの設定を使います。")
      .addButton((button) => button.setButtonText("追加").setCta()
        .onClick(() => this.editRule()));

    for (const rule of plugin.templateRules) {
      new Setting(containerEl)
        .setName(rule.folder)
        .setDesc(rule.template)
        .addButton((button) => button.setButtonText("編集")
          .onClick(() => this.editRule(rule)))
        .addButton((button) => button.setButtonText("削除")
          .onClick(() => this.saveRules(plugin.templateRules.filter((item) => item !== rule))));
    }
  }

  /** @param {TemplateRule=} existing */
  editRule(existing) {
    if (this.saving) return;

    new TemplateRuleModal(this.app, existing, async (rule) => {
      const { templateRules } = this.plugin;
      if (templateRules.some((item) => item !== existing && item.folder === rule.folder)) {
        new Notice("このフォルダにはすでにテンプレートが設定されています。");
        return false;
      }

      const rules = existing
        ? templateRules.map((item) => item === existing ? rule : item)
        : [...templateRules, rule];
      return this.saveRules(rules);
    }).open();
  }

  /** @param {TemplateRule[]} rules */
  async saveRules(rules) {
    if (this.saving) return false;

    this.saving = true;
    try {
      await this.plugin.saveTemplateRules(rules);
      this.display();
      return true;
    } catch (error) {
      console.error("[fukasawah-vault] Could not save settings", error);
      new Notice("テンプレート設定を保存できませんでした。");
      return false;
    } finally {
      this.saving = false;
    }
  }
}

class TemplateRuleModal extends Modal {
  /** @param {import("obsidian").App} app @param {TemplateRule | undefined} rule @param {(rule: TemplateRule) => Promise<boolean>} save */
  constructor(app, rule, save) {
    super(app);
    this.rule = rule;
    this.save = save;
  }

  onOpen() {
    const { contentEl, app, rule } = this;
    const { vault } = app;
    this.setTitle(rule ? "テンプレート設定を編集" : "テンプレート設定を追加");

    let folder = rule?.folder ?? "";
    let template = rule?.template ?? "";
    const folders = vault.getAllLoadedFiles().filter((file) => file instanceof TFolder);
    const templates = vault.getMarkdownFiles();

    new Setting(contentEl).setName("対象フォルダ")
      .setDesc("サブフォルダにも適用します。")
      .addDropdown((dropdown) => {
        this.populateDropdown(dropdown, folders, folder, "フォルダを選択");
        dropdown.selectEl.setAttribute("aria-label", "対象フォルダ");
        dropdown.onChange((value) => { folder = value; });
      });

    new Setting(contentEl).setName("テンプレート")
      .addDropdown((dropdown) => {
        this.populateDropdown(dropdown, templates, template, "Markdown ファイルを選択");
        dropdown.selectEl.setAttribute("aria-label", "テンプレート");
        dropdown.onChange((value) => { template = value; });
      });

    new Setting(contentEl).addButton((button) => button.setButtonText("保存").setCta()
      .onClick(async () => {
        if (!(vault.getAbstractFileByPath(folder) instanceof TFolder) ||
            !(vault.getAbstractFileByPath(template) instanceof TFile)) {
          new Notice("保管庫にあるフォルダとテンプレートを選んでください。");
          return;
        }

        button.setDisabled(true);
        try {
          if (await this.save({ folder, template })) this.close();
        } finally {
          button.setDisabled(false);
        }
      }));
  }

  /** @param {import("obsidian").DropdownComponent} dropdown @param {{path: string}[]} entries */
  populateDropdown(dropdown, entries, selected, placeholder) {
    dropdown.addOption("", placeholder);
    const paths = entries.map((entry) => entry.path).sort((a, b) => a.localeCompare(b));
    for (const path of paths) dropdown.addOption(path, path);
    if (selected && !paths.includes(selected)) {
      dropdown.addOption(selected, `${selected}（見つかりません）`);
    }
    dropdown.setValue(selected);
  }
}

module.exports = FukasawahVaultPlugin;
