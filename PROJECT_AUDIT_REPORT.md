# PROJECT AUDIT, TESTING & REFINEMENT REPORT — NOMCHERRY CAFÉ

**Audit Date:** 2026-11-18 (WIB / UTC+7)  
**Canonical Application Path:** `ProjekCafePBO/nomcherry-web`  
**Runtime Stack:** Node.js (`node:sqlite` WAL + `node:crypto`), Express 5, Vanilla SPA (`HTML5` / `CSS3` / `ES2022`), Playwright Core (Headless Chrome)  
**Final Readiness Status:** **PRODUCTION-READY** (All 5 Backend Test Suites + 17 Playwright E2E Scenarios + 8-Viewport Responsive Matrix + Impeccable Design Detector Passing 100%)

---

## 1. Executive Summary

An end-to-end architectural, functional, visual, responsive, accessibility, performance, and security audit was conducted across the entire **NomCherry Café** Point-of-Sale (POS), Multi-Branch Inventory, Kitchen Queue, and Financial Analytics system.

While the baseline repository passed its pre-existing regression suites and reported `0` dependency vulnerabilities (`npm audit`), deep source-code inspection combined with live Headless Chrome rendering across eight viewport widths (`320px` through `1920px`), four user roles (`admin`, `manager`, `owner`, `kasir`), and both color themes (`light`, `dark`) uncovered **15 actionable root-cause issues** (0 Critical, 6 High, 8 Medium, 1 Low).

Every confirmed issue was resolved at its root cause without introducing external dependencies, altering existing business workflows, modifying operational database records, or deviating from NomCherry's cherry-accented card design language. Automated test coverage was expanded with a dedicated 10-part **Master Audit & Security Suite** (`tests/test-master-audit.js`) and 3 new browser E2E scenarios (`17` total Playwright scenarios).

---

## 2. Initial Project Condition

- **Repository Topology:** Consolidated under `ProjekCafePBO/` (`main` branch, clean working tree at commit `ffd50c3`), with `ProjectCafe/nomcherry-web` linked via NTFS Directory Junction to `ProjekCafePBO/nomcherry-web`. Legacy Java Swing (`archive/legacy-java-swing/`) and legacy modular frontend scripts (`archive/legacy-frontend-js/`) were already archived cleanly.
- **Baseline Test Suite:** Existing backend tests (`test-nomcherry.js`, `audit-all-features.js`, `test-security.js`, `test-audit-remediation.js`) and 14 E2E tests passed at baseline; `npm audit` reported `0` vulnerabilities.
- **Key Gaps Identified During Deep Audit:**
  1. Severe mobile layout collision inside the **Stock Opname** modal at `320px`–`560px` where item titles overlapped system stock counts and physical inputs overlapped status badges.
  2. Complete absence of an **Admin User Management UI** in `#view-settings` despite full backend API support (`/api/users`) and explicit copy on the login help modal instructing staff to have an Administrator reset passwords via account management.
  3. Unenforced `must_change_password` flag after CLI admin bootstrap or admin password resets (allowing temporary credentials to mutate data indefinitely without rotation).
  4. Non-atomic database writes in `PUT /api/settings` allowing `cabang` rows to mutate even when global settings validation failed (`400 Bad Request`).
  5. Cross-branch financial revenue disclosure in `GET /api/reports/dashboard` (`branch_comparison`) to `kasir` accounts.
  6. Missing cross-origin CSRF (`Origin`/`Referer`) verification on unsafe API endpoints (including Login CSRF), unvalidated menu image URL schemes, successful logins counted toward IP rate-limit lockouts, dead 404 Unsplash URLs on 3 seeded menus, `1,266px` detached `#user-popover` positioning, broken 60%-width mobile tabbar on `kasir`/`owner` roles, N+1 synchronous SQLite queries during 10-second polling, and unauthenticated `401` console errors on `/login`.

---

## 3. Issues Discovered by Severity

| ID | Severity | Category | Summary of Issue | Location | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **AUD-01** | **High** | UI/UX & Mobile | Stock Opname modal rows collided on `320px`–`560px` (`.ac-row` `34px` first column crushed item names onto `Sistem: X` and inputs onto status pills). | `public/js/index-app.js`, `public/css/cofra-theme.css` | **FIXED & VERIFIED** |
| **AUD-02** | **High** | Functional | Admin User Management UI (`GET/POST/DELETE /api/users`, `POST /api/users/:id/reset-password`) was missing from `#view-settings` despite login help instructions promising it. | `public/index.html`, `public/js/index-app.js` | **FIXED & VERIFIED** |
| **AUD-03** | **High** | Security / Auth | `must_change_password = 1` (set on bootstrap & admin password reset) was neither surfaced in the UI nor enforced on state-changing API routes. | `src/services/authService.js`, `public/js/index-app.js`, `public/index.html` | **FIXED & VERIFIED** |
| **AUD-04** | **High** | Data Integrity | `PUT /api/settings` executed `UPDATE cabang` outside a transaction before validating global settings, causing partial DB commits on `400` validation errors; `low_stock_threshold` lacked a UI input. | `src/controllers/settingsController.js`, `src/services/settingsService.js`, `public/index.html` | **FIXED & VERIFIED** |
| **AUD-05** | **High** | Security / RBAC | `GET /api/reports/dashboard` exposed all branches' revenue & order counts in `branch_comparison` to single-branch `kasir` accounts. | `src/controllers/reportController.js` | **FIXED & VERIFIED** |
| **AUD-06** | **High** | Security | Unsafe API methods lacked `Origin`/`Referer` CSRF verification (Login CSRF); `menuController` accepted arbitrary `gambar` schemes (`javascript:`, SVG data URIs) while CSP blocked valid non-Unsplash HTTPS images; `createUser`/`deleteUser` lacked username regex & last-admin count guard; login rate limiter penalized successful shift logins. | `src/server.js`, `src/routes/api.js`, `src/controllers/menuController.js`, `src/controllers/authController.js`, `src/controllers/branchController.js` | **FIXED & VERIFIED** |
| **AUD-07** | **Medium** | UI/UX Layout | `#user-popover` opened at fixed top-right (`top: 64px; right: 22px`), `1,266px` away from its bottom-left `#sidebar-user-btn` trigger. | `public/js/index-app.js`, `public/css/cofra-theme.css` | **FIXED & VERIFIED** |
| **AUD-08** | **Medium** | Responsive | Mobile bottom `.tabbar` hardcoded `repeat(5, 1fr)` grid, leaving 40% blank space on `kasir`/`owner` roles and lacking a `Pengaturan` shortcut. | `public/css/cofra-theme.css`, `public/index.html` | **FIXED & VERIFIED** |
| **AUD-09** | **Medium** | UI/UX Layout | `#view-settings` left column (`340px`) used a 2-column `.formgrid`, clipping `<select>` labels (`Terang (Ligh`, `Thermal 80m`) and password placeholders; user avatars showed `S(` and `C(` on parenthesized names. | `public/css/cofra-theme.css`, `public/index.html`, `public/js/index-app.js` | **FIXED & VERIFIED** |
| **AUD-10** | **Medium** | Auth & UX | Login checkbox `#r` ("Tetap masuk di perangkat ini") was unwired; `/login` fired `GET /api/auth/session` causing a red `401` browser console error on every unauthenticated visit; theme preference was not synced between `/login` and `/index.html`. | `public/login.html`, `public/js/login.js`, `src/controllers/authController.js`, `src/services/authService.js` | **FIXED & VERIFIED** |
| **AUD-11** | **Medium** | HTTP Routing | `server.js` fallback served `200 OK` HTML (`login.html`) for missing static assets (`.js`, `.css`, `.png`) and unknown routes instead of `404`. | `src/server.js` | **FIXED & VERIFIED** |
| **AUD-12** | **Medium** | Assets / UI | Three pre-seeded menu items (`MNU010`, `MNU014`, `MNU019`) referenced dead HTTP `404` Unsplash URLs, rendering cropped fallback logos. | `src/database/db.js`, `public/css/cofra-theme.css`, `public/js/index-app.js` | **FIXED & VERIFIED** |
| **AUD-13** | **Medium** | Performance | `GET /api/menu` and `GET /api/stock` executed ~120 synchronous N+1 SQLite queries per poll cycle; frontend background polls fetched hidden analytics/logs every 10s and rebuilt unchanged product grids (dropping keyboard focus). | `src/database/db.js`, `src/controllers/menuController.js`, `src/controllers/stockController.js`, `public/js/index-app.js` | **FIXED & VERIFIED** |
| **AUD-14** | **Medium** | Data Viz & Print | `GET /api/reports/analytics` omitted zero-order months in the 6-month chart; empty Overview chart overlapped `"Rp 0"` Y-axis labels and flashed `-100%` before opening; `@media print` inherited Dark Mode colors & `90dvh` clipping on thermal receipts. | `src/controllers/reportController.js`, `public/css/cofra-theme.css`, `public/js/index-app.js` | **FIXED & VERIFIED** |
| **AUD-15** | **Low** | Accessibility & Docs | Search `<input>` elements had a `22px` hit target & `<16px` mobile font size; `prefers-reduced-motion` used a global `0.001ms !important` kill; `.ac-sum__card .delta` stretched full width; `.jar__text b` truncated at 1 line; workspace root `README.md` was stale. | `public/css/cofra-theme.css`, `README.md` | **FIXED & VERIFIED** |

---

## 4. Root Cause Analysis & Implemented Fixes

### 4.1 Stock Opname Mobile Layout Collision (`AUD-01`)
- **Root Cause:** `openStockOpnameModal()` rendered rows with `.ac-row`. At `<= 560px`, `.ac-row` defines `grid-template-columns: 34px minmax(0, 1fr)` assuming a `34px` leading icon. Because Stock Opname placed `.ac-row__who` (`min-width: 140px`) in column 1, text overflowed directly across column 2 (`Sistem: 12`), while row 2 placed the `78px` numeric input inside the `34px` track directly over the discrepancy badge.
- **Fix:** Created a dedicated `.opname-row` responsive grid (`5` columns on desktop; clean `minmax(0, 1fr) auto` 2-column stack with full-width reason input on `<= 760px`). Verified programmatically at `320px` (`overlaps: 0`).

### 4.2 Admin User Management UI & Forced Password Rotation (`AUD-02`, `AUD-03`)
- **Root Cause:** When legacy frontend scripts were archived, no UI panel was added to `#view-settings` for `/api/users`. Furthermore, `must_change_password` was stored in SQLite and returned in session JSON, but neither `requireAuth` nor `index-app.js` enforced it.
- **Fix:**
  - Added `#admin-users-card` (visible strictly to `admin`), `#user-create-modal`, and `#user-reset-pwd-modal` in `public/index.html` and wired full CRUD + password reset + confirmation dialogs in `public/js/index-app.js`.
  - Updated `requireAuth` in `src/services/authService.js` to block all state-changing API calls (`POST`/`PUT`/`PATCH`/`DELETE` except `/auth/change-password` and `/auth/logout`) with `403 PASSWORD_CHANGE_REQUIRED` while `must_change_password` is active.
  - Updated `boot()` and `switchView()` in `public/js/index-app.js` to route affected users straight to `#view-settings`, display `#must-change-pwd-banner`, focus `#pwd-current`, and lock navigation until password rotation succeeds.

### 4.3 Atomic Settings Updates & Low-Stock Threshold UI (`AUD-04`)
- **Root Cause:** `settingsController.updateSettings` ran `db.run('UPDATE cabang ...')` prior to calling `settingsService.update(globalPayload)`.
- **Fix:** Validated both branch fields (including max lengths `150`/`60`/`250`, mirrored in `branchController.update`) and global settings (`settingsService.validate`) upfront, then executed both updates inside a single `db.transaction()`. Added `#set-low-stock-threshold` to `#settings-form`.

### 4.4 Security, RBAC, CSRF & Rate-Limit Hardening (`AUD-05`, `AUD-06`, `AUD-10`, `AUD-11`)
- **Fixes Implemented:**
  - **Cross-Branch Isolation:** Filtered `branch_comparison` in `reportController.getDashboardMetrics` to `WHERE c.id_cabang = ?` when `req.user.peran === 'kasir'`.
  - **Same-Origin CSRF Middleware:** Added `verifySameOrigin` in `src/server.js` for `POST`/`PUT`/`PATCH`/`DELETE` requests on `/api`, rejecting mismatched `Origin` or `Referer` headers with `403`.
  - **Menu Image URL Validation & CSP:** Added `validateImageUrl()` in `menuController.js` (allowing `assets/...`, `https://...`, and raster `data:image/(png|jpeg|jpg|webp|gif);base64,...` while blocking `javascript:`, `http://`, `data:text/html`, and `data:image/svg+xml`) and updated CSP `img-src` to `'self' data: https:`.
  - **User Account Bounds:** Enforced `/^[a-zA-Z0-9_.-]{3,40}$/` and case-insensitive uniqueness on `username`, `<= 100` chars on `nama_pengguna`, and a `COUNT(*) WHERE peran = 'admin'` last-admin deletion guard in `authController.js`.
  - **Failed-Only Login Rate Limiter:** Updated `loginRateLimiter` in `src/routes/api.js` to count only failed login responses (`400`/`401`/`403`), clear failure counters on `200`, and bound the tracking `Map` to `5,000` IPs.
  - **Remember-Me & Zero-401 Config:** Wired `#r` (`remember_me`) to toggle `Max-Age` vs session-only cookies, and included active session state in `GET /api/auth/config` so `/login` loads with `0` console errors.
  - **Strict 404 Fallback:** Updated `src/server.js` fallback middleware to return `404 text/plain` on missing static assets and HTTP `404` status on unknown routes.

### 4.5 Performance, Data Visualization, Responsive & Print Polish (`AUD-07`–`AUD-09`, `AUD-12`–`AUD-15`)
- **Batched SQLite Stock Sync:** Added `db.syncBranchStockBatch(branchId, menuRows)` in `src/database/db.js` and batched fallback expiry lookup in `stockController.js`, reducing steady-state SQLite queries per poll cycle from **~120 queries down to ~4 queries** while preserving 100% behavioral parity.
- **Smart Polling & Render Signatures:** `syncWithBackend({ background: true })` now skips fetching `/api/stock/logs` and `/api/reports/analytics` when those views are inactive (fetching on demand on view switch) and uses render signatures on POS/Catalog product grids so background polls do not destroy focused DOM elements.
- **Popover, Tabbar, Settings, Charts & Print:**
  - Anchored `#user-popover` and `#notif-popover` dynamically to their trigger button bounding rectangles (`dx: 0, dy: 8`).
  - Converted mobile `.tabbar` to `display: flex` with `flex: 1 1 0` and added an `Akun` (`settings`) tab so every role has a balanced full-width mobile bar.
  - Switched `.st-side .formgrid` to single-column so select dropdowns and password inputs never clip; sanitized `extractInitials()` to ignore parentheses (`SK`, `CM`).
  - Replaced the 3 dead 404 Unsplash URLs (`MNU010`, `MNU014`, `MNU019`) with verified live photography and added `.prod-img.is-fallback` containment styling.
  - Zero-filled all 6 trailing calendar months in `reportController.getAnalytics`, hid empty-chart `"Rp 0"` Y-axis overlap, and forced `#ffffff` background / `#000000` ink / unclipped height in `@media print` for thermal receipts.

---

## 5. List of Modified & Created Files

| File Path | Change Type | Purpose |
| :--- | :--- | :--- |
| `ProjekCafePBO/nomcherry-web/src/server.js` | Modified | Added `verifySameOrigin` CSRF guard, broadened CSP `img-src` to `'self' data: https:`, fixed `404` asset/route fallback. |
| `ProjekCafePBO/nomcherry-web/src/routes/api.js` | Modified | Upgraded `loginRateLimiter` to penalize only failed attempts, clear on `200`, and cap tracked IPs at `5,000`. |
| `ProjekCafePBO/nomcherry-web/src/services/authService.js` | Modified | Added `persistent` option to `setSessionCookie` and enforced `must_change_password` on state-changing API requests. |
| `ProjekCafePBO/nomcherry-web/src/services/settingsService.js` | Modified | Exported `validate` and `applyValidated` for atomic multi-table settings transactions. |
| `ProjekCafePBO/nomcherry-web/src/controllers/authController.js` | Modified | Added session discovery to `getPublicConfig`, `remember_me` cookie handling, username regex/case bounds, and last-admin deletion guard. |
| `ProjekCafePBO/nomcherry-web/src/controllers/settingsController.js` | Modified | Wrapped branch + global settings validation and updates into a single atomic `db.transaction()`. |
| `ProjekCafePBO/nomcherry-web/src/controllers/branchController.js` | Modified | Enforced strict max-length validation (`150`/`60`/`250`) on branch updates. |
| `ProjekCafePBO/nomcherry-web/src/controllers/menuController.js` | Modified | Added `validateImageUrl()` scheme whitelist, length bounds, and switched `getAll` to `db.syncBranchStockBatch()`. |
| `ProjekCafePBO/nomcherry-web/src/controllers/stockController.js` | Modified | Switched `getStockList` to `db.syncBranchStockBatch()` and batched fallback expiry lookup. |
| `ProjekCafePBO/nomcherry-web/src/controllers/reportController.js` | Modified | Restricted `branch_comparison` for `kasir` role and zero-filled 6-month analytics timeline. |
| `ProjekCafePBO/nomcherry-web/src/database/db.js` | Modified | Added `syncBranchStockBatch()` and repaired 3 dead HTTP `404` Unsplash seed image URLs idempotently. |
| `ProjekCafePBO/nomcherry-web/public/login.html` | Modified | Added `[data-theme="dark"]` support, header theme toggle button, coarse-pointer targets, and reduced-motion rules. |
| `ProjekCafePBO/nomcherry-web/public/js/login.js` | Modified | Consolidated config + session check (zero `401` console errors), wired `#r` (`remember_me`), and synced `nomcherry_theme`. |
| `ProjekCafePBO/nomcherry-web/public/index.html` | Modified | Added `#must-change-pwd-banner`, `#set-low-stock-threshold`, `#admin-users-card`, user create/reset modals, and mobile `Akun` tab. |
| `ProjekCafePBO/nomcherry-web/public/css/cofra-theme.css` | Modified | Added `.opname-row`, `.st-side`, flexible `.tabbar`, full-height `.input input`, dark-safe `@media print`, and intentional reduced-motion CSS. |
| `ProjekCafePBO/nomcherry-web/public/js/index-app.js` | Modified | Wired Admin User CRUD/reset, forced password rotation lock, dynamic popover anchoring, smart polling, grid render signatures, and clean avatar initials. |
| `ProjekCafePBO/nomcherry-web/package.json` | Modified | Registered `tests/test-master-audit.js` in `npm test`. |
| `ProjekCafePBO/nomcherry-web/tests/test-master-audit.js` | Created | 10-part automated security, atomicity, RBAC, CSRF, rate-limit, 404, and batch-sync regression suite. |
| `ProjekCafePBO/nomcherry-web/tests/e2e/e2e.test.js` | Modified | Expanded to 17 E2E scenarios covering all 8 viewports (`320px`–`1920px`), `320px` Stock Opname overlap check, popover proximity, zero-401 `/login`, and Admin User Management + forced password rotation journey. |
| `ProjekCafePBO/README.md` & `README.md` | Modified | Updated RBAC & account management documentation and synchronized workspace root `README.md`. |

---

## 6. Complete Feature Testing Matrix

| Module / Feature | Roles Permitted | Automated & Browser Verification | Status |
| :--- | :--- | :--- | :--- |
| **Login, Logout & Session Cookies (`HttpOnly`, `SameSite=Strict`)** | All | Valid/invalid credentials, `remember_me` (`Max-Age` vs session cookie), session resume banner, logout session revocation, zero console errors. | **VERIFIED** |
| **Forced Password Rotation (`must_change_password`)** | All | Bootstrap & Admin reset flag enforcement (`403` on API mutations, UI lock to `#view-settings` until rotated). | **VERIFIED** |
| **Multi-Branch Selector & Cashier Lock (`CBG001` / `CBG002`)** | Admin, Manager, Owner (switch); Kasir (locked) | Branch persistence, non-empty cart confirmation guard on switch, strict `403` cross-branch API rejection for cashiers. | **VERIFIED** |
| **Overview Dashboard (`Hari Ini`, `7d`, `30d`)** | All (branch-scoped for Kasir) | Real SQLite KPIs, WIB day boundaries, SVG area trend, category split, interactive 3-card payment stack, priority stock jars, recent receipts, barista queue. | **VERIFIED** |
| **POS Catalog, Search, Category Tabs & Photo Toggle** | Admin, Kasir | 24 verified live product photos, category filter, keyword search, `Ctrl+K` shortcut, expired/out-of-stock blocking. | **VERIFIED** |
| **POS Checkout (Dine-In / Takeaway / Delivery × QRIS / Cash / EDC)** | Admin, Kasir | All 9 combinations, table validation, QRIS manual check, cash change math, EDC ref, manual promo chips, `Idempotency-Key` replay & `409` conflict, mobile bottom sheet. | **VERIFIED** |
| **Thermal Receipt Preview & Print (`80mm` / `58mm`)** | All | Immutable server snapshot (historical tax rate, branch address/phone, cashier), unsaved DOM isolation, Dark-Mode safe `@media print`. | **VERIFIED** |
| **Orders History, Server Pagination & Barista Kitchen Queue** | All (view); Admin, Manager, Kasir (serve) | Full-dataset summary (>500 rows), paginated list, status/payment/date/search filters, `PATCH /api/orders/:id/status`, live 2-terminal polling sync. | **VERIFIED** |
| **Menu Catalog CRUD & Per-Branch Stock Allocation** | Admin, Manager | Create (single-branch stock allocation, `0` on other branches), edit, URL protocol validation, soft-deactivation when referenced by history. | **VERIFIED** |
| **Inventory Management, Opname, Bulk Restock & Audit Logs** | Admin, Manager (mutate); Owner (read) | `MASUK`, `KELUAR`, `PENYESUAIAN`, `RUSAK`, `KADALUARSA`, physical Stock Opname modal, controlled bulk restock, H-0/expired blocking, read-only reconciliation. | **VERIFIED** |
| **Financial Reports, 6-Month Bar Chart, Heatmap & CSV Export** | Admin, Manager, Owner | Date-range filter, stored historical tax sums, continuous 6-month bar chart, WIB day/hour heatmap, formula-injection-safe CSV export. | **VERIFIED** |
| **Settings (Personal, Business, Branch Identity)** | All (local/pwd); Admin, Manager (global); Admin (branch) | Theme & thermal size persistence, own password change (revokes other devices), atomic global + branch settings update, `low_stock_threshold`. | **VERIFIED** |
| **Admin User Account Management** | Admin | List staff accounts, create user (`scrypt` hashed), reset user password (revokes sessions + forces rotation), delete user (protects `USR001`, self, last admin, & FK history). | **VERIFIED** |
| **Member Loyalty Program (`#view-members`)** | All (informational) | Explicitly marked **Belum Aktif** in UI (no fake member rows or points database implemented in current release; manual POS promo chips provided). | **INTENTIONALLY DISABLED** |
| **Physical Thermal Printer Hardware Spooling** | All | Print CSS & `window.print()` verified in Headless Chrome; physical USB/Bluetooth thermal printer paper feed cannot be tested without attached hardware. | **NOT TESTED (Hardware)** |

---

## 7. Responsive Design Verification Results (`320px` – `1920px`)

Verified programmatically in Headless Chrome (`document.documentElement.scrollWidth <= window.innerWidth`, without `html/body { overflow-x: hidden }` masking, zero element collisions, and `>= 28px` / coarse-pointer `>= 38px` touch targets):

| Page / Surface | `320px` | `375px` | `390px` | `768px` | `1024px` | `1280px` | `1440px` | `1920px` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Login (`/login`)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Ringkasan (`#view-overview`)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Kasir POS (`#view-pos` + Bottom Sheet)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Pesanan & Dapur (`#view-orders`)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Katalog Menu (`#view-catalog`)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Inventori Stok (`#view-inventory` + Opname)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Laporan & Analitik (`#view-reports`)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Member Loyalitas (`#view-members`)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| **Pengaturan & Akun (`#view-settings`)** | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |

---

## 8. Before-and-After Visual Verification Artifacts

Captured from live Headless Chrome sessions against isolated temporary SQLite databases under `ProjekCafePBO/audit/master-audit-screenshots/`:

| Surface Inspected | Before Fix | After Fix | Visual Verification Outcome |
| :--- | :--- | :--- | :--- |
| **Stock Opname Modal (`320px`)** | `before/before-opname-modal-320.png` | `after/after-opname-modal-320.png` | Eliminated severe title/count and input/badge collisions (`overlaps: 0`). |
| **User Session Popover & Empty Chart (`1440px`)** | `before/before-user-popover-desktop-1440.png` | `after/after-user-popover-desktop-1440.png` | Anchored popover directly above `#sidebar-user-btn` (`dx: 0, dy: 8`); fixed empty-chart label overlap & 2-line jar titles. |
| **Cashier Mobile Tabbar (`375px`)** | `before/before-kasir-mobile-tabbar-375.png` | `after/after-kasir-mobile-tabbar-375.png` | Eliminated 40% empty right-hand gap; added `Akun` shortcut across full width. |
| **Settings & Admin User Management (`1440px`)** | `before/before-settings-admin-1440.png` | `after/after-settings-admin-1440.png` | Unclipped select dropdowns & password inputs; added `low_stock_threshold` & `Manajemen Akun Pengguna` with clean `AU/DD/SK/HA/CM/DO` initials. |
| **Reports 6-Month Chart (`1440px`)** | `before/before-reports-1440.png` | `after/after-reports-1440.png` | Displays all 6 trailing calendar months (`Jun`–`Nov`) instead of a single isolated bar. |
| **Menu Catalog Photography (`1440px`)** | `before/before-catalog-1440.png` | `after/after-catalog-1440.png` | Replaced 3 broken 404 Unsplash URLs (`MNU010`, `MNU014`, `MNU019`); 24/24 photos load cleanly. |

---

## 9. Commands Executed & Actual Results

1. **Dependency Vulnerability Audit:**
   - Command: `npm audit`
   - Result: `found 0 vulnerabilities` (Exit code `0`)
2. **JavaScript Syntax Check Across All Source, Public & Test Files:**
   - Command: `Get-ChildItem -Recurse -Filter "*.js" src, public, tests | ForEach-Object { node --check $_.FullName }`
   - Result: `Syntax check: ALL JS FILES VALID` (Exit code `0`)
3. **Impeccable Mechanical UI Anti-Pattern Detector:**
   - Command: `impeccable.cmd detect --json public/index.html public/login.html public/css/cofra-theme.css`
   - Result: `[]` (`0` design or accessibility anti-patterns detected, Exit code `0`)
4. **Complete Backend, Security, Remediation, Master Audit & Playwright E2E Suite:**
   - Command: `npm run test:all`
   - Result:
     - `test-nomcherry.js`: **12/12 checks passed**
     - `audit-all-features.js`: **16/16 feature audits passed**
     - `test-security.js`: **All security, RBAC, 9-combo checkout & stock tests passed**
     - `test-audit-remediation.js`: **10/10 backend invariant suites passed**
     - `test-master-audit.js`: **10/10 master audit & security suites passed**
     - `tests/e2e/e2e.test.js`: **17/17 Playwright Headless Chrome scenarios passed (`320px`–`1920px`)**
5. **Production Zero-Demo Boot & Health Verification:**
   - Command: `NODE_ENV=production SEED_DEMO_DATA=false node ... /api/health & /api/auth/config`
   - Result: `{"health":"ok","demo_mode":false,"bootstrap_required":true}` (Exit code `0`)

---

## 10. Remaining Limitations & Operational Notes

1. **QRIS & EDC Payment Integration:** By intentional product design, QRIS and EDC payments operate in cashier-confirmation mode (manual verification checkbox / optional EDC approval reference) rather than live webhook integration with an external payment gateway.
2. **Loyalty Member Module:** Marked explicitly as **Belum Aktif** in both the sidebar and `#view-members` until business rules for point accrual and redemption tiers are defined; cashiers can apply manual promotional discounts on `#view-pos`.
3. **In-Memory Rate Limiting & Polling:** Login rate limiting (`api.js`) is per-Node.js process, and multi-terminal synchronization uses controlled 10-second HTTP polling suitable for single-instance café deployments backed by SQLite WAL.
4. **Single Active Expiry Date per Branch Item:** `stok_cabang` tracks one active `tanggal_kadaluarsa` per menu per branch (blocking expired items `< today` and warning at `0..7` days), rather than multi-lot warehouse FEFO batching.

---

## 11. Final Readiness Assessment

**NomCherry Café (`nomcherry-web`) is verified stable, secure, accessible, responsive across `320px`–`1920px`, free of runtime/console errors, and ready for production operation.** Operational database state (`src/database/nomcherry.db`) remained completely untouched throughout testing, and a verified `VACUUM INTO` snapshot is stored in `ProjekCafePBO/backups/`.
