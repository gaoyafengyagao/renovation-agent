# 服务器部署方案（智装管家 Renovation Agent）

## 1. 需要准备与确认的服务器信息

| 信息项 | 最低要求 / 推荐配置 | 说明 |
| :--- | :--- | :--- |
| **操作系统** | Ubuntu 22.04 / 24.04 LTS 或 Debian 12 | 任意主流 Linux 发行版均可 |
| **配置规格** | 2核 CPU / 2G 内存 / 20G+ 磁盘 | 2G 内存建议配置 2G Swap，防止 `next build` OOM |
| **公网 IP** | 1 个固定公网 IPv4 | 用于手机 4G/5G 远程访问与 SSH 上传部署 |
| **安全组/防火墙端口** | 开放 `22` (SSH)、`80`、`443`（调试可用 `3000`） | **后端 `8000` 端口无需对外开放**（由前端 Next.js 内部代理） |
| **域名（强烈推荐）** | 1 个域名 + A 记录解析到服务器 IP | 手机浏览器的 **PWA 桌面安装** 与 **语音速记麦克风** 通常要求 HTTPS（有域名可用 Caddy 自动申请免费证书）；若暂不绑域名也可先用 `http://<公网IP>:3000` |
| **国内服务器备注** | 若是中国内地服务器用域名访问 `80/443` | 域名需完成 ICP 备案；若暂未备案，可先走 `http://<IP>:3000` 或 Cloudflare Tunnel |

---

## 2. 方案 A：Docker Compose 一键部署（最省心，推荐）

已内置 [docker-compose.yml](../docker-compose.yml)、[backend/Dockerfile](../backend/Dockerfile) 与 [frontend/Dockerfile](../frontend/Dockerfile)。

### 步骤 1：在服务器安装 Docker（若尚未安装）
```bash
curl -fsSL https://get.docker.com | sh
systemctl enable --now docker
```

### 步骤 2：上传代码并配置环境变量
把项目目录上传到服务器（如 `/opt/renovation-agent`），**若本地已有试用数据，连同 `backend/data/` 一起上传即可无缝保留数据**。

在 `/opt/renovation-agent/.env` 创建配置（供 `docker compose` 读取）：
```ini
# 建议开启家庭口令（也可部署后在网页【档案设置】中设置）
APP_ACCESS_PASSCODE=你的家庭口令
AUTH_SECRET=随机填一串32位以上英文数字

# 每日定时推送时间（容器已设置 TZ=Asia/Shanghai）
DAILY_ALERT_HOUR=9
DAILY_ALERT_MINUTE=0
```

### 步骤 3：构建并后台启动
```bash
cd /opt/renovation-agent
docker compose up -d --build
```
查看状态与日志：
```bash
docker compose ps
docker compose logs -f backend
```
此时直接打开 `http://<服务器公网IP>:3000` 即可使用（确认安全组已放行 `3000` 或下方配置 Caddy 后仅放行 `80/443`）。

### 步骤 4：配置 HTTPS（有域名时推荐，解锁 PWA 与手机语音）
```bash
# Ubuntu 安装 Caddy
apt update && apt install -y caddy
cp /opt/renovation-agent/Caddyfile.example /etc/caddy/Caddyfile
# 修改 /etc/caddy/Caddyfile 中的 your-domain.com 为你的域名
systemctl reload caddy
```
> 配好 Caddy 后，可将 `docker-compose.yml` 中的端口改为 `"127.0.0.1:3000:3000"` 并执行 `docker compose up -d`，仅通过 `https://你的域名` 对外暴露。

---

## 3. 方案 B：不使用 Docker（Ubuntu 直接部署 + systemd 托管）

如果服务器不想装 Docker，可直接用系统 Python 3.11+ 和 Node.js 20+：

1. **后端常驻（systemd）**：
   ```bash
   cd /opt/renovation-agent/backend
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   ```
   新建 `/etc/systemd/system/renovation-backend.service`（注意保持单进程，勿加 `--workers > 1`）：
   ```ini
   [Unit]
   Description=Renovation Agent Backend
   After=network.target

   [Service]
   WorkingDirectory=/opt/renovation-agent/backend
   Environment=TZ=Asia/Shanghai
   ExecStart=/opt/renovation-agent/backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
   Restart=always

   [Install]
   WantedBy=multi-user.target
   ```
2. **前端生产模式（systemd）**：
   ```bash
   cd /opt/renovation-agent/frontend
   npm ci && npm run build
   ```
   新建 `/etc/systemd/system/renovation-frontend.service`：
   ```ini
   [Unit]
   Description=Renovation Agent Frontend
   After=renovation-backend.service

   [Service]
   WorkingDirectory=/opt/renovation-agent/frontend
   ExecStart=/usr/bin/npm run start -- -H 0.0.0.0 -p 3000
   Restart=always

   [Install]
   WantedBy=multi-user.target
   ```
   启动服务：
   ```bash
   systemctl daemon-reload
   systemctl enable --now renovation-backend renovation-frontend
   ```

---

## 4. 部署后的访问与日常使用

* **PC 端访问**：`https://你的域名`（或 `http://<公网IP>:3000`）。
* **手机工地端（PWA）**：手机 Safari / Chrome 打开后点击 **「添加到主屏幕」**，即可作为桌面应用直接拍照巡检。
* **工长只读链接**：在「现场巡检 → 整改闭环」生成链接后直接发微信给工长，对方**无需输入家庭口令**即可看图整改。
* **必须完成的三项初始设置**：进入【档案设置】→ ① 确认开启「家庭口令保护」；② 填入 `Gemini` 或 `OpenAI 兼容（如通义千问 VL）` API Key；③ 填入飞书/企业微信/钉钉机器人 Webhook 并点「立即发今日日报」测试。

---

## 5. 数据备份（每日 10 秒自动备份）

所有装修台账、图纸、现场照片和口令配置均保存在 `/opt/renovation-agent/backend/data/` 中。建议加一条 `crontab -e` 每日凌晨自动打包备份：
```cron
0 3 * * * tar -czf /opt/backups/reno-$(date +\%F).tar.gz -C /opt/renovation-agent/backend data && find /opt/backups -name "reno-*.tar.gz" -mtime +14 -delete
```
