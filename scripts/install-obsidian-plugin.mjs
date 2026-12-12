import { copyFile, mkdir, readFile } from "node:fs/promises";

const source = new URL("../obsidian-plugins/fukasawah-vault/", import.meta.url);
const { id } = JSON.parse(await readFile(new URL("manifest.json", source), "utf8"));
const destination = new URL(`../vault/.obsidian/plugins/${id}/`, import.meta.url);

await mkdir(destination, { recursive: true });
for (const file of ["main.js", "manifest.json"]) {
  await copyFile(new URL(file, source), new URL(file, destination));
}

console.log(`Installed ${id} in vault/.obsidian/plugins/${id}/`);
