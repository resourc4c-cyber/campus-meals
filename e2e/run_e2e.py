"""
End-to-end browser test for Campus Meals (Playwright + Chromium).

Prerequisites:  pip install playwright && python -m playwright install chromium
Run against a FRESHLY SEEDED server (empty PostgreSQL database; DATABASE_URL set):
    npm run migrate && npm run seed && npm run build && npm start      # in one terminal
    npm run test:e2e                                 # in another (BASE_URL defaults to http://localhost:4000)

The scanner only approves meals inside a serving window, so the test temporarily
opens a dinner window around the current time (via the admin API) and restores the
original settings at the end. Screenshots are written to e2e/shots/.
"""
import os, json, base64, pathlib
from playwright.sync_api import sync_playwright
BASE = os.environ.get("BASE_URL", "http://localhost:4000").rstrip("/")
HERE = pathlib.Path(__file__).parent
SHOTS = HERE / "shots"; SHOTS.mkdir(exist_ok=True)
PHOTO = HERE / "photo.png"
# 1x1 blue PNG is enough to exercise upload + resize
PHOTO.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcNMCAAEWAJKdD7hVAAAAAElFTkSuQmCC"))
CSRF = {"X-Requested-With": "campus-meals"}
results = []
def ok(name, cond, extra=""):
    results.append((name, bool(cond), extra)); print(("PASS " if cond else "FAIL ") + name + (f"  [{extra}]" if extra else ""))

def login(ctx, email, pwd, organization_slug="default"):
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto(BASE + "/login")
    if organization_slug != "default":
        pg.locator("select").select_option(organization_slug)
    pg.fill("input[name=email]", email); pg.fill("input[name=password]", pwd)
    pg.click("button[type=submit]"); pg.wait_for_load_state("networkidle")
    pg._errs = errs
    return pg


# ---------------- 0. Every page, every role, desktop + phone: no JS errors, no sideways scrolling
ROLES = {
  "admin": ("admin@campusmeals.test", "Admin@2026", ["/admin", "/admin/students", "/admin/students/1", "/admin/payments", "/scanner", "/admin/meals",
             "/admin/attendance", "/admin/reports", "/admin/notifications", "/admin/users", "/admin/settings", "/admin/audit", "/inbox", "/account"]),
  "staff": ("staff@campusmeals.test", "Staff@2026", ["/scanner", "/meals-today", "/inbox", "/account"]),
  "student": ("student@campusmeals.test", "Student@2026", ["/me", "/me/qr", "/me/payments", "/me/meals", "/me/profile", "/me/notifications"]),
}
def smoke(b):
    for vp_name, vp in [("desktop", {"width": 1440, "height": 900}), ("mobile", {"width": 390, "height": 844})]:
        for role, (email, pwd, pages) in ROLES.items():
            ctx = b.new_context(viewport=vp); page = login(ctx, email, pwd)
            for path in pages:
                page._errs.clear()
                page.goto(BASE + path); page.wait_for_load_state("networkidle"); page.wait_for_timeout(300)
                ow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                name = f"page-{vp_name}-{role}-{path.strip('/').replace('/', '_')}"
                page.screenshot(path=f"{SHOTS}/{name}.png", full_page=True)
                js = [e for e in page._errs if "Failed to load resource" not in e]
                ok(f"{vp_name} {role} {path}: renders, no JS errors, no overflow", not js and ow <= 2 and "Something went wrong" not in page.inner_text("body"), f"overflow={ow} {js[:2]}")
            ctx.close()
    ctx = b.new_context(viewport={"width": 1280, "height": 900})
    page = login(ctx, "platform@campusmeals.test", "Platform@2026", "platform")
    page.goto(BASE + "/platform"); page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="Add organization").click()
    initial_focus = page.locator('input[name="organization_name"]').evaluate("el => el === document.activeElement")
    values = {
        "organization_name": "Input Check Campus",
        "organization_slug": "input-check-campus",
        "admin_full_name": "Input Check Admin",
        "admin_email": "input-check@example.test",
        "admin_phone": "+250788123456",
        "admin_password": "InputCheck123",
    }
    labels = {
        "organization_name": "Organization name",
        "organization_slug": "Organization slug",
        "admin_full_name": "First administrator name",
        "admin_email": "First administrator email",
        "admin_phone": "Administrator phone",
        "admin_password": "Initial password",
    }
    for name, value in values.items():
        field = page.get_by_label(labels[name])
        field.click()
        field.type(value, delay=10)
    typed = all(page.locator(f'input[name="{name}"]').input_value() == value for name, value in values.items())
    typing_keeps_focus = page.locator('input[name="admin_password"]').evaluate("el => el === document.activeElement")
    ok("organization dialog focuses the first input", initial_focus)
    ok("platform organization form accepts character-by-character input in every field", typed and typing_keeps_focus)
    page.get_by_role("button", name="Cancel").click()
    ctx.close()
    # role guard: staff and students are bounced out of admin pages
    for email, pwd, home in [("staff@campusmeals.test", "Staff@2026", "/scanner"), ("student@campusmeals.test", "Student@2026", "/me")]:
        ctx = b.new_context(); page = login(ctx, email, pwd); page.goto(BASE + "/admin/settings"); page.wait_for_load_state("networkidle")
        ok(f"role guard: {email.split('@')[0]} redirected from /admin/settings", page.url.endswith(home), page.url); ctx.close()

with sync_playwright() as p:
    b = p.chromium.launch()
    smoke(b)
    # ---------------- 1. Self-registration
    ctx = b.new_context(viewport={"width": 1280, "height": 900}); pg = ctx.new_page()
    pg.goto(BASE + "/register"); pg.wait_for_load_state("networkidle")
    pg.click("button[type=submit]")  # empty submit -> validation
    pg.wait_for_timeout(500)
    ok("register: empty form shows field errors", pg.locator("text=Some fields need attention").count() > 0)
    pg.set_input_files("input[type=file]", str(PHOTO))
    pg.fill("input[name=full_name]", "Bosco Test Mugabo"); pg.fill("input[name=student_number]", "2026qa777")
    pg.fill("input[name=email]", "bosco.qa@student.campusmeals.test"); pg.fill("input[name=phone]", "+250 788 555 777")
    pg.select_option("select[name=gender]", "MALE"); pg.fill("input[name=faculty]", "Science & Technology"); pg.fill("input[name=program]", "BSc Software Engineering")
    pg.select_option("select[name=year_of_study]", "2"); pg.select_option("select[name=meal_plan_id]", "1")
    pg.fill("input[name=emergency_name]", "Mama Bosco"); pg.fill("input[name=emergency_phone]", "+250 722 000 111")
    pg.fill("input[name=password]", "Bosco@2026"); pg.fill("input[name=confirm]", "Bosco@2026x")
    pg.click("button[type=submit]"); pg.wait_for_timeout(300)
    ok("register: mismatched confirm caught", pg.locator("text=Passwords do not match").count() > 0)
    pg.fill("input[name=confirm]", "Bosco@2026"); pg.click("button[type=submit]")
    try: pg.wait_for_selector("text=Registration received", timeout=8000); reg = True
    except Exception: reg = False
    ok("register: success screen", reg)
    pg.screenshot(path=f"{SHOTS}/flow-01-registered.png")
    # pending student can sign in but sees review banner
    pg2 = login(ctx, "bosco.qa@student.campusmeals.test", "Bosco@2026")
    ok("pending student sees review banner", pg2.locator("text=Registration under review").count() > 0)
    ctx.close()

    # ---------------- 2. Admin approves, bills, records payment
    actx = b.new_context(viewport={"width": 1440, "height": 900})
    a = login(actx, "admin@campusmeals.test", "Admin@2026")
    original = a.request.get(BASE + "/api/admin/settings").json()
    test_windows = {"LUNCH": {"start": "00:00", "end": "00:01", "enabled": False}, "DINNER": {"start": "00:02", "end": "23:59", "enabled": True}}
    r = a.request.patch(BASE + "/api/admin/settings", data={"meal_windows": test_windows, "reason": "E2E test window"}, headers=CSRF)
    ok("test setup: open a dinner window around now", r.ok, r.text()[:120])
    a.goto(BASE + "/admin/students?status=PENDING"); a.wait_for_load_state("networkidle")
    ok("admin: pending filter lists new registration", a.locator("text=Bosco Test Mugabo").count() > 0)
    a.click("text=Bosco Test Mugabo"); a.wait_for_load_state("networkidle")
    sid = int(a.url.rstrip("/").split("/")[-1])
    a.click("button:has-text('Approve')"); a.locator("[role=dialog] button:has-text('Approve')").click(); a.wait_for_load_state("networkidle"); a.wait_for_timeout(500)
    ok("admin: approve -> Approved badge", a.locator("text=Approved, waiting for payment").count() > 0)
    # record a payment with a duplicate reference first (seed reference) -> error
    dupref = a.request.get(BASE + "/api/admin/payments?pageSize=1").json()["rows"][0]["reference"]
    a.click("button:has-text('Record payment')"); a.wait_for_timeout(600)
    dlg = a.locator("[role=dialog]")
    ok("payment modal prefills balance", dlg.locator("input[type=number]").input_value() == "30000", dlg.locator("input[type=number]").input_value())
    dlg.locator("input[placeholder^='e.g. MP']").fill(dupref)
    dlg.locator("button:has-text('Record payment')").click(); a.wait_for_timeout(700)
    ok("duplicate reference rejected in UI", dlg.locator("text=/already been recorded|already recorded|duplicate/i").count() > 0, dlg.inner_text()[:160])
    dlg.locator("input[type=number]").fill("50000"); dlg.locator("input[placeholder^='e.g. MP']").fill("MPQA0001")
    dlg.locator("button:has-text('Record payment')").click(); a.wait_for_timeout(700)
    ok("overpayment rejected in UI", dlg.locator("text=/more than|exceed|balance/i").count() > 0, dlg.inner_text()[:200])
    dlg.locator("input[type=number]").fill("30000")
    dlg.locator("button:has-text('Record payment')").click(); a.wait_for_load_state("networkidle"); a.wait_for_timeout(800)
    body = a.inner_text("main")
    ok("payment recorded -> student ACTIVE", "Active" in body and "Approved, waiting" not in body)
    ok("QR code issued automatically", a.locator("img[alt^='Meal QR code']").count() == 1)
    a.screenshot(path=f"{SHOTS}/flow-02-student-active.png", full_page=True)

    q = lambda i: a.request.get(f"{BASE}/api/admin/students/{i}/qr").json()["payload"]
    payload_new = q(sid)
    payload_overdue = q(12)          # Fabrice: active, September overdue
    payload_lunchonly = q(4)         # Eric: LUNCH plan (it's dinner time)
    payload_dinner = q(7)            # Claudine: dinner-only plan
    r = a.request.get(f"{BASE}/api/admin/students/19/qr")
    ok("suspended student has no live QR", r.status == 404)

    # ---------------- 3. Staff scanner
    sctx = b.new_context(viewport={"width": 1440, "height": 900})
    s = login(sctx, "staff@campusmeals.test", "Staff@2026")
    s.goto(BASE + "/scanner"); s.wait_for_load_state("networkidle")
    status = s.request.get(BASE + "/api/staff/scan/status").json()
    print("   current meal:", status["current_meal"], status["time"])
    def scan(payload, shot=None):
        s.fill("#scan-input", payload); s.press("#scan-input", "Enter"); s.wait_for_timeout(900)
        v = s.locator("[data-testid=verdict]").inner_text()
        if shot: s.screenshot(path=f"{SHOTS}/{shot}.png")
        return v
    live = status["current_meal"] is not None
    v1 = scan(payload_new, "flow-03-approved")
    ok("scan paid student -> Meal recorded" if live else "scan outside hours -> Outside meal time", v1 == ("Meal recorded" if live else "Outside meal time"), v1)
    if live:
        v2 = scan(payload_new, "flow-04-already")
        ok("second scan same meal -> Already served", v2 == "Already served", v2)
        v = scan(payload_lunchonly, "flow-07-notinplan"); ok("lunch-only plan at dinner -> Not in meal plan", v == "Not in meal plan", v)
        v = scan(payload_dinner); ok("dinner-only student at dinner -> recorded or already served", v in ("Meal recorded", "Already served"), v)
    v = scan("CMQR1:thisisnotarealtokenatall12345678", "flow-05-invalid"); ok("forged code -> Invalid QR code", v == "Invalid QR code", v)
    v = scan("https://evil.example/phish"); ok("random QR content -> Invalid QR code", v == "Invalid QR code", v)
    v = scan(payload_overdue, "flow-06-overdue"); ok("overdue student -> Payment overdue", v == "Payment overdue", v)
    ok("session history lists scans", s.locator("text=This session").count() == 1 and s.locator("li:has-text('Bosco Test Mugabo')").count() >= 1)
    s.goto(BASE + "/meals-today"); s.wait_for_load_state("networkidle")
    if live: ok("staff today's meals shows the new meal", s.locator("text=Bosco Test Mugabo").count() > 0)
    ok("staff blocked from admin API", s.request.get(BASE + "/api/admin/students").status == 403)
    ok("scanner page: no console errors", not s._errs, "; ".join(s._errs[:3]))

    # camera mode renders gracefully without a camera
    s.goto(BASE + "/scanner"); s.wait_for_load_state("networkidle"); s.click("text=Camera"); s.wait_for_timeout(2500)
    cam = s.inner_text("main")
    ok("camera mode degrades gracefully w/o camera", "keyboard / USB scanner" in cam or "Starting camera" in cam, cam[:120])
    s.screenshot(path=f"{SHOTS}/flow-08-camera.png")

    # ---------------- 4. New student portal
    tctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    t = login(tctx, "bosco.qa@student.campusmeals.test", "Bosco@2026")
    ok("student home: can eat this month", t.locator("text=You can eat this month").count() > 0)
    if live: ok("student home: dinner collected today", t.locator("text=Collected today").count() > 0)
    t.screenshot(path=f"{SHOTS}/flow-09-student-home.png", full_page=True)
    t.goto(BASE + "/me/qr"); t.wait_for_load_state("networkidle")
    ok("student QR renders", t.locator("img[alt='Your meal QR code']").count() == 1)
    t.click("text=Show at counter"); t.wait_for_timeout(300); t.screenshot(path=f"{SHOTS}/flow-10-student-qr-full.png")
    ok("student cannot read other students", t.request.get(BASE + "/api/admin/students/1").status == 403)
    t.goto(BASE + "/me/notifications"); t.wait_for_load_state("networkidle")
    ok("student notified of payment", t.locator("text=Payment successfully recorded").count() > 0)
    ok("student pages: no console errors", not t._errs, "; ".join(t._errs[:3]))

    # ---------------- 5. Admin: refund, reports, broadcast, settings, users, audit
    a.goto(f"{BASE}/admin/students/{sid}"); a.wait_for_load_state("networkidle")
    a.locator("button:has-text('Refund')").first.click(); a.wait_for_timeout(300)
    rd = a.locator("[role=dialog]"); rd.locator("button:has-text('Refund')").click(); a.wait_for_timeout(500)
    ok("refund requires a reason", rd.locator("text=/reason/i").count() > 1)
    rd.locator("textarea").fill("Student withdrew, QA test"); rd.locator("button:has-text('Refund')").click(); a.wait_for_load_state("networkidle"); a.wait_for_timeout(600)
    ok("refund applied -> payment shows Refunded", a.locator("td:has-text('Refunded')").count() >= 1)
    newpay = a.request.get(f"{BASE}/api/admin/students/{sid}").json()["current_subscription"]["status"]
    ok("full refund -> month status REFUNDED", newpay == "REFUNDED", newpay)
    if live:
        sv = s.request.post(BASE + "/api/staff/scan", data={"payload": payload_new}, headers=CSRF).json()["result"]
        ok("after refund scanner refuses (already served beats payment? no: payment checked first)", sv in ("PAYMENT_NOT_VALID", "PAYMENT_OVERDUE"), sv)

    a.goto(BASE + "/admin/reports"); a.wait_for_load_state("networkidle"); a.wait_for_timeout(600)
    ok("monthly report preview", a.locator("text=Monthly report: September 2026").count() > 0)
    for kind in ["payments", "meals", "attendance", "monthly"]:
        label = {'payments':'Payments','meals':'Meals','attendance':'Attendance','monthly':'Monthly summary'}[kind]
        a.locator("button[aria-pressed]").filter(has=a.locator(f"p:text-is('{label}')")).click(); a.wait_for_timeout(700)
        with a.expect_download() as d1: a.click("a:has(button:has-text('CSV'))")
        with a.expect_download() as d2: a.click("a:has(button:has-text('PDF'))")
        f1, f2 = d1.value.path(), d2.value.path()
        csvtxt = open(f1, encoding="utf-8-sig").read(); pdf = open(f2, "rb").read(5)
        ok(f"{kind} report: CSV + PDF download", len(csvtxt.splitlines()) > 1 and pdf == b"%PDF-" and d1.value.suggested_filename.startswith(kind), f"{d1.value.suggested_filename}, {d2.value.suggested_filename}")
    a.screenshot(path=f"{SHOTS}/flow-11-reports.png", full_page=True)

    a.goto(BASE + "/admin/notifications"); a.wait_for_load_state("networkidle")
    a.click("button:has-text('Send notification')"); nd = a.locator("[role=dialog]")
    nd.locator("input").nth(1).fill("Dining hall closed Monday"); nd.locator("textarea").fill("The dining hall is closed on Monday for maintenance.")
    nd.locator("select").first.select_option("ALL_ACTIVE"); nd.locator("button:has-text('Send')").click(); a.wait_for_timeout(800)
    ok("broadcast sent", a.locator("text=/Sent to \\d+ recipient/").count() > 0)
    a.click("button:has-text('Run reminders now')"); a.wait_for_timeout(800)
    ok("run reminders (idempotent)", a.locator("text=Reminders checked").count() > 0)

    a.request.patch(BASE + "/api/admin/settings", data={"meal_windows": original["meal_windows"], "reason": "E2E restore"}, headers=CSRF)
    a.goto(BASE + "/admin/settings"); a.wait_for_load_state("networkidle")
    a.fill("input[aria-label='LUNCH start']", "15:00"); a.fill("input[aria-label='LUNCH end']", "14:00")
    a.click("button:has-text('Save settings')"); a.wait_for_timeout(700)
    ok("settings: invalid lunch window rejected", a.locator("text=/before|after|end/i").count() > 0)
    a.click("button:has-text('Discard')");     a.fill("input[aria-label='LUNCH start']", "11:30"); a.click("button:has-text('Save settings')"); a.wait_for_timeout(700)
    ok("settings: valid change saved", a.request.get(BASE + "/api/admin/settings").json()["meal_windows"]["LUNCH"]["start"] == "11:30")
    a.fill("input[aria-label='LUNCH start']", "11:00"); a.click("button:has-text('Save settings')"); a.wait_for_timeout(600)

    a.goto(BASE + "/admin/users"); a.wait_for_load_state("networkidle")
    a.click("button:has-text('Add user')"); ud = a.locator("[role=dialog]")
    ud.locator("input").nth(0).fill("Yvonne Scanner"); ud.locator("input").nth(1).fill("yvonne.s@campusmeals.test")
    ud.locator("button:has-text('Create account')").click(); a.wait_for_timeout(800)
    ok("user created with temporary password", a.locator("text=Temporary password for Yvonne Scanner").count() > 0)
    pw = a.locator("code").first.inner_text()
    yctx = b.new_context(); y = login(yctx, "yvonne.s@campusmeals.test", pw)
    ok("new staff can sign in with temp password", "/scanner" in y.url, y.url)

    a.goto(BASE + "/admin/audit"); a.wait_for_load_state("networkidle")
    txt = a.inner_text("main")
    for act in ["Payment refunded", "Meal scan", "Settings updated", "Student status changed", "Payment recorded"]:
        ok(f"audit contains '{act}'", act.lower() in txt.lower() or a.request.get(BASE + "/api/admin/audit?pageSize=200").text.lower().find(act.upper().replace(' ', '_')) >= 0)
    js = [e for e in a._errs if "Failed to load resource" not in e]
    ok("admin pages: no JS errors (4xx from deliberate bad input excluded)", not js, "; ".join(js[:3]))
    b.close()

passed = sum(1 for r in results if r[1]); print(f"\n{passed}/{len(results)} checks passed")
json.dump([{"check": n, "pass": p, "detail": e} for n, p, e in results], open(HERE / "e2e-results.json", "w"), indent=1)
raise SystemExit(0 if passed == len(results) else 1)
