import io
from pathlib import Path
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.database as db_mod
from app.config import settings
from app.main import app


def test_end_to_end_mvp_flows(tmp_path: Path, monkeypatch):
    test_db = tmp_path / "test_reno.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)

    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)

    with TestClient(app) as client:
        # 1. Health check & default seeded project
        r = client.get("/api/health")
        assert r.status_code == 200
        projects = client.get("/api/projects").json()
        assert len(projects) >= 1
        pid = projects[0]["id"]

        # 2. Tasks & DAG dependency order
        tasks_payload = client.get(f"/api/projects/{pid}/tasks").json()
        tasks = tasks_payload["tasks"]
        deps = tasks_payload["dependencies"]
        assert len(tasks) >= 15
        assert len(deps) >= 10
        first_task = next(t for t in tasks if t["code"] == "measure_design")
        assert first_task["status"] == "ready"
        assert first_task["planned_start"] is not None

        # Complete measure_design -> appliance_plan & demolition become ready
        upd = client.patch(f"/api/tasks/{first_task['id']}", json={"status": "accepted"})
        assert upd.status_code == 200
        tasks_after = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
        app_plan = next(t for t in tasks_after if t["code"] == "appliance_plan")
        assert app_plan["status"] == "ready"

        # 3. Appliances & dimension check
        rooms = client.get(f"/api/projects/{pid}/rooms").json()
        kitchen = next(rm for rm in rooms if rm["name"] == "厨房")
        oversized = client.post(
            f"/api/projects/{pid}/appliances",
            json={
                "room_id": kitchen["id"],
                "category": "大家电",
                "name": "超宽对开门冰箱",
                "dimensions": {"width_mm": 980, "depth_mm": 650, "height_mm": 1900, "clearance_side_mm": 20},
                "lead_time_days": 5,
            },
        )
        assert oversized.status_code == 200
        assert oversized.json()["dimension_check_result"]["status"] == "fail"

        # 4. Site inspection photo + auto-created high-risk rectification blocks payment
        demolition = next(t for t in tasks_after if t["code"] == "demolition")
        inspect_resp = client.post(
            f"/api/projects/{pid}/inspections/analyze",
            data={"task_id": str(demolition["id"]), "room_id": str(kitchen["id"]), "user_note": "发现承重墙横槽开得太深，严重开裂隐患"},
            files={"files": ("site.jpg", io.BytesIO(b"fake-jpeg-bytes"), "image/jpeg")},
        )
        assert inspect_resp.status_code == 200
        created_issues = inspect_resp.json()["created_issues"]
        assert len(created_issues) >= 1

        # Create high-severity issue tied to demolition and confirm milestone pay is blocked
        high_issue = client.post(
            f"/api/projects/{pid}/rectifications",
            json={"task_id": demolition["id"], "room_id": kitchen["id"], "title": "过梁缺失", "severity": "high"},
        ).json()
        budget_data = client.get(f"/api/projects/{pid}/budget").json()
        first_ms = budget_data["milestones"][0]
        pay_blocked = client.post(f"/api/milestones/{first_ms['id']}/pay")
        assert pay_blocked.status_code == 409

        # Close high-severity issue with verification photo -> unblocks milestone
        verify_resp = client.post(
            f"/api/rectifications/{high_issue['id']}/verify",
            data={"status": "closed"},
            files={"files": ("fixed.jpg", io.BytesIO(b"fixed-jpeg"), "image/jpeg")},
        )
        assert verify_resp.status_code == 200
        assert verify_resp.json()["status"] == "closed"

        # 5. Hidden work archive & Q&A
        hw = client.post(
            f"/api/projects/{pid}/hidden-works",
            data={"room_id": str(kitchen["id"]), "stage": "水电改造", "wall_orientation": "北墙", "title": "厨房北墙冷热水管走向", "notes": "左热右冷离地45cm"},
            files={"file": ("pipe.jpg", io.BytesIO(b"pipe-jpeg"), "image/jpeg")},
        )
        assert hw.status_code == 200
        q_resp = client.post(f"/api/projects/{pid}/hidden-works/query", json={"question": "厨房北墙下面有水管吗？"})
        assert q_resp.status_code == 200
        assert hw.json()["id"] in q_resp.json()["matched_archive_ids"]

        # 6. Quick note & Quote audit & Public share link
        qn = client.post(f"/api/projects/{pid}/quick-note?commit=true", json={"text": "今天买厨房瓷砖花了 4200 元"})
        assert qn.status_code == 200
        assert qn.json()["committed"]["type"] == "budget_item"

        qa = client.post(
            f"/api/projects/{pid}/quote-audits",
            data={"title": "半包报价单初审", "raw_text": "水电改造按实际发生结算，电线未写明品牌。"},
        )
        assert qa.status_code == 200
        assert len(qa.json()["audit"]["risk_items"]) >= 1

        share = client.post(f"/api/projects/{pid}/shares", json={"title": "工长整改清单", "valid_days": 3}).json()
        pub = client.get(f"/api/share/{share['token']}")
        assert pub.status_code == 200
        assert len(pub.json()["issues"]) >= 1

        # 7. Design documents (floor plan / balcony window specs) & Material pricing
        doc_resp = client.post(
            f"/api/projects/{pid}/documents",
            data={
                "doc_type": "封阳台封窗资料",
                "title": "南阳台封窗配置方案",
                "version": "v2",
                "specs_json": '{"profile_series": "108断桥铝", "wall_thickness_mm": "1.8", "glass": "5+20A+5 Low-E", "area_sqm": "12.5"}',
                "notes": "加装3根转角立柱，室外打耐候密封胶",
            },
            files={"file": ("balcony.pdf", io.BytesIO(b"%PDF-1.4 fake"), "application/pdf")},
        )
        assert doc_resp.status_code == 200
        assert doc_resp.json()["specs"]["profile_series"] == "108断桥铝"
        docs_list = client.get(f"/api/projects/{pid}/documents?doc_type=封阳台封窗资料").json()
        assert len(docs_list) == 1

        mat_resp = client.post(
            f"/api/projects/{pid}/materials",
            json={
                "category": "门窗",
                "name": "主卧断桥铝内开内倒窗",
                "brand_spec": "108系列 1.8mm 好博五金",
                "unit": "㎡",
                "quantity": 6.5,
                "unit_price": 920,
                "extra_fee": 600,
                "status": "已付定金",
                "paid_amount": 3000,
                "supplier": "XX门窗旗舰店",
            },
        )
        assert mat_resp.status_code == 200
        assert mat_resp.json()["total_price"] == 6580.0
        mats_summary = client.get(f"/api/projects/{pid}/materials").json()
        assert mats_summary["summary"]["by_category"]["门窗"] >= 6580.0

        # 8. P0: Balcony window DAG tasks, unified budget rollup, sync-material, API key masking, auth & daily digest
        assert any(t["code"] == "balcony_window_measure" for t in tasks)
        assert any(t["code"] == "balcony_window_install" for t in tasks)

        unified_budget = client.get(f"/api/projects/{pid}/budget").json()
        assert unified_budget["summary"]["total_contract"] >= 6580.0
        assert any(row["category"] == "门窗" for row in unified_budget["category_rollup"])

        appliances = client.get(f"/api/projects/{pid}/appliances").json()
        sync_resp = client.post(f"/api/appliances/{appliances[0]['id']}/sync-material")
        assert sync_resp.status_code == 200

        # API key masking and preservation
        patched = client.patch(
            f"/api/projects/{pid}",
            json={"ai_config": {"provider": "gemini", "gemini_api_key": "AIzaSecretTestKey9999"}},
        )
        assert patched.status_code == 200
        assert patched.json()["ai_config"]["gemini_api_key"] == ""
        assert patched.json()["ai_config"]["has_gemini_key"] is True
        assert patched.json()["ai_config"]["gemini_api_key_masked"] == "AIza****9999"

        # Digest trigger
        digest = client.post(f"/api/projects/{pid}/daily-digest")
        assert digest.status_code == 200
        assert "今日装修日报" in digest.json()["title"]

        # Auth enable, cookie logout, 401 guard, login, and public share bypass
        setup_auth = client.post(
            "/api/auth/setup",
            json={"enabled": True, "owner_passcode": "home123", "member_passcode": "fam456"},
        )
        assert setup_auth.status_code == 200
        # Cookie set by setup_auth works for browser/<img> requests; clearing via logout triggers 401
        assert client.get(f"/api/projects/{pid}").status_code == 200
        assert client.post("/api/auth/logout").status_code == 200
        assert client.get(f"/api/projects/{pid}").status_code == 401
        assert client.get(f"/api/share/{share['token']}").status_code == 200

        login_member_resp = client.post("/api/auth/login", json={"passcode": "fam456"})
        login_member = login_member_resp.json()
        assert login_member["role"] == "member"
        client.cookies.clear()  # Test explicit Bearer token paths without leftover cookie
        # Member can read projects but cannot update owner settings
        assert (
            client.get(
                f"/api/projects/{pid}",
                headers={"Authorization": f"Bearer {login_member['access_token']}"},
            ).status_code
            == 200
        )
        assert (
            client.patch(
                f"/api/projects/{pid}",
                json={"city": "杭州"},
                headers={"Authorization": f"Bearer {login_member['access_token']}"},
            ).status_code
            == 403
        )

        # Member is blocked from owner-only mutations (payment, share links, delete, budget)
        member_headers = {"Authorization": f"Bearer {login_member['access_token']}"}
        assert client.post(f"/api/milestones/{first_ms['id']}/pay", headers=member_headers).status_code == 403
        assert (
            client.post(
                f"/api/projects/{pid}/shares",
                json={"title": "未授权分享", "valid_days": 1},
                headers=member_headers,
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/projects/{pid}/budget/items",
                json={"category": "主材", "item_name": "测试"},
                headers=member_headers,
            ).status_code
            == 403
        )
        assert client.delete(f"/api/materials/{mat_resp.json()['id']}", headers=member_headers).status_code == 403
        assert client.delete(f"/api/documents/{doc_resp.json()['id']}", headers=member_headers).status_code == 403

        # Uploads are protected when auth is enabled, but issue photos work via share_token
        doc_url = doc_resp.json()["file_url"]
        assert client.get(doc_url).status_code == 401
        assert client.get(doc_url, headers=member_headers).status_code == 200
        assert client.get(f"{doc_url}?share_token={share['token']}").status_code == 401

        shared_issue_img = pub.json()["issues"][0]["before_images"][0]
        assert "?share_token=" in shared_issue_img
        assert client.get(shared_issue_img.split("?")[0]).status_code == 401
        assert client.get(shared_issue_img).status_code == 200

        # Owner setup preserves member passcode when left blank, and clears only with clear_member_passcode=True
        login_owner = client.post("/api/auth/login", json={"passcode": "home123"}).json()
        assert login_owner["role"] == "owner"
        owner_headers = {"Authorization": f"Bearer {login_owner['access_token']}"}
        keep_member = client.post(
            "/api/auth/setup",
            json={"enabled": True, "owner_passcode": "", "member_passcode": ""},
            headers=owner_headers,
        )
        assert keep_member.status_code == 200
        assert keep_member.json()["has_member_passcode"] is True

        clear_member = client.post(
            "/api/auth/setup",
            json={"enabled": True, "owner_passcode": "", "member_passcode": "", "clear_member_passcode": True},
            headers=owner_headers,
        )
        assert clear_member.status_code == 200
        assert clear_member.json()["has_member_passcode"] is False
        assert client.post("/api/auth/login", json={"passcode": "fam456"}).status_code == 401


def test_webhook_ssrf_guard():
    from app.services.notifier import is_safe_webhook_url

    assert is_safe_webhook_url("http://open.feishu.cn/open-apis/bot/v2/hook/abc") is False
    assert is_safe_webhook_url("https://localhost/hook") is False
    assert is_safe_webhook_url("https://127.0.0.1/hook") is False
    assert is_safe_webhook_url("https://192.168.1.10/hook") is False
    assert is_safe_webhook_url("https://169.254.169.254/latest/meta-data/") is False
    assert is_safe_webhook_url("https://open.feishu.cn/open-apis/bot/v2/hook/abc") is True


def test_three_table_boundaries_and_dedup(tmp_path: Path, monkeypatch):
    test_db = tmp_path / "test_finance.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)

    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)

    with TestClient(app) as client:
        pid = client.get("/api/projects").json()[0]["id"]

        # 1. Compare group deduplication in MaterialPriceItem + Budget rollup
        before_budget = client.get(f"/api/projects/{pid}/budget").json()
        base_comparing = before_budget["summary"]["total_comparing"]
        base_contract = before_budget["summary"]["total_contract"]

        q1 = client.post(
            f"/api/projects/{pid}/materials",
            json={
                "category": "门窗",
                "compare_group": "书房系统窗",
                "name": "书房系统窗-A商家",
                "unit": "项",
                "quantity": 1,
                "unit_price": 10000,
                "status": "比价中",
            },
        ).json()
        q2 = client.post(
            f"/api/projects/{pid}/materials",
            json={
                "category": "门窗",
                "compare_group": "书房系统窗",
                "name": "书房系统窗-B商家",
                "unit": "项",
                "quantity": 1,
                "unit_price": 14000,
                "status": "比价中",
            },
        ).json()

        mid_budget = client.get(f"/api/projects/{pid}/budget").json()
        # Two quotes (10000 & 14000) in same compare_group only add average 12000, NOT 24000
        assert mid_budget["summary"]["total_comparing"] == round(base_comparing + 12000.0, 2)

        # Select q1 as winner -> q2 automatically marked 已淘汰, projected switches from +12000 comparing to +10000 confirmed
        sel = client.post(f"/api/materials/{q1['id']}/select").json()
        assert sel["selected"]["status"] == "已定未付"
        assert q2["id"] in sel["eliminated_ids"]

        after_select_budget = client.get(f"/api/projects/{pid}/budget").json()
        assert after_select_budget["summary"]["total_comparing"] == base_comparing
        assert after_select_budget["summary"]["total_contract"] == round(base_contract + 10000.0, 2)

        # 2. included_in_budget=False excludes reference item even when marked 已结清
        client.post(
            f"/api/projects/{pid}/materials",
            json={
                "category": "辅料",
                "name": "半包电线抽检备查",
                "unit": "项",
                "quantity": 1,
                "unit_price": 3500,
                "paid_amount": 3500,
                "status": "已结清",
                "included_in_budget": False,
            },
        )
        after_excl = client.get(f"/api/projects/{pid}/budget").json()
        assert after_excl["summary"]["total_contract"] == after_select_budget["summary"]["total_contract"]
        assert after_excl["summary"]["excluded_materials_count"] >= 1

        # 3. 1-to-1 Appliance <-> Material sync persists across renames and price updates
        app_id = client.get(f"/api/projects/{pid}/appliances").json()[0]["id"]
        sync1 = client.post(f"/api/appliances/{app_id}/sync-material").json()
        mat_id = sync1["material_item"]["id"]

        patched_app = client.patch(
            f"/api/appliances/{app_id}",
            json={"name": "西门子嵌入式洗碗机（改名后）", "price_actual": 6299, "status": "ordered"},
        ).json()
        assert patched_app["synced_material_id"] == mat_id
        assert patched_app["synced_material_total"] == 6299.0
        assert patched_app["synced_material_status"] == "已付定金"

        # Calling sync-material again updates the same material row without creating a duplicate
        sync2 = client.post(f"/api/appliances/{app_id}/sync-material").json()
        assert sync2["created"] is False
        assert sync2["material_item"]["id"] == mat_id

        # 4. Duplicate warning detection + move-to-materials + quick-note?target=material
        dup_budget = client.post(
            f"/api/projects/{pid}/budget/items",
            json={
                "category": "门窗",
                "item_name": "书房系统窗-A商家",
                "budget_amount": 10000,
                "contract_amount": 10000,
                "paid_amount": 5000,
            },
        ).json()
        with_warn = client.get(f"/api/projects/{pid}/budget").json()
        assert any(w["budget_item_id"] == dup_budget["id"] for w in with_warn["duplicate_warnings"])

        # Move an ad-hoc budget item to materials
        adhoc = client.post(
            f"/api/projects/{pid}/budget/items",
            json={"category": "主材", "item_name": "阳台花砖自购", "contract_amount": 1800, "paid_amount": 1800},
        ).json()
        moved = client.post(f"/api/budget/items/{adhoc['id']}/move-to-materials")
        assert moved.status_code == 200
        assert moved.json()["material_item"]["total_price"] == 1800.0
        assert client.delete(f"/api/budget/items/{adhoc['id']}").status_code == 404

        qn_mat = client.post(
            f"/api/projects/{pid}/quick-note?commit=true&target=material",
            json={"text": "今天买全屋开关插座花了 1850 元"},
        )
        assert qn_mat.status_code == 200
        assert qn_mat.json()["committed"]["type"] == "material_item"

        # 5. Renovation ideas: quick-note -> idea, upload with image, DAG briefing reminder, apply-to-task
        qn_idea = client.post(
            f"/api/projects/{pid}/quick-note?commit=true",
            json={"text": "跟邻居聊天学到个巧思：主卫壁龛底部向外留坡度防积水"},
        )
        assert qn_idea.status_code == 200
        assert qn_idea.json()["committed"]["type"] == "idea"

        tasks_list = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
        first_ready = next(t for t in tasks_list if t["status"] == "ready")
        idea_resp = client.post(
            f"/api/projects/{pid}/ideas",
            data={
                "title": "过门石改通铺瓷砖加金属压条",
                "category": "颜值细节",
                "source": "设计师交流",
                "linked_task_id": str(first_ready["id"]),
                "content": "瓦工前确认通铺排版起点，避免多处拼接过门石。",
                "tags": "瓷砖,通铺",
                "status": "决定采用",
            },
            files={"files": ("idea.jpg", io.BytesIO(b"idea-jpeg"), "image/jpeg")},
        )
        assert idea_resp.status_code == 200
        idea_id = idea_resp.json()["id"]
        assert len(idea_resp.json()["image_urls"]) == 1

        # Edit idea metadata, append image
        edited_idea = client.patch(
            f"/api/ideas/{idea_id}",
            json={"title": "过门石改通铺瓷砖加极窄金属条", "category": "施工工艺", "tags": ["瓷砖", "通铺", "极窄收边"]},
        )
        assert edited_idea.status_code == 200
        assert edited_idea.json()["title"] == "过门石改通铺瓷砖加极窄金属条"
        assert edited_idea.json()["category"] == "施工工艺"

        added_img = client.post(
            f"/api/ideas/{idea_id}/images",
            files={"files": ("idea2.jpg", io.BytesIO(b"idea2-jpeg"), "image/jpeg")},
        )
        assert added_img.status_code == 200
        assert len(added_img.json()["image_urls"]) == 2

        digest_with_idea = client.post(f"/api/projects/{pid}/daily-digest")
        assert digest_with_idea.status_code == 200
        assert "过门石改通铺瓷砖加极窄金属条" in digest_with_idea.json()["body"]

        applied = client.post(f"/api/ideas/{idea_id}/apply-to-task")
        assert applied.status_code == 200
        assert applied.json()["idea"]["status"] == "已交底落地"

        updated_task = next(
            t for t in client.get(f"/api/projects/{pid}/tasks").json()["tasks"] if t["id"] == first_ready["id"]
        )
        assert "过门石改通铺瓷砖加极窄金属条" in updated_task["construction_notes"]

        # 6. AI model sync (Gemini 4 presets) + token quota guard & usage log
        sync_preset = client.post(
            f"/api/projects/{pid}/ai-models/sync",
            json={"provider": "gemini"},
        )
        assert sync_preset.status_code == 200
        model_ids = [m["id"] for m in sync_preset.json()["models"]]
        assert "gemini-4-carbon" in model_ids
        assert "gemini-4-neon" in model_ids

        # Configure quota limits
        quota_patch = client.patch(
            f"/api/projects/{pid}",
            json={
                "ai_config": {
                    "provider": "gemini",
                    "gemini_api_key": "AIzaFakeKey12345678",
                    "gemini_model": "gemini-4-neon",
                    "daily_token_limit": 1000,
                    "monthly_token_limit": 5000,
                    "daily_call_limit": 5,
                    "max_output_tokens": 1024,
                }
            },
        )
        assert quota_patch.status_code == 200
        assert quota_patch.json()["ai_config"]["daily_token_limit"] == 1000
        assert quota_patch.json()["ai_config"]["gemini_model"] == "gemini-4-neon"

        # Seed usage exceeding daily_token_limit -> quick-note must short-circuit to demo_fallback with quota notice
        from app.models import AiUsageLog

        with TestingSession() as s:
            s.add(
                AiUsageLog(
                    project_id=pid,
                    feature="inspection",
                    provider="gemini",
                    model="gemini-4-neon",
                    prompt_tokens=800,
                    completion_tokens=400,
                    total_tokens=1200,
                )
            )
            s.commit()

        usage_res = client.get(f"/api/projects/{pid}/ai-usage")
        assert usage_res.status_code == 200
        assert usage_res.json()["today_tokens"] == 1200
        assert usage_res.json()["limits"]["daily_token_limit"] == 1000

        blocked_qn = client.post(
            f"/api/projects/{pid}/quick-note?commit=false",
            json={"text": "客厅地砖买了一批花了 3000 元"},
        )
        assert blocked_qn.status_code == 200
        assert blocked_qn.json()["parsed"]["provider_used"] == "demo_fallback"
        assert "上限" in blocked_qn.json()["parsed"]["fallback_reason"]

        # 7. Active Project edit (with schedule recalculation) and cascade delete protection
        second_res = client.post(
            "/api/projects",
            json={
                "name": "待编辑与删除测试房",
                "city": "武汉",
                "area_sqm": 118.0,
                "house_type": "毛坯新房",
                "renovation_mode": "半包",
                "current_phase": "量房设计中",
                "start_date": "2026-04-01",
                "total_budget": 180000.0,
            },
        )
        assert second_res.status_code == 200
        pid2 = second_res.json()["id"]
        before_tasks = client.get(f"/api/projects/{pid2}/tasks").json()["tasks"]
        assert len(before_tasks) >= 15
        before_start = next(t["planned_start"] for t in before_tasks if t["code"] == "measure_design")

        edit_res = client.patch(
            f"/api/projects/{pid2}",
            json={
                "name": "武汉光谷新居（已更新）",
                "current_phase": "水电改造中",
                "total_budget": 245000.0,
                "start_date": "2026-05-10",
            },
        )
        assert edit_res.status_code == 200
        assert edit_res.json()["name"] == "武汉光谷新居（已更新）"
        assert edit_res.json()["current_phase"] == "水电改造中"
        assert edit_res.json()["total_budget"] == 245000.0
        after_tasks = client.get(f"/api/projects/{pid2}/tasks").json()["tasks"]
        after_start = next(t["planned_start"] for t in after_tasks if t["code"] == "measure_design")
        assert after_start != before_start

        del_res = client.delete(f"/api/projects/{pid2}")
        assert del_res.status_code == 200
        assert del_res.json()["deleted_id"] == pid2
        assert client.get(f"/api/projects/{pid2}").status_code == 404

        from app.models import Task

        with TestingSession() as s:
            assert s.query(Task).filter(Task.project_id == pid2).count() == 0

        remaining = client.get("/api/projects").json()
        assert len(remaining) == 1
        sole_del = client.delete(f"/api/projects/{remaining[0]['id']}")
        assert sole_del.status_code == 400


def test_p1_workflow_closure(tmp_path: Path, monkeypatch):
    test_db = tmp_path / "test_p1.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)

    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)

    with TestClient(app) as client:
        pid = client.get("/api/projects").json()[0]["id"]
        tasks = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
        rooms = client.get(f"/api/projects/{pid}/rooms").json()
        kitchen = next(r for r in rooms if r["name"] == "厨房")
        demolition = next(t for t in tasks if t["code"] == "demolition")

        # 1. Task acceptance blocks on open high-risk rectification issue and unblocks once closed
        high_iss = client.post(
            f"/api/projects/{pid}/rectifications",
            json={"task_id": demolition["id"], "room_id": kitchen["id"], "title": "砌墙未植筋", "severity": "high"},
        ).json()
        blocked = client.patch(f"/api/tasks/{demolition['id']}", json={"status": "accepted"})
        assert blocked.status_code == 409

        close_res = client.post(
            f"/api/rectifications/{high_iss['id']}/verify",
            data={"status": "closed"},
            files={"files": ("rebar.jpg", io.BytesIO(b"jpeg-bytes"), "image/jpeg")},
        )
        assert close_res.status_code == 200
        unblocked = client.patch(f"/api/tasks/{demolition['id']}", json={"status": "accepted"})
        assert unblocked.status_code == 200
        assert unblocked.json()["status"] == "accepted"

        # 2. Quick-note photo upload + persist to rectification / idea
        up = client.post(
            f"/api/projects/{pid}/quick-note/upload",
            files={"files": ("snap.jpg", io.BytesIO(b"snap-bytes"), "image/jpeg")},
        )
        assert up.status_code == 200
        urls = up.json()["image_urls"]
        assert len(urls) == 1

        qn_issue = client.post(
            f"/api/projects/{pid}/quick-note?commit=true&target=rectification",
            json={"text": "随手拍阳台地面开裂", "image_urls": urls},
        )
        assert qn_issue.status_code == 200
        assert qn_issue.json()["committed"]["type"] == "rectification_issue"
        issues = client.get(f"/api/projects/{pid}/rectifications").json()
        matched_issue = next(i for i in issues if i["id"] == qn_issue.json()["committed"]["id"])
        assert matched_issue["before_images"] == urls

        qn_idea = client.post(
            f"/api/projects/{pid}/quick-note?commit=true&target=idea",
            json={"text": "玄关底部悬空留灯带参考", "image_urls": urls},
        )
        assert qn_idea.status_code == 200
        assert qn_idea.json()["committed"]["type"] == "idea"

        # 3. Appliance create with price/model -> edit dimensions -> delete
        app_res = client.post(
            f"/api/projects/{pid}/appliances",
            json={
                "room_id": kitchen["id"],
                "category": "大家电",
                "name": "超窄双门冰箱",
                "brand_model": "海尔 BCD-480",
                "price_budget": 5500,
                "price_actual": 5199,
                "dimensions": {"width_mm": 980, "depth_mm": 650, "height_mm": 1850, "clearance_side_mm": 10},
            },
        ).json()
        assert app_res["price_actual"] == 5199
        assert app_res["dimension_check_result"]["status"] == "fail"

        patched_app = client.patch(
            f"/api/appliances/{app_res['id']}",
            json={"dimensions": {"width_mm": 750, "depth_mm": 620, "height_mm": 1850, "clearance_side_mm": 10}},
        ).json()
        assert patched_app["dimension_check_result"]["status"] in ("pass", "warning")
        assert client.delete(f"/api/appliances/{app_res['id']}").status_code == 200


def test_p2_ai_test_and_scoped_shares(tmp_path: Path, monkeypatch):
    test_db = tmp_path / "test_p2.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)

    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)

    with TestClient(app) as client:
        pid = client.get("/api/projects").json()[0]["id"]
        rooms = client.get(f"/api/projects/{pid}/rooms").json()
        tasks = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
        kitchen = next(r for r in rooms if r["name"] == "厨房")
        living = next(r for r in rooms if r["name"] != "厨房")
        t1 = tasks[0]
        t2 = tasks[1]

        # 1. AI connectivity probe
        demo_test = client.post(f"/api/projects/{pid}/ai-test", json={"provider": "demo"})
        assert demo_test.status_code == 200
        assert demo_test.json()["ok"] is True
        assert demo_test.json()["provider"] == "demo"

        missing_key = client.post(
            f"/api/projects/{pid}/ai-test",
            json={"provider": "gemini", "gemini_api_key": "", "gemini_model": "gemini-4-neon"},
        )
        assert missing_key.status_code == 200
        assert missing_key.json()["ok"] is False
        assert "Key" in missing_key.json()["error"]

        # 2. Scoped share links (room_id / task_id) + query filtering
        client.post(
            f"/api/projects/{pid}/rectifications",
            json={"room_id": kitchen["id"], "task_id": t1["id"], "title": "厨房烟道止逆阀漏风", "severity": "high"},
        )
        client.post(
            f"/api/projects/{pid}/rectifications",
            json={"room_id": living["id"], "task_id": t2["id"], "title": "客厅踢脚线缝隙", "severity": "medium"},
        )

        kitchen_share = client.post(
            f"/api/projects/{pid}/shares",
            json={"title": "厨房整改单", "room_id": kitchen["id"], "valid_days": 3},
        ).json()
        assert kitchen_share["room_id"] == kitchen["id"]

        pub_kitchen = client.get(f"/api/share/{kitchen_share['token']}").json()
        assert len(pub_kitchen["issues"]) == 1
        assert pub_kitchen["issues"][0]["title"] == "厨房烟道止逆阀漏风"
        assert str(t1["id"]) in pub_kitchen["tasks"]

        all_share = client.post(
            f"/api/projects/{pid}/shares",
            json={"title": "全屋整改单", "valid_days": 3},
        ).json()
        filtered_by_task = client.get(f"/api/share/{all_share['token']}?task_id={t2['id']}").json()
        assert len(filtered_by_task["issues"]) == 1
        assert filtered_by_task["issues"][0]["title"] == "客厅踢脚线缝隙"


def test_smart_home_module_and_budget_sync(tmp_path: Path, monkeypatch):
    test_db = tmp_path / "test_smart.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)

    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)

    with TestClient(app) as client:
        pid = client.get("/api/projects").json()[0]["id"]
        rooms = client.get(f"/api/projects/{pid}/rooms").json()
        tasks = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
        living = next(r for r in rooms if r["name"] == "客厅餐厅")
        mep = next(t for t in tasks if t["code"] == "mep_briefing")

        base_budget = client.get(f"/api/projects/{pid}/budget").json()["summary"]
        base_contract = base_budget["total_contract"]
        base_paid = base_budget["total_paid"]
        base_comparing = base_budget["total_comparing"]

        # 1. Create Smart Home Design Plan with blueprint image + design & commissioning fee
        plan_res = client.post(
            f"/api/projects/{pid}/smart-home/plans",
            data={
                "title": "全屋Aqara调光与网络拓扑方案",
                "ecosystem": "Aqara / 绿米",
                "wiring_mode": "全屋零火线 + Zigbee 3.0 + PoE/Matter",
                "version": "v1",
                "status": "水电交底中",
                "linked_task_id": str(mep["id"]),
                "design_fee": "800",
                "install_fee": "1200",
                "paid_amount": "500",
                "included_in_budget": "true",
                "wiring_requirements_json": '["全屋开关底盒预留零火线", "客厅电动窗帘盒留220V插座"]',
                "scenes_json": '[{"name":"回家模式","trigger":"门锁开锁","action":"玄关亮灯"}]',
                "notes": "弱电箱放在电视柜内散热位置",
            },
            files={"files": ("topology.png", io.BytesIO(b"fake-png"), "image/png")},
        )
        assert plan_res.status_code == 200
        plan = plan_res.json()
        assert len(plan["image_urls"]) == 1
        assert plan["synced_material_id"] is not None

        # Verify plan fee (2000 confirmed, 500 paid) synced into total renovation budget
        after_plan_budget = client.get(f"/api/projects/{pid}/budget").json()
        assert after_plan_budget["summary"]["total_contract"] == round(base_contract + 2000.0, 2)
        assert after_plan_budget["summary"]["total_paid"] == round(base_paid + 500.0, 2)
        assert any(row["category"] == "全屋智能" for row in after_plan_budget["category_rollup"])

        # Apply smart plan requirements directly to linked construction task
        applied = client.post(f"/api/smart-home/plans/{plan['id']}/apply-to-task")
        assert applied.status_code == 200
        assert applied.json()["plan"]["status"] == "点位已确认"
        updated_mep = next(t for t in client.get(f"/api/projects/{pid}/tasks").json()["tasks"] if t["id"] == mep["id"])
        assert "全屋Aqara调光与网络拓扑方案" in updated_mep["construction_notes"]

        # 2. Create Smart Home Devices (with brand, price, image) + compare group deduplication
        sw_res = client.post(
            f"/api/projects/{pid}/smart-home/devices",
            data={
                "plan_id": str(plan["id"]),
                "room_id": str(living["id"]),
                "category": "智能开关与面板",
                "name": "Z1 Pro 零火三键开关",
                "brand": "Aqara",
                "model": "Z1 Pro",
                "ecosystem": "Aqara / 绿米",
                "protocol": "Zigbee 3.0",
                "power_type": "需零火线(86底盒)",
                "unit": "个",
                "quantity": "10",
                "unit_price": "220",
                "install_fee": "0",
                "paid_amount": "1000",
                "status": "已付定金",
                "included_in_budget": "true",
                "supplier": "Aqara官方旗舰店",
            },
            files={"files": ("switch.jpg", io.BytesIO(b"fake-jpg"), "image/jpeg")},
        )
        assert sw_res.status_code == 200
        sw = sw_res.json()
        assert sw["brand"] == "Aqara"
        assert sw["total_price"] == 2200.0
        assert len(sw["image_urls"]) == 1

        # Missing gateway radar should flag Aqara Zigbee subdevice without gateway
        sh_mid = client.get(f"/api/projects/{pid}/smart-home").json()
        assert sh_mid["wiring_radar"]["neutral_wire_total"] == 10.0
        assert len(sh_mid["wiring_radar"]["missing_gateway_ecosystems"]) == 1
        assert sh_mid["wiring_radar"]["missing_gateway_ecosystems"][0]["ecosystem"] == "Aqara / 绿米"

        # Two competing smart door locks in compare_group
        lock1 = client.post(
            f"/api/projects/{pid}/smart-home/devices",
            data={
                "room_id": str(living["id"]),
                "category": "门锁与安防监控",
                "compare_group": "入户智能门锁",
                "name": "Aqara U200 门锁",
                "brand": "Aqara",
                "unit": "把",
                "quantity": "1",
                "unit_price": "2000",
                "status": "比价中",
            },
        ).json()
        lock2 = client.post(
            f"/api/projects/{pid}/smart-home/devices",
            data={
                "room_id": str(living["id"]),
                "category": "门锁与安防监控",
                "compare_group": "入户智能门锁",
                "name": "鹿客 S50M Pro",
                "brand": "鹿客",
                "unit": "把",
                "quantity": "1",
                "unit_price": "2600",
                "status": "比价中",
            },
        ).json()

        # Total comparing increases by avg (2000+2600)/2 = 2300, confirmed = base + 2000 (plan) + 2200 (switch)
        after_devs_budget = client.get(f"/api/projects/{pid}/budget").json()["summary"]
        assert after_devs_budget["total_contract"] == round(base_contract + 4200.0, 2)
        assert after_devs_budget["total_paid"] == round(base_paid + 1500.0, 2)
        assert after_devs_budget["total_comparing"] == round(base_comparing + 2300.0, 2)
        assert after_devs_budget["smart_home_total"] == 6500.0

        # Lock winning quote -> lock2 becomes 已淘汰, total_contract adds 2000, comparing drops by 2300
        win_res = client.post(f"/api/smart-home/devices/{lock1['id']}/select").json()
        assert win_res["selected"]["status"] == "已定未付"
        assert lock2["id"] in win_res["eliminated_ids"]

        after_win_budget = client.get(f"/api/projects/{pid}/budget").json()["summary"]
        assert after_win_budget["total_contract"] == round(base_contract + 6200.0, 2)
        assert after_win_budget["total_comparing"] == base_comparing

        # 3. Update device price -> updates budget immediately
        client.patch(f"/api/smart-home/devices/{sw['id']}", json={"quantity": 12, "paid_amount": 2640, "status": "已安装调试"})
        after_edit_budget = client.get(f"/api/projects/{pid}/budget").json()["summary"]
        # 12 * 220 = 2640 (was 2200 -> +440), paid +1640
        assert after_edit_budget["total_contract"] == round(base_contract + 6640.0, 2)
        assert after_edit_budget["total_paid"] == round(base_paid + 3140.0, 2)

        # 4. Delete device removes synced expense from total budget immediately
        assert client.delete(f"/api/smart-home/devices/{lock1['id']}").status_code == 200
        sh_after_del = client.get(f"/api/projects/{pid}/smart-home").json()
        assert all(d["id"] != lock1["id"] for d in sh_after_del["devices"])
        after_del_budget = client.get(f"/api/projects/{pid}/budget").json()["summary"]
        assert after_del_budget["total_contract"] == round(base_contract + 4640.0, 2)
        assert after_del_budget["smart_home_confirmed"] == 4640.0

        # 5. Bidirectional material edit syncs back to SmartHomeDevice
        mat_id = sw["synced_material_id"]
        mat_patch = client.patch(f"/api/materials/{mat_id}", json={"extra_fee": 100.0})
        assert mat_patch.status_code == 200
        assert mat_patch.json()["total_price"] == 2740.0
        sh_after_mat_patch = client.get(f"/api/projects/{pid}/smart-home").json()
        updated_sw = next(d for d in sh_after_mat_patch["devices"] if d["id"] == sw["id"])
        assert updated_sw["install_fee"] == 100.0
        assert updated_sw["total_price"] == 2740.0

        # 6. Preset import works cleanly and syncs into total projected budget
        preset_res = client.post(f"/api/projects/{pid}/smart-home/presets", json={"preset_key": "mijia_starter"})
        assert preset_res.status_code == 200
        assert preset_res.json()["created_devices_count"] >= 5
        after_preset_budget = client.get(f"/api/projects/{pid}/budget").json()["summary"]
        assert after_preset_budget["total_projected"] > after_del_budget["total_projected"]

        # 7. Delete plan removes plan fee while keeping devices
        assert client.delete(f"/api/smart-home/plans/{plan['id']}").status_code == 200
        after_plan_del_budget = client.get(f"/api/projects/{pid}/budget").json()["summary"]
        assert after_plan_del_budget["total_contract"] < after_preset_budget["total_contract"]


def test_attachment_formats_and_entity_attachments(tmp_path: Path, monkeypatch):
    test_db = tmp_path / "test_attachments.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)

    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)

    tiny_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02"
        b"\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    sample_pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
    sample_md = "# 水电施工规范\n\n- 零火线需全部到位\n- 本工程按实际发生结算存在增项风险\n".encode("utf-8")
    sample_html = "<!doctype html><html><body><h1>智能开关点位说明</h1><script>alert(1)</script></body></html>".encode("utf-8")

    try:
        with TestClient(app) as client:
            pid = client.get("/api/projects").json()[0]["id"]
            tasks = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
            first_task = tasks[0]

            # 1. DesignDocument accepts .md primary + .html & .pdf attachments
            doc_resp = client.post(
                f"/api/projects/{pid}/documents",
                data={"doc_type": "水电图", "title": "水电说明与预览包", "version": "v2"},
                files=[
                    ("file", ("spec.md", sample_md, "text/markdown")),
                    ("files", ("points.html", sample_html, "text/html")),
                    ("files", ("drawing.pdf", sample_pdf, "application/pdf")),
                ],
            )
            assert doc_resp.status_code == 200
            doc_data = doc_resp.json()
            assert doc_data["file_url"].endswith(".md")
            assert len(doc_data["attachments"]) == 2
            att_exts = {Path(a["url"]).suffix.lower() for a in doc_data["attachments"]}
            assert att_exts == {".html", ".pdf"}

            # 2. Serving headers: UTF-8 markdown, sandbox CSP for HTML, attachment download
            md_res = client.get(doc_data["file_url"])
            assert md_res.status_code == 200
            assert "text/markdown" in md_res.headers.get("content-type", "")
            assert md_res.headers.get("x-content-type-options") == "nosniff"
            assert "零火线" in md_res.text

            html_att = next(a for a in doc_data["attachments"] if a["url"].endswith(".html"))
            html_res = client.get(html_att["url"])
            assert html_res.status_code == 200
            assert "sandbox" in html_res.headers.get("content-security-policy", "")
            assert html_res.headers.get("x-content-type-options") == "nosniff"

            pdf_att = next(a for a in doc_data["attachments"] if a["url"].endswith(".pdf"))
            dl_res = client.get(f"{pdf_att['url']}?download=1&name=水电图纸.pdf")
            assert dl_res.status_code == 200
            assert "attachment;" in dl_res.headers.get("content-disposition", "")

            # 3. SmartHomePlan splits pasted/selected PNG into image_urls and .md/.pdf into attachments
            plan_resp = client.post(
                f"/api/projects/{pid}/smart-home/plans",
                data={"title": "全屋智能说明方案", "ecosystem": "Apple HomeKit"},
                files=[
                    ("files", ("paste-diagram.png", tiny_png, "image/png")),
                    ("files", ("scheme.md", sample_md, "text/markdown")),
                    ("files", ("manual.pdf", sample_pdf, "application/pdf")),
                ],
            )
            assert plan_resp.status_code == 200
            plan_data = plan_resp.json()
            assert len(plan_data["image_urls"]) == 1
            assert plan_data["image_urls"][0].endswith(".png")
            assert len(plan_data["attachments"]) == 2

            # 4. QuoteAudit extracts text from .md attachment for rule-based risk audit and saves attachment
            qa_resp = client.post(
                f"/api/projects/{pid}/quote-audits",
                data={"title": "Markdown报价说明书审核", "raw_text": ""},
                files=[("files", ("quote.md", sample_md, "text/markdown"))],
            )
            assert qa_resp.status_code == 200
            audit = qa_resp.json()["audit"]
            assert "按实际发生结算" in audit["raw_text"]
            assert len(audit["risk_items"]) >= 1
            assert len(audit["attachments"]) == 1
            assert audit["attachments"][0]["url"].endswith(".md")

            # 5. Quick-note upload separates pasted PNG and .pdf/.md attachments; commit + share link propagates share_token
            qn_up = client.post(
                f"/api/projects/{pid}/quick-note/upload",
                files=[
                    ("files", ("clipboard.png", tiny_png, "image/png")),
                    ("files", ("rectify-guide.html", sample_html, "text/html")),
                ],
            )
            assert qn_up.status_code == 200
            qn_payload = qn_up.json()
            assert len(qn_payload["image_urls"]) == 1
            assert len(qn_payload["attachments"]) == 1

            qn_commit = client.post(
                f"/api/projects/{pid}/quick-note?commit=true&target=rectification",
                json={
                    "text": "主卫水电开槽不规范需整改",
                    "image_urls": qn_payload["image_urls"],
                    "attachments": qn_payload["attachments"],
                },
            )
            assert qn_commit.status_code == 200

            share = client.post(f"/api/projects/{pid}/shares", json={"title": "含附件整改清单", "valid_days": 3}).json()
            pub = client.get(f"/api/share/{share['token']}").json()
            issue_with_att = next(i for i in pub["issues"] if len(i.get("attachments") or []) > 0)
            shared_att_url = issue_with_att["attachments"][0]["url"]
            assert f"share_token={share['token']}" in shared_att_url

            # 6. Generic /api/attachments/task/{id} attach & owner-only delete + share_token public upload access under auth
            task_att_res = client.post(
                f"/api/attachments/task/{first_task['id']}",
                files=[
                    ("files", ("checklist.md", sample_md, "text/markdown")),
                    ("files", ("blueprint.pdf", sample_pdf, "application/pdf")),
                ],
            )
            assert task_att_res.status_code == 200
            assert len(task_att_res.json()["attachments"]) == 2
            att_to_del = task_att_res.json()["attachments"][0]["url"]

            setup_auth = client.post(
                "/api/auth/setup",
                json={"enabled": True, "owner_passcode": "owner999", "member_passcode": "mem888"},
            )
            assert setup_auth.status_code == 200
            member_tok = client.post("/api/auth/login", json={"passcode": "mem888"}).json()["access_token"]
            owner_tok = client.post("/api/auth/login", json={"passcode": "owner999"}).json()["access_token"]
            client.cookies.clear()

            # Shared issue attachment remains readable via share_token even when auth is enabled
            assert client.get(shared_att_url).status_code == 200
            assert client.get(shared_att_url.split("?")[0]).status_code == 401

            # Member cannot delete entity attachment; Owner can
            assert (
                client.delete(
                    f"/api/attachments/task/{first_task['id']}?url={att_to_del}",
                    headers={"Authorization": f"Bearer {member_tok}"},
                ).status_code
                == 403
            )
            del_ok = client.delete(
                f"/api/attachments/task/{first_task['id']}?url={att_to_del}",
                headers={"Authorization": f"Bearer {owner_tok}"},
            )
            assert del_ok.status_code == 200
            assert len(del_ok.json()["attachments"]) == 1
    finally:
        app.dependency_overrides.clear()


def test_sqlite_missing_attachments_migration(tmp_path: Path, monkeypatch):
    from sqlalchemy import text

    old_db = tmp_path / "legacy.db"
    engine = create_engine(f"sqlite:///{old_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE tasks ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "project_id INTEGER NOT NULL, "
                "room_id INTEGER, "
                "code VARCHAR(64) DEFAULT '', "
                "stage VARCHAR(64) DEFAULT '', "
                "title VARCHAR(200) NOT NULL, "
                "status VARCHAR(32) DEFAULT 'pending', "
                "order_index INTEGER DEFAULT 1, "
                "duration_days INTEGER DEFAULT 5, "
                "notes TEXT DEFAULT ''"
                ")"
            )
        )
        conn.execute(text("INSERT INTO tasks (project_id, title) VALUES (1, '历史工序')"))

    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)
    db_mod.init_db()

    with engine.connect() as conn:
        cols = [row[1] for row in conn.execute(text("PRAGMA table_info(tasks)")).fetchall()]
        assert "attachments" in cols
        att_val = conn.execute(text("SELECT attachments FROM tasks WHERE title='历史工序'")).scalar()
        assert att_val == "[]"


def test_p0_security_rag_and_parsing(tmp_path: Path, monkeypatch):
    import zipfile
    from app.services.auth import _LOGIN_FAILURES
    from app.services.knowledge_base import retrieve_relevant_knowledge
    from app.services.notifier import is_safe_outbound_url
    from app.services.storage import extract_text_preview_from_file

    # 1. Outbound SSRF check (allow_local toggle + metadata IP blocking)
    assert is_safe_outbound_url("http://169.254.169.254/latest/meta-data/", allow_local=True) is False
    assert is_safe_outbound_url("http://127.0.0.1:11434/v1", allow_local=False) is False
    assert is_safe_outbound_url("http://127.0.0.1:11434/v1", allow_local=True) is True
    assert is_safe_outbound_url("https://api.openai.com/v1", allow_local=False) is True

    # 2. Pure-Python OpenXML .xlsx and .docx text extraction
    xlsx_path = tmp_path / "quote.xlsx"
    with zipfile.ZipFile(xlsx_path, "w") as zf:
        zf.writestr(
            "xl/sharedStrings.xml",
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            "<si><t>防水涂料</t></si><si><t>东方雨虹 2800元</t></si></sst>",
        )
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row></sheetData></worksheet>',
        )
    xlsx_text = extract_text_preview_from_file(xlsx_path)
    assert "防水涂料" in xlsx_text and "2800元" in xlsx_text

    docx_path = tmp_path / "spec.docx"
    with zipfile.ZipFile(docx_path, "w") as zf:
        zf.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:p><w:r><w:t>卫生间淋浴区防水涂刷高度1800mm</w:t></w:r></w:p></w:body></w:document>",
        )
    docx_text = extract_text_preview_from_file(docx_path)
    assert "1800mm" in docx_text and "防水" in docx_text

    # 3. CJK RAG retrieval, login rate-limiting (429), token_version rotation & upload 413 guard
    test_db = tmp_path / "test_p0_sec.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)
    monkeypatch.setattr(settings, "max_upload_size_mb", 1)
    _LOGIN_FAILURES.clear()

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)
    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)
    try:
        with TestClient(app) as client:
            pid = client.get("/api/projects").json()[0]["id"]
            with TestingSession() as db:
                hits = retrieve_relevant_knowledge(db, pid, "卫生间防水闭水试验多久", top_k=3)
                assert len(hits) >= 1
                assert any("防水" in h.title or "闭水" in h.content for h in hits)

            # Upload size limit guard (413)
            oversized = b"x" * (1024 * 1024 + 1024)
            too_big = client.post(
                f"/api/projects/{pid}/documents",
                data={"doc_type": "合同", "title": "超大测试"},
                files={"file": ("big.txt", io.BytesIO(oversized), "text/plain")},
            )
            assert too_big.status_code == 413

            # Auth setup -> token rotation -> rate limit 429
            setup = client.post("/api/auth/setup", json={"enabled": True, "owner_passcode": "pass111"})
            assert setup.status_code == 200
            old_token = client.post("/api/auth/login", json={"passcode": "pass111"}).json()["access_token"]
            client.cookies.clear()
            assert client.get("/api/projects", headers={"Authorization": f"Bearer {old_token}"}).status_code == 200

            rot = client.post(
                "/api/auth/setup",
                json={"enabled": True, "owner_passcode": "pass222"},
                headers={"Authorization": f"Bearer {old_token}"},
            )
            assert rot.status_code == 200
            assert client.get("/api/projects", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401

            _LOGIN_FAILURES.clear()
            for _ in range(5):
                res = client.post("/api/auth/login", json={"passcode": "wrong"})
                assert res.status_code == 401
            blocked = client.post("/api/auth/login", json={"passcode": "wrong"})
            assert blocked.status_code == 429
    finally:
        _LOGIN_FAILURES.clear()
        app.dependency_overrides.clear()


def test_p0_p1_crud_dag_flags_and_alerts(tmp_path: Path, monkeypatch):
    from datetime import date, timedelta

    test_db = tmp_path / "test_p0_p1.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)
    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)
    try:
        with TestClient(app) as client:
            proj = client.get("/api/projects").json()[0]
            pid = proj["id"]

            # 1. Project config_flags reconciliation & elevator_dimensions propagation
            upd_proj = client.patch(
                f"/api/projects/{pid}",
                json={
                    "config_flags": {**(proj["config_flags"] or {}), "has_balcony_window": False},
                    "elevator_dimensions": {"elevator_width_mm": 900, "elevator_depth_mm": 1200, "elevator_height_mm": 2100},
                },
            )
            assert upd_proj.status_code == 200
            tasks = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
            bw = next(t for t in tasks if t["code"] == "balcony_window_measure")
            assert bw["status"] == "skipped"

            # 2. Room pit_distance_mm & appliance power_watt / elevator checks + room delete
            bath = client.post(
                f"/api/projects/{pid}/rooms",
                json={"name": "客卫测试", "room_type": "bathroom", "dimensions": {"pit_distance_mm": 305}},
            ).json()
            toilet = client.post(
                f"/api/projects/{pid}/appliances",
                json={
                    "room_id": bath["id"],
                    "category": "卫浴",
                    "name": "智能马桶",
                    "dimensions": {"pit_distance_mm": 400, "power_watt": 3000, "width_mm": 420, "depth_mm": 700, "height_mm": 500},
                },
            ).json()
            assert toilet["dimension_check_result"]["status"] == "fail"
            titles = [c["title"] for c in toilet["dimension_check_result"]["checks"]]
            assert "马桶坑距不匹配" in titles
            assert "大功率专线提醒" in titles
            assert client.delete(f"/api/rooms/{bath['id']}").status_code == 200

            # 3. Task create with predecessor_ids, cycle detection (400), delete bridges edges
            t_a = client.post(f"/api/projects/{pid}/tasks", json={"stage": "测试", "title": "前置A", "duration_days": 2}).json()
            t_b = client.post(
                f"/api/projects/{pid}/tasks",
                json={"stage": "测试", "title": "中继B", "duration_days": 3, "predecessor_ids": [t_a["id"]]},
            ).json()
            t_c = client.post(
                f"/api/projects/{pid}/tasks",
                json={"stage": "测试", "title": "后继C", "duration_days": 2, "predecessor_ids": [t_b["id"]]},
            ).json()
            cyc = client.patch(f"/api/tasks/{t_a['id']}", json={"predecessor_ids": [t_c["id"]]})
            assert cyc.status_code == 400

            assert client.delete(f"/api/tasks/{t_b['id']}").status_code == 200
            deps = client.get(f"/api/projects/{pid}/tasks").json()["dependencies"]
            assert any(d["predecessor_id"] == t_a["id"] and d["successor_id"] == t_c["id"] for d in deps)

            # 4. Budget milestone CRUD + revert paid -> unpaid + quote audit delete
            ms = client.post(f"/api/projects/{pid}/milestones", json={"title": "验收尾款", "amount": 5000}).json()
            paid_ms = client.post(f"/api/milestones/{ms['id']}/pay").json()
            assert paid_ms["status"] == "paid" and paid_ms["paid_at"] is not None
            reverted = client.patch(f"/api/milestones/{ms['id']}", json={"status": "unpaid", "amount": 5500}).json()
            assert reverted["status"] == "unpaid" and reverted["paid_at"] is None and reverted["amount"] == 5500
            assert client.delete(f"/api/milestones/{ms['id']}").status_code == 200

            qa = client.post(
                f"/api/projects/{pid}/quote-audits",
                data={"title": "待删审核", "raw_text": "增项按实际发生结算"},
            ).json()["audit"]
            assert client.delete(f"/api/quote-audits/{qa['id']}").status_code == 200

            # 5. Hidden works batch upload, update, delete (with orphan cleanup)
            hw_batch = client.post(
                f"/api/projects/{pid}/hidden-works/batch",
                data={"stage": "水电改造", "wall_orientation": "东墙", "title": "东墙管线"},
                files=[
                    ("files", ("e1.jpg", io.BytesIO(b"img-1"), "image/jpeg")),
                    ("files", ("e2.jpg", io.BytesIO(b"img-2"), "image/jpeg")),
                ],
            )
            assert hw_batch.status_code == 200 and len(hw_batch.json()) == 2
            hw1 = hw_batch.json()[0]
            assert client.patch(f"/api/hidden-works/{hw1['id']}", json={"title": "东墙更新标题"}).json()["title"] == "东墙更新标题"
            assert client.delete(f"/api/hidden-works/{hw1['id']}").status_code == 200
            assert not (test_uploads / hw1["image_url"].removeprefix("/uploads/")).exists()

            # 6. Rectification overdue alert + target_url + mark all notifications read
            yesterday = (date.today() - timedelta(days=2)).isoformat()
            client.post(
                f"/api/projects/{pid}/rectifications",
                json={"title": "逾期整改项", "severity": "medium", "due_date": yesterday},
            )
            notifs = client.post(f"/api/projects/{pid}/notifications/refresh").json()
            overdue = [n for n in notifs if n["notif_type"] == "rectification_overdue"]
            assert len(overdue) >= 1 and overdue[0]["target_url"]
            read_all = client.post(f"/api/projects/{pid}/notifications/read-all")
            assert read_all.status_code == 200 and read_all.json()["ok"] is True

            # 7. Knowledge doc CRUD + built-in read-only protection
            docs = client.get(f"/api/projects/{pid}/knowledge").json()
            builtin = next(d for d in docs if d["project_id"] is None)
            assert client.patch(f"/api/knowledge/{builtin['id']}", json={"title": "hack"}).status_code == 400
            assert client.delete(f"/api/knowledge/{builtin['id']}").status_code == 400
            custom = client.post(
                f"/api/projects/{pid}/knowledge",
                json={"category": "水电", "stage": "水电", "title": "弱电箱规范", "content": "预留两路五孔插座"},
            ).json()
            assert client.patch(f"/api/knowledge/{custom['id']}", json={"title": "弱电箱散热规范"}).json()["title"] == "弱电箱散热规范"
            assert client.delete(f"/api/knowledge/{custom['id']}").status_code == 200

            # 8. Quick-note target=smart routing
            qn_mat = client.post(f"/api/projects/{pid}/quick-note?commit=true&target=smart", json={"text": "买了客厅瓷砖花费 3200 元"}).json()
            assert qn_mat["committed"]["type"] == "material_item"
            qn_bud = client.post(f"/api/projects/{pid}/quick-note?commit=true&target=smart", json={"text": "水电合同增项结算 1800 元"}).json()
            assert qn_bud["committed"]["type"] == "budget_item"
    finally:
        app.dependency_overrides.clear()


def test_p1_p2_two_way_shares_gc_backup_and_migration(tmp_path: Path, monkeypatch):
    import zipfile
    from sqlalchemy import text

    test_db = tmp_path / "test_p2_share_bak.db"
    test_uploads = tmp_path / "uploads"
    test_uploads.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "upload_dir", test_uploads)

    engine = create_engine(f"sqlite:///{test_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    monkeypatch.setattr(db_mod, "engine", engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)
    import app.main as main_mod
    monkeypatch.setattr(main_mod, "SessionLocal", TestingSession)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[db_mod.get_db] = _override_get_db
    db_mod.Base.metadata.create_all(bind=engine)
    try:
        with TestClient(app) as client:
            pid = client.get("/api/projects").json()[0]["id"]
            tasks = client.get(f"/api/projects/{pid}/tasks").json()["tasks"]
            t0 = tasks[0]

            # 1. Passcode-protected rectification share + contractor feedback upload + revoke
            issue = client.post(
                f"/api/projects/{pid}/rectifications",
                json={"task_id": t0["id"], "title": "阳角不垂直", "severity": "high"},
            ).json()
            share = client.post(
                f"/api/projects/{pid}/shares",
                json={
                    "title": "工长整改协同单",
                    "scope_type": "rectification_list",
                    "passcode": "6688",
                    "allow_contractor_upload": True,
                    "valid_days": 5,
                },
            ).json()
            assert share["has_passcode"] is True
            assert client.get(f"/api/share/{share['token']}").status_code == 403
            pub = client.get(f"/api/share/{share['token']}?passcode=6688")
            assert pub.status_code == 200 and len(pub.json()["issues"]) == 1

            up = client.post(
                f"/api/share/{share['token']}/rectifications/{issue['id']}/contractor-upload",
                data={"passcode": "6688", "contractor_note": "已重新找平修补"},
                files={"files": ("fixed.jpg", io.BytesIO(b"fixed-photo"), "image/jpeg")},
            )
            assert up.status_code == 200 and up.json()["status"] == "fixed_pending_verify"
            notifs = client.get(f"/api/projects/{pid}/notifications").json()
            assert any(n["notif_type"] == "contractor_feedback" for n in notifs)

            # 2. task_brief share includes brief_tasks, brief_ideas, brief_documents & smart_wiring_notes
            doc = client.post(
                f"/api/projects/{pid}/documents",
                data={"doc_type": "平面图", "title": "交底图纸"},
                files={"file": ("plan.txt", io.BytesIO(b"plan-content"), "text/plain")},
            ).json()
            brief_share = client.post(
                f"/api/projects/{pid}/shares",
                json={"title": "水电交底包", "scope_type": "task_brief", "task_id": t0["id"], "passcode": "1234"},
            ).json()
            brief_pub = client.get(f"/api/share/{brief_share['token']}?passcode=1234").json()
            assert len(brief_pub["brief_tasks"]) == 1
            assert len(brief_pub["brief_documents"]) == 1
            assert "smart_wiring_notes" in brief_pub

            # Revoke share -> 404
            assert client.delete(f"/api/shares/{share['id']}").status_code == 200
            assert client.get(f"/api/share/{share['token']}?passcode=6688").status_code == 404

            # 3. Orphan GC removes stray file while keeping referenced doc file
            orphan_dir = test_uploads / "orphan_test"
            orphan_dir.mkdir(parents=True, exist_ok=True)
            orphan_file = orphan_dir / "ghost.txt"
            orphan_file.write_text("orphan", encoding="utf-8")
            gc_res = client.post(f"/api/projects/{pid}/storage/gc").json()
            assert gc_res["removed_files"] >= 1
            assert not orphan_file.exists()
            assert (test_uploads / doc["file_url"].removeprefix("/uploads/")).exists()

            # 4. ZIP backup export contains manifest, README, and referenced upload
            bak = client.get(f"/api/projects/{pid}/backup-export")
            assert bak.status_code == 200
            assert "application/zip" in bak.headers.get("content-type", "")
            with zipfile.ZipFile(io.BytesIO(bak.content), "r") as zf:
                names = zf.namelist()
                assert "project_manifest.json" in names
                assert "README.txt" in names
                assert doc["file_url"].lstrip("/") in names
    finally:
        app.dependency_overrides.clear()

    # 5. SQLite auto-migration test for the 5 newly added columns
    mig_db = tmp_path / "legacy_p0_p2.db"
    mig_engine = create_engine(f"sqlite:///{mig_db.as_posix()}", connect_args={"check_same_thread": False}, future=True)
    with mig_engine.begin() as conn:
        conn.execute(text("CREATE TABLE projects (id INTEGER PRIMARY KEY, name VARCHAR(120) NOT NULL)"))
        conn.execute(text("CREATE TABLE notifications (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, title VARCHAR(200) DEFAULT '')"))
        conn.execute(text("CREATE TABLE share_links (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, token VARCHAR(64) NOT NULL)"))
    MigSession = sessionmaker(autocommit=False, autoflush=False, bind=mig_engine, future=True)
    monkeypatch.setattr(db_mod, "engine", mig_engine)
    monkeypatch.setattr(db_mod, "SessionLocal", MigSession)
    db_mod.init_db()

    with mig_engine.connect() as conn:
        p_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(projects)")).fetchall()}
        n_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(notifications)")).fetchall()}
        s_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(share_links)")).fetchall()}
        assert "elevator_dimensions" in p_cols
        assert "target_url" in n_cols
        assert {"allow_contractor_upload", "passcode_hash", "upload_count"}.issubset(s_cols)



