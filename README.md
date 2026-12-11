# 智装管家 · 全周期智能装修 Agent（PC + 移动端 PWA）

结合 **Next.js Responsive Web/PWA** 与 **Python FastAPI**（API-First，后续可直接对接微信小程序），覆盖量房设计到竣工入住的全周期半包装修管理。

## 目录结构
* [docs/PRD.md](docs/PRD.md) — 完整产品需求文档
* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 系统架构与数据模型设计
* `backend/` — FastAPI 后端（SQLite 轻量存储、DAG 排期引擎、尺寸防呆、多模型 AI 适配层、Webhook 推送）
* `frontend/` — Next.js 15 + Tailwind CSS 响应式前端（PC 侧边导航 + 移动端底部栏 + PWA）

## 快速启动

### 1. 启动后端（端口 8000）
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 2. 启动前端（端口 3000）
```powershell
cd frontend
npm run dev -- -H 0.0.0.0 -p 3000
```

* PC 访问：`http://localhost:3000`
* 手机同一局域网 Wi-Fi 访问：`http://<你的电脑局域网IP>:3000`（可在手机浏览器添加到主屏幕作为 PWA 使用）
* 后端接口文档（Swagger / OpenAPI）：`http://localhost:8000/docs`

## AI 与手机推送配置
进入系统 **【档案设置】** 页面即可直接配置：
* **多模型 AI 适配层**：支持切换 `Google Gemini API`、`OpenAI 兼容接口`（如通义千问 `qwen-vl-max` / `GPT-4o` / `DeepSeek`），未填 Key 时默认使用内置离线规则演示模式。
* **手机主动消息推送**：填入飞书 / 企业微信 / 钉钉群机器人 Webhook，采购倒计时、进场交底与隐患拦截会自动推送到手机。
