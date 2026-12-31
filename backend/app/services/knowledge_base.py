import re
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..models import KnowledgeDoc

_STOP_GRAMS = {
    "的", "了", "吗", "呢", "啊", "吧", "请问", "什么", "怎么", "如何", "多少", "需要",
    "可以", "是否", "有没有", "标准", "要求", "注意", "一下", "我们", "这个", "那个",
}


def _tokenize_zh_en(query: str) -> list[str]:
    """Extract ASCII technical tokens + overlapping Chinese 2/3-grams for zero-dependency CJK retrieval."""
    q = (query or "").lower().strip()
    if not q:
        return []
    tokens: list[str] = []
    seen: set[str] = set()

    def _push(tok: str) -> None:
        if tok and tok not in _STOP_GRAMS and tok not in seen:
            seen.add(tok)
            tokens.append(tok)

    # 1. Alphanumeric & unit tokens (e.g., 0.8mpa, 180cm, pa66, zigbee, poe, 4平方)
    for m in re.finditer(r"[a-z0-9]+(?:\.[a-z0-9]+)?(?:cm|mm|mpa|kw|w|v|h|㎡|平方)?", q):
        tok = m.group(0)
        if len(tok) >= 2:
            _push(tok)

    # 2. Contiguous CJK runs -> 3-grams and 2-grams
    for run in re.findall(r"[\u4e00-\u9fff]+", q):
        clean = run
        for sw in ("请问", "有没有", "是不是", "需要", "怎么", "如何", "多少", "什么"):
            clean = clean.replace(sw, " ")
        for seg in clean.split():
            if len(seg) <= 1:
                continue
            if len(seg) <= 4:
                _push(seg)
            for n in (3, 2):
                if len(seg) >= n:
                    for i in range(len(seg) - n + 1):
                        _push(seg[i : i + n])
    return tokens

BUILTIN_KNOWLEDGE_DOCS = [
    {
        "category": "量房设计",
        "title": "量房与水电点位交底核心标准",
        "keywords": ["量房", "设计", "交底", "插座", "水位", "承重墙", "烟道", "门洞"],
        "content": (
            "1. 量房必测：梁高、下水管管径与位置、烟道尺寸与止逆阀孔径（通常160-180mm）、入户门及电梯尺寸。\n"
            "2. 拆改红线：严禁拆除承重墙、配重墙及剪力墙；门洞上方需有混凝土过梁。\n"
            "3. 水电交底前必须确定型号尺寸的电器：油烟机、燃气灶、嵌入式洗碗机/蒸烤箱、冰箱、净水器、智能马桶、燃气热水器、洗烘套装。\n"
            "4. 智能开关需全屋预留零火线底盒；厨房/卫生间大功率电器（烤箱、即热式等）需单独走4平方线。"
        ),
    },
    {
        "category": "水电改造",
        "title": "水电施工与验收量化标准",
        "keywords": ["水电", "开槽", "横槽", "强弱电", "锡箔纸", "管卡", "打压", "左热右冷", "线管", "穿线"],
        "content": (
            "1. 开槽规范：承重墙严禁开深槽露出钢筋；非承重墙横槽长度不得超过50cm，尽量竖向开槽。\n"
            "2. 强弱电隔离：平行间距应≥20cm（国标建议30cm）；交叉处必须用锡箔纸包覆屏蔽（包裹长度≥30cm）。\n"
            "3. 线管敷设：同一线管内穿线截面积不超过管内径40%（一般16管最多3根2.5平方线）；管卡间距≤90cm，转弯处两端15-20cm内必须加管卡。\n"
            "4. 水管规范：水电走顶优先，遵循“左热右冷、上热下冷”，热水管与冷水管间距≥15cm；出水口凸出毛坯墙面约1.5-2cm且保持水平一致。\n"
            "5. 验收必测：PPR水管打压测试 0.8MPa（8公斤）保压30分钟，掉压不超过0.05MPa为合格；测试所有插座相位（左零右火上接地）及通断；排水管灌水测试无堵塞渗漏。"
        ),
    },
    {
        "category": "防水工程",
        "title": "防水涂刷与48小时闭水试验标准",
        "keywords": ["防水", "闭水", "淋浴", "渗水", "漏水", "卫生间", "阳台", "墙刚地柔"],
        "content": (
            "1. 基层处理：涂刷前地面墙面需找平清理干净，阴阳角、管根处做圆弧倒角并用堵漏王加强。\n"
            "2. 涂刷工艺：遵循“墙刚地柔”，十字交叉涂刷2-3遍，不可有沙眼、漏刷、气泡；门槛石处做止水坎。\n"
            "3. 涂刷高度：淋浴区墙面≥180cm（建议刷至200cm或贴砖高度），干区墙面≥30cm，背靠衣柜的卫生间墙面建议满刷至顶；厨房/阳台地面及返墙≥30cm。\n"
            "4. 闭水试验：防水干透后蓄水深度≥2cm，闭水时间≥48小时，必须去楼下邻居家检查顶面及管根无水印、无滴水。"
        ),
    },
    {
        "category": "瓦工铺贴",
        "title": "瓷砖铺贴与空鼓验收标准",
        "keywords": ["瓦工", "瓷砖", "空鼓", "地漏", "坡度", "阳角", "海棠角", "留缝", "美缝"],
        "content": (
            "1. 铺贴前：确认瓷砖排版图（对缝/错缝、起步砖位置），墙砖压地砖；大砖（>600x1200）建议使用瓷砖胶并双面上胶，不宜纯水泥砂浆。\n"
            "2. 空鼓率：用空鼓锤敲击检查，单块砖边角允许轻微空鼓（面积≤5%），中心绝对不允许空鼓；厨卫墙砖整体空鼓率≤5%，地砖不允许空鼓。\n"
            "3. 平整与垂直：两米靠尺检查墙面平整度误差≤3mm，阴阳角方正度误差≤3mm，相邻砖接缝高低差≤0.5mm。\n"
            "4. 排水坡度：卫生间及阳台地面向地漏放坡（1%-2%），泼水测试无积水；地漏与下水管对齐不断层。"
        ),
    },
    {
        "category": "木工油漆",
        "title": "木工吊顶与腻子乳胶漆验收标准",
        "keywords": ["木工", "吊顶", "石膏板", "转角", "窗帘盒", "腻子", "乳胶漆", "护角", "网格布"],
        "content": (
            "1. 吊顶防开裂：优先轻钢龙骨；转角处石膏板必须整板切割成“L”型或“T”型套割，严禁接缝留在转角；板间留3-5mm伸缩缝并用嵌缝石膏+牛皮纸/网格布防裂。\n"
            "2. 窗帘盒预留：单轨≥12-15cm，双轨≥18-22cm，做电动窗帘需提前在窗帘盒一侧预留插座电源。\n"
            "3. 腻子乳胶漆：墙固涂刷均匀；石膏找平后全屋阴阳角使用PVC护角条，开槽处贴网格布；两遍腻子打磨后强光手电贴墙照射无明显波浪（误差≤3mm），底漆一遍+面漆两遍无流坠、透底、明显色差。"
        ),
    },
    {
        "category": "主材安装",
        "title": "门、地板、定制柜与美缝安装顺序标准",
        "keywords": ["木门", "地板", "定制", "衣柜", "橱柜", "美缝", "踢脚线", "顺序"],
        "content": (
            "1. 推荐安装顺序：美缝（瓷砖干透、定制进场前）→ 厨卫吊顶/浴霸 → 橱柜/全屋定制（或木门与地板协同）→ 开关面板与灯具 → 洁具五金 → 拓荒保洁 → 家具家电。\n"
            "2. 木门与地板配合：常规做法可先铺地板后装门（门套压地板无缝隙更美观），或先装门预留地板+防潮垫厚度（约15-18mm）；若做无踢脚线极简门，需油漆前埋好隐形门套基层。\n"
            "3. 定制柜验收：柜体与墙面缝隙均匀收口，铰链阻尼顺滑无异响，背板防潮条到位，台面与水槽衔接处打防霉中性硅酮胶。"
        ),
    },
    {
        "category": "封阳台封窗",
        "title": "封阳台封窗测量、型材与防渗水验收标准",
        "keywords": ["封阳台", "封窗", "断桥铝", "玻璃", "壁厚", "发泡胶", "耐候胶", "淋水", "立柱", "排水孔"],
        "content": (
            "1. 测量与下单时机：拆改完成后、瓦工贴砖前即可精准量窗下单（生产周期约20-30天），确保在贴阳台墙砖前完成窗框安装，避免窗框与瓷砖收口渗水。\n"
            "2. 型材与玻璃：断桥铝主型材壁厚符合新国标≥1.8mm，隔热条为PA66-GF25；双层或三层钢化中空玻璃带3C标志，大跨度落地窗玻璃建议加厚至6-8mm或夹胶；转角/大跨度必须加装内置钢立柱加强抗风压。\n"
            "3. 防水防渗规范：窗框与墙体间隙先清理浮灰，满打聚氨酯发泡胶后，外侧涂刷防水并打耐候密封胶（严禁用普通玻璃胶替代室外耐候胶）；下框排水孔畅通且窗台向外放坡。\n"
            "4. 验收必测：开启扇执手顺滑、多锁点咬合严密；关闭后使用高压水枪做30分钟淋水试验，确认窗框四角及打胶处无渗水。"
        ),
    },
    {
        "category": "全屋智能",
        "title": "全屋智能水电预留、底盒与组网施工标准",
        "keywords": ["全屋智能", "零火线", "底盒", "电动窗帘", "人在传感器", "网关", "AC+AP", "PoE", "无主灯", "调光驱动"],
        "content": (
            "1. 开关底盒零火线：全屋所有智能开关底盒必须预留零线（零火线供电稳定不断连），建议使用深度 ≥50mm（妙控屏 ≥60mm）的86底盒；多联开关并排开槽确保间距标准。\n"
            "2. 电动窗帘预留：窗帘盒内侧顶角预留 220V 五孔插座（距顶约10-15cm，靠近窗帘侧边），单轨盒宽≥15cm，双轨盒宽≥18-22cm。\n"
            "3. 传感与网络点位：天花吸顶人体存在传感器需按点位预留零火线或220V供电；弱电箱尺寸建议≥400×300mm且留强电插座与散热孔，全屋吸顶AP及智能中枢网关拉超六类/六类屏蔽网线。\n"
            "4. 无主灯调光驱动：磁吸轨道或线性灯带的24V/48V恒流/恒压调光驱动必须放在通风且方便检修的位置（如中央空调检修口旁或定制柜顶），严禁封死在石膏板吊顶内。"
        ),
    },
]


def seed_builtin_knowledge(db: Session) -> None:
    existing_titles = {
        row[0]
        for row in db.query(KnowledgeDoc.title).filter(KnowledgeDoc.project_id.is_(None)).all()
    }
    added = False
    for item in BUILTIN_KNOWLEDGE_DOCS:
        if item["title"] not in existing_titles:
            db.add(
                KnowledgeDoc(
                    project_id=None,
                    category=item["category"],
                    title=item["title"],
                    content=item["content"],
                    keywords=item["keywords"],
                )
            )
            added = True
    if added:
        db.commit()


def retrieve_relevant_knowledge(db: Session, project_id: int | None, query: str, top_k: int = 3) -> list[KnowledgeDoc]:
    q = db.query(KnowledgeDoc)
    if project_id is not None:
        q = q.filter(or_(KnowledgeDoc.project_id.is_(None), KnowledgeDoc.project_id == project_id))
    else:
        q = q.filter(KnowledgeDoc.project_id.is_(None))
    docs = q.all()
    if not docs:
        return []

    query_lower = (query or "").lower()
    tokens = _tokenize_zh_en(query_lower)
    scored: list[tuple[int, KnowledgeDoc]] = []
    for doc in docs:
        score = 0
        title_low = (doc.title or "").lower()
        content_low = (doc.content or "").lower()
        cat_low = (doc.category or "").lower()
        for kw in doc.keywords or []:
            kw_low = kw.lower()
            if kw_low and (kw_low in query_lower or query_lower in kw_low):
                score += 6
        if cat_low and (cat_low in query_lower or any(t in cat_low for t in tokens if len(t) >= 2)):
            score += 4
        for token in tokens:
            weight = 2 if len(token) >= 3 else 1
            if token in title_low:
                score += 3 * weight
            if token in content_low:
                score += 1 * weight
        scored.append((score, doc))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    results = [doc for score, doc in scored[:top_k] if score > 0]
    return results if results else docs[:top_k]
