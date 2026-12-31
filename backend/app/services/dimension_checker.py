def check_appliance_dimensions(
    appliance_name: str,
    appliance_dims: dict,
    room_name: str,
    room_dims: dict,
    project_dims: dict | None = None,
) -> dict:
    """Deterministic validation of appliance/furniture dimensions, power & transport limits."""
    checks: list[dict] = []
    overall = "pass"
    proj_dims = project_dims or {}

    w = _num(appliance_dims.get("width_mm"))
    d = _num(appliance_dims.get("depth_mm"))
    h = _num(appliance_dims.get("height_mm"))
    clear_side = _num(appliance_dims.get("clearance_side_mm")) or 0
    clear_back = _num(appliance_dims.get("clearance_back_mm")) or 0
    clear_top = _num(appliance_dims.get("clearance_top_mm")) or 0
    power_watt = _num(appliance_dims.get("power_watt"))
    item_pit = _num(appliance_dims.get("pit_distance_mm"))

    slot_w = _num(room_dims.get("slot_width_mm")) or _num(room_dims.get("width_mm"))
    slot_d = _num(room_dims.get("slot_depth_mm")) or _num(room_dims.get("length_mm"))
    slot_h = _num(room_dims.get("ceiling_height_mm")) or _num(room_dims.get("height_mm"))
    door_w = _num(room_dims.get("door_width_mm"))
    door_h = _num(room_dims.get("door_height_mm"))
    elev_w = _num(room_dims.get("elevator_width_mm")) or _num(proj_dims.get("elevator_width_mm"))
    elev_d = _num(room_dims.get("elevator_depth_mm")) or _num(proj_dims.get("elevator_depth_mm"))
    elev_h = _num(room_dims.get("elevator_height_mm")) or _num(proj_dims.get("elevator_height_mm"))
    room_pit = _num(room_dims.get("pit_distance_mm"))

    if not any([w, d, h, power_watt, item_pit]):
        return {
            "status": "unknown",
            "summary": "尚未填写商品长宽高或功率参数，建议定型号前补充核对。",
            "checks": [],
        }

    # 1. Placement space check
    if w and slot_w:
        needed_w = w + clear_side * 2
        if needed_w > slot_w:
            overall = "fail"
            checks.append({
                "level": "fail",
                "title": "宽度超限",
                "detail": f"{appliance_name} 含散热边距需 {needed_w:.0f}mm，大于 {room_name} 预留宽度 {slot_w:.0f}mm。",
            })
        elif slot_w - needed_w < 20:
            if overall == "pass":
                overall = "warning"
            checks.append({
                "level": "warning",
                "title": "宽度余量偏紧",
                "detail": f"仅余 {slot_w - needed_w:.0f}mm 误差余量，瓦工贴砖/柜体垂直度误差可能导致塞不进去。",
            })
        else:
            checks.append({
                "level": "pass",
                "title": "宽度匹配",
                "detail": f"含散热边距 {needed_w:.0f}mm ≤ 预留 {slot_w:.0f}mm（富余 {slot_w - needed_w:.0f}mm）。",
            })

    if d and slot_d:
        needed_d = d + clear_back
        if needed_d > slot_d:
            overall = "fail"
            checks.append({
                "level": "fail",
                "title": "进深不足",
                "detail": f"含背部管线/散热需 {needed_d:.0f}mm，超出预留深度 {slot_d:.0f}mm（可能突出柜体）。",
            })
        else:
            checks.append({
                "level": "pass",
                "title": "进深匹配",
                "detail": f"含预留后距 {needed_d:.0f}mm ≤ 预留深度 {slot_d:.0f}mm。",
            })

    if h and slot_h:
        needed_h = h + clear_top
        if needed_h > slot_h:
            overall = "fail"
            checks.append({
                "level": "fail",
                "title": "高度超限",
                "detail": f"设备含顶部余量高 {needed_h:.0f}mm 大于空间限高 {slot_h:.0f}mm。",
            })
        else:
            checks.append({
                "level": "pass",
                "title": "高度匹配",
                "detail": f"设备高 {needed_h:.0f}mm ≤ 限高 {slot_h:.0f}mm。",
            })

    # 1b. Plumbing pit distance & high-power circuit checks
    if item_pit and room_pit:
        if abs(item_pit - room_pit) > 15:
            overall = "fail"
            checks.append({
                "level": "fail",
                "title": "马桶坑距不匹配",
                "detail": f"所选型号坑距 {item_pit:.0f}mm 与 {room_name} 实测贴砖后坑距 {room_pit:.0f}mm 偏差过大。",
            })
        else:
            checks.append({
                "level": "pass",
                "title": "坑距匹配",
                "detail": f"设备坑距 {item_pit:.0f}mm 匹配实测坑距 {room_pit:.0f}mm。",
            })

    if power_watt:
        if power_watt >= 2500:
            checks.append({
                "level": "warning" if overall == "pass" else overall,
                "title": "大功率专线提醒",
                "detail": f"功率 {power_watt:.0f}W ≥ 2500W，水电交底需确认预留 4mm² 铜芯专线及 16A 插座/空开。",
            })
        else:
            checks.append({
                "level": "pass",
                "title": "常规电路功率",
                "detail": f"功率 {power_watt:.0f}W，常规 2.5mm² 回路与 10A 插座可满足。",
            })

    # 2. Doorway check (item can be rotated through doorway using min two dimensions)
    if w and d and h and door_w and door_h:
        dims_sorted = sorted([w, d, h])
        min_cross_w, min_cross_h = dims_sorted[0], dims_sorted[1]
        if min_cross_w > door_w or min_cross_h > door_h:
            overall = "fail"
            checks.append({
                "level": "fail",
                "title": "可能无法过门洞",
                "detail": f"最小搬运截面 {min_cross_w:.0f}×{min_cross_h:.0f}mm 大于 {room_name} 门洞 {door_w:.0f}×{door_h:.0f}mm。",
            })
        else:
            checks.append({
                "level": "pass",
                "title": "门洞可通行",
                "detail": f"最小搬运截面 {min_cross_w:.0f}×{min_cross_h:.0f}mm 可通过门洞 {door_w:.0f}×{door_h:.0f}mm。",
            })

    # 3. Elevator check
    if w and d and h and elev_w and elev_d and elev_h:
        item_sorted = sorted([w, d, h])
        elev_sorted = sorted([elev_w, elev_d, elev_h])
        if any(i > e for i, e in zip(item_sorted, elev_sorted)):
            if overall == "pass":
                overall = "warning"
            checks.append({
                "level": "warning",
                "title": "电梯可能装不下",
                "detail": f"外廓 {w:.0f}×{d:.0f}×{h:.0f}mm 超过电梯轿厢 {elev_w:.0f}×{elev_d:.0f}×{elev_h:.0f}mm，需提前确认楼梯搬运或拆箱入户。",
            })

    if not checks:
        return {
            "status": "unknown",
            "summary": "已记录商品尺寸，补充房间预留/门洞尺寸后即可自动防呆校验。",
            "checks": [],
        }

    summary_map = {
        "pass": "尺寸校验通过，可放心锁定型号",
        "warning": "存在临界尺寸或搬运余量提醒，请现场复核",
        "fail": "尺寸冲突！下单或改水电前务必调整型号或预留尺寸",
    }
    return {"status": overall, "summary": summary_map[overall], "checks": checks}


def _num(val) -> float | None:
    if val is None or val == "":
        return None
    try:
        v = float(val)
        return v if v > 0 else None
    except (TypeError, ValueError):
        return None
