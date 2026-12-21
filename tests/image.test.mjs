// tests/image.test.mjs —— 文生图的纯函数与错误形状
//
// 网络部分（提交 / 轮询 / 下载）在 HK 用真实账号实测过（2026-12-21，1024×1024 约 67 秒），
// 这里只锁「不联网也会写错」的那部分：尺寸解析、提示词拼法、ImageError 字段。

import test from "node:test"
import assert from "node:assert/strict"

import { buildImagePrompt, parseImageSize, ImageError, classifyImageFailure } from "../src/marvis/image.mjs"

test("parseImageSize：x / × / * 都认，auto 与空值返回空文本", () => {
  assert.deepEqual(parseImageSize("1024x1024"), { text: "1024x1024", width: 1024, height: 1024 })
  assert.deepEqual(parseImageSize("1024×768"), { text: "1024x768", width: 1024, height: 768 })
  assert.deepEqual(parseImageSize(" 512 * 512 "), { text: "512x512", width: 512, height: 512 })
  assert.deepEqual(parseImageSize("auto"), { text: "" })
  assert.deepEqual(parseImageSize(""), { text: "" })
  assert.deepEqual(parseImageSize(undefined), { text: "" })
  assert.deepEqual(parseImageSize("not-a-size"), { text: "" })
})

test("buildImagePrompt：用户提示词原样在最前，尺寸/张数/格式另起一行（上游只认文字里的尺寸）", () => {
  const text = buildImagePrompt("  一只橘猫  ", "1024x768", 1)
  assert.ok(text.startsWith("一只橘猫\n"), "提示词要去掉首尾空白并保持原样")
  assert.match(text, /输出要求：尺寸 1024x768，只生成 1 张，格式 PNG。/)
  const noSize = buildImagePrompt("a cat", "auto", 2)
  assert.match(noSize, /输出要求：只生成 2 张，格式 PNG。/)
  assert.doesNotMatch(noSize, /尺寸/)
})

test("buildImagePrompt：张数下限 1（n=0 / 负数按 1 算）", () => {
  assert.match(buildImagePrompt("a cat", "1024x1024", 0), /只生成 1 张/)
  assert.match(buildImagePrompt("a cat", "1024x1024", -3), /只生成 1 张/)
})

test("ImageError 带 status 与 code，方便 loader 翻成 HTTP 状态", () => {
  const err = new ImageError(429, "image_risk_blocked", "风控")
  assert.equal(err.status, 429)
  assert.equal(err.code, "image_risk_blocked")
  assert.equal(err.message, "风控")
  assert.equal(err.name, "ImageError")
})

test("classifyImageFailure：与宿主换账号口径一致（402/401/风控 → 换号；其它 4xx 透传；5xx → 502）", () => {
  // 额度用完：上游经常是 402 或 3000001；宿主只认 429 才会换下一个账号
  let e = classifyImageFailure(402, "")
  assert.equal(e.status, 429); assert.equal(e.code, "quota_exhausted")
  e = classifyImageFailure(400, '{"code":3000001,"msg":"用户名下token不足"}')
  assert.equal(e.status, 429); assert.equal(e.code, "quota_exhausted")

  // 登录失效：401 + signIn=expired（loader 会带 X-Magpie-Sign-In: expired）
  e = classifyImageFailure(401, "")
  assert.equal(e.status, 401); assert.equal(e.signIn, "expired")
  e = classifyImageFailure(403, '{"code":4100403,"msg":"登录态过期"}')
  assert.equal(e.status, 401); assert.equal(e.signIn, "expired")

  // 风控 4100404 → 429（4xx 才会被宿主当成「这个账号这次不行」换号）
  e = classifyImageFailure(403, '{"code":4100404,"msg":"请求被风控拦截"}')
  assert.equal(e.status, 429); assert.equal(e.code, "image_risk_blocked")

  // 非法请求 4100406（内容过滤）→ 403 原样，不引导换号
  e = classifyImageFailure(403, '{"code":4100406,"msg":"非法请求"}')
  assert.equal(e.status, 403); assert.equal(e.code, "content_filtered")

  // 其它 4xx 透传状态码；5xx → 502
  e = classifyImageFailure(404, "not found")
  assert.equal(e.status, 404)
  e = classifyImageFailure(500, "boom")
  assert.equal(e.status, 502)
  e = classifyImageFailure(503, "unavailable")
  assert.equal(e.status, 502)
})
