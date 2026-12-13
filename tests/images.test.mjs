import assert from "node:assert/strict"
import test from "node:test"
import sharp from "sharp"
import { optimizeImage } from "../core/images.mts"

function pixels(width, height) {
  return sharp({ create: { width, height, channels: 3, background: "#315b49" } })
}

test("長辺1920px以下の画像は添付原本を置き換えず、拡大もしない", async () => {
  const input = await pixels(1920, 120).png().toBuffer()
  const result = await optimizeImage(input)
  assert.equal(result.attachment, undefined)
  assert.equal(result.width, 1920)
  assert.ok(result.variants.every((v) => v.width <= 1920 && v.data.length < input.length))
})

for (const [format, width, height] of [
  ["png", 2400, 800],
  ["jpeg", 800, 2400],
  ["webp", 2400, 800],
]) {
  test(format + " は容量が小さくても長辺を1920pxに収め、元形式を維持する", async () => {
    const input = await pixels(width, height).toFormat(format).toBuffer()
    assert.ok(input.length < 2 * 1024 * 1024)
    const result = await optimizeImage(input)
    const meta = await sharp(result.attachment).metadata()
    assert.equal(meta.format, format)
    assert.equal(Math.max(meta.width, meta.height), 1920)
    assert.equal(Math.min(meta.width, meta.height), 640)
    for (const variant of result.variants) {
      const candidate = await sharp(variant.data).metadata()
      assert.equal(candidate.width, variant.width)
      assert.ok(Math.max(candidate.width, candidate.height) <= 1920)
      assert.equal(candidate.format, "webp")
    }
  })
}

test("解像度が上限内でも2MiBを超えたPNGは圧縮する", async () => {
  const input = await pixels(900, 900).png({ compressionLevel: 0 }).toBuffer()
  assert.ok(input.length > 2 * 1024 * 1024)
  const result = await optimizeImage(input)
  assert.ok(result.attachment.length <= 2 * 1024 * 1024)
  assert.ok(result.variants.length > 0)
  assert.ok(result.variants.every((v) => v.data.length <= 2 * 1024 * 1024))
})

test("同じ画像の変換候補はメモリ上のキャッシュから再利用できる", async () => {
  const input = await pixels(850, 120).png().toBuffer()
  const entries = new Map()
  const first = await optimizeImage(input, async (name, encode) => {
    const data = await encode()
    entries.set(name, data)
    return data
  })
  assert.ok(entries.size > 0)
  const second = await optimizeImage(input, async (name) => {
    assert.ok(entries.has(name))
    return entries.get(name)
  })
  assert.deepEqual(second, first)
})
