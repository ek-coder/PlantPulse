import os
import sys
from playwright.sync_api import sync_playwright

BASE_URL = os.getenv("PLANTPULSE_URL", "http://localhost:8080")
SCREENSHOT_DIR = os.getenv("E2E_SCREENSHOT_DIR", "")


def main():
    console_errors = []
    page_errors = []
    failed_requests = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/google-chrome",
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()

        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "response",
            lambda res: failed_requests.append(f"{res.status} {res.url}")
            if res.status >= 400 and "/api/" in res.url
            else None,
        )

        # 1. Login
        page.goto(f"{BASE_URL}/login", wait_until="networkidle")
        page.get_by_text("Sign in to PlantPulse").wait_for()
        page.fill("#email", "admin@plantpulse.io")
        page.fill("#password", "PlantPulse!Admin2026")
        page.get_by_role("button", name="Sign In").click()

        # 2. Operations Overview
        page.get_by_text("Operations Overview").wait_for(timeout=15000)
        page.get_by_text("88.9%").wait_for(timeout=15000)
        page.get_by_text("Recent Event Feed").wait_for()
        if SCREENSHOT_DIR:
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, "overview_light.png"), full_page=False)

        # 3. Plant Monitoring -> North Plant
        page.get_by_role("link", name="Plant Monitoring").click()
        page.get_by_role("heading", name="North Plant").wait_for(timeout=10000)
        page.get_by_role("button", name="View Plant").first.click()
        page.get_by_text("Plant Maintenance Trend").wait_for(timeout=10000)

        # 4. Assets -> P-17 detail
        page.get_by_role("link", name="Assets").click()
        page.get_by_role("heading", name="Asset Management").wait_for(timeout=10000)
        page.get_by_text("P-17").first.wait_for()

        # 5. Work Orders -> Drawer
        page.get_by_role("link", name="Work Orders").click()
        page.get_by_role("heading", name="Work Order Management").wait_for(timeout=10000)
        page.get_by_text("WO-54").first.click()
        page.get_by_text("Lifecycle State Progression").wait_for(timeout=10000)
        page.get_by_role("button", name="Close drawer").click()

        # 6. Event Explorer -> E13 conflict pipeline
        page.get_by_role("link", name="Event Explorer").click()
        page.get_by_role("heading", name="Event Explorer").wait_for(timeout=10000)
        page.get_by_placeholder("Search event ID, asset, or work order...").fill("E13")
        page.get_by_text("E13").first.wait_for(timeout=10000)
        page.get_by_text("E13").first.click()
        page.get_by_text("Event Processing Pipeline").wait_for(timeout=10000)
        page.get_by_text("Conflicting Versions Preserved").first.wait_for(timeout=10000)
        page.get_by_role("button", name="Close drawer").click()

        # 7. Data Quality
        page.get_by_role("link", name="Data Quality").click()
        page.get_by_role("heading", name="Data Quality Center").wait_for(timeout=10000)
        page.get_by_text("Ingestion Quality Score").wait_for(timeout=10000)

        # 8. Analytics
        page.get_by_role("link", name="Analytics").click()
        page.get_by_text("1. Event Volume Over Time").wait_for(timeout=10000)
        page.get_by_text("10. Asset Maintenance Timeline").wait_for(timeout=10000)
        if SCREENSHOT_DIR:
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, "analytics_light.png"), full_page=False)

        # 9. Reports -> Generate North Plant 10:00Z snapshot
        page.get_by_role("link", name="Reports").click()
        page.get_by_role("heading", name="Operational Reports & Point-in-Time Snapshots").wait_for(timeout=10000)
        page.get_by_role("button", name="10:00Z").click()
        page.get_by_role("button", name="Generate Snapshot Report").click()
        page.get_by_text("3600s (1h 0m)").first.wait_for(timeout=15000)
        page.get_by_text("WO-42, WO-43").first.wait_for()
        page.get_by_text("1800s (30m)").first.wait_for()
        page.get_by_text("already_open").first.wait_for()
        page.get_by_text("not_open").first.wait_for()

        # 10. Dark mode toggle
        page.get_by_title("Toggle light/dark theme").click()
        assert "dark" in (page.evaluate("document.documentElement.className") or "")
        if SCREENSHOT_DIR:
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, "reports_dark.png"), full_page=False)

        # 11. Settings & Data Import
        page.get_by_role("link", name="Data Import").click()
        page.get_by_text("Data Import & Processing Engine").wait_for(timeout=10000)
        page.get_by_role("link", name="Settings").click()
        page.get_by_text("Workspace & Processing Settings").wait_for(timeout=10000)

        browser.close()

    if console_errors or page_errors or failed_requests:
        print("Console errors:", console_errors)
        print("Page errors:", page_errors)
        print("Failed API requests:", failed_requests)
        sys.exit(1)

    print("Playwright E2E Browser Verification PASSED (11 steps, 0 errors)!")


if __name__ == "__main__":
    main()
