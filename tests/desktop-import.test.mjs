// tests/desktop-import.test.mjs —— 「从本机 Marvis 导入」的形状锁
//
// 场景：客户端 1.60.38（2026-12-22）起
//   · 进程树变了：多了 MarvisHost.exe / sandbox_launcher.exe
//   · 内存里的 cookie 串里，openid= 与 accesstoken= 之间夹着 nickname / head_img_url 等字段
//
// 写死的事实（改了就会被拦住）：
//   ① tasklist CSV 必须逐行解析：跨行全局匹配会把 "Console","1" 的 1 当成 PID
//   ② openid 与 accesstoken 之间允许夹若干其它 cookie
//   ③ accesstoken 与 refreshtoken 之间同样允许夹其它 cookie（且分号后可有空格）
//   ④ 没有 refreshtoken 的串也要认（accessToken 仍可导入）
//   ⑤ logintype 单独找：WX → 2，其余/缺失 → 1
//   ⑥ memGuid 正则必须是单词边界 \b（上游曾是字面 0x08 退格字符，永远匹配不到）
//
// 全部离线：不碰进程、不读内存。跑法：node --test tests/desktop-import.test.mjs

import test from "node:test"
import assert from "node:assert/strict"

import { parseTasklistPids, parseLoginState } from "../src/marvis/desktop.mjs"

const OPENID = "A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6"
const ACCESS = "B".repeat(30)
const REFRESH = "C".repeat(32)
const GUID = "0123456789abcdef0123456789abcdef"

test("parseTasklistPids：逐行解析，不会把会话号 1 当成 PID", () => {
  const csv = [
    '"Marvis.exe","28212","Console","1","177,096 K"',
    '"Marvis.exe","28716","Console","1","66,512 K"',
    '"MarvisAgent.exe","21636","Console","1","46,912 K"',
    '"MarvisHost.exe","18956","Console","1","74,944 K"',
    '"sandbox_launcher.exe","6508","Console","1","23,884 K"',
  ].join("\r\n")
  const pids = parseTasklistPids(csv)
  assert.deepEqual(pids, [28212, 28716, 21636, 18956, 6508])
  assert.ok(!pids.includes(1), "不能出现假 PID 1")
})

test("parseTasklistPids：没有匹配时（INFO 行）返回空数组", () => {
  assert.deepEqual(parseTasklistPids('信息: 没有运行的任务匹配指定标准。'), [])
  assert.deepEqual(parseTasklistPids(""), [])
  assert.deepEqual(parseTasklistPids(undefined), [])
})

test("parseTasklistPids：排除 Idle/System（0/4）与不可能的用户 PID 1", () => {
  const csv = ['"System Idle Process","0","Services","0","8 K"', '"System","4","Services","0","1 K"', '"X.exe","1","Console","1","1 K"', '"Real.exe","1234","Console","1","1 K"'].join("\n")
  assert.deepEqual(parseTasklistPids(csv), [1234])
})

test("parseLoginState：字段间夹着其它 cookie 也能解析（1.60.38 内存形态）", () => {
  const text =
    `openid=${OPENID}; nickname=someone; head_img_url=http://thirdqq.qlogo.cn/x; ` +
    `logintype=QC; accesstoken=${ACCESS}; refreshtoken=${REFRESH}; ` +
    `access_token_expire_time=1800499187; guid=${GUID}`
  const acct = parseLoginState(text)
  assert.ok(acct, "应当解析成功")
  assert.equal(acct.openid, OPENID)
  assert.equal(acct.accessToken, ACCESS)
  assert.equal(acct.refreshToken, REFRESH)
  assert.equal(acct.loginType, "1")
  assert.equal(acct.guid, GUID)
  assert.equal(acct.expiresAt, 1800499187000)
})

test("parseLoginState：老形态（字段紧邻）继续可用", () => {
  const text = `openid=${OPENID}; accesstoken=${ACCESS}; refreshtoken=${REFRESH}; logintype=QC`
  const acct = parseLoginState(text)
  assert.ok(acct)
  assert.equal(acct.openid, OPENID)
  assert.equal(acct.accessToken, ACCESS)
  assert.equal(acct.refreshToken, REFRESH)
})

test("parseLoginState：没有 refreshtoken 也认（accessToken 可导入）", () => {
  const text = `openid=${OPENID}; nickname=x; accesstoken=${ACCESS}; logintype=QC`
  const acct = parseLoginState(text)
  assert.ok(acct)
  assert.equal(acct.accessToken, ACCESS)
  assert.equal(acct.refreshToken, undefined)
})

test("parseLoginState：logintype=WX → loginType 2；缺失按 QQ → 1", () => {
  const wx = `openid=${OPENID}; accesstoken=${ACCESS}; refreshtoken=${REFRESH}; logintype=WX`
  assert.equal(parseLoginState(wx).loginType, "2")
  const none = `openid=${OPENID}; accesstoken=${ACCESS}; refreshtoken=${REFRESH}`
  assert.equal(parseLoginState(none).loginType, "1")
})

test("parseLoginState：结构化 JSON 形态继续可用", () => {
  const text = `{"openid":"${OPENID}","accessToken":"${ACCESS}","refreshToken":"${REFRESH}"}`
  const acct = parseLoginState(text)
  assert.ok(acct)
  assert.equal(acct.openid, OPENID)
  assert.equal(acct.accessToken, ACCESS)
  assert.equal(acct.refreshToken, REFRESH)
})

test("parseLoginState：垃圾文本返回 null", () => {
  assert.equal(parseLoginState(""), null)
  assert.equal(parseLoginState("hello world"), null)
  assert.equal(parseLoginState(undefined), null)
})
