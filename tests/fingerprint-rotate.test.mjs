// 风控持续后自动换设备 —— 判定逻辑（rotationDue）
import test from "node:test"
import assert from "node:assert/strict"
import { rotationDue } from "../src/marvis/fingerprint.mjs"

const MIN = 60_000
const HOUR = 60 * MIN

test("刚被风控不久：不换设备", () => {
  const now = 1_000_000_000
  assert.equal(rotationDue({ firstBlockedAt: now, rotations: [] }, now + 5 * MIN), false)
})

test("持续被风控超过阈值（默认 120 分钟）：换设备", () => {
  const now = 1_000_000_000
  assert.equal(rotationDue({ firstBlockedAt: now, rotations: [] }, now + 121 * MIN), true)
})

test("刚换过设备（冷却期内 60 分钟）：不再换", () => {
  const now = 1_000_000_000
  const rec = { firstBlockedAt: now - 120 * MIN, rotations: [now - 30 * MIN] }
  assert.equal(rotationDue(rec, now), false)
})

test("冷却期过后：可以再换", () => {
  const now = 1_000_000_000
  const rec = { firstBlockedAt: now - 120 * MIN, rotations: [now - 61 * MIN] }
  assert.equal(rotationDue(rec, now), true)
})

test("24 小时内换满次数（默认 4）：不再换", () => {
  const now = 1_000_000_000
  const rec = { firstBlockedAt: now - 5 * HOUR, rotations: [now - 4 * HOUR, now - 3 * HOUR, now - 2 * HOUR, now - 1 * HOUR] }
  assert.equal(rotationDue(rec, now), false)
})

test("超过 24 小时的旧轮换不计入上限", () => {
  const now = 1_000_000_000
  const rec = { firstBlockedAt: now - 60 * HOUR, rotations: [now - 30 * HOUR, now - 25 * HOUR] }
  assert.equal(rotationDue(rec, now), true)
})

test("没有 firstBlockedAt：不换", () => {
  assert.equal(rotationDue({}, 1_000_000_000), false)
})
