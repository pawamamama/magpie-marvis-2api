import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// 状态文件写到临时目录；放开 NODE_TEST_CONTEXT 闸
const dir = mkdtempSync(join(tmpdir(), "marvis-cd-"))
process.env.MAGPIE_CONFIG = dir
process.env.MARVIS_COOLDOWN_TEST = "1"

const { cooldownMsForStep, riskCooldownLeft, noteRiskCooldown, clearRiskCooldown } =
  await import("../src/marvis/fingerprint.mjs")

const MIN = 60_000

test("冷却梯子：10 / 20 / 40 / 80 / 120（封顶）分钟", () => {
  assert.equal(cooldownMsForStep(0) / MIN, 10)
  assert.equal(cooldownMsForStep(1) / MIN, 20)
  assert.equal(cooldownMsForStep(2) / MIN, 40)
  assert.equal(cooldownMsForStep(3) / MIN, 80)
  assert.equal(cooldownMsForStep(4) / MIN, 120)
  assert.equal(cooldownMsForStep(10) / MIN, 120)
})

test("第一次 4100404 → 冷却 10 分钟；到点后自动解除", () => {
  const now = 1_000_000_000
  const r = noteRiskCooldown("acct-a", now)
  assert.equal(r.ms, 10 * MIN)
  assert.equal(riskCooldownLeft("acct-a", now + 5 * MIN), 5 * MIN)
  assert.equal(riskCooldownLeft("acct-a", now + 10 * MIN + 1), 0)
})

test("冷却结束之后再次 4100404 → 翻倍（20 分钟）", () => {
  const now = 1_000_000_000
  const a = noteRiskCooldown("acct-b", now)
  const b = noteRiskCooldown("acct-b", a.until + 1)
  assert.equal(b.step, 1)
  assert.equal(b.ms, 20 * MIN)
})

test("还在冷却里再记一次 → 不升级，只返回剩余", () => {
  const now = 1_000_000_000
  const a = noteRiskCooldown("acct-c", now)
  const b = noteRiskCooldown("acct-c", now + 3 * MIN)
  assert.equal(b.step, a.step)
  assert.equal(b.until, a.until)
})

test("成功应答后清掉冷却 → 下次又从 10 分钟起", () => {
  const now = 1_000_000_000
  const a = noteRiskCooldown("acct-d", now)
  noteRiskCooldown("acct-d", a.until + 1) // 升到 20 分钟
  clearRiskCooldown("acct-d")
  assert.equal(riskCooldownLeft("acct-d", now), 0)
  const c = noteRiskCooldown("acct-d", a.until + 2)
  assert.equal(c.ms, 10 * MIN)
})

test("不同账号互不影响", () => {
  const now = 1_000_000_000
  noteRiskCooldown("acct-e", now)
  assert.equal(riskCooldownLeft("acct-f", now), 0)
})
