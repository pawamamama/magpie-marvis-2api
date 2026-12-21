# DEV-NOTES —— 0.3.x 新增能力的实现与实测（2026-12-21）

> 面向维护者（人和 AI）。**管 0.3.x 加的几样东西**：`hy4` 槽位、文生图 `marvis-image`、
> 错误分流、上游模型名同步。模板自带的规矩仍然看 [AGENTS.md](./AGENTS.md) / [HOOKS.md](./HOOKS.md) / [UPDATING.md](./UPDATING.md)。
>
> 每条都带「实测日期 / 怎么验」——改之前先照做一遍，别信口头结论。

---

## 1. 关键文件

```
src/context.mjs              TABLE（显示名 / 槽位 / 上下文 / 能力）、别名表、SERVED_BY_SLOT、IMAGE_SLOT
src/hooks/loader.mjs         fetch 钩子：对话分流 + 图像请求拦截（handleImageRequest）
src/hooks/models.mjs         provider.models（capabilities.input/output 布尔）
src/hooks/config.mjs         config 钩子（staticModels；modalities 数组）
src/marvis/image.mjs         文生图：A2A vedas.image 提交 / 轮询 / 下载 + classifyImageFailure
src/marvis/protocol.mjs      对话的 Ual-Access-* 头与 uskey 现签
scripts/sync-served.mjs      探测 22 个槽位 → 更新 SERVED_BY_SLOT（--write）
deploy/systemd/              上游名同步的 timer（Linux）
deploy/windows/              上游名同步的任务计划程序（Windows）
tests/image.test.mjs         文生图纯函数 + 错误分流
```

---

## 2. 模型槽位（22 条）

- `TABLE` 顺序即**数字下标契约**（`MODEL_ALIASES`：`"0"…` → 槽位）—— 只能在**尾部**追加，不能重排。
- `DISPLAY_BY_SLOT`：槽位 → 对外显示名。`LEGACY_DISPLAY_ALIASES`：改过名的旧显示名 → 槽位（升级不 400）。
- `UNAVAILABLE_MODEL_IDS` 目前为空（claude / gpt-5.4 等全部列出，调用回 4130001）。
- **2026-12-21 新增** `hy4`（独立模型，不是 `hy4-flash`）：实测 `hy4` → 200、响应 `model: hy4`，识图通过。
  - 读图验证方法：发一张带文字的 PNG（`image_url` data URI），看 thinking 里有没有读出文字。
- 改显示名要同步三处：`TABLE` / `LEGACY_DISPLAY_ALIASES` / HK `providers.json` 的 `marvis.models` + `pickedFrom`
  （上次改名后 `providers.json` 没同步，`/v1/models` 只剩 1 个模型）。
- **不要去查 models.dev 的上下文**：以实测为准（`hy4` 1M 取自腾讯云 TokenHub 说明）。

---

## 3. 上游返回的 `model` 名会变 —— 不要写死

上游 12-17 → 12-18 把若干槽位的响应 `model` 从日期名改成了槽位名（例：
`deepseek-v4.1-flash-external` 以前回 `deepseek-v4-1-flash-261017`，后来回自己）。
`KNOWN_WIRE_MODELS` 现在是 **`Object.values(SERVED_BY_SLOT)` 派生**，所以只要同步 `SERVED_BY_SLOT` 就行。

```bash
# 手动同步（HK 上，或任意有账号的环境）
node scripts/sync-served.mjs            # 只看差异
node scripts/sync-served.mjs --write    # 写回 src/context.mjs
```

自动同步：HK 上 systemd `marvis-sync-served.timer`（00/06/12/18:30）跑 `scripts/sync-served-cron.sh`
→ `--write` → 有改动就 `systemctl restart magpie`。Windows 用 `deploy/windows/`。
（magpie 的 served check 拿「请求的显示名」对比「响应的 model」；不同就亮 moved。）

---

## 4. 文生图 `marvis-image`

### 4.1 协议（A2A `vedas.image`）

```
端点  POST {BASE}/marvis-vedas-image/rpc        （BASE = marvis 网关基地址）
头    A2A-Version: 1.0
      Ual-Access-Openid / -Access-Token / -Login-Type / -Guid   （同对话）
      Marvis-AgentTag: file-agent
      Marvis-Scene: tool:dispatch_task
      Marvis-Protocol-Version: 1000
      Marvis-Conversation-ID: conv_<hex>       （提交与轮询共用同一个）
      Ual-Access-Requestid: resp_<hex>
      ⚠ 不加 Ual-Access-MarvisExt 也能通（2026-12-21 实测）；上游收紧再加
提交  JSON-RPC 2.0, method "SendStreamingMessage"，
      params.message = {messageId, contextId, role: ROLE_USER, parts:[{text: 提示词}]}
      params.metadata = {capabilityId: "vedas.image"}
      Accept: text/event-stream → 流里取 result.task.id（拿到就断开）
轮询  JSON-RPC 2.0, method "GetTask", params {id: taskId}
      首查 2 秒、之后每 4 秒；result.status.state = TASK_STATE_WORKING / COMPLETED / FAILED
      COMPLETED 时 result.artifacts[].parts[].url 是相对路径（/artifacts/…?version=N）
下载  GET {BASE}{url}  带同一套头，Accept: */* → 按文件头判 PNG/JPEG
返回  OpenAI images 形状 { created, data:[{ b64_json }] }
```

### 4.2 尺寸

- **上游只认提示词文字里的「尺寸 WxH」**；塞 metadata / configuration 没用（会自己挑 1536x1024、1024x1536）。
- `buildImagePrompt()` 把用户提示词原样放前面，另起一行：
  `输出要求：尺寸 1024x1024，只生成 1 张，格式 PNG。`
- 实测（2026-12-21）：`512x512` 57s、`1024x1024` 57~78s、`1280x720` 66s、`1024x1536` 94s、`2048x2048` 91s
  —— 都按请求尺寸出图，不限于某两种。
- `size` 不写/`auto` → 不写尺寸提示，让上游自己定。`parseImageSize` 只认 `\d{2,4}x\d{2,4}`（× 与 * 也接受）。
- `n` 最多 4（逐个排队生成，时间翻倍）；`images/edits` 返回 400；对话里选 `marvis-image` 返回本地 404。

### 4.3 超时链（别只看一头）

```
magpie   settings.imageTimeout（分钟）默认 5，可设 1~60 → drawTimeout() → ctx 超时 abort
插件     POLL_DEADLINE_MS = 900_000（15 分钟）
         → 比 magpie 默认长：用户把 magpie 超时调大时插件不会先掐；
            magpie 到点 abort 会通过 init.signal 传进来（AbortError）
```

### 4.4 进「图像生成」选择器的判据（magpie 源码 `gateway/draw.go` DrawersOf 插件分支）

```
(DrawsID(id) && ImagesAPI(id))  ||  imagesOnly(m.OutputModalities)
```

- `DrawsID` 词表含 `image`；`ImagesAPI` 词表**只有 `imagine` 没有 `image`** → 靠名字得叫 `marvis-imagine`（0.3.7 曾这么改）
- 0.3.9 起走第二条：`capabilities.output = { text: false, image: true }` → `imagesOnly` 为真 → **名字不用带关键词**，
  所以最终名是 `marvis-image`（`marvis-imagine` 留在 LEGACY 别名里）
- 别的模型照旧 `output: { text: true }`（或加 image 时 text 也为 true）
- 验证：magpie `/api/settings` 的 `imageGenModels` 里出现 `marvis/marvis-image`

### 4.5 错误分流（`classifyImageFailure`；必须和对话路径口径一致）

| 上游 | 归类 | 为什么 |
|---|---|---|
| 402 / `3000001` / 「token 不足」 | **429** quota_exhausted | 402 会被宿主当「该付费了」甩给用户，不换号 |
| 401 / `4100403` | **401** + `X-Magpie-Sign-In: expired` | 只标这个账号登录失效；给 5xx 会把整个 provider 冷却（连坐其他号） |
| 403 + `4100404` 风控 | **429** | 4xx 才算「这个账号这次不行」→ 宿主换下一个 |
| 403 + `4100406` 非法请求 | 403 content_filtered 透传 | 内容过滤，换号没用 |
| 其它 4xx | 原样透传 | |
| 5xx | 502 | 宿主重试 / 换 provider |

轮询阶段遇 401/402/403/429 立刻按上面分流（别等 900 秒超时）；任务 FAILED 的说明里带额度/风控字样同样归到 429。

---

## 5. 多账号与「换号」

- 换号是 **magpie** 干的（`gateway/draw.go` `drawOnAccounts`）：按账号顺序逐个试，
  **401/402/403/429 → 换下一个**；`restDrawer` 把失败账号的**这个模型**休息到 reset（只 rest 模型，不 rest 账号）。
- 候选来自 `AccountsFor(model)`：没设 per-account models 限制（`AccountModels`）且没被 usage cap 扣住的账号都在。
- Routing 页「QQ101 是 marvis/marvis-imagine 唯一启用的账号」**是文案假象**：生图路由的 `order`
  由 `media_route.go` 的 `sideRoute.tryAt` 按**实际尝试**追加，第一个账号成功就只记 1 条。
- 实测（2026-12-21）：3 个 marvis 账号都没 `AccountModels`、都有额度 → 都是候选。

---

## 6. 部署到 HK

```bash
# 代码（改过的文件 scp 过去）
scp src/context.mjs            root@<HK-host>:/opt/magpie-marvis-2api/src/
scp src/hooks/loader.mjs       root@<HK-host>:/opt/magpie-marvis-2api/src/hooks/
scp src/marvis/image.mjs       root@<HK-host>:/opt/magpie-marvis-2api/src/marvis/
scp README.md CHANGELOG.md package.json root@<HK-host>:/opt/magpie-marvis-2api/

# providers.json 的 marvis.models / pickedFrom 要同步（新模型名、新加模型）
#   📌 改显示名或加模型时：先备份，再改两个数组，再重启
systemctl restart magpie && sleep 15 && systemctl is-active magpie
curl -s http://127.0.0.1:3425/v1/models | python3 -c 'import sys,json;print(len(json.load(sys.stdin)["data"]))'
```

面板：`https://<magpie-panel>/?k=<MAGPIE_WEB_KEY>`（key 在 unit 里，不在文档）。
`/api/settings` 里的 `imageGenModels` 可看图像生成目录是否收录 `marvis/marvis-image`。

---

## 7. 发版（和 UPDATING 一致；这里记沙盒的坑）

```
分支 → 改 → node --test + node scripts/check.mjs → CHANGELOG + bump version
→ 推分支 → 建 PR → rules CI 绿 → squash merge → 打 tag vX.Y.Z → Release 自动生成
```

- **沙盒直连 GitHub 经常 SSL 失败**：改走 HK ——
  `git format-patch -1 --stdout` → scp 到 HK → HK 上 `git clone` + `git am` → 用 credential file 推分支
  → 用 GitHub API 建 PR / 等 checks / merge / 建 tag（token 从 Minis 的 `GITHUB_TOKEN` 传临时文件，用完删）。
- 发版后把沙盒本地 main 同步到 merge 的提交（或 `git merge --ff-only <分支>`）。
- 这个仓库其实没开分支保护（`/branches/main/protection` 404）；PR 是文档要求，不是技术拦截。

---

## 8. Minis 侧接入（把生图模型给 Minis 用）

```
1. <client-config> set providers.<Magpie HK id>.refreshModels true      # 刷新模型列表（added/removed）
2. <client-config> set 'models.<entry_id>/marvis/marvis-image.modalitiesOverride' '["text_input","image_output"]'
3. <client-config> set defaults.agentLoopEntries '["<entry_id>/marvis/marvis-image"]'
4. <client-cli> list  → 出现 model 与 modalities
5. <client-cli> run --model "Magpie HK/marvis/marvis-image" --input req.json --output <out>/x.png
```

`req.json`: `{"messages":[{"role":"user","content":"..."}],"generation_config":{"size":"1024x1024","n":1}}`
── Minis 的 provider `imageEndpointMode` 字段在当前版本不存在；纯 image_output 模型会自动走 `/v1/images/generations`。

---

## 9. 没做 / 别做

- **不要**把 4100404 判成 401/5xx（会把整个 provider 冷却）。
- **不要**在 `fetch` 里读对话的流（文生图是另一条路径：只读自己的 SSE，不碰 `/chat/completions` 的 Response）。
- 没移植：社区 proxy 的「风控自愈换 qimei」（会动真机设备绑定）、Anthropic/Responses 协议（magpie 网关自己做）、
  流式连接不复用（对方代理层 bug）。
- 社区项目来源（只借协议事实，代码自有实现）：见 [NOTICE.md](./NOTICE.md)。
