# 系统架构与数据模型设计（Architecture & Data Model）

## 1. 架构设计原则

1. **API-First（多端共用内核）**：当前前端采用 **Responsive Web + PWA（方案 A）**，但所有业务逻辑与数据访问收敛在标准 RESTful API（OpenAPI 契约）中，后续新增**微信小程序**时无需重写核心业务与 AI 编排逻辑。
2. **确定性规则与 AI 推理分离**：
   * 日期倒排、DAG 依赖校验、尺寸加减比对、预算汇总等**确定性计算**由代码规则引擎严格执行，杜绝大模型算术幻觉。
   * 现场图片缺陷识别、口语速记转结构化数据、报价单语义审阅、整改话术生成、规范 RAG 检索由 **AI Agent 层**负责，并通过 JSON Schema 强制结构化输出。
3. **工地弱网与移动优先**：移动端上传大图前在客户端进行无损感知压缩/缩放（保留高清原图按需加载），支持操作记录本地草稿暂存。

---

## 2. 总体技术架构

```mermaid
flowchart TD
    subgraph Client["客户端层 (当前方案 A + 未来扩展)"]
        PWA["Web & PWA 前端\nPC全景规划 / 移动工地模式"]
        MP["微信小程序 (后期扩展)"]
    end

    subgraph Gateway["API 网关与鉴权层"]
        API["RESTful API + OpenAPI 契约\nJWT 鉴权 / 家庭 RBAC / 只读分享 Token"]
    end

    subgraph Core["核心业务与 Agent 编排层"]
        DAG["DAG 依赖与动态排期引擎"]
        Rule["尺寸校验与施工冲突规则引擎"]
        Notify["异步提醒调度器 (Cron + Event)"]
        Agent["AI Agent Orchestrator\n视觉监理 | 语音速记 | 报价审核 | RAG问答"]
    end

    subgraph Storage["数据与基础设施层"]
        DB[("PostgreSQL + pgvector\n业务数据 + 规范/图纸向量")]
        OSS[("对象存储 (S3/MinIO/本地卷)\n巡检原图 / 隐蔽工程 / 图纸PDF")]
        Push["外部通知渠道\n飞书 / 企微 / 钉钉 Webhook / 邮件"]
    end

    PWA --> API
    MP -.-> API
    API --> DAG
    API --> Rule
    API --> Agent
    DAG --> Notify
    Notify --> Push
    DAG --> DB
    Rule --> DB
    Agent --> DB
    Agent --> OSS
    API --> OSS
```

---

## 3. 核心数据模型设计

### 3.1 项目、成员与空间尺寸
* **`projects`**：房屋项目基础档案（城市、面积、装修模式、开工日期、配置开关 JSONB：`has_floor_heating`, `has_central_ac`, `has_fresh_air`, `has_smart_home` 等）。
* **`project_members`**：`project_id`, `user_id`, `role` (`owner` | `member`)。
* **`rooms`**：空间台账（名称、类型、实测尺寸 JSONB：长/宽/高/门洞尺寸/电梯限制尺寸/特殊预留点位）。

### 3.2 施工台账与 DAG 依赖引擎
* **`tasks`**：施工节点
  * `id`, `project_id`, `room_id`（可空，全屋项为空）, `stage`（阶段枚举）, `title`, `status`（`pending` | `ready` | `in_progress` | `rectifying` | `accepted` | `skipped`）
  * `planned_start`, `planned_end`, `actual_start`, `actual_end`, `duration_days`
  * `design_notes`, `materials_spec` (JSONB), `construction_notes`, `acceptance_checklist` (JSONB: `[{item, standard, checked}]`)
* **`task_dependencies`**：有向无环图依赖边
  * `predecessor_id`, `successor_id`, `dependency_type`（`finish_to_start` | `accepted_to_start`）, `buffer_days`
* **`share_links`**：外部只读分享令牌
  * `token`, `project_id`, `scope_type` (`rectification_list` | `task_brief`), `scope_ids` (JSONB), `expires_at`, `passcode_hash`

### 3.3 家具家电与防呆联动
* **`appliances_furniture`**：
  * `id`, `project_id`, `room_id`, `category`, `name`, `brand_model`
  * `status`（`shortlisted` | `selected` | `ordered` | `in_transit` | `delivered` | `installed` | `accepted`）
  * `dimensions` (JSONB: `{w, d, h, clearance, power_watt, water_need, entry_min_width}`)
  * `lead_time_days`（生产/物流提前天数）, `order_deadline`（系统动态计算）, `price_budget`, `price_actual`
  * `linked_task_id`（影响的前置施工节点，如“水电定位”）, `install_after_task_id`（安装前置节点，如“木地板铺装”）
  * `dimension_check_result` (JSONB: 自动校验结果与警告)

### 3.4 多模态巡检、整改闭环与隐蔽档案
* **`inspections`**：现场巡检记录
  * `id`, `project_id`, `task_id`, `room_id`, `image_urls` (JSONB), `user_note`
  * `ai_risk_level` (`high` | `medium` | `low`), `ai_findings` (JSONB), `generated_reply_script`
* **`rectification_issues`**：整改闭环工单
  * `id`, `project_id`, `task_id`, `room_id`, `inspection_id`
  * `title`, `severity` (`high` | `medium` | `low`), `description`, `status` (`open` | `fixed_pending_verify` | `closed`)
  * `before_images` (JSONB), `verify_images` (JSONB), `due_date`, `closed_at`
* **`hidden_work_archives`**：隐蔽工程数字记忆库
  * `id`, `project_id`, `room_id`, `stage` (`plumbing_electrical` | `waterproofing`), `wall_orientation`（东/南/西/北/顶/地）
  * `image_url`, `markers_or_notes`, `embedding`（用于自然语言检索定位）

### 3.5 资金台账与报价审核
* **`budget_items`**：`id`, `project_id`, `category`, `item_name`, `budget_amount`, `contract_amount`, `paid_amount`, `is_variation`（是否增项）, `receipt_images`
* **`payment_milestones`**：`id`, `project_id`, `title`, `amount`, `linked_task_id`（绑定的验收节点）, `status` (`unpaid` | `blocked_by_issues` | `ready_to_pay` | `paid`)
* **`quote_audits`**：`id`, `project_id`, `source_file_url`, `audit_summary`, `risk_items` (JSONB)

### 3.6 知识库与提醒
* **`knowledge_chunks`**：`id`, `project_id`（系统内置规范为 NULL，个人文档绑定 project_id）, `category`, `content`, `metadata`, `embedding` (vector)
* **`notifications`**：`id`, `project_id`, `type`, `title`, `body`, `severity`, `target_url`, `is_read`, `sent_channels` (JSONB), `created_at`

---

## 4. 核心 Agent 工作流设计

1. **视觉监理流（Vision Inspection）**：
   * 接收照片 + `(room_id, task_id)` → 从数据库取出该房间配置（如是否有地暖）及 RAG 检索对应工序 Top-K 验收规范 → 组装结构化多模态 Prompt → 输出 JSON（风险等级、问题列表、整改建议、微信沟通话术）→ 用户确认后自动写入 `rectification_issues`。
2. **现场语音速记流（Voice-to-Action）**：
   * 音频转写（ASR / 多模态音频理解） + 附带图片 → 结合当前正在进行的 `tasks` 与 `rooms` 列表做实体识别 → 分类路由为：`整改工单` / `施工日志` / `支出记账` / `家电记录` → 返回预览卡片供用户一键确认入库。
3. **动态排期与预警引擎（DAG Scheduler）**：
   * 任何 `task` 完成或变更预计完工日 → 拓扑遍历后继节点更新 `planned_start/end` → 同步更新关联 `appliances_furniture.order_deadline` → 扫描满足以下条件的条目生成提醒：
     * `order_deadline - today <= 7` 且未下单。
     * 后继 `task.planned_start - today == 1`（推送明日进场交底清单）。
     * `payment_milestones` 对应任务已完工，检查 `rectification_issues` 是否有未关闭的高风险项（有则标为 `blocked_by_issues` 并告警）。
4. **报价/增项审核流（Quote Auditor）**：
   * OCR / 多模态解析报价表 → 结合房屋面积与装修模式检查工程量合理性、重复拆项、材料模糊描述（如“电线未写明品牌/阻燃等级”）、常见漏项 → 输出红黄风险清单。
