from sqlalchemy.orm import Session

from ..models import (
    ApplianceItem,
    BudgetItem,
    MaterialPriceItem,
    PaymentMilestone,
    Project,
    RenovationIdea,
    Room,
    Task,
    TaskDependency,
)
from .dag_engine import evaluate_alerts_and_milestones, recalculate_schedule
from .knowledge_base import seed_builtin_knowledge


def seed_project_template(db: Session, project: Project) -> None:
    """Populate rooms, dynamically pruned renovation DAG tasks, appliance timeline, and payment milestones."""
    seed_builtin_knowledge(db)
    flags = project.config_flags or {}
    has_central_ac = bool(flags.get("has_central_ac", False))
    has_fresh_air = bool(flags.get("has_fresh_air", False))
    has_floor_heating = bool(flags.get("has_floor_heating", False))
    has_custom_cabinets = bool(flags.get("has_custom_cabinets", True))
    has_balcony_window = bool(flags.get("has_balcony_window", True))
    is_old_house = project.house_type == "二手老房翻新"

    # 1. Default rooms with realistic sample dimensions (editable by user)
    room_specs = [
        ("客厅餐厅", "客餐厅", {"length_mm": 6200, "width_mm": 3800, "ceiling_height_mm": 2750, "door_width_mm": 900, "door_height_mm": 2100, "elevator_width_mm": 900, "elevator_depth_mm": 1400, "elevator_height_mm": 2150}),
        ("厨房", "厨房", {"length_mm": 3200, "width_mm": 2100, "ceiling_height_mm": 2400, "slot_width_mm": 920, "slot_depth_mm": 680, "door_width_mm": 800, "door_height_mm": 2100}),
        ("主卧", "卧室", {"length_mm": 3900, "width_mm": 3300, "ceiling_height_mm": 2750, "door_width_mm": 860, "door_height_mm": 2100}),
        ("次卧", "卧室", {"length_mm": 3300, "width_mm": 2900, "ceiling_height_mm": 2750, "door_width_mm": 860, "door_height_mm": 2100}),
        ("主卫", "卫生间", {"length_mm": 2400, "width_mm": 1700, "ceiling_height_mm": 2400, "door_width_mm": 750, "door_height_mm": 2100}),
        ("阳台", "阳台", {"length_mm": 3800, "width_mm": 1450, "ceiling_height_mm": 2650, "slot_width_mm": 650, "slot_depth_mm": 680, "door_width_mm": 1600, "door_height_mm": 2100}),
    ]
    room_map: dict[str, Room] = {}
    for name, rtype, dims in room_specs:
        r = Room(project_id=project.id, name=name, room_type=rtype, dimensions=dims)
        db.add(r)
        db.flush()
        room_map[name] = r

    # 2. Half-package standard task DAG template
    raw_tasks = [
        {
            "code": "measure_design",
            "stage": "量房设计",
            "title": "精准量房与平面布局确认",
            "duration": 5,
            "design": "核对承重墙、梁高、下水管位置、入户门与电梯尺寸，输出最终平面布局图。",
            "materials": ["激光测距仪记录", "原始建筑结构图"],
            "cautions": "量房时同步记录燃气表、强弱电箱、烟道止逆阀口径，避免后期橱柜打架。",
            "checklist": [
                {"item": "承重墙与剪力墙红线标明", "standard": "无违规拆除计划", "checked": False},
                {"item": "门洞/电梯搬运尺寸已入库", "standard": "误差≤5mm", "checked": False},
                {"item": "平面布局及动线确认签字", "standard": "双方确认版", "checked": False},
            ],
            "photos": ["全屋原始毛坯全景", "下水管/烟道/配电箱特写"],
            "preds": [],
        },
        {
            "code": "appliance_plan",
            "stage": "量房设计",
            "title": "关键设备与厨卫电器初选锁尺寸",
            "duration": 5,
            "design": "水电定位前必须锁定尺寸/水电位的设备：烟灶、洗碗机、冰箱、热水器、智能马桶、净水器。",
            "materials": ["各电器官方安装尺寸图"],
            "cautions": "半包最容易返工的节点！未定洗碗机/蒸烤箱/零冷水/净水器尺寸，切勿直接改水电。",
            "checklist": [
                {"item": "厨卫嵌入电器安装图已交设计师/工长", "standard": "含插座位置及功率", "checked": False},
                {"item": "智能开关零火线需求确认", "standard": "全屋底盒预留零线", "checked": False},
            ],
            "photos": ["电器安装尺寸截图汇总"],
            "preds": [("measure_design", 0)],
        },
        {
            "code": "cabinet_first_measure",
            "stage": "量房设计",
            "title": "橱柜与全屋定制初测及水电图输出",
            "duration": 3,
            "room": "厨房",
            "design": "橱柜设计师上门初测，出具厨房水电点位图（电位/水位/止逆阀高度）。",
            "materials": ["橱柜水电点位图"],
            "cautions": "厨房强电插座尽量避开水槽正下方及燃气管道附近（间距≥30cm）。",
            "checklist": [
                {"item": "厨房水电点位图交付工长", "standard": "标明距地高度与间距", "checked": False},
                {"item": "烟机止逆阀开孔尺寸确认", "standard": "一般160-180mm", "checked": False},
            ],
            "preds": [("appliance_plan", 0)],
            "enabled": has_custom_cabinets,
        },
        {
            "code": "demolition",
            "stage": "拆改砌筑",
            "title": "主体拆改、清运与新建墙体砌筑",
            "duration": 5 if is_old_house else 3,
            "design": "按拆改图拆除/新建墙体，老房需铲除原保温层或空鼓批荡层。",
            "materials": ["轻质砖/红砖", "水泥砂浆", "钢筋植筋胶", "门头过梁"],
            "cautions": "新旧墙交接处必须挂铁丝网防开裂，新砌墙体每隔50cm植拉结筋；门洞顶部必须放预制过梁。",
            "checklist": [
                {"item": "未动承重墙/配重墙", "standard": "符合审批", "checked": False},
                {"item": "新旧墙交接挂网+植筋", "standard": "搭接≥15cm", "checked": False},
                {"item": "新建墙垂直度与门洞方正", "standard": "误差≤3mm", "checked": False},
            ],
            "preds": [("measure_design", 0)],
        },
        {
            "code": "balcony_window_measure",
            "stage": "拆改砌筑",
            "title": "封阳台封窗精准复尺与型材下单",
            "duration": 2,
            "room": "阳台",
            "design": "核对断桥铝型材系列、壁厚(≥1.8mm)、玻璃配置、立柱加强与窗帘盒避让尺寸，确认图纸后下单生产。",
            "materials": ["封窗深化图纸", "型材/玻璃/五金配置单（建议同步录入图纸资料库）"],
            "cautions": "封窗生产周期约20-30天，拆改完成后即可下单，以免卡住瓦工阳台贴砖进度。",
            "checklist": [
                {"item": "型材壁厚、隔热条与玻璃配置写入合同", "standard": "壁厚≥1.8mm 3C钢化玻璃", "checked": False},
                {"item": "窗台预留贴砖高度与窗帘盒空间核对", "standard": "预留≥3cm找平贴砖余量", "checked": False},
            ],
            "preds": [("demolition", 0)],
            "enabled": has_balcony_window,
        },
        {
            "code": "ac_freshair_rough",
            "stage": "水电改造",
            "title": "中央空调/新风系统定位打孔与吊装",
            "duration": 3,
            "design": "在水电封槽前完成风管机/中央空调内机吊装与冷凝水管铺设。",
            "materials": ["铜管保温棉", "减震吊杆", "冷凝水管"],
            "cautions": "出风口/检修口不可被后期衣柜或灯槽遮挡；铜管需保压测试。",
            "checklist": [
                {"item": "内机水平度及防震减噪到位", "standard": "双螺母锁紧", "checked": False},
                {"item": "冷媒管保压测试", "standard": "4.0MPa 保压24h不掉压", "checked": False},
            ],
            "preds": [("demolition", 0), ("appliance_plan", 0)],
            "enabled": has_central_ac or has_fresh_air,
        },
        {
            "code": "mep_briefing",
            "stage": "水电改造",
            "title": "现场水电定位交底（点位画线核对）",
            "duration": 1,
            "design": "业主、工长、水电工、设计师/橱柜方四方现场逐个房间点位放线确认。",
            "materials": ["粉笔放线标记", "水电点位确认表"],
            "cautions": "核对床头开关高度（避开床头柜）、马桶旁智能插座+角阀位置、扫地机上下水位置。",
            "checklist": [
                {"item": "全屋开关插座点位高度现场画线核对", "standard": "标明离地完成面高度", "checked": False},
                {"item": "厨房大功率单独回路确认", "standard": "4平方专线", "checked": False},
            ],
            "preds": [("demolition", 0), ("cabinet_first_measure", 0)],
        },
        {
            "code": "mep_construction",
            "stage": "水电改造",
            "title": "水电开槽布管与穿线施工",
            "duration": 7,
            "design": "水电走顶为主，强弱电分管、分槽布线。",
            "materials": ["阻燃PVC穿线管", "国标铜芯电线(2.5/4平方)", "PPR抗菌热水管", "网线(超六类)"],
            "cautions": "非承重墙横槽≤50cm；强弱电平行间距≥20cm，交叉处包锡箔纸；线管内穿线≤40%。",
            "checklist": [
                {"item": "强弱电交叉处锡箔纸屏蔽", "standard": "包覆≥30cm", "checked": False},
                {"item": "水管左热右冷且出水口水平", "standard": "间距≥15cm", "checked": False},
                {"item": "管卡间距及穿线率达标", "standard": "管卡≤90cm", "checked": False},
            ],
            "requires_hidden_archive": True,
            "preds": [("mep_briefing", 0), ("ac_freshair_rough", 0)],
        },
        {
            "code": "mep_acceptance",
            "stage": "水电改造",
            "title": "水电隐蔽工程打压验收与全景留底",
            "duration": 1,
            "design": "封槽前完成打压、电路通断检测及全屋水电走向高清留底。",
            "materials": ["手动/电动打压泵", "测电笔/相位仪"],
            "cautions": "必须在封槽前按房间四个方位拍带标尺的全景图存入【隐蔽档案】！",
            "checklist": [
                {"item": "水管打压测试", "standard": "0.8MPa 保压30分钟掉压≤0.05MPa", "checked": False},
                {"item": "全屋电路通断及绝缘测试", "standard": "无短路断路", "checked": False},
                {"item": "隐蔽工程各房间水电照片已归档", "standard": "每面墙均有留底", "checked": False},
            ],
            "requires_hidden_archive": True,
            "preds": [("mep_construction", 0)],
        },
        {
            "code": "floor_heating",
            "stage": "防水工程",
            "title": "地暖盘管铺设与回填找平",
            "duration": 4,
            "design": "水电验收合格后进行地暖反射膜、盘管铺设及豆石混凝土回填。",
            "materials": ["PE-RT/PEX地暖管", "保温板/反射膜", "分集水器"],
            "cautions": "注意回填完成面标高，提前给木门、入户门、无踢脚线墙面留出高度余量。",
            "checklist": [
                {"item": "地暖保压测试", "standard": "0.6MPa 保压24h不掉压", "checked": False},
                {"item": "回填表面平整无空鼓起砂", "standard": "误差≤3mm", "checked": False},
            ],
            "preds": [("mep_acceptance", 0)],
            "enabled": has_floor_heating,
        },
        {
            "code": "waterproofing",
            "stage": "防水工程",
            "title": "厨卫阳台防水涂刷与48h闭水试验",
            "duration": 4,
            "room": "主卫",
            "design": "基层找平、管根倒角加强后十字涂刷防水（墙刚地柔），干透蓄水闭水。",
            "materials": ["通用型/柔韧型防水涂料", "堵漏王"],
            "cautions": "淋浴区刷高≥180cm，干区≥30cm，背靠衣柜墙体刷至顶；闭水必须满48小时并去楼下检查。",
            "checklist": [
                {"item": "涂刷高度与厚度达标", "standard": "淋浴≥180cm 无沙眼漏刷", "checked": False},
                {"item": "48小时闭水试验楼下检查", "standard": "楼下顶面/管根无渗漏", "checked": False},
            ],
            "requires_hidden_archive": True,
            "preds": [("mep_acceptance", 0), ("floor_heating", 0)],
        },
        {
            "code": "balcony_window_install",
            "stage": "防水工程",
            "title": "封阳台封窗安装与淋水防渗验收",
            "duration": 2,
            "room": "阳台",
            "design": "在瓦工贴砖前完成外窗框固定、发泡胶填充、外侧耐候密封胶及加强立柱安装。",
            "materials": ["断桥铝窗框及玻璃", "聚氨酯发泡胶", "室外耐候密封胶", "不锈钢膨胀螺丝"],
            "cautions": "必须在贴阳台墙砖前装窗，瓷砖压住部分窗框收口更防水；室外严禁用普通室内玻璃胶。",
            "checklist": [
                {"item": "窗框垂直水平与膨胀螺丝间距达标", "standard": "螺丝间距≤60cm", "checked": False},
                {"item": "室外耐候密封胶饱满无断胶且排水孔通畅", "standard": "外框无漏打胶", "checked": False},
                {"item": "高压淋水试验检查渗漏", "standard": "持续淋水30分钟内侧无渗水", "checked": False},
            ],
            "photos": ["型材壁厚/3C标特写", "室外耐候胶与排水孔特写"],
            "preds": [("balcony_window_measure", 10), ("waterproofing", 0)],
            "enabled": has_balcony_window,
        },
        {
            "code": "tiling",
            "stage": "瓦工铺贴",
            "title": "全屋包立管、地砖墙砖铺贴与验收",
            "duration": 10,
            "design": "厨卫阳台墙地砖及客餐厅地砖铺贴（瓷砖需提前5天到场泡水/验货）。",
            "materials": ["瓷砖", "瓷砖胶/背胶", "地漏", "阳角条/海棠角工艺"],
            "cautions": "地砖铺贴完第一时间做成品保护；检查地漏是否顺畅无积水；墙压地工艺。",
            "checklist": [
                {"item": "空鼓锤全面敲击验收", "standard": "地砖0空鼓，墙砖整体空鼓≤5%", "checked": False},
                {"item": "厨卫阳台地面排水坡度测试", "standard": "泼水无积水流向地漏", "checked": False},
                {"item": "阴阳角方正度与接缝高低差", "standard": "高低差≤0.5mm", "checked": False},
            ],
            "preds": [("waterproofing", 0), ("balcony_window_install", 0)],
        },
        {
            "code": "cabinet_final_measure",
            "stage": "瓦工铺贴",
            "title": "全屋定制与橱柜、木门最终复尺",
            "duration": 2,
            "design": "瓦工贴砖完成且地面标高确定后，约定制设计师、木门商家上门最终复尺下单生产。",
            "materials": ["复尺确认单", "定制花色/五金确认"],
            "cautions": "定制生产周期通常30-45天，复尺越早下单越不耽误后期入住！",
            "checklist": [
                {"item": "厨房贴砖后橱柜复尺下单", "standard": "确认台面厚度与电器开孔", "checked": False},
                {"item": "各卧室门洞/全屋定制柜体复尺下单", "standard": "确认踢脚线与收口方式", "checked": False},
            ],
            "preds": [("tiling", 0)],
            "enabled": has_custom_cabinets,
        },
        {
            "code": "carpentry",
            "stage": "木工吊顶",
            "title": "轻钢龙骨吊顶、窗帘盒与基层制作",
            "duration": 6,
            "room": "客厅餐厅",
            "design": "完成客餐厅双眼皮/无主灯吊顶、窗帘盒、背景墙基层及石膏线安装。",
            "materials": ["国标轻钢龙骨", "防水/耐潮石膏板", "欧松板基层", "自攻螺丝"],
            "cautions": "石膏板转角必须L/T型整板套割；电动窗帘盒需确认电源线已拉到位。",
            "checklist": [
                {"item": "转角石膏板整板套割", "standard": "无一字通缝在转角", "checked": False},
                {"item": "窗帘盒宽度与电源预留核对", "standard": "双轨≥18cm", "checked": False},
                {"item": "螺丝防锈处理与伸缩缝预留", "standard": "缝隙3-5mm", "checked": False},
            ],
            "preds": [("mep_acceptance", 0), ("tiling", 0)],
        },
        {
            "code": "painting",
            "stage": "油漆涂料",
            "title": "墙固、石膏找平、两遍腻子与一底两面乳胶漆",
            "duration": 10,
            "design": "墙面防裂处理（牛皮纸/网格布/护角条）、刮腻子打磨并滚涂/喷涂乳胶漆。",
            "materials": ["墙固", "嵌缝石膏", "耐水腻子", "PVC阴阳角条", "环保底漆/面漆"],
            "cautions": "每遍腻子必须彻底干透再刮下一遍；重点检查柜子/踢脚线贴合位置的墙面垂直度。",
            "checklist": [
                {"item": "开槽处网格布+阴阳角护角条", "standard": "全屋检查到位", "checked": False},
                {"item": "强光手电测墙面平整与垂直度", "standard": "误差≤3mm，无沙眼流坠", "checked": False},
            ],
            "preds": [("carpentry", 0)],
        },
        {
            "code": "grouting",
            "stage": "主材定制安装",
            "title": "全屋瓷砖美缝（定制进场前完成）",
            "duration": 2,
            "design": "贴砖干透清缝后施工环氧彩砂/聚脲美缝，避免定制柜遮挡缝隙。",
            "materials": ["聚脲/环氧彩砂美缝剂", "清缝工具"],
            "cautions": "务必在橱柜、浴室柜安装前做完美缝，尤其橱柜下方和马桶周边。",
            "checklist": [
                {"item": "缝隙饱满光滑无塌陷黑边", "standard": "边角清理干净", "checked": False},
            ],
            "preds": [("tiling", 2), ("painting", 0)],
        },
        {
            "code": "flooring_doors",
            "stage": "主材定制安装",
            "title": "木地板铺装与室内木门安装",
            "duration": 3,
            "design": "完成卧室木地板铺设及全屋木门、门套、踢脚线安装。",
            "materials": ["强化/实木复合地板", "防潮垫", "木门及合页锁具"],
            "cautions": "铺地板前必须彻底吸尘清扫地面并测含水率；装门时注意合页与门吸位置避免磕碰柜门。",
            "checklist": [
                {"item": "踩踏地板无响声无明显下沉", "standard": "接缝严密", "checked": False},
                {"item": "门扇开关顺滑、锁舌对齐、门缝均匀", "standard": "缝隙2-3mm", "checked": False},
            ],
            "preds": [("painting", 2), ("grouting", 0)],
        },
        {
            "code": "custom_cabinet_install",
            "stage": "主材定制安装",
            "title": "橱柜、全屋定制柜体及台面安装",
            "duration": 4,
            "design": "橱柜、衣柜、浴室柜进场组装与台面安装（含嵌入式电器复核）。",
            "materials": ["环保板材柜体", "五金铰链拉篮", "石英石/岩板台面"],
            "cautions": "现场盯着开孔位置（烟管孔、燃气孔、台盆孔），安装后及时检查墙体地面有无磕碰。",
            "checklist": [
                {"item": "柜门缝隙均匀、铰链阻尼顺畅", "standard": "门缝≤2mm", "checked": False},
                {"item": "台面打胶密封防霉且水平", "standard": "无明显翘曲", "checked": False},
            ],
            "preds": [("flooring_doors", 0), ("cabinet_final_measure", 0)],
            "enabled": has_custom_cabinets,
        },
        {
            "code": "lights_sanitary_install",
            "stage": "主材定制安装",
            "title": "开关插座、灯具、洁具五金与集成吊顶安装",
            "duration": 3,
            "design": "安装面板、全屋灯具（无主灯磁吸轨道/筒射灯）、马桶、花洒、台盆龙头及五金挂件。",
            "materials": ["开关插座面板", "灯具", "智能马桶", "花洒角阀", "防霉玻璃胶"],
            "cautions": "装马桶、角阀时测试水压和下水防臭密封；通电逐个测试开关控制逻辑。",
            "checklist": [
                {"item": "相位仪逐个测试插座接线正确", "standard": "左零右火上接地", "checked": False},
                {"item": "上下水接口加压放水无渗漏", "standard": "持续放水10分钟检查", "checked": False},
            ],
            "preds": [("custom_cabinet_install", 0)],
        },
        {
            "code": "deep_clean_appliances",
            "stage": "保洁软装",
            "title": "全屋开荒保洁与大家电/家具进场安装",
            "duration": 4,
            "design": "彻底开荒保洁后，安排冰箱、洗烘套装、电视、床垫、沙发、窗帘集中进场安装。",
            "materials": ["中性清洁剂", "家电安装配件"],
            "cautions": "提醒保洁阿姨不要用钢丝球擦五金、玻璃、瓷砖釉面；大件搬运保护门套墙角。",
            "checklist": [
                {"item": "全屋装修粉尘胶渍清理完毕", "standard": "柜内无木屑灰尘", "checked": False},
                {"item": "大家电通电试机运转正常", "standard": "无渗漏异响", "checked": False},
            ],
            "preds": [("lights_sanitary_install", 0)],
        },
        {
            "code": "final_acceptance",
            "stage": "保洁软装",
            "title": "油漆二遍修补、整屋竣工验收与通风检测",
            "duration": 2,
            "design": "家具进场后如有墙面磕碰由油漆工统一修补，全屋问题清零销项并做空气检测。",
            "materials": ["修补乳胶漆", "甲醛检测仪/空气治理"],
            "cautions": "确认所有整改工单全部【复检销项】后，再结清尾款。",
            "checklist": [
                {"item": "全部整改工单已复检闭环", "standard": "0未关闭隐患", "checked": False},
                {"item": "保修单与隐蔽档案已完整保存", "standard": "水电防水质保明确", "checked": False},
            ],
            "preds": [("deep_clean_appliances", 0)],
        },
    ]

    code_to_task: dict[str, Task] = {}
    enabled_specs = [t for t in raw_tasks if t.get("enabled", True)]
    for idx, spec in enumerate(enabled_specs, start=1):
        room = room_map.get(spec.get("room", ""))
        task = Task(
            project_id=project.id,
            room_id=room.id if room else None,
            code=spec["code"],
            stage=spec["stage"],
            title=spec["title"],
            status="pending",
            order_index=idx,
            duration_days=spec["duration"],
            design_notes=spec["design"],
            materials_spec=spec.get("materials", []),
            construction_notes=spec.get("cautions", ""),
            acceptance_checklist=spec.get("checklist", []),
            required_photos=spec.get("photos", []),
            requires_hidden_archive=spec.get("requires_hidden_archive", False),
        )
        db.add(task)
        db.flush()
        code_to_task[spec["code"]] = task

    # Build DAG dependencies (resolving disabled intermediate nodes recursively)
    spec_by_code = {s["code"]: s for s in raw_tasks}

    def _resolve_active_preds(code: str) -> list[tuple[str, int]]:
        resolved: list[tuple[str, int]] = []
        for p_code, buf in spec_by_code[code].get("preds", []):
            if p_code in code_to_task:
                resolved.append((p_code, buf))
            else:
                for gp_code, gp_buf in _resolve_active_preds(p_code):
                    resolved.append((gp_code, buf + gp_buf))
        return resolved

    seen_edges: set[tuple[int, int]] = set()
    for spec in enabled_specs:
        succ = code_to_task[spec["code"]]
        for p_code, buf in _resolve_active_preds(spec["code"]):
            pred = code_to_task[p_code]
            if (pred.id, succ.id) not in seen_edges:
                seen_edges.add((pred.id, succ.id))
                db.add(
                    TaskDependency(
                        project_id=project.id,
                        predecessor_id=pred.id,
                        successor_id=succ.id,
                        dependency_type="accepted_to_start",
                        buffer_days=buf,
                    )
                )

    # 3. Default Half-Package Appliance & Key Material Procurement Plan
    appliance_specs = [
        {
            "room": "厨房",
            "category": "厨电",
            "name": "油烟机 + 燃气灶套装",
            "brand_model": "待定（水电前需定型号）",
            "lead_time_days": 5,
            "buy_timing_note": "水电改造前定型号与止逆阀位置；橱柜安装或之后由厂家上门安装。",
            "install_timing_note": "橱柜台面开孔后安装。",
            "linked_code": "mep_briefing",
            "install_code": "custom_cabinet_install",
            "dims": {"width_mm": 900, "depth_mm": 520, "height_mm": 560, "power_watt": 300},
            "budget": 5500,
        },
        {
            "room": "厨房",
            "category": "厨电",
            "name": "嵌入式洗碗机（13-16套）",
            "brand_model": "待定（需预留上下水与10A插座）",
            "lead_time_days": 7,
            "buy_timing_note": "水电定位前定好尺寸与水电位（插座和角阀严禁放机身后方！应放邻柜）。",
            "install_timing_note": "橱柜安装时预留位置，台面装好后接入。",
            "linked_code": "mep_briefing",
            "install_code": "custom_cabinet_install",
            "dims": {"width_mm": 598, "depth_mm": 570, "height_mm": 775, "power_watt": 2100},
            "budget": 5000,
        },
        {
            "room": "厨房",
            "category": "大家电",
            "name": "零嵌双开门冰箱",
            "brand_model": "待定（重点核对散热边距与门洞）",
            "lead_time_days": 7,
            "buy_timing_note": "水电前确定电源位置（插座放冰箱后上方或侧面）；橱柜复尺时锁定精确宽度。",
            "install_timing_note": "开荒保洁后、定制柜完好后入场。",
            "linked_code": "appliance_plan",
            "install_code": "deep_clean_appliances",
            "dims": {"width_mm": 833, "depth_mm": 600, "height_mm": 1900, "clearance_side_mm": 10, "clearance_back_mm": 20},
            "budget": 7500,
        },
        {
            "room": "主卫",
            "category": "卫浴",
            "name": "智能马桶",
            "brand_model": "待定（需确认坑距 305/400mm）",
            "lead_time_days": 5,
            "buy_timing_note": "水电前留防溅插座与角阀；瓦工贴完地砖后复测精确坑距再下单。",
            "install_timing_note": "美缝完成后、洁具安装阶段安装。",
            "linked_code": "mep_briefing",
            "install_code": "lights_sanitary_install",
            "dims": {"width_mm": 400, "depth_mm": 680, "height_mm": 500, "power_watt": 1200},
            "budget": 3800,
        },
        {
            "room": "阳台",
            "category": "大家电",
            "name": "洗烘套装",
            "brand_model": "待定（核对阳台柜叠放或并排尺寸）",
            "lead_time_days": 7,
            "buy_timing_note": "水电前确定上下水位置与2个五孔插座；阳台柜复尺前锁定机身深度。",
            "install_timing_note": "开荒保洁后进场通水通电试机。",
            "linked_code": "mep_briefing",
            "install_code": "deep_clean_appliances",
            "dims": {"width_mm": 595, "depth_mm": 635, "height_mm": 1700, "clearance_side_mm": 20, "clearance_back_mm": 35},
            "budget": 8500,
        },
        {
            "room": "客厅餐厅",
            "category": "主材",
            "name": "全屋瓷砖（客餐厅/厨卫阳台）",
            "brand_model": "待选色号",
            "lead_time_days": 10,
            "buy_timing_note": "防水阶段即可提前下单备货及安排加工，防止瓦工进场窝工。",
            "install_timing_note": "瓦工进场前送货验货并留存色号批次。",
            "linked_code": "tiling",
            "install_code": "tiling",
            "dims": {},
            "budget": 16000,
        },
        {
            "room": "阳台",
            "category": "门窗",
            "name": "阳台系统封窗（断桥铝/玻璃/五金）",
            "brand_model": "待定（拆改后量窗下单，建议108系列≥1.8mm）",
            "lead_time_days": 5,
            "buy_timing_note": "拆改完成后立即复尺下单（生产周期约20-30天），务必赶在瓦工贴砖前安装。",
            "install_timing_note": "瓦工贴砖前完成安装与淋水防渗验收。",
            "linked_code": "balcony_window_measure" if has_balcony_window else "tiling",
            "install_code": "balcony_window_install" if has_balcony_window else "tiling",
            "dims": {},
            "budget": 12000,
        },
        {
            "room": "主卧",
            "category": "定制",
            "name": "全屋定制衣柜与橱柜",
            "brand_model": "待选板材环保等级(ENF)",
            "lead_time_days": 35,
            "buy_timing_note": "瓦工贴砖后立即复尺下单！定制生产周期约30-45天。",
            "install_timing_note": "美缝、地板、木门完工后安装。",
            "linked_code": "cabinet_final_measure" if has_custom_cabinets else "tiling",
            "install_code": "custom_cabinet_install" if has_custom_cabinets else "deep_clean_appliances",
            "dims": {},
            "budget": 45000,
        },
    ]

    for spec in appliance_specs:
        linked = code_to_task.get(spec["linked_code"])
        inst = code_to_task.get(spec["install_code"])
        room = room_map.get(spec["room"])
        db.add(
            ApplianceItem(
                project_id=project.id,
                room_id=room.id if room else None,
                category=spec["category"],
                name=spec["name"],
                brand_model=spec["brand_model"],
                status="shortlisted",
                dimensions=spec["dims"],
                lead_time_days=spec["lead_time_days"],
                buy_timing_note=spec["buy_timing_note"],
                install_timing_note=spec["install_timing_note"],
                linked_task_id=linked.id if linked else None,
                install_after_task_id=inst.id if inst else None,
                price_budget=spec["budget"],
            )
        )

    # 4. Half-package Payment Milestones bound to task acceptances
    half_pkg_contract = round(project.total_budget * 0.35, -2)
    milestones = [
        ("开工首付款（30%）", round(half_pkg_contract * 0.30, 0), "demolition"),
        ("水电验收合格二期款（35%）", round(half_pkg_contract * 0.35, 0), "mep_acceptance"),
        ("泥木验收合格三期款（30%）", round(half_pkg_contract * 0.30, 0), "carpentry"),
        ("竣工整屋销项尾款（5%）", round(half_pkg_contract * 0.05, 0), "final_acceptance"),
    ]
    for title, amt, code in milestones:
        t = code_to_task.get(code)
        db.add(
            PaymentMilestone(
                project_id=project.id,
                title=title,
                amount=amt,
                linked_task_id=t.id if t else None,
                status="unpaid",
            )
        )

    # 5. Initial Budget Categories
    budget_rows = [
        ("半包施工", "基础半包人工与辅材合同", half_pkg_contract),
        ("主材", "瓷砖/地板/木门/卫浴洁具", round(project.total_budget * 0.25, -2)),
        ("全屋定制", "橱柜/衣柜/玄关柜/阳台柜", round(project.total_budget * 0.22, -2)),
        ("大家电", "烟灶/洗碗机/冰箱/洗烘/空调", round(project.total_budget * 0.13, -2)),
        ("软装家具", "沙发/床垫/窗帘/灯具", round(project.total_budget * 0.05, -2)),
    ]
    for cat, name, amt in budget_rows:
        db.add(
            BudgetItem(
                project_id=project.id,
                category=cat,
                item_name=name,
                budget_amount=amt,
                contract_amount=amt if cat == "半包施工" else 0.0,
                paid_amount=0.0,
            )
        )

    # 6. Starter Material Price Registry Items (Main/Aux/Appliance/Window)
    starter_materials = [
        ("门窗", "南阳台封窗", "南阳台系统断桥铝封窗", "108系列 1.8mm壁厚 5+20A+5 Low-E 双钢化", "㎡", 12.5, 880.0, 1200.0, "比价中", True, "示例商家（含立柱及开启扇五金）", "阳台"),
        ("主材", "客厅通铺地砖", "全屋通铺柔光地砖", "800×800mm 广东砖", "㎡", 75.0, 95.0, 600.0, "比价中", True, "待定（含加工费与上楼搬运）", "客厅餐厅"),
        ("辅料", "半包辅料核对", "强弱电线与防水辅料包", "阻燃BV2.5/4平方 + 墙刚地柔防水", "项", 1.0, 4800.0, 0.0, "比价中", False, "半包合同已含辅料，仅做规格核对不重复计入预算", ""),
        ("电器", "厨房洗碗机", "嵌入式洗碗机（15套）", "待锁定具体型号", "台", 1.0, 5000.0, 0.0, "比价中", True, "水电定位前定型号", "厨房"),
    ]
    for cat, cmp_grp, mname, spec, unit, qty, uprice, extra, st, inc_budget, note, rname in starter_materials:
        room = room_map.get(rname) if rname else None
        total = round(qty * uprice + extra, 2)
        db.add(
            MaterialPriceItem(
                project_id=project.id,
                room_id=room.id if room else None,
                category=cat,
                compare_group=cmp_grp,
                name=mname,
                brand_spec=spec,
                unit=unit,
                quantity=qty,
                unit_price=uprice,
                extra_fee=extra,
                total_price=total,
                paid_amount=0.0,
                status=st,
                included_in_budget=inc_budget,
                notes=note,
            )
        )

    # 7. Starter Renovation Ideas (Clever Tricks linked to tasks)
    starter_ideas = [
        (
            "厨房",
            "mep_briefing",
            "厨房吊柜底部预留手扫感应灯带电源",
            "水电/智能",
            "邻居沟通",
            "水电定位时在吊柜下方高度约155-160cm墙面留灯带电源线（或插座），切菜洗碗不背光。",
            ["灯带", "厨房照明"],
            "决定采用",
        ),
        (
            "主卫",
            "mep_briefing",
            "马桶旁角阀与防溅插座靠侧安装防顶撞",
            "施工工艺",
            "工长建议",
            "部分一体式智能马桶后背贴墙紧密，角阀和插座不要正对马桶中心，向左侧或右侧偏移15-20cm更稳妥。",
            ["智能马桶", "水电点位"],
            "决定采用",
        ),
        (
            "客厅餐厅",
            "cabinet_final_measure" if has_custom_cabinets else "mep_briefing",
            "玄关鞋柜底部留15cm悬空放常穿拖鞋",
            "收纳巧思",
            "设计交流",
            "鞋柜最下层离地悬空15-18cm并预留感应灯带，进门踢脚换鞋更整洁，也方便扫地机清扫。",
            ["鞋柜", "悬空", "收纳"],
            "待评估",
        ),
    ]
    for rname, tcode, ititle, icat, isrc, icontent, itags, ist in starter_ideas:
        room = room_map.get(rname)
        linked_t = code_to_task.get(tcode)
        db.add(
            RenovationIdea(
                project_id=project.id,
                room_id=room.id if room else None,
                linked_task_id=linked_t.id if linked_t else None,
                title=ititle,
                category=icat,
                source=isrc,
                content=icontent,
                tags=itags,
                status=ist,
            )
        )

    db.commit()
    recalculate_schedule(db, project.id)
    evaluate_alerts_and_milestones(db, project.id)


FLAG_TO_TASK_CODES: dict[str, list[str]] = {
    "has_custom_cabinets": ["cabinet_first_measure", "cabinet_final_measure", "custom_cabinet_install"],
    "has_balcony_window": ["balcony_window_measure", "balcony_window_install"],
    "has_floor_heating": ["floor_heating"],
}


def reconcile_project_config_flags(db: Session, project: Project) -> dict:
    """Reconcile existing project tasks when config_flags change after initialization."""
    flags = project.config_flags or {}
    has_ac_or_fresh = bool(flags.get("has_central_ac", False) or flags.get("has_fresh_air", False))
    desired_by_code: dict[str, bool] = {"ac_freshair_rough": has_ac_or_fresh}
    for flag_key, codes in FLAG_TO_TASK_CODES.items():
        enabled = bool(flags.get(flag_key, flag_key in ("has_custom_cabinets", "has_balcony_window")))
        for c in codes:
            desired_by_code[c] = enabled

    existing_tasks = db.query(Task).filter(Task.project_id == project.id).all()
    by_code = {t.code: t for t in existing_tasks}
    toggled = 0

    OPTIONAL_INSERT_SPECS: dict[str, dict] = {
        "ac_freshair_rough": {
            "stage": "水电改造",
            "title": "中央空调/新风系统定位打孔与吊装",
            "duration": 3,
            "order_index": 6,
            "design": "在水电封槽前完成风管机/中央空调内机吊装与冷凝水管铺设。",
            "materials": ["铜管保温棉", "减震吊杆", "冷凝水管"],
            "cautions": "出风口/检修口不可被后期衣柜或灯槽遮挡；铜管需保压测试。",
            "checklist": [
                {"item": "内机水平度及防震减噪到位", "standard": "双螺母锁紧", "checked": False},
                {"item": "冷媒管保压测试", "standard": "4.0MPa 保压24h不掉压", "checked": False},
            ],
            "preds": ["demolition", "appliance_plan"],
            "succs": ["mep_construction"],
        },
        "floor_heating": {
            "stage": "防水工程",
            "title": "地暖盘管铺设与回填找平",
            "duration": 4,
            "order_index": 10,
            "design": "水电验收合格后进行地暖反射膜、盘管铺设及豆石混凝土回填。",
            "materials": ["PE-RT/PEX地暖管", "保温板/反射膜", "分集水器"],
            "cautions": "注意回填完成面标高，提前给木门、入户门、无踢脚线墙面留出高度余量。",
            "checklist": [
                {"item": "地暖保压测试", "standard": "0.6MPa 保压24h不掉压", "checked": False},
                {"item": "回填表面平整无空鼓起砂", "standard": "误差≤3mm", "checked": False},
            ],
            "preds": ["mep_acceptance"],
            "succs": ["waterproofing"],
        },
        "cabinet_first_measure": {
            "stage": "量房设计",
            "title": "橱柜与全屋定制初测及水电图输出",
            "duration": 3,
            "order_index": 3,
            "design": "橱柜设计师上门初测，出具厨房水电点位图（电位/水位/止逆阀高度）。",
            "materials": ["橱柜水电点位图"],
            "cautions": "厨房强电插座尽量避开水槽正下方及燃气管道附近（间距≥30cm）。",
            "checklist": [{"item": "厨房水电点位图交付工长", "standard": "标明距地高度与间距", "checked": False}],
            "preds": ["appliance_plan"],
            "succs": ["mep_briefing"],
        },
        "cabinet_final_measure": {
            "stage": "瓦工铺贴",
            "title": "全屋定制与橱柜、木门最终复尺",
            "duration": 2,
            "order_index": 14,
            "design": "瓦工贴砖完成且地面标高确定后，约定制设计师、木门商家上门最终复尺下单生产。",
            "materials": ["复尺确认单", "定制花色/五金确认"],
            "cautions": "定制生产周期通常30-45天，复尺越早下单越不耽误后期入住！",
            "checklist": [{"item": "厨房贴砖后橱柜复尺下单", "standard": "确认台面厚度与电器开孔", "checked": False}],
            "preds": ["tiling"],
            "succs": ["custom_cabinet_install"],
        },
        "custom_cabinet_install": {
            "stage": "主材定制安装",
            "title": "橱柜、全屋定制柜体及台面安装",
            "duration": 4,
            "order_index": 19,
            "design": "橱柜、衣柜、浴室柜进场组装与台面安装（含嵌入式电器复核）。",
            "materials": ["环保板材柜体", "五金铰链拉篮", "石英石/岩板台面"],
            "cautions": "现场盯着开孔位置（烟管孔、燃气孔、台盆孔），安装后及时检查墙体地面有无磕碰。",
            "checklist": [{"item": "柜门缝隙均匀、铰链阻尼顺畅", "standard": "门缝≤2mm", "checked": False}],
            "preds": ["flooring_doors", "cabinet_final_measure"],
            "succs": ["lights_sanitary_install"],
        },
        "balcony_window_measure": {
            "stage": "拆改砌筑",
            "title": "封阳台封窗精准复尺与型材下单",
            "duration": 2,
            "order_index": 5,
            "design": "核对断桥铝型材系列、壁厚(≥1.8mm)、玻璃配置、立柱加强与窗帘盒避让尺寸。",
            "materials": ["封窗深化图纸"],
            "cautions": "拆改完成后即可下单，以免卡住瓦工阳台贴砖进度。",
            "checklist": [{"item": "型材壁厚、隔热条与玻璃配置写入合同", "standard": "壁厚≥1.8mm", "checked": False}],
            "preds": ["demolition"],
            "succs": ["balcony_window_install"],
        },
        "balcony_window_install": {
            "stage": "防水工程",
            "title": "封阳台封窗安装与淋水防渗验收",
            "duration": 2,
            "order_index": 12,
            "design": "在瓦工贴砖前完成外窗框固定、发泡胶填充、外侧耐候密封胶及加强立柱安装。",
            "materials": ["断桥铝窗框及玻璃", "室外耐候密封胶"],
            "cautions": "必须在贴阳台墙砖前装窗；室外严禁用普通室内玻璃胶。",
            "checklist": [{"item": "高压淋水试验检查渗漏", "standard": "持续淋水30分钟内侧无渗水", "checked": False}],
            "preds": ["balcony_window_measure", "waterproofing"],
            "succs": ["tiling"],
        },
    }

    existing_deps = {
        (d.predecessor_id, d.successor_id)
        for d in db.query(TaskDependency).filter(TaskDependency.project_id == project.id).all()
    }

    for code, should_enable in desired_by_code.items():
        if code in by_code:
            t = by_code[code]
            if not should_enable and t.status in ("pending", "ready"):
                t.status = "skipped"
                toggled += 1
            elif should_enable and t.status == "skipped":
                t.status = "pending"
                toggled += 1
        elif should_enable and code in OPTIONAL_INSERT_SPECS:
            sp = OPTIONAL_INSERT_SPECS[code]
            new_t = Task(
                project_id=project.id,
                code=code,
                stage=sp["stage"],
                title=sp["title"],
                status="pending",
                order_index=sp["order_index"],
                duration_days=sp["duration"],
                design_notes=sp["design"],
                materials_spec=sp["materials"],
                construction_notes=sp["cautions"],
                acceptance_checklist=sp["checklist"],
            )
            db.add(new_t)
            db.flush()
            by_code[code] = new_t
            toggled += 1

    # Wire missing edges for newly added tasks
    for code, should_enable in desired_by_code.items():
        if should_enable and code in by_code and code in OPTIONAL_INSERT_SPECS:
            cur_t = by_code[code]
            sp = OPTIONAL_INSERT_SPECS[code]
            for p_code in sp["preds"]:
                if p_code in by_code and (by_code[p_code].id, cur_t.id) not in existing_deps:
                    buf = 10 if (p_code == "balcony_window_measure" and code == "balcony_window_install") else 0
                    db.add(TaskDependency(project_id=project.id, predecessor_id=by_code[p_code].id, successor_id=cur_t.id, buffer_days=buf))
                    existing_deps.add((by_code[p_code].id, cur_t.id))
            for s_code in sp["succs"]:
                if s_code in by_code and (cur_t.id, by_code[s_code].id) not in existing_deps:
                    db.add(TaskDependency(project_id=project.id, predecessor_id=cur_t.id, successor_id=by_code[s_code].id, buffer_days=0))
                    existing_deps.add((cur_t.id, by_code[s_code].id))

    db.commit()
    return {"toggled": toggled}
