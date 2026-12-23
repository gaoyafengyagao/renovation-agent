from collections import defaultdict
import re

from ..models import ApplianceItem, BudgetItem, MaterialPriceItem

CATEGORY_NORMALIZE = {
    "全屋定制": "定制",
    "大家电": "电器",
    "厨电": "电器",
    "软装家具": "软装",
    "智能家居": "全屋智能",
    "智能设备": "全屋智能",
    "全屋智能": "全屋智能",
}

ROLLUP_ORDER = ["半包施工", "主材", "辅料", "门窗", "定制", "电器", "全屋智能", "软装", "其它"]

PURCHASE_CATEGORIES = {"主材", "辅料", "定制", "电器", "全屋智能", "门窗", "软装"}


def normalize_category(cat: str) -> str:
    return CATEGORY_NORMALIZE.get(cat, cat)


def _norm_name(text: str) -> str:
    return re.sub(r"[\s\-_/（）()·,，.。]+", "", (text or "").lower())


def summarize_materials(mat_items: list[MaterialPriceItem]) -> dict:
    """Aggregate material prices while deduplicating multi-quote compare groups and excluded items."""
    by_category_confirmed: dict[str, float] = defaultdict(float)
    by_category_comparing: dict[str, float] = defaultdict(float)
    by_category_paid: dict[str, float] = defaultdict(float)

    confirmed_amount = 0.0
    total_paid = 0.0
    standalone_comparing = 0.0
    excluded_count = 0
    eliminated_count = 0

    # Group items by (normalized_category, compare_group) when compare_group is set
    grouped_candidates: dict[tuple[str, str], list[MaterialPriceItem]] = defaultdict(list)
    confirmed_groups: set[tuple[str, str]] = set()

    for it in mat_items:
        if it.status == "已淘汰":
            eliminated_count += 1
            continue
        if not getattr(it, "included_in_budget", True):
            excluded_count += 1
            continue

        cat = normalize_category(it.category)
        group = (getattr(it, "compare_group", "") or "").strip()

        if it.status != "比价中":
            confirmed_amount += it.total_price
            total_paid += it.paid_amount
            by_category_confirmed[cat] += it.total_price
            by_category_paid[cat] += it.paid_amount
            if group:
                confirmed_groups.add((cat, group))
        else:
            if group:
                grouped_candidates[(cat, group)].append(it)
            else:
                standalone_comparing += it.total_price
                by_category_comparing[cat] += it.total_price

    # For each comparing group that does NOT already have a confirmed winner,
    # count only 1 representative estimate (average of candidates) instead of N× inflation.
    dedup_group_comparing = 0.0
    active_compare_groups = 0
    for (cat, group), candidates in grouped_candidates.items():
        if (cat, group) in confirmed_groups:
            continue
        active_compare_groups += 1
        avg_price = round(sum(c.total_price for c in candidates) / len(candidates), 2)
        dedup_group_comparing += avg_price
        by_category_comparing[cat] += avg_price

    comparing_amount = round(standalone_comparing + dedup_group_comparing, 2)
    confirmed_amount = round(confirmed_amount, 2)
    total_paid = round(total_paid, 2)
    projected_total = round(confirmed_amount + comparing_amount, 2)

    all_cats = set(by_category_confirmed.keys()) | set(by_category_comparing.keys())
    by_category_projected = {
        cat: round(by_category_confirmed[cat] + by_category_comparing[cat], 2)
        for cat in all_cats
        if (by_category_confirmed[cat] + by_category_comparing[cat]) > 0
    }

    return {
        "total_amount": projected_total,
        "confirmed_amount": confirmed_amount,
        "comparing_amount": comparing_amount,
        "total_paid": total_paid,
        "by_category": by_category_projected,
        "by_category_confirmed": {k: round(v, 2) for k, v in by_category_confirmed.items()},
        "by_category_comparing": {k: round(v, 2) for k, v in by_category_comparing.items()},
        "by_category_paid": {k: round(v, 2) for k, v in by_category_paid.items()},
        "count": len(mat_items),
        "active_compare_groups": active_compare_groups,
        "excluded_count": excluded_count,
        "eliminated_count": eliminated_count,
    }


def detect_budget_overlaps(
    budget_items: list[BudgetItem],
    mat_items: list[MaterialPriceItem],
    appliances: list[ApplianceItem] | None = None,
) -> list[dict]:
    """Identify potential duplicate accounting between BudgetItem and MaterialPriceItem."""
    active_mats = [
        m for m in mat_items
        if m.status != "已淘汰" and getattr(m, "included_in_budget", True)
    ]
    warnings: list[dict] = []

    for b in budget_items:
        b_cat = normalize_category(b.category)
        if b_cat not in PURCHASE_CATEGORIES:
            continue
        b_amt = max(b.contract_amount or 0.0, b.paid_amount or 0.0)
        if b_amt <= 0:
            continue

        b_norm = _norm_name(b.item_name)
        matched = None
        reason = ""
        for m in active_mats:
            if normalize_category(m.category) != b_cat:
                continue
            m_norm = _norm_name(m.name)
            same_amt = m.total_price > 0 and abs(b_amt - m.total_price) < 1.0
            name_overlap = bool(b_norm and m_norm and (b_norm in m_norm or m_norm in b_norm))
            if same_amt and name_overlap:
                matched = m
                reason = f"同品类「{b_cat}」存在名称相近且金额一致（¥{m.total_price:,.0f}）的材料明细"
                break
            if name_overlap:
                matched = m
                reason = f"同品类「{b_cat}」材料台账已登记「{m.name}」（¥{m.total_price:,.0f}），请核对是否重复记账"
                break
            if same_amt:
                matched = m
                reason = f"同品类「{b_cat}」存在相同金额 ¥{m.total_price:,.0f} 的材料明细「{m.name}」"
                break

        # If no material match, also check confirmed/paid overlap with ApplianceItem price_actual
        if not matched and appliances:
            for a in appliances:
                if normalize_category(a.category) != b_cat:
                    continue
                a_norm = _norm_name(a.name)
                a_amt = a.price_actual if a.price_actual > 0 else 0.0
                if (b_norm and a_norm and (b_norm in a_norm or a_norm in b_norm)) or (
                    a_amt > 0 and abs(b_amt - a_amt) < 1.0
                ):
                    warnings.append({
                        "budget_item_id": b.id,
                        "budget_item_name": b.item_name,
                        "category": b_cat,
                        "budget_amount_counted": b_amt,
                        "matched_type": "appliance",
                        "matched_id": a.id,
                        "matched_name": a.name,
                        "matched_total": a_amt or a.price_budget,
                        "reason": f"买装台账已存在「{a.name}」，如已同步至材料台账请勿在预算台账重复记成交价",
                    })
                    break
        elif matched:
            warnings.append({
                "budget_item_id": b.id,
                "budget_item_name": b.item_name,
                "category": b_cat,
                "budget_amount_counted": b_amt,
                "matched_type": "material",
                "matched_id": matched.id,
                "matched_name": matched.name,
                "matched_total": matched.total_price,
                "reason": reason,
            })

    return warnings
