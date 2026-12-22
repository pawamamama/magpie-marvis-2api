# 丢给 AI 的部署说明

> 把这份文件连同 zip 一起给 AI，它就能把插件装好。
> 人类读者请看 [README](./README.md)。

---

## 你要做的事

把 `magpie-marvis-2api-0.3.16.zip` 装进用户已有的 magpie，然后引导用户登录。

**前提**：magpie 已经装好并在运行。如果 `magpie --version` 报错，先停下来告诉用户「需要先装 magpie」，不要自己去装。

---

## 步骤

### 第一步：确认环境

执行并检查输出：

```bash
magpie --version
```

- 能出版本号 → 继续
- 命令不存在 / 报错 → 停下，告诉用户需要先装 magpie

### 第二步：解压并安装

```bash
unzip magpie-marvis-2api-0.3.16.zip -d ~/magpie-marvis-2api-0.3.16
magpie plugin add ~/magpie-marvis-2api-0.3.16
```

判断成功：命令退出码为 0，没有 `exports no opencode plugin function` 这类报错。

**不要用 .tgz 装**，那个格式会报错。

### 第三步：引导用户登录

执行：

```bash
magpie plugin login marvis
```

这一步**必须由用户本人操作**，你不能代替：

- 如果用户在**有图形界面的电脑**上：会弹出浏览器窗口，让用户扫码
- 如果用户是**服务器 / NAS / 容器**：命令会给一个链接，让用户在自己的浏览器打开

服务器场景要告诉用户的原话：

> 浏览器打开这个链接 → 手机号 + 滑块 + 验证码 → 跳转到 127.0.0.1 打不开是正常的 → 把地址栏整条复制粘贴回来

**这一步不能跳过**。没登录的话后面所有验证都会失败。

### 第四步：验证

```bash
magpie accounts
```

期望看到类似：

```
● marvis  账号1   令牌用量 27% (7,325,629 / 10,000,000)
```

判断标准：

- 有 `marvis` 这一行 → 装好了
- 显示额度数字 → 出票正常（额度是问上游拿的，拿得到说明凭证有效）
- 显示 `令牌用量 0%` → 也正常，新号还没用

### 第四步半（必做）：设单账号每分钟请求数 = 20

告诉用户（或自己）在 magpie 面板里设：

```
面板 → 供应商 → marvis → 编辑 → 高级（Concurrency）→ Requests per minute → 20 → 保存
```

也可以停 magpie 改 `~/.config/magpie/providers.json`：marvis 条目加 `"maxRPM": 20` 再起 magpie。

为什么：Marvis 上游对同账号每秒/每分钟请求突增有风控，约 20 次/分钟就会 `403 4100404`
（插件会把它显示成 429）。插件没法自带这个默认值（magpie 插件契约没有 maxRPM 字段），必须手动设。

### 第五步：跑一次真实对话

```bash
curl -s http://127.0.0.1:3425/v1/chat/completions \
  -H "Authorization: Bearer <用户的网关密钥>" \
  -H "Content-Type: application/json" \
  -d '{"model":"marvis/deepseek-v4.1-flash-1017","messages":[{"role":"user","content":"说一个字"}],"max_tokens":5}'
```

- 返回 200 且带 `choices` → 全通了
- 返回 402 或 429 → 先看是不是没设 maxRPM（见上面「第四步半」）；429 也可能是额度用完
- 返回 403 带 `4100404` → 出票异常，看下面的排错

---

## 出票说明（不要自己做多余配置）

**这个版本不需要配出票。** 插件内建了纯 JS 实现，装完直接能用。

不要做这些事：

- 不要去装 python
- 不要起额外的出票服务
- 不要设 `MARVIS_USKEY_URL` 环境变量
- 不要去拷 `qimei.dll` 之类的文件

第一次对话会慢一点（约 600ms，在向上游申请设备指纹），之后就快了。这是正常的，不是卡住。

---

## 排错

**`magpie plugin add` 报错**

检查解压出来的目录里有没有 `index.mjs` 和 `package.json`。没有的话说明解压不完整，重新解压。

**`magpie accounts` 里没有 marvis**

插件没装上，或者 magpie 需要重启：

```bash
magpie plugin list
```

看 marvis 在不在列表里。不在就重新执行 `magpie plugin add`。

**登录后额度显示 `未知` 或读取失败**

出票链路异常。检查：

```bash
# 插件是否加载成功
magpie plugin list

# 有没有相关报错
journalctl -u magpie -n 50 --no-pager | grep -i "marvis\|qimei"
```

**对话返回 403，内容是 `4100404`**

这是上游风控或出票问题。依次确认：

1. 版本是不是 0.2.85 以上（`grep version ~/magpie-marvis-2api-0.3.16/package.json`）
2. 同一台机器有没有跑两份 magpie（会互相踩设备指纹）
3. 等待 5 分钟后重试一次（偶发风控会自己恢复）

**对话返回 404，说模型不存在**

模型名要带前缀。正确写法是 `marvis/deepseek-v4.1-flash-1017`，不是 `deepseek-v4.1-flash-1017`。

---

## 不要做的事

- 不要修改 `src/` 下的任何文件
- 不要改 `package.json` 的版本号
- 不要把 `plugin-auth.json` 里的令牌打印出来或发给别人
- 不要为了"让它更快"去调 `MARVIS_USKEY_URL`

---

## 完成后告诉用户

一句话就够：

> 装好了，模型名是 `marvis/deepseek-v4.1-flash-1017`，一个号每天 1000 万计费额度，额度用完会自动换下一个号。
