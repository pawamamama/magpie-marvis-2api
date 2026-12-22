// tests/model-alias.test.mjs —— 旧数字模型 ID 的兼容映射
//
// 0.2.x 的 config.models 是数组，magpie 持久化成下标 "0"…"7"；
// 旧路由组仍引用 marvis/0，请求体就是 model:"0"，上游 400 无效模型 id。
// loader 必须把它归一成真正的槽位名。

import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { MODEL_ALIASES, canonicalModelId, displayModelId, DISPLAY_BY_SLOT } from "../src/context.mjs"

test("数字 ID 按 TABLE 顺序映射到槽位名", () => {
  assert.equal(canonicalModelId("0"), "deepseek-v4.1-flash-external")
  assert.equal(canonicalModelId("7"), "hunyuan-turbos-vision")
  assert.equal(canonicalModelId("DeepSeek-V4.1flash-1017"), "deepseek-v4.1-flash-external", "真实模型名也要归一成槽位")
  assert.equal(Object.keys(MODEL_ALIASES).length, 23)  // 2026-12-22 加 deepseek-v4-flash-volcengine
})

test("真实槽位名 / 未知 ID 原样返回", () => {
  assert.equal(canonicalModelId("deepseek-v4.1-flash-external"), "deepseek-v4.1-flash-external")
  assert.equal(canonicalModelId("deepseek-v4-pro-external"), "deepseek-v4-pro-external")
  assert.equal(canonicalModelId("not-a-model"), "not-a-model")
  assert.equal(canonicalModelId(undefined), "")
})

test("loader 确实调用了归一函数（改回不调用会 400）", () => {
  const source = readFileSync(new URL("../src/hooks/loader.mjs", import.meta.url), "utf8")
  assert.match(source, /canonicalModelId/)
  assert.match(source, /json\.model = canonical/)
})

test("main-auto 自 2026-12-17 起是独立槽位，不再归一到主通道", () => {
  assert.equal(canonicalModelId("main-auto"), "main-auto")
})

test("旧显示名 deepseek-v4-pro-202606 仍能归一（改名不打断已有路由）", () => {
  // 0.2.22 及以前该槽位的展示名就是它；用户路由组里可能还写着这个名字
  assert.equal(canonicalModelId("deepseek-v4-pro-202606"), "deepseek-v4-pro-external")
})

test("两条 4.1f 条目并存，但归一到不同槽位", () => {
  // deepseek-v4.1-flash-external：显示名 = 实际模型名；防降级条目：同模型、另一条服务端路由（带后缀区分）
  assert.equal(canonicalModelId("DeepSeek-V4.1flash-1017"), "deepseek-v4.1-flash-external")
  assert.equal(canonicalModelId("Deepseek-V4.1flash-261017"), "deepseek-v4-pro-external")
  assert.notEqual(
    canonicalModelId("DeepSeek-V4.1flash-1017"),
    canonicalModelId("Deepseek-V4.1flash-261017"),
    "两条条目不能塌成同一个槽位（塌了就不是替代路由了）",
  )
  assert.equal(displayModelId("deepseek-v4-pro-external"), "Deepseek-V4.1flash-261017")
})

test("0.2.23/0.2.24 的中文后缀显示名仍能归一（改名不打断已有路由）", () => {
  assert.equal(canonicalModelId("deepseek-v4-1-flash-261017 (防降级)"), "deepseek-v4-pro-external")
})

test("显示名：2026-12-17 起允许非 ASCII（用户要求「备用」），记录已知风险", () => {
  // issue #15 曾证明：显示名带全角括号/空格时 VS Code Copilot 选它会卡在回复中。
  // 2026-12-17 用户明确要求备用通道显示名带中文「备用」，故不再强制 ASCII。
  // 若某客户端因此卡住，把 -backup 之类纯 ASCII 名字改回来即可（只改 TABLE 一处）。
  for (const [slot, name] of Object.entries(DISPLAY_BY_SLOT)) {
    assert.ok(name && name.length > 0, `槽位 ${slot} 显示名为空`)
  }
})

test("2026-12-21 变更：21 条模型 / denylist 为空 / main-auto 独立 / 新显示名 / hy4 槽位", async () => {
  const m = await import("../src/context.mjs")
  assert.equal(Object.keys(m.providerModels()).length, 23, "模型表 23 条")
  assert.equal(m.canonicalModelId("hy4"), "hy4", "hy4 槽位按原名")
  assert.equal(m.SLOT_BY_DISPLAY["hy4"], "hy4")
  assert.equal(m.UNAVAILABLE_MODEL_IDS.length, 0, "本地拦截名单为空")
  assert.equal(m.canonicalModelId("main-auto"), "main-auto", "main-auto 独立")
  assert.equal(m.SLOT_BY_DISPLAY["DeepSeek-V4.1flash-1017"], "deepseek-v4.1-flash-external")
  assert.equal(m.SLOT_BY_DISPLAY["Deepseek-V4.1flash-261017"], "deepseek-v4-pro-external")
  assert.equal(m.SLOT_BY_DISPLAY["Hy4 flash"], "hy3-preview-agent-real")
  assert.equal(m.SLOT_BY_DISPLAY["kimi-k2.5"], "kimi-k2.5", "不可用模型也列出")
})
