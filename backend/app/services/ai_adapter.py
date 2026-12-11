import base64
import json
import logging
import mimetypes
import re
from pathlib import Path
import httpx

from ..config import settings

logger = logging.getLogger(__name__)


def _resolve_ai_config(project_ai_config: dict | None) -> dict:
    cfg = project_ai_config or {}
    provider = (cfg.get("provider") or settings.ai_provider or "demo").strip()
    return {
        "provider": provider,
        "gemini_api_key": (cfg.get("gemini_api_key") or settings.gemini_api_key or "").strip(),
        "gemini_model": (cfg.get("gemini_model") or settings.gemini_model or "gemini-2.5-flash").strip(),
        "openai_base_url": (cfg.get("openai_base_url") or settings.openai_base_url or "https://api.openai.com/v1").rstrip("/"),
        "openai_api_key": (cfg.get("openai_api_key") or settings.openai_api_key or "").strip(),
        "openai_model": (cfg.get("openai_model") or settings.openai_model or "gpt-4o-mini").strip(),
    }


def _encode_image(path: Path) -> tuple[str, str] | None:
    if not path.exists() or not path.is_file():
        return None
    mime, _ = mimetypes.guess_type(str(path))
    mime = mime or "image/jpeg"
    raw = path.read_bytes()
    return mime, base64.b64encode(raw).decode("ascii")


def _extract_json(text: str) -> dict | None:
    text = (text or "").strip()
    if not text:
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1))
        except json.JSONDecodeError:
            pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            return json.loads(text[start : end + 1])
        except json.JSONDecodeError:
            return None
    return None


def _call_multimodal_json(cfg: dict, system_prompt: str, user_prompt: str, image_paths: list[Path] | None = None) -> tuple[dict | None, str, str]:
    provider = cfg.get("provider", "demo")
    image_paths = image_paths or []
    fallback_reason = ""

    if provider == "gemini" and cfg.get("gemini_api_key"):
        parts: list[dict] = [{"text": f"{system_prompt}\n\n{user_prompt}"}]
        for p in image_paths[:4]:
            encoded = _encode_image(p)
            if encoded:
                mime, b64 = encoded
                parts.append({"inlineData": {"mimeType": mime, "data": b64}})
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{cfg['gemini_model']}:generateContent?key={cfg['gemini_api_key']}"
        )
        try:
            resp = httpx.post(
                url,
                json={
                    "contents": [{"parts": parts}],
                    "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2},
                },
                timeout=45.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data["candidates"][0]["content"]["parts"][0]["text"]
            parsed = _extract_json(text)
            if parsed is not None:
                return parsed, f"gemini:{cfg['gemini_model']}", ""
            fallback_reason = "Gemini 返回内容未能解析为合法 JSON"
            logger.warning("Gemini returned non-JSON output for model=%s", cfg["gemini_model"])
        except Exception as exc:
            fallback_reason = f"Gemini 调用失败：{type(exc).__name__}"
            logger.warning("Gemini API call failed: %s", exc)
    elif provider == "gemini":
        fallback_reason = "未配置 Gemini API Key"

    if provider == "openai_compatible" and cfg.get("openai_api_key"):
        user_content: list[dict] = [{"type": "text", "text": user_prompt}]
        for p in image_paths[:4]:
            encoded = _encode_image(p)
            if encoded:
                mime, b64 = encoded
                user_content.append({
                    "type": "image_url",
                    "image_url": {"url": f"data:{mime};base64,{b64}"},
                })
        url = f"{cfg['openai_base_url']}/chat/completions"
        try:
            resp = httpx.post(
                url,
                headers={"Authorization": f"Bearer {cfg['openai_api_key']}"},
                json={
                    "model": cfg["openai_model"],
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_content},
                    ],
                    "temperature": 0.2,
                },
                timeout=45.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data["choices"][0]["message"]["content"]
            parsed = _extract_json(text)
            if parsed is not None:
                return parsed, f"openai_compatible:{cfg['openai_model']}", ""
            fallback_reason = "OpenAI 兼容接口返回内容未能解析为合法 JSON"
            logger.warning("OpenAI-compatible API returned non-JSON output for model=%s", cfg["openai_model"])
        except Exception as exc:
            fallback_reason = f"OpenAI 兼容接口调用失败：{type(exc).__name__}"
            logger.warning("OpenAI-compatible API call failed: %s", exc)
    elif provider == "openai_compatible":
        fallback_reason = "未配置 OpenAI 兼容 API Key"

    return None, "demo_fallback", fallback_reason


def analyze_inspection_images(
    project_ai_config: dict | None,
    room_name: str,
    task_title: str,
    task_stage: str,
    user_note: str,
    knowledge_snippets: list[str],
    image_paths: list[Path],
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    kb_text = "\n\n".join(knowledge_snippets) if knowledge_snippets else "按通用国标家装验收标准执行。"
    system_prompt = (
        "你是一位资深中国家装第三方监理工程师。请根据上传的现场施工/验收照片、所在房间、当前工序以及验收规范，"
        "严格输出如下 JSON 格式：\n"
        '{"risk_level": "high|medium|low", "summary": "一句话总结", '
        '"findings": [{"title": "问题标题", "severity": "high|medium|low", "location_hint": "画面/现场位置", '
        '"standard_ref": "违反或对应的施工规范", "suggestion": "具体整改方案"}], '
        '"reply_script": "可直接微信发给工长的礼貌专业整改话术"}'
    )
    user_prompt = (
        f"房间：{room_name or '全屋通用'}\n"
        f"当前工序：{task_stage} - {task_title}\n"
        f"业主现场备注：{user_note or '无'}\n"
        f"参考施工规范：\n{kb_text}\n"
        "请仔细检查照片中的潜在隐患与验收问题。若照片为验收测试（如打压表、闭水、空鼓），请指出关键读数或应复核点。"
    )
    parsed, provider_used, fallback_reason = _call_multimodal_json(cfg, system_prompt, user_prompt, image_paths)
    if parsed:
        return {
            "risk_level": parsed.get("risk_level", "medium"),
            "summary": parsed.get("summary", "已完成 AI 现场巡检分析"),
            "findings": parsed.get("findings", []),
            "reply_script": parsed.get("reply_script", ""),
            "provider_used": provider_used,
            "fallback_reason": "",
        }

    # Deterministic smart fallback for offline/demo mode
    note = (user_note or "").lower()
    stage = task_stage or ""
    findings = []
    risk_level = "medium"

    if "水电" in stage or "横槽" in note or "强弱电" in note or "打压" in note:
        findings = [
            {
                "title": "核查强弱电交叉屏蔽与线管间距",
                "severity": "high",
                "location_hint": "开槽布管交叉及平行走线区域",
                "standard_ref": "强弱电平行间距≥20cm，交叉处必须包覆≥30cm锡箔纸屏蔽",
                "suggestion": "请让水电工对未包锡箔纸的交叉位补包屏蔽，并确认同一线管穿线不超过管径40%。",
            },
            {
                "title": "确认非承重墙横槽长度与打压保压数据",
                "severity": "medium",
                "location_hint": "墙面横向开槽及分水器接口",
                "standard_ref": "非承重墙横槽≤50cm；PPR水管 0.8MPa 保压30分钟掉压≤0.05MPa",
                "suggestion": "封槽前拍摄压力表读数照片及全屋管线走向留底图。",
            },
        ]
        risk_level = "high" if any(k in note for k in ["横槽", "掉压", "混穿", "破损"]) else "medium"
    elif "防水" in stage or "闭水" in note or "渗水" in note:
        findings = [
            {
                "title": "核查淋浴区涂刷高度与管根加强处理",
                "severity": "high",
                "location_hint": "淋浴墙面、门槛石及下水管根部",
                "standard_ref": "淋浴区墙面防水≥180cm，管根阴阳角做圆弧倒角并用堵漏王加强",
                "suggestion": "确保墙面无沙眼漏刷后，蓄水≥2cm进行48小时闭水试验并下楼检查。",
            }
        ]
        risk_level = "high" if "漏" in note or "渗" in note else "medium"
    elif "瓦工" in stage or "空鼓" in note or "瓷砖" in note:
        findings = [
            {
                "title": "检查边角空鼓与地漏排水坡度",
                "severity": "high" if "空鼓" in note else "medium",
                "location_hint": "墙砖边角、地砖中心及地漏周边",
                "standard_ref": "地砖0空鼓，墙砖整体空鼓≤5%且中心不可空鼓；地面向地漏坡度1%-2%",
                "suggestion": "中心空鼓或大面积空鼓砖必须撬掉重贴；边角轻微空鼓可评估灌浆处理。",
            }
        ]
        risk_level = "high" if "空鼓" in note else "low"
    else:
        findings = [
            {
                "title": f"复核【{task_title or stage or '当前工序'}】现场工艺与成品保护",
                "severity": "medium",
                "location_hint": "当前上传施工画面区域",
                "standard_ref": "按当前阶段验收清单逐项核对垂直度、平整度及接缝收口",
                "suggestion": "当前处于离线演示分析模式（可在设置页填入 Gemini 或 OpenAI 兼容 API Key 开启真实视觉识别）。建议对照下方验收清单现场复核。",
            }
        ]

    issue_titles = "；".join(f["title"] for f in findings)
    script = (
        f"师傅您好，刚看了【{room_name or '现场'}】{task_title}的照片，有几个细节麻烦帮确认整改一下：{issue_titles}。"
        "按咱们交底的标准弄好后，烦请拍个复检照片发我，辛苦啦！"
    )
    reason_prefix = f"（{fallback_reason}，已自动降级为离线规则分析）" if fallback_reason else "（离线智能规则分析）"
    return {
        "risk_level": risk_level,
        "summary": f"{reason_prefix}针对【{room_name or '现场'}·{task_title}】生成 {len(findings)} 条核查建议；配置视觉大模型 API Key 后可自动识别画面像素级缺陷。",
        "findings": findings,
        "reply_script": script,
        "provider_used": provider_used,
        "fallback_reason": fallback_reason,
    }


def parse_quick_note(
    project_ai_config: dict | None,
    text: str,
    rooms: list[dict],
    tasks: list[dict],
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    room_list = ", ".join(f"{r['id']}:{r['name']}" for r in rooms)
    task_list = ", ".join(f"{t['id']}:{t['stage']}-{t['title']}" for t in tasks[:12])
    system_prompt = (
        "你是装修速记助手。请将用户的口语/现场笔记解析为结构化 JSON：\n"
        '{"action_type": "rectification|expense|task_note", "room_id": 数字或null, "task_id": 数字或null, '
        '"title": "简短标题", "severity": "high|medium|low", "amount": 数字, "category": "主材|半包施工|全屋定制|大家电|软装家具", '
        '"description": "整理后的清晰描述"}'
    )
    user_prompt = f"可用房间：[{room_list}]\n主要工序：[{task_list}]\n用户记录：{text}"
    parsed, provider_used, fallback_reason = _call_multimodal_json(cfg, system_prompt, user_prompt)
    if parsed:
        parsed["provider_used"] = provider_used
        parsed["fallback_reason"] = ""
        return parsed

    # Rule fallback
    matched_room = next((r["id"] for r in rooms if r["name"] in text), None)
    matched_task = next((t["id"] for t in tasks if t["stage"][:2] in text or t["title"][:4] in text), None)
    amount_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:元|块|w|万)", text.lower())
    amount = 0.0
    action_type = "task_note"
    if amount_match and any(k in text for k in ["花", "付", "买", "定金", "尾款", "元", "块"]):
        action_type = "expense"
        val = float(amount_match.group(1))
        amount = val * 10000 if "万" in amount_match.group(0) or "w" in amount_match.group(0) else val
    elif any(k in text for k in ["空鼓", "问题", "整改", "重贴", "漏", "裂", "歪", "短", "修"]):
        action_type = "rectification"

    severity = "high" if any(k in text for k in ["漏", "严重", "空鼓", "裂", "承重"]) else "medium"
    return {
        "action_type": action_type,
        "room_id": matched_room,
        "task_id": matched_task,
        "title": text[:28] + ("..." if len(text) > 28 else ""),
        "severity": severity,
        "amount": amount,
        "category": "主材",
        "description": text,
        "provider_used": "demo_fallback",
        "fallback_reason": fallback_reason,
    }


def audit_quote(
    project_ai_config: dict | None,
    area_sqm: float,
    renovation_mode: str,
    raw_text: str,
    image_paths: list[Path],
) -> dict:
    cfg = _resolve_ai_config(project_ai_config)
    system_prompt = (
        "你是精通中国家装报价套路的造价审计专家。请审阅报价单/增项单内容，识别漏项、重复拆项、模糊材料规格、工程量虚高与按米计费陷阱。"
        "严格输出 JSON：\n"
        '{"audit_summary": "总体评价与重点提醒", '
        '"risk_items": [{"title": "风险点", "severity": "high|medium|low", "reason": "问题说明", "negotiation_tip": "谈判话术/修改建议"}]}'
    )
    user_prompt = f"房屋面积：{area_sqm}㎡，模式：{renovation_mode}\n报价单/增项内容：\n{raw_text or '见附件图片'}"
    parsed, provider_used, fallback_reason = _call_multimodal_json(cfg, system_prompt, user_prompt, image_paths)
    if parsed:
        return {
            "audit_summary": parsed.get("audit_summary", "报价审核完成"),
            "risk_items": parsed.get("risk_items", []),
            "provider_used": provider_used,
            "fallback_reason": "",
        }

    # Heuristic fallback
    risks = []
    txt = raw_text or ""
    if "按实际发生" in txt or "按实结算" in txt:
        risks.append({
            "title": "存在“按实际发生结算”敞口条款",
            "severity": "high",
            "reason": "水电等项目若全按实结算且无封顶，后期极易出现大幅增项。",
            "negotiation_tip": "要求写明预估工程量与“结算总价浮动能超预算≤5%（或水电封顶价）”条款。",
        })
    if "电线" in txt or "防水" in txt or "乳胶漆" in txt:
        if not any(b in txt for b in ["平方", "型号", "品牌", "系列", "环保"]):
            risks.append({
                "title": "材料品牌/型号/规格标注不够明确",
                "severity": "high",
                "reason": "只写材料类别不写具体型号和等级，施工时容易被换成低配工程版辅材。",
                "negotiation_tip": "要求逐项补充材料品牌、具体型号、线径/厚度及环保执行标准。",
            })
    if not risks:
        risks.append({
            "title": "重点核对半包常见漏项与重复计费",
            "severity": "medium",
            "reason": "常见隐形增项包括：地面找平/保护膜、垃圾清运上楼费、开孔打洞费、窗台/过门石铺贴、美缝前清缝及水电开槽回填。",
            "negotiation_tip": "签约前在报价单末尾加注“工程量无业主书面变更签字，整体竣工无任何恶意增项；已包含垃圾清运、成品保护及常规开孔”。",
        })
    reason_prefix = f"（{fallback_reason}，已自动降级为规则初审）" if fallback_reason else "（规则初审）"
    return {
        "audit_summary": f"{reason_prefix}已结合 {area_sqm}㎡ {renovation_mode} 场景排查出 {len(risks)} 项需重点核对的报价风险。配置大模型 Key 后可逐行比对图片/Excel明细。",
        "risk_items": risks,
        "provider_used": "demo_fallback",
        "fallback_reason": fallback_reason,
    }


def answer_hidden_work_question(
    project_ai_config: dict | None,
    question: str,
    archives: list[dict],
    rooms: dict[int, str],
) -> dict:
    if not archives:
        return {
            "answer": "目前尚未上传任何隐蔽工程照片，请在水电封槽前、防水闭水阶段按房间方位拍照归档。",
            "matched_archive_ids": [],
            "provider_used": "rule",
        }

    q_lower = question.lower()
    scored: list[tuple[int, dict]] = []
    for arc in archives:
        r_name = rooms.get(arc.get("room_id"), "")
        haystack = f"{r_name} {arc.get('wall_orientation','')} {arc.get('stage','')} {arc.get('title','')} {arc.get('notes','')} {' '.join(arc.get('tags') or [])}".lower()
        score = 0
        if r_name and r_name.lower() in q_lower:
            score += 6
        if arc.get("wall_orientation", "").lower() in q_lower:
            score += 5
        for kw in ["水管", "电线", "强电", "弱电", "防水", "地暖", "管线", "插座", "孔"]:
            if kw in q_lower and kw in haystack:
                score += 3
        scored.append((score, arc))

    scored.sort(key=lambda x: x[0], reverse=True)
    top_matches = [arc for sc, arc in scored if sc > 0][:3] or [scored[0][1]]
    matched_ids = [m["id"] for m in top_matches]

    cfg = _resolve_ai_config(project_ai_config)
    if cfg.get("provider") != "demo":
        context_lines = [
            f"[档案#{m['id']}] {rooms.get(m.get('room_id'), '全屋')} · {m.get('wall_orientation')} · {m.get('stage')} · {m.get('title')} | 备注：{m.get('notes')}"
            for m in top_matches
        ]
        parsed, provider_used, _ = _call_multimodal_json(
            cfg,
            '你是房屋隐蔽工程档案助手。严格输出 JSON：{"answer": "基于档案记录的清晰回答与打孔避坑建议"}',
            f"用户提问：{question}\n相关隐蔽档案：\n" + "\n".join(context_lines),
        )
        if parsed and parsed.get("answer"):
            return {"answer": parsed["answer"], "matched_archive_ids": matched_ids, "provider_used": provider_used}

    summary_lines = [
        f"• 【{rooms.get(m.get('room_id'), '全屋')} - {m.get('wall_orientation')}】{m.get('title')}（{m.get('stage')}）：{m.get('notes') or '已留存全景图，打孔前请先查看下方对应照片确认管线走向。'}"
        for m in top_matches
    ]
    return {
        "answer": "根据已留存的隐蔽工程档案，为您定位到以下相关记录：\n" + "\n".join(summary_lines),
        "matched_archive_ids": matched_ids,
        "provider_used": "rule_match",
    }
