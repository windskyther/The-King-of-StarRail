# KSR 联机信令 & 自动中继服务（Cloudflare Workers Free Tier）

这是一个轻量级的 **6 位房间号** 跨设备联机后端，基于 Cloudflare Workers + SQLite Durable Objects（WebSocket Hibernation API）：

- **实时 Trickle ICE 信令**：房主与加入方输入 6 位房间号即可 1～2 秒完成 WebRTC P2P 握手，无需再手动复制粘贴超长 `KSR1:` 配对码。
- **自动 WebSocket 中继兜底**：若双方因对称型 NAT / 校园网 / 手机流量无法直连 P2P，会在 4.5～6 秒内自动无感切换到 Worker WebSocket 中继通道。
- **可选 Cloudflare Realtime TURN**：配置后可优先使用 TURN 中继进行低延迟 UDP/TLS 穿透（免费额度约 1 TB/月）。

## 部署步骤（约 2 分钟）

1. 注册并登录免费的 [Cloudflare 账号](https://dash.cloudflare.com/)（Workers 免费版无需绑卡，永久有效）。
2. 在本目录执行：

```bash
cd workers/signaling
npm install
npx wrangler login
npx wrangler deploy
```

3. 部署完成后终端会打印一个地址，例如：
   `https://ksr-signaling.<你的子域>.workers.dev`
4. 使用方式：
   - **个人直接用**：打开游戏 → 按 `O` 打开联机弹窗 → 展开「联机服务器设置」→ 填入上述地址并点击「保存」。
   - **全站默认开启（推荐）**：在 GitHub 仓库 `Settings → Secrets and variables → Actions → Variables` 中新增变量：
     - Name: `VITE_ONLINE_SERVER_URL`
     - Value: `https://ksr-signaling.<你的子域>.workers.dev`
     之后每次 GitHub Pages 自动部署都会内置该地址，朋友打开网页直接输 6 位房间号即可联机。

## 可选：启用 Cloudflare Realtime TURN（更低延迟穿透）

在 Cloudflare 控制台创建一个 Realtime TURN App 获取 `TOKEN_ID` 和 `API_TOKEN`，然后执行：

```bash
npx wrangler secret put CF_TURN_TOKEN_ID
npx wrangler secret put CF_TURN_API_TOKEN
```

配置后，访问 `<你的Worker地址>/health` 会返回 `"turnConfigured": true`。
