from concurrent.futures import ThreadPoolExecutor
import io
import json

from openpyxl import Workbook

from app.models.entities import EventVersion, RawEvent


def auth_headers(client, email: str, password: str) -> dict:
    resp = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def get_plants_map(client, headers: dict) -> dict:
    resp = client.get("/api/v1/plants", headers=headers)
    assert resp.status_code == 200
    return {p["plant_code"]: p for p in resp.json()["items"]}


def test_historical_replay_and_sample_datasets(client, sample_files):
    admin_hdrs = auth_headers(client, "admin@plantpulse.io", "PlantPulse!Admin2026")
    plants = get_plants_map(client, admin_hdrs)
    north_id = plants["NORTH"]["id"]
    south_id = plants["SOUTH"]["id"]

    with open(sample_files["north"], "rb") as nf:
        r_n = client.post(
            f"/api/v1/sites/{north_id}/imports",
            headers=admin_hdrs,
            files={"file": ("north-plant-events.csv", nf, "text/csv")},
        )
    assert r_n.status_code == 201, r_n.text
    n_data = r_n.json()
    assert n_data["total_records"] == 15
    assert n_data["duplicate_records"] == 1
    assert n_data["conflict_records"] == 1

    with open(sample_files["south"], "rb") as sf:
        r_s = client.post(
            f"/api/v1/sites/{south_id}/imports",
            headers=admin_hdrs,
            files={"file": ("south-plant-events.csv", sf, "text/csv")},
        )
    assert r_s.status_code == 201, r_s.text
    assert r_s.json()["total_records"] == 3
    assert r_s.json()["accepted_records"] == 3

    # North Plant known_at 10:00Z
    rep_n1 = client.post(
        f"/api/v1/sites/{north_id}/reports",
        headers=admin_hdrs,
        json={
            "from": "2026-12-30T09:00:00Z",
            "as_of": "2026-12-30T10:00:00Z",
            "known_at": "2026-12-30T10:00:00Z",
        },
    )
    assert rep_n1.status_code == 201, rep_n1.text
    rep_n1_id = rep_n1.json()["id"]

    assets_n1 = client.get(f"/api/v1/sites/{north_id}/reports/{rep_n1_id}/assets?limit=1", headers=admin_hdrs)
    assert assets_n1.status_code == 200
    a1 = assets_n1.json()
    assert a1["items"][0]["asset_id"] == "P-17"
    assert a1["items"][0]["downtime_seconds"] == 3600
    assert a1["items"][0]["open_orders"] == ["WO-42", "WO-43"]
    assert a1["next_cursor"] is not None

    assets_n1_p2 = client.get(
        f"/api/v1/sites/{north_id}/reports/{rep_n1_id}/assets?limit=1&cursor={a1['next_cursor']}",
        headers=admin_hdrs,
    )
    assert assets_n1_p2.status_code == 200
    a2 = assets_n1_p2.json()
    assert a2["items"][0]["asset_id"] == "F-02"
    assert a2["items"][0]["downtime_seconds"] == 1800
    assert a2["items"][0]["open_orders"] == ["WO-54"]
    assert a2["next_cursor"] is None

    issues_n1 = client.get(f"/api/v1/sites/{north_id}/reports/{rep_n1_id}/issues", headers=admin_hdrs)
    assert issues_n1.status_code == 200
    assert [(i["event_id"], i["reason"]) for i in issues_n1.json()["items"]] == [
        ("E06", "already_open"),
        ("E07", "not_open"),
    ]

    # North Plant known_at 10:30Z
    rep_n2 = client.post(
        f"/api/v1/sites/{north_id}/reports",
        headers=admin_hdrs,
        json={
            "from": "2026-12-30T09:00:00Z",
            "as_of": "2026-12-30T10:00:00Z",
            "known_at": "2026-12-30T10:30:00Z",
        },
    )
    assert rep_n2.status_code == 201
    rep_n2_id = rep_n2.json()["id"]
    assets_n2 = client.get(f"/api/v1/sites/{north_id}/reports/{rep_n2_id}/assets", headers=admin_hdrs).json()
    assert assets_n2["items"][0]["asset_id"] == "P-17"
    assert assets_n2["items"][0]["downtime_seconds"] == 2700
    assert assets_n2["items"][0]["open_orders"] == ["WO-43"]
    assert assets_n2["items"][1]["asset_id"] == "F-02"
    assert assets_n2["items"][1]["downtime_seconds"] == 1800
    assert assets_n2["items"][1]["open_orders"] == []

    issues_n2 = client.get(f"/api/v1/sites/{north_id}/reports/{rep_n2_id}/issues", headers=admin_hdrs).json()
    assert [(i["event_id"], i["reason"]) for i in issues_n2["items"]] == [
        ("E06", "already_open"),
        ("E07", "not_open"),
        ("E13", "id_conflict"),
    ]

    # South Plant known_at 10:00Z
    rep_s1 = client.post(
        f"/api/v1/sites/{south_id}/reports",
        headers=admin_hdrs,
        json={
            "from": "2026-12-30T09:00:00Z",
            "as_of": "2026-12-30T10:00:00Z",
            "known_at": "2026-12-30T10:00:00Z",
        },
    )
    assert rep_s1.status_code == 201
    rep_s1_id = rep_s1.json()["id"]
    assets_s1 = client.get(f"/api/v1/sites/{south_id}/reports/{rep_s1_id}/assets", headers=admin_hdrs).json()
    assert assets_s1["items"][0]["asset_id"] == "P-17"
    assert assets_s1["items"][0]["downtime_seconds"] == 900
    assert assets_s1["items"][0]["open_orders"] == []
    assert assets_s1["items"][1]["asset_id"] == "S-04"
    assert assets_s1["items"][1]["downtime_seconds"] == 600
    assert assets_s1["items"][1]["open_orders"] == ["WO-64"]

    issues_s1 = client.get(f"/api/v1/sites/{south_id}/reports/{rep_s1_id}/issues", headers=admin_hdrs).json()
    assert issues_s1["items"] == []

    # Plant-scoped P-17 isolation
    all_assets = client.get("/api/v1/assets", headers=admin_hdrs).json()["items"]
    p17_assets = [a for a in all_assets if a["asset_code"] == "P-17"]
    assert len(p17_assets) == 2
    assert {a["plant_code"] for a in p17_assets} == {"NORTH", "SOUTH"}

    # CSV and PDF exports
    csv_exp = client.get(f"/api/v1/reports/{rep_n1_id}/export?format=csv", headers=admin_hdrs)
    assert csv_exp.status_code == 200 and "P-17,3600" in csv_exp.text
    pdf_exp = client.get(f"/api/v1/reports/{rep_n1_id}/export?format=pdf", headers=admin_hdrs)
    assert pdf_exp.status_code == 200 and pdf_exp.content.startswith(b"%PDF")


def test_immutable_snapshot_pagination_and_cursor_validation(client):
    mgr_hdrs = auth_headers(client, "north.manager@plantpulse.io", "PlantPulse!NorthMgr2026")
    plants = get_plants_map(client, mgr_hdrs)
    north_id = plants["NORTH"]["id"]

    csv_initial = (
        "event_id,asset_id,work_order_id,type,occurred_at,received_at\n"
        "T01,A-01,WO-1,OPEN,2026-12-30T09:00:00Z,2026-12-30T09:01:00Z\n"
        "T02,A-01,WO-1,CLOSE,2026-12-30T09:10:00Z,2026-12-30T09:11:00Z\n"
        "T03,B-01,WO-2,OPEN,2026-12-30T09:00:00Z,2026-12-30T09:01:00Z\n"
        "T04,B-01,WO-2,CLOSE,2026-12-30T09:10:00Z,2026-12-30T09:11:00Z\n"
    )
    r1 = client.post(
        f"/api/v1/sites/{north_id}/imports",
        headers=mgr_hdrs,
        files={"file": ("tied.csv", csv_initial.encode(), "text/csv")},
    )
    assert r1.status_code == 201

    rep1 = client.post(
        f"/api/v1/sites/{north_id}/reports",
        headers=mgr_hdrs,
        json={
            "from": "2026-12-30T09:00:00Z",
            "as_of": "2026-12-30T10:00:00Z",
            "known_at": "2026-12-30T10:00:00Z",
        },
    ).json()

    p1 = client.get(f"/api/v1/sites/{north_id}/reports/{rep1['id']}/assets?limit=1", headers=mgr_hdrs).json()
    assert p1["items"][0]["asset_id"] == "A-01"
    assert p1["items"][0]["downtime_seconds"] == 600
    cursor_p2 = p1["next_cursor"]

    csv_late = (
        "event_id,asset_id,work_order_id,type,occurred_at,received_at\n"
        "T05,B-01,WO-3,OPEN,2026-12-30T09:20:00Z,2026-12-30T09:50:00Z\n"
        "T06,B-01,WO-3,CLOSE,2026-12-30T09:40:00Z,2026-12-30T09:55:00Z\n"
    )
    r2 = client.post(
        f"/api/v1/sites/{north_id}/imports",
        headers=mgr_hdrs,
        files={"file": ("late.csv", csv_late.encode(), "text/csv")},
    )
    assert r2.status_code == 201

    p2 = client.get(
        f"/api/v1/sites/{north_id}/reports/{rep1['id']}/assets?limit=1&cursor={cursor_p2}",
        headers=mgr_hdrs,
    ).json()
    assert p2["items"][0]["asset_id"] == "B-01"
    assert p2["items"][0]["downtime_seconds"] == 600

    rep2 = client.post(
        f"/api/v1/sites/{north_id}/reports",
        headers=mgr_hdrs,
        json={
            "from": "2026-12-30T09:00:00Z",
            "as_of": "2026-12-30T10:00:00Z",
            "known_at": "2026-12-30T10:00:00Z",
        },
    ).json()
    rep2_p1 = client.get(f"/api/v1/sites/{north_id}/reports/{rep2['id']}/assets?limit=1", headers=mgr_hdrs).json()
    assert rep2_p1["items"][0]["asset_id"] == "B-01"
    assert rep2_p1["items"][0]["downtime_seconds"] == 1800

    assert client.get(
        f"/api/v1/sites/{north_id}/reports/{rep2['id']}/assets?limit=1&cursor={cursor_p2}",
        headers=mgr_hdrs,
    ).status_code == 400
    assert client.get(
        f"/api/v1/sites/{north_id}/reports/{rep1['id']}/issues?limit=1&cursor={cursor_p2}",
        headers=mgr_hdrs,
    ).status_code == 400
    assert client.get(
        f"/api/v1/sites/{north_id}/reports/{rep1['id']}/assets?limit=1&cursor=not-a-valid-cursor",
        headers=mgr_hdrs,
    ).status_code == 400


def test_rejected_atomic_import_and_formats(client, db_session):
    mgr_hdrs = auth_headers(client, "north.manager@plantpulse.io", "PlantPulse!NorthMgr2026")
    plants = get_plants_map(client, mgr_hdrs)
    north_id = plants["NORTH"]["id"]

    bad_csv = (
        "event_id,asset_id,work_order_id,type,occurred_at,received_at\n"
        "G01,P-17,WO-99,OPEN,2026-12-30T09:00:00Z,2026-12-30T09:01:00Z\n"
        "G02,P-17,WO-99,CLOSE,2026-12-30T09:20:00Z,2026-12-30T09:10:00Z\n"
    )
    resp = client.post(
        f"/api/v1/sites/{north_id}/imports",
        headers=mgr_hdrs,
        files={"file": ("bad.csv", bad_csv.encode(), "text/csv")},
    )
    assert resp.status_code == 422
    assert db_session.query(RawEvent).count() == 0
    assert db_session.query(EventVersion).count() == 0

    frac_csv = (
        "event_id,asset_id,work_order_id,type,occurred_at,received_at\n"
        "G03,P-17,WO-99,OPEN,2026-12-30T09:00:00.123Z,2026-12-30T09:01:00Z\n"
    )
    resp2 = client.post(
        f"/api/v1/sites/{north_id}/imports",
        headers=mgr_hdrs,
        files={"file": ("frac.csv", frac_csv.encode(), "text/csv")},
    )
    assert resp2.status_code == 422

    # Valid JSON and XLSX
    json_payload = json.dumps([
        {
            "event_id": "J01",
            "asset_id": "C-09",
            "work_order_id": "WO-201",
            "type": "OPEN",
            "occurred_at": "2026-12-30T08:00:00Z",
            "received_at": "2026-12-30T08:02:00Z",
        }
    ]).encode()
    rj = client.post(
        f"/api/v1/sites/{north_id}/imports",
        headers=mgr_hdrs,
        files={"file": ("events.json", json_payload, "application/json")},
    )
    assert rj.status_code == 201, rj.text
    assert rj.json()["accepted_records"] == 1

    wb = Workbook()
    ws = wb.active
    ws.append(["event_id", "asset_id", "work_order_id", "type", "occurred_at", "received_at"])
    ws.append(["X01", "C-09", "WO-201", "CLOSE", "2026-12-30T08:30:00Z", "2026-12-30T08:31:00Z"])
    xbuf = io.BytesIO()
    wb.save(xbuf)
    xbuf.seek(0)
    rx = client.post(
        f"/api/v1/sites/{north_id}/imports",
        headers=mgr_hdrs,
        files={"file": ("events.xlsx", xbuf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert rx.status_code == 201, rx.text
    assert rx.json()["accepted_records"] == 1


def test_custom_column_mapping_reopening_and_issue_review(client):
    mgr_hdrs = auth_headers(client, "north.manager@plantpulse.io", "PlantPulse!NorthMgr2026")
    plants = get_plants_map(client, mgr_hdrs)
    north_id = plants["NORTH"]["id"]

    # Custom column names + reopened work order (OPEN -> CLOSE -> OPEN -> CLOSE) + unmatched CLOSE
    custom_csv = (
        "evt,eq,wo,act,occ,rec\n"
        "R01,R-10,WO-900,OPEN,2026-12-30T08:00:00Z,2026-12-30T08:01:00Z\n"
        "R02,R-10,WO-900,CLOSE,2026-12-30T08:10:00Z,2026-12-30T08:11:00Z\n"
        "R03,R-10,WO-900,OPEN,2026-12-30T08:20:00Z,2026-12-30T08:21:00Z\n"
        "R04,R-10,WO-900,CLOSE,2026-12-30T08:35:00Z,2026-12-30T08:36:00Z\n"
        "R05,R-10,WO-901,CLOSE,2026-12-30T08:40:00Z,2026-12-30T08:41:00Z\n"
    )
    mapping = {
        "event_id": "evt",
        "asset_id": "eq",
        "work_order_id": "wo",
        "type": "act",
        "occurred_at": "occ",
        "received_at": "rec",
    }
    prev = client.post(
        "/api/v1/imports/preview",
        headers=mgr_hdrs,
        files={"file": ("custom.csv", custom_csv.encode(), "text/csv")},
    )
    assert prev.status_code == 200 and prev.json()["total_rows"] == 5

    exec_res = client.post(
        "/api/v1/imports/execute",
        headers=mgr_hdrs,
        data={"plant_id": north_id, "column_mapping": json.dumps(mapping), "strict_atomic": "true"},
        files={"file": ("custom.csv", custom_csv.encode(), "text/csv")},
    )
    assert exec_res.status_code == 201, exec_res.text

    wos = client.get(f"/api/v1/work-orders?plant_id={north_id}", headers=mgr_hdrs).json()["items"]
    wo_900 = next(w for w in wos if w["work_order_code"] == "WO-900")
    assert wo_900["status"] == "CLOSED"
    assert len(wo_900["intervals"]) == 2
    assert wo_900["duration_seconds"] == 600 + 900  # 1500s across two reopened intervals

    # Inspect & resolve the unmatched CLOSE issue for R05
    issues = client.get(f"/api/v1/data-quality/issues?plant_id={north_id}", headers=mgr_hdrs).json()["items"]
    r05_issue = next(i for i in issues if i["source_event_id"] == "R05")
    rev = client.patch(
        f"/api/v1/data-quality/issues/{r05_issue['id']}",
        headers=mgr_hdrs,
        json={"review_status": "RESOLVED", "review_notes": "Confirmed missing initial ticket"},
    )
    assert rev.status_code == 200 and rev.json()["review_status"] == "RESOLVED"


def test_simultaneous_duplicate_imports_and_repeated_idempotency(client, db_session, sample_files):
    mgr_hdrs = auth_headers(client, "south.manager@plantpulse.io", "PlantPulse!SouthMgr2026")
    plants = get_plants_map(client, mgr_hdrs)
    south_id = plants["SOUTH"]["id"]
    csv_bytes = sample_files["south"].read_bytes()

    def do_upload(_idx):
        return client.post(
            f"/api/v1/sites/{south_id}/imports",
            headers=mgr_hdrs,
            files={"file": ("south.csv", csv_bytes, "text/csv")},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(do_upload, [1, 2]))

    for r in results:
        assert r.status_code == 201, r.text

    assert db_session.query(EventVersion).filter(EventVersion.plant_id == south_id).count() == 3


def test_plant_isolation_and_rbac(client, sample_files):
    north_mgr = auth_headers(client, "north.manager@plantpulse.io", "PlantPulse!NorthMgr2026")
    north_viewer = auth_headers(client, "north.viewer@plantpulse.io", "PlantPulse!NorthView2026")
    south_mgr = auth_headers(client, "south.manager@plantpulse.io", "PlantPulse!SouthMgr2026")

    assert client.get("/api/v1/plants").status_code == 401

    north_plants = get_plants_map(client, north_mgr)
    south_plants = get_plants_map(client, south_mgr)
    assert list(north_plants.keys()) == ["NORTH"]
    assert list(south_plants.keys()) == ["SOUTH"]

    north_id = north_plants["NORTH"]["id"]
    south_id = south_plants["SOUTH"]["id"]

    with open(sample_files["north"], "rb") as nf:
        r_forbid = client.post(
            f"/api/v1/sites/{north_id}/imports",
            headers=north_viewer,
            files={"file": ("north.csv", nf, "text/csv")},
        )
    assert r_forbid.status_code == 403

    with open(sample_files["south"], "rb") as sf:
        r_imp = client.post(
            f"/api/v1/sites/{south_id}/imports",
            headers=south_mgr,
            files={"file": ("south.csv", sf, "text/csv")},
        )
    assert r_imp.status_code == 201

    south_rep = client.post(
        f"/api/v1/sites/{south_id}/reports",
        headers=south_mgr,
        json={
            "from": "2026-12-30T09:00:00Z",
            "as_of": "2026-12-30T10:00:00Z",
            "known_at": "2026-12-30T10:00:00Z",
        },
    ).json()
    south_rep_id = south_rep["id"]

    south_page = client.get(
        f"/api/v1/sites/{south_id}/reports/{south_rep_id}/assets?limit=1",
        headers=south_mgr,
    ).json()
    valid_south_cursor = south_page["next_cursor"]
    assert valid_south_cursor is not None

    assert client.get(f"/api/v1/sites/{south_id}", headers=north_mgr).status_code == 404
    assert client.get(f"/api/v1/sites/{south_id}/reports/{south_rep_id}/assets", headers=north_mgr).status_code == 404
    assert client.get(
        f"/api/v1/sites/{south_id}/reports/{south_rep_id}/assets?cursor={valid_south_cursor}",
        headers=north_mgr,
    ).status_code == 404
    assert client.get(f"/api/v1/reports/{south_rep_id}/assets?cursor={valid_south_cursor}", headers=north_mgr).status_code == 404


def test_dashboard_analytics_search_and_health(client, sample_files):
    admin_hdrs = auth_headers(client, "admin@plantpulse.io", "PlantPulse!Admin2026")
    plants = get_plants_map(client, admin_hdrs)
    for code, key in [("NORTH", "north"), ("SOUTH", "south")]:
        with open(sample_files[key], "rb") as f:
            client.post(
                f"/api/v1/sites/{plants[code]['id']}/imports",
                headers=admin_hdrs,
                files={"file": (f"{key}.csv", f, "text/csv")},
            )

    assert client.get("/api/v1/healthz").status_code == 200
    ov = client.get("/api/v1/dashboard/overview", headers=admin_hdrs).json()
    assert ov["total_plants"] == 2
    assert ov["monitored_assets"] == 4

    for ep in [
        "/api/v1/analytics/event-volume",
        "/api/v1/analytics/work-order-status",
        "/api/v1/analytics/plant-comparison",
        "/api/v1/analytics/asset-ranking",
        "/api/v1/analytics/duration-distribution",
        "/api/v1/analytics/event-delay",
        "/api/v1/analytics/activity-heatmap",
        "/api/v1/analytics/data-quality-trend",
        "/api/v1/analytics/lifecycle-funnel",
        "/api/v1/analytics/asset-timeline",
        "/api/v1/data-quality/summary",
        "/api/v1/alerts/insights",
        "/api/v1/search?q=P-17",
    ]:
        r = client.get(ep, headers=admin_hdrs)
        assert r.status_code == 200, f"Endpoint {ep} failed: {r.text}"
