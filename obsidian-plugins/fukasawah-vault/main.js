const {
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

class FukasawahVaultPlugin extends Plugin {
  async onload() {
    this.data = await this.loadData();
    this.templateRules = loadTemplateRules(this.data);
    this.addSettingTab(new TemplateSettingsTab(this.app, this));

    if (Platform.isDesktopApp && process.platform === "win32") {
      const status = this.addStatusBarItem();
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
    // Keep the terminal visible so the user can see errors and stop the server.
    const terminal = spawn(process.env.ComSpec || "cmd.exe", ["/d", "/c", "npm.cmd run preview"], {
      cwd: project, detached: true, windowsHide: false, stdio: "ignore",
    });
    this.previewTerminal = terminal;
    this.updatePreviewButton();
    terminal.once("error", (error) => {
      this.previewTerminal = undefined;
      this.previewStopping = false;
      this.updatePreviewButton();
      console.error("[fukasawah-vault] Preview launch failed", error);
      new Notice("プレビュー用ターミナルを開けませんでした。");
    });
    terminal.once("exit", () => {
      if (this.previewTerminal !== terminal) return;
      this.previewTerminal = undefined;
      this.previewStopping = false;
      this.updatePreviewButton();
    });
    terminal.unref();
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
