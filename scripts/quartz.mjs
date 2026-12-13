import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import pin from "../quartz-version.json" with { type: "json" }

const project = fileURLToPath(new URL("../", import.meta.url))
const cache = join(project, ".quartz-runtime")
const runtime = join(cache, "engine")
const ready = join(runtime, ".archive-sha256")

async function installed() {
  try {
    return (await readFile(ready, "utf8")).trim() === pin.sha256 &&
      (await stat(join(runtime, "node_modules", "yaml", "package.json"))).isFile()
  } catch (error) {
    if (error.code !== "ENOENT") throw error
    return false
  }
}

async function setup(localArchive) {
  if (await installed()) return
  await mkdir(cache, { recursive: true })
  const temp = await mkdtemp(join(cache, "setup-"))
  let preserveBackup = false
  try {
    let archive
    if (localArchive) {
      archive = await readFile(resolve(localArchive))
    } else {
      const url = "https://codeload.github.com/jackyzha0/quartz/tar.gz/refs/tags/v" + pin.version
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
      if (!response.ok) throw new Error("Quartz download failed: HTTP " + response.status)
      archive = Buffer.from(await response.arrayBuffer())
    }
    const checksum = createHash("sha256").update(archive).digest("hex")
    if (checksum !== pin.sha256) throw new Error("Quartz archive checksum did not match quartz-version.json.")

    const tarball = join(temp, "quartz.tar.gz")
    const extracted = join(temp, "engine")
    await writeFile(tarball, archive)
    await mkdir(extracted)
    execFileSync("tar", ["-xf", tarball, "-C", extracted, "--strip-components=1"], { stdio: "inherit" })
    const options = { cwd: extracted, stdio: "inherit" }
    const args = ["ci", "--no-audit", "--no-fund", "--prefer-offline"]
    if (process.env.npm_execpath) {
      execFileSync(process.execPath, [process.env.npm_execpath, ...args], options)
    } else {
      execFileSync("npm", args, { ...options, shell: process.platform === "win32" })
    }
    await writeFile(join(extracted, ".archive-sha256"), checksum + "\n")
    if (await installed()) return
    const previous = join(temp, "previous-engine")
    const hadPrevious = await rename(runtime, previous).then(() => true, (error) => {
      if (error.code !== "ENOENT") throw error
      return false
    })
    try {
      await rename(extracted, runtime)
    } catch (error) {
      if (hadPrevious) {
        try {
          await rename(previous, runtime)
        } catch {
          preserveBackup = true
          throw new Error("Couldn't restore the previous Quartz installation. It is at " + previous, { cause: error })
        }
      }
      if (!(await installed())) throw error
    }
  } finally {
    const resolved = await realpath(temp)
    if (!preserveBackup && dirname(resolved) === await realpath(cache) && basename(resolved).startsWith("setup-")) {
      await rm(resolved, { recursive: true, force: true })
    }
  }
}


function runQuartz(vault, destination) {
  const args = ["quartz/bootstrap-cli.mjs", "build", "-d", vault, "-o", destination]
  execFileSync(process.execPath, args, {
    cwd: runtime,
    env: { ...process.env, QUARTZ_SITE_ROOT: project, CI: "true" },
    stdio: "inherit",
  })
}

function contains(parent, candidate) {
  const rest = relative(parent, candidate)
  return rest === "" || (!isAbsolute(rest) && rest !== ".." && !rest.startsWith(".." + sep))
}

async function buildRelease(vault, destination) {
  const parent = await realpath(dirname(destination))
  const target = join(parent, basename(destination))
  const source = await realpath(vault)
  const projectRoot = await realpath(project)
  if (contains(target, projectRoot) || contains(source, target) || contains(target, source)) {
    throw new Error("Build output must be outside the vault and cannot replace the project directory.")
  }
  const current = await lstat(target).catch((error) => {
    if (error.code !== "ENOENT") throw error
  })
  if (current && (!current.isDirectory() || await realpath(target) !== target)) {
    throw new Error("Build output is not a regular directory: " + target)
  }
  const prefix = "." + basename(target) + "-build-"
  const staging = await mkdtemp(join(parent, prefix))
  const next = join(staging, "next")
  const previous = join(staging, "previous")
  let preserveBackup = false
  try {
    runQuartz(source, next)
    if (target === join(projectRoot, "public")) {
      execFileSync(process.execPath, ["scripts/verify-site.mjs", next], { cwd: project, stdio: "inherit" })
    }
    const hadPrevious = await rename(target, previous).then(() => true, (error) => {
      if (error.code !== "ENOENT") throw error
      return false
    })
    try {
      await rename(next, target)
    } catch (error) {
      if (hadPrevious) {
        try {
          await rename(previous, target)
        } catch {
          preserveBackup = true
          throw new Error("Couldn't restore the previous build. It is available at " + previous, { cause: error })
        }
      }
      throw error
    }
    console.log("Updated local build output at " + target)
  } finally {
    const resolved = await realpath(staging)
    if (!preserveBackup && dirname(resolved) === parent && basename(resolved).startsWith(prefix)) {
      await rm(resolved, { recursive: true })
    }
  }
}

const [command, input, output] = process.argv.slice(2)
if (!["setup", "build"].includes(command)) throw new Error("Expected setup or build.")
await setup(command === "setup" ? input : undefined)
const overlays = [
  ["quartz.config.yaml", "quartz.config.yaml"],
  ["quartz.preview.yaml", "quartz.preview.yaml"],
  ["quartz.ts", "quartz.ts"],
  ["core/images.mts", "core/images.mts"],
  ["site/quartz/image-pipeline.ts", "site/quartz/image-pipeline.ts"],
  ["site/articles.ts", "site/articles.ts"],
  ["site/layout.tsx", "site/layout.tsx"],
  ["site/publication.ts", "site/publication.ts"],
  ["site/custom.scss", "quartz/styles/custom.scss"],
]
for (const [source, destination] of overlays) {
  const target = join(runtime, destination)
  await mkdir(dirname(target), { recursive: true })
  await copyFile(join(project, source), target)
}
if (command === "build") {
  const vault = resolve(project, input ?? "vault")
  await buildRelease(vault, resolve(project, output ?? "public"))
}
