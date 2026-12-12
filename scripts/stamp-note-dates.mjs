import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../.quartz-runtime/engine/package.json", import.meta.url));

function git(args, input) {
  return execFileSync("git", args, { encoding: "utf8", input, maxBuffer: 32 * 1024 * 1024 });
}

function stampDates(source, timestamp, existingCreated, importing = false) {
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = source.slice(bom.length);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const frontmatter = /^---\r?\n([\s\S]*?)^---[ \t]*(?=\r?\n|$)/m.exec(text);
  if (text.startsWith("---" + eol) && !frontmatter) {
    throw new Error("YAML frontmatter is missing its closing delimiter.");
  }
  const header = frontmatter?.index === 0 ? frontmatter : null;
  const doc = parseDocument(header?.[1] ?? "{}");
  if (doc.errors.length) throw doc.errors[0];
  const created = doc.get("created") || doc.get("date") || existingCreated || timestamp;
  if (!doc.get("created")) doc.set("created", created);
  if (!(importing && doc.get("created") && doc.get("published") && doc.get("modified"))) {
    doc.set("modified", timestamp);
  }
  if (doc.get("draft") !== true && !doc.get("published") && !doc.get("date")) doc.set("published", timestamp);
  const yaml = doc.toString().replace(/^\{ *\}\r?\n$/, "").replace(/\r?\n/g, eol);
  const body = header ? text.slice(header[0].length) : eol + eol + text;
  return { text: bom + "---" + eol + yaml + "---" + body, created };
}

const stagedPaths = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z", "--", "vault/notes"])
  .split("\0").filter((path) => path.toLowerCase().endsWith(".md"));
if (stagedPaths.length === 0) process.exit(0);
const { parseDocument } = require("yaml");
const added = new Set(git(["diff", "--cached", "--name-only", "--diff-filter=A", "-z", "--", "vault/notes"]).split("\0"));

const ident = git(["var", "GIT_COMMITTER_IDENT"]).trimEnd();
const epoch = ident.match(/ (\d+) [+-]\d{4}$/)?.[1];
if (!epoch) throw new Error("Git did not return a committer timestamp.");
const timestamp = new Date(Number(epoch) * 1000).toISOString().replace(".000Z", "Z");
const index = [];
const worktree = [];
for (const path of stagedPaths) {
  const mode = git(["ls-files", "--stage", "-z", "--", path]).match(/^(100644|100755) [^ ]+ 0\t/)?.[1];
  if (!mode) continue;
  try {
    const staged = git(["show", ":" + path]);
    const stamped = stampDates(staged, timestamp, undefined, added.has(path));
    if (stamped.text === staged) continue;
    const oid = git(["hash-object", "-w", "--stdin"], stamped.text).trim();
    index.push(mode + " " + oid + "\t" + path + "\0");

    let working;
    try {
      if (!lstatSync(path).isFile()) continue;
      working = readFileSync(path, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      continue;
    }
    const updated = stampDates(working, timestamp, stamped.created, added.has(path));
    worktree.push({ path, original: working, updated: updated.text });
  } catch (error) {
    throw new Error(path + ": " + error.message, { cause: error });
  }
}

if (index.length) git(["update-index", "-z", "--index-info"], index.join(""));
for (const { path, original, updated } of worktree) {
  // A concurrent Obsidian save takes precedence over mirroring the staged metadata.
  try {
    if (lstatSync(path).isFile() && readFileSync(path, "utf8") === original) {
      writeFileSync(path, updated);
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn(path + ": committed dates could not be mirrored to the working copy: " + error.message);
    }
  }
}
