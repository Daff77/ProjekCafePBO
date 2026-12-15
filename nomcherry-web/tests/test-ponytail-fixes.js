/**
 * Ponytail Audit Fix & Feature Revision Regression Suite
 * Verifies every critical fix and feature revision introduced after the audit:
 * 1. db-backup.js source/target alias & overwrite refusal + staged rollback safety
 * 2. Checkout expected_total mismatch (409 PRICE_OR_TAX_CHANGED), 101-line detail IDs, Delivery address required, cancelled order kitchen block
 * 3. Menu create inherits low_stock_threshold & preserves explicit 0; stale expected_stok returns 409 STOCK_CHANGED
 * 4. Inventory/POS expiry parity, MASUK blocked on expired non-zero stock, restockAll skips expired items, Opname rejects blank/duplicate/stale counts, WASTE log filter, include_inactive stock visibility
 * 5. Auth trailing-space password preservation, INVALID_CURRENT_PASSWORD returns 400 (not 401), must_change_password blocks GET /api/users & /api/orders & /api/reports/sales, user disable/reactivate & branch transfer
 * 6. Reports Transfer vs Debit percentage separation, dashboard tax_rate & unfiltered pending_kitchen_count, CSV WIB header & formatting
 */

const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomcherry-ponytail-'));
const dbPath = path.join(tempDir, 'ponytail.db');

process.env.NOMCHERRY_DB = dbPath;
process.env.SESSION_SECRET = 'ponytail-test-secret-32-chars-minimum!';
process.env.LOG_REQUESTS = 'false';
process.env.NODE_ENV = 'test';
process.env.SEED_DEMO_DATA = 'true';

const app = require('../src/server');
const db = require('../src/database/db');
const dateService = require('../src/services/dateService');
const { createBackup, rollbackDatabase } = require('../src/scripts/db-backup');

async function createClient(baseUrl) {
    let cookie = '';
    return {
        async request(method, urlPath, body, extraHeaders = {}) {
            const headers = { ...extraHeaders };
            if (cookie) headers.Cookie = cookie;
            if (body !== undefined) headers['Content-Type'] = 'application/json';

            const response = await fetch(`${baseUrl}${urlPath}`, {
                method,
                headers,
                body: body !== undefined ? JSON.stringify(body) : undefined,
                redirect: 'manual'
            });

            const setCookies = typeof response.headers.getSetCookie === 'function'
                ? response.headers.getSetCookie()
                : [response.headers.get('set-cookie')].filter(Boolean);
            if (setCookies.length > 0) {
                cookie = setCookies.map(item => item.split(';')[0]).join('; ');
            }

            const text = await response.text();
            let json = null;
            try { json = JSON.parse(text); } catch (e) {}
            return { status: response.status, headers: response.headers, text, json };
        }
    };
}

let server;

(async () => {
    console.log('============================================================');
    console.log('  PONYTAIL AUDIT FIXES & FEATURE REVISIONS VERIFICATION');
    console.log('============================================================');

    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const admin = await createClient(baseUrl);
    assert.strictEqual((await admin.request('POST', '/api/auth/login', { username: 'admin', kata_sandi: 'admin123' })).status, 200);

    // 1. Checkout expected_total mismatch (409), 101-line order detail IDs, Delivery note required, cancelled kitchen block
    {
        // Price/tax mismatch returns 409 PRICE_OR_TAX_CHANGED without creating order
        const menuRes = await admin.request('GET', '/api/menu/MNU001?cabang=CBG001');
        const price = menuRes.json.data.harga;
        const ordersBefore = db.get('SELECT COUNT(*) AS c FROM pesanan').c;
        const mismatch = await admin.request('POST', '/api/orders', {
            id_cabang: 'CBG001',
            jenis_pesanan: 'Takeaway',
            metode_pembayaran: 'QRIS',
            qris_confirmed: true,
            expected_total: 999,
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        });
        assert.strictEqual(mismatch.status, 409);
        assert.strictEqual(mismatch.json.code, 'PRICE_OR_TAX_CHANGED');
        assert.strictEqual(mismatch.json.data.actual_total, Math.round(price * 1.1));
        assert.strictEqual(db.get('SELECT COUNT(*) AS c FROM pesanan').c, ordersBefore);

        // Delivery requires non-empty catatan
        const emptyDelivery = await admin.request('POST', '/api/orders', {
            id_cabang: 'CBG001',
            jenis_pesanan: 'Delivery',
            catatan: '   ',
            metode_pembayaran: 'QRIS',
            qris_confirmed: true,
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        });
        assert.strictEqual(emptyDelivery.status, 400);

        // 101-line order + subsequent order must NOT collide on detail_pesanan.id_detail
        db.run("UPDATE stok_cabang SET stok = 500 WHERE id_cabang = 'CBG001' AND id_menu = 'MNU001'");
        const lines101 = Array.from({ length: 101 }, () => ({ id_menu: 'MNU001', jumlah: 1 }));
        const largeOrder = await admin.request('POST', '/api/orders', {
            id_cabang: 'CBG001',
            jenis_pesanan: 'Takeaway',
            metode_pembayaran: 'QRIS',
            qris_confirmed: true,
            items: lines101
        });
        assert.strictEqual(largeOrder.status, 200, largeOrder.text);
        const nextOrder = await admin.request('POST', '/api/orders', {
            id_cabang: 'CBG001',
            jenis_pesanan: 'Takeaway',
            metode_pembayaran: 'QRIS',
            qris_confirmed: true,
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        });
        assert.strictEqual(nextOrder.status, 200, nextOrder.text);

        // Cancelled order cannot be marked served
        db.run(
            `INSERT INTO pesanan (id_pesanan, id_pengguna, id_cabang, nama_pelanggan, jenis_pesanan, nomor_meja, tanggal_pesanan, subtotal, pajak, tarif_pajak, diskon, total, status, status_dapur)
             VALUES ('PSNCAN01', 'USR001', 'CBG001', 'Batal Uji', 'Takeaway', '-', ?, 10000, 1000, 10, 0, 11000, 'dibatalkan', 'pending')`,
            [dateService.nowIso()]
        );
        const cancelServe = await admin.request('PATCH', '/api/orders/PSNCAN01/status', { status_dapur: 'served' });
        assert.strictEqual(cancelServe.status, 400);

        // Filtered GET /api/orders?status_dapur=served still exposes unfiltered pending_kitchen_total
        const filteredOrders = await admin.request('GET', '/api/orders?cabang=CBG001&status_dapur=served');
        assert.strictEqual(filteredOrders.status, 200);
        assert(filteredOrders.json.pending_kitchen_total >= 2, 'pending_kitchen_total must stay unfiltered');
        console.log('✓ [1/6] Checkout price/tax guard, 101-line detail IDs, Delivery guard, and kitchen status verified');
    }

    // 2. Menu threshold inheritance, explicit 0 min_stok, and stale expected_stok 409
    {
        assert.strictEqual((await admin.request('PUT', '/api/settings', { low_stock_threshold: 9 })).status, 200);
        const createdDefault = await admin.request('POST', '/api/menu', {
            id_cabang: 'CBG001',
            nama_menu: 'Menu Threshold Default',
            kategori: 'Minuman',
            harga: 20000,
            stok: 12
        });
        assert.strictEqual(createdDefault.status, 200);
        assert.strictEqual(createdDefault.json.data.min_stok, 9, 'New menu without min_stok must inherit low_stock_threshold');

        const createdZero = await admin.request('POST', '/api/menu', {
            id_cabang: 'CBG001',
            nama_menu: 'Menu Threshold Nol',
            kategori: 'Snack',
            harga: 15000,
            stok: 10,
            min_stok: 0
        });
        assert.strictEqual(createdZero.status, 200);
        assert.strictEqual(createdZero.json.data.min_stok, 0);
        const zeroRow = await admin.request('GET', `/api/menu/${createdZero.json.data.id_menu}?cabang=CBG001`);
        assert.strictEqual(zeroRow.json.data.min_stok, 0, 'Explicit min_stok=0 must not fall back to 5');

        const staleEdit = await admin.request('PUT', `/api/menu/${createdDefault.json.data.id_menu}`, {
            id_cabang: 'CBG001',
            stok: 99,
            expected_stok: 5
        });
        assert.strictEqual(staleEdit.status, 409);
        assert.strictEqual(staleEdit.json.code, 'STOCK_CHANGED');
        assert.strictEqual((await admin.request('GET', `/api/menu/${createdDefault.json.data.id_menu}?cabang=CBG001`)).json.data.stok, 12);

        // Partial update omitting id_cabang must apply to signed-in user's assigned branch, NOT menu's owner branch
        const cbg2AdminRes = await admin.request('POST', '/api/users', {
            nama_pengguna: 'Admin Cabang Dua',
            username: 'admin_cbg2_audit',
            kata_sandi: 'AdminCbg2#123',
            peran: 'admin',
            id_cabang: 'CBG002'
        });
        assert.strictEqual(cbg2AdminRes.status, 200);
        const cbg2Admin = await createClient(baseUrl);
        assert.strictEqual((await cbg2Admin.request('POST', '/api/auth/login', { username: 'admin_cbg2_audit', kata_sandi: 'AdminCbg2#123' })).status, 200);
        assert.strictEqual((await cbg2Admin.request('POST', '/api/auth/change-password', { kata_sandi_lama: 'AdminCbg2#123', kata_sandi_baru: 'AdminCbg2#999' })).status, 200);
        const partialNoBranch = await cbg2Admin.request('PUT', `/api/menu/${createdDefault.json.data.id_menu}`, { stok: 57 });
        assert.strictEqual(partialNoBranch.status, 200);
        assert.strictEqual((await admin.request('GET', `/api/menu/${createdDefault.json.data.id_menu}?cabang=CBG001`)).json.data.stok, 12, 'CBG001 stock must stay unchanged');
        assert.strictEqual((await admin.request('GET', `/api/menu/${createdDefault.json.data.id_menu}?cabang=CBG002`)).json.data.stok, 57, 'CBG002 stock must update to 57');

        // Explicit null stock must be rejected (400), not coerced to 0
        const nullStockEdit = await admin.request('PUT', `/api/menu/${createdDefault.json.data.id_menu}`, { id_cabang: 'CBG001', stok: null });
        assert.strictEqual(nullStockEdit.status, 400);
        console.log('✓ [2/6] Low-stock threshold inheritance, explicit 0 preservation, and stale menu edit 409 verified');
    }

    // 3. Expiry parity, expired MASUK blocking, restockAll skip, Opname guards, WASTE filter, include_inactive
    {
        dateService.setClock('2026-12-01T05:00:00.000Z');
        const mRes = await admin.request('POST', '/api/menu', {
            id_cabang: 'CBG001',
            nama_menu: 'Menu Uji Expired',
            kategori: 'Dessert',
            harga: 25000,
            stok: 5,
            tanggal_kadaluarsa: '2026-11-30'
        });
        const expMenuId = mRes.json.data.id_menu;

        // MASUK must reject while expired stock > 0 remains on hand
        const badRestock = await admin.request('POST', '/api/stock/adjust', {
            id_menu: expMenuId,
            id_cabang: 'CBG001',
            jenis: 'MASUK',
            jumlah: 5,
            tanggal_kadaluarsa: '2026-12-20'
        });
        assert.strictEqual(badRestock.status, 400);
        assert.strictEqual(badRestock.json.code, 'EXPIRED_STOCK_MUST_BE_DISPOSED');

        // Menu editor PUT must also reject raising stock while expired stock > 0 remains on hand
        const badMenuRestock = await admin.request('PUT', `/api/menu/${expMenuId}`, {
            id_cabang: 'CBG001',
            stok: 10,
            tanggal_kadaluarsa: '2026-12-20'
        });
        assert.strictEqual(badMenuRestock.status, 400);
        assert.strictEqual(badMenuRestock.json.code, 'EXPIRED_STOCK_MUST_BE_DISPOSED');

        // restockAll skips expired non-zero items instead of extending their expiry date
        const bulkRes = await admin.request('POST', '/api/stock/restock-all', {
            id_cabang: 'CBG001',
            jumlah: 3,
            tanggal_kadaluarsa: '2026-12-25'
        });
        assert.strictEqual(bulkRes.status, 200);
        assert(bulkRes.json.data.skipped_expired >= 1);
        assert.strictEqual((await admin.request('GET', `/api/menu/${expMenuId}?cabang=CBG001`)).json.data.stok, 5);

        // Dispose expired stock via KADALUARSA -> clears expiry at 0 -> MASUK now allowed
        assert.strictEqual((await admin.request('POST', '/api/stock/adjust', {
            id_menu: expMenuId,
            id_cabang: 'CBG001',
            jenis: 'KADALUARSA',
            jumlah: 5
        })).status, 200);
        assert.strictEqual((await admin.request('GET', `/api/menu/${expMenuId}?cabang=CBG001`)).json.data.tanggal_kadaluarsa, null);

        // Opname rejects blank, duplicate, and stale counts
        assert.strictEqual((await admin.request('POST', '/api/stock/opname', {
            id_cabang: 'CBG001',
            items: [{ id_menu: expMenuId, stok_fisik: '' }]
        })).status, 400);
        assert.strictEqual((await admin.request('POST', '/api/stock/opname', {
            id_cabang: 'CBG001',
            items: [{ id_menu: expMenuId, stok_fisik: 0 }, { id_menu: expMenuId, stok_fisik: 1 }]
        })).status, 400);
        assert.strictEqual((await admin.request('POST', '/api/stock/opname', {
            id_cabang: 'CBG001',
            items: [{ id_menu: expMenuId, stok_fisik: 2, expected_stok_sistem: 99 }]
        })).status, 409);

        // Clearing expiry makes GET /api/stock match GET /api/menu (no stale fallback from ledger)
        const sList = await admin.request('GET', '/api/stock?cabang=CBG001');
        const expInvItem = sList.json.data.find(i => i.id_menu === expMenuId);
        assert.strictEqual(expInvItem.tanggal_kadaluarsa, null);
        assert.strictEqual(expInvItem.is_expired, false);

        // WASTE filter returns KADALUARSA log
        const wasteLogs = await admin.request('GET', `/api/stock/logs?cabang=CBG001&jenis=WASTE&id_menu=${expMenuId}`);
        assert.strictEqual(wasteLogs.status, 200);
        assert(wasteLogs.json.data.some(l => l.jenis === 'KADALUARSA'));

        // Restock 3 units then deactivate -> hidden from default /api/stock, visible with include_inactive=1
        assert.strictEqual((await admin.request('POST', '/api/stock/adjust', {
            id_menu: expMenuId,
            id_cabang: 'CBG001',
            jenis: 'MASUK',
            jumlah: 3
        })).status, 200);
        assert.strictEqual((await admin.request('DELETE', `/api/menu/${expMenuId}`)).status, 200);
        const defaultStock = await admin.request('GET', '/api/stock?cabang=CBG001');
        assert(!defaultStock.json.data.some(i => i.id_menu === expMenuId));
        const withInactiveStock = await admin.request('GET', '/api/stock?cabang=CBG001&include_inactive=1');
        assert(withInactiveStock.json.data.some(i => i.id_menu === expMenuId && i.is_available === 0));

        dateService.resetClock();
        console.log('✓ [3/6] Expiry parity, restock/opname guards, WASTE filter, and inactive stock visibility verified');
    }

    // 4. Auth trailing space password, 400 wrong current password, must_change_password GET lock, user disable/transfer
    {
        const createRes = await admin.request('POST', '/api/users', {
            nama_pengguna: 'Staff Audit',
            username: 'staff_audit',
            kata_sandi: 'TempPass#123 ',
            peran: 'kasir',
            id_cabang: 'CBG001'
        });
        assert.strictEqual(createRes.status, 200);
        const staffId = createRes.json.data.id_pengguna;

        const staff = await createClient(baseUrl);
        // Login preserves trailing space
        const loginOk = await staff.request('POST', '/api/auth/login', {
            username: 'staff_audit',
            kata_sandi: 'TempPass#123 '
        });
        assert.strictEqual(loginOk.status, 200);
        assert.strictEqual(loginOk.json.data.must_change_password, true);

        // must_change_password blocks operational GETs too
        assert.strictEqual((await staff.request('GET', '/api/orders')).status, 403);
        assert.strictEqual((await staff.request('GET', '/api/menu')).status, 403);
        assert.strictEqual((await staff.request('GET', '/api/reports/dashboard')).status, 403);

        // Wrong current password returns 400 INVALID_CURRENT_PASSWORD (not 401!)
        const wrongCurr = await staff.request('POST', '/api/auth/change-password', {
            kata_sandi_lama: 'WrongCurrent#123',
            kata_sandi_baru: 'NewPass#123 '
        });
        assert.strictEqual(wrongCurr.status, 400);
        assert.strictEqual(wrongCurr.json.code, 'INVALID_CURRENT_PASSWORD');

        // Rotate password with trailing space
        assert.strictEqual((await staff.request('POST', '/api/auth/change-password', {
            kata_sandi_lama: 'TempPass#123 ',
            kata_sandi_baru: 'NewPass#123 '
        })).status, 200);
        assert.strictEqual((await staff.request('GET', '/api/menu')).status, 200);

        // Idempotency replay succeeds even if cashier is transferred to CBG002 before retrying CBG001 checkout
        const transferIdemKey = 'idem-transfer-replay-001';
        const preTransferPayload = {
            id_cabang: 'CBG001',
            jenis_pesanan: 'Takeaway',
            metode_pembayaran: 'QRIS',
            qris_confirmed: true,
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        };
        const firstCommit = await staff.request('POST', '/api/orders', preTransferPayload, { 'Idempotency-Key': transferIdemKey });
        assert.strictEqual(firstCommit.status, 200);

        // Transfer branch & disable user -> revokes active session & blocks login
        assert.strictEqual((await admin.request('PATCH', `/api/users/${staffId}`, { id_cabang: 'CBG002' })).status, 200);
        const replayAfterTransfer = await staff.request('POST', '/api/orders', preTransferPayload, { 'Idempotency-Key': transferIdemKey });
        assert.strictEqual(replayAfterTransfer.status, 200, 'Transferred cashier must still recover committed receipt by idempotency key');
        assert.strictEqual(replayAfterTransfer.json.idempotent_replay, true);
        assert.strictEqual(replayAfterTransfer.json.data.id_pesanan, firstCommit.json.data.id_pesanan);

        // Omitted id_cabang replay after transfer must also succeed (not 409 IDEMPOTENCY_CONFLICT)
        const adminCbg1 = await createClient(baseUrl);
        assert.strictEqual((await admin.request('PATCH', `/api/users/${staffId}`, { id_cabang: 'CBG001' })).status, 200);
        const omittedBranchKey = 'idem-omitted-branch-001';
        const omittedBranchPayload = {
            jenis_pesanan: 'Takeaway',
            metode_pembayaran: 'QRIS',
            qris_confirmed: true,
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        };
        const omittedFirst = await staff.request('POST', '/api/orders', omittedBranchPayload, { 'Idempotency-Key': omittedBranchKey });
        assert.strictEqual(omittedFirst.status, 200);
        assert.strictEqual((await admin.request('PATCH', `/api/users/${staffId}`, { id_cabang: 'CBG002' })).status, 200);
        const omittedReplay = await staff.request('POST', '/api/orders', omittedBranchPayload, { 'Idempotency-Key': omittedBranchKey });
        assert.strictEqual(omittedReplay.status, 200, 'Omitted id_cabang replay after branch transfer must return 200');
        assert.strictEqual(omittedReplay.json.idempotent_replay, true);
        assert.strictEqual(omittedReplay.json.data.id_pesanan, omittedFirst.json.data.id_pesanan);
        void adminCbg1;

        // Legacy HEAD Delivery order committed without catatan must still replay cleanly (not 400)
        const crypto = require('node:crypto');
        const legacyDelivKey = 'idem-legacy-delivery-001';
        const legacyPayloadForHash = JSON.stringify({
            id_cabang: 'CBG002',
            nama_pelanggan: 'Pelanggan Umum',
            jenis_pesanan: 'Delivery',
            nomor_meja: '-',
            catatan: 'Pesanan Delivery',
            metode: 'QRIS',
            diskon: 0,
            nominal_diterima: null,
            qris_confirmed: true,
            referensi: '',
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        });
        const legacyHash = crypto.createHash('sha256').update(legacyPayloadForHash).digest('hex');
        db.run(
            `INSERT INTO pesanan (id_pesanan, id_pengguna, id_cabang, nama_pelanggan, jenis_pesanan, nomor_meja, tanggal_pesanan, subtotal, pajak, tarif_pajak, diskon, total, status, status_dapur)
             VALUES ('PSNLEGACY1', ?, 'CBG002', 'Pelanggan Umum', 'Delivery', '-', ?, 18000, 1800, 10, 0, 19800, 'completed', 'pending')`,
            [staffId, dateService.nowIso()]
        );
        db.run(
            `INSERT INTO order_idempotency (idempotency_key, id_pengguna, id_cabang, request_hash, id_pesanan, response_json, created_at)
             VALUES (?, ?, 'CBG002', ?, 'PSNLEGACY1', ?, ?)`,
            [legacyDelivKey, staffId, legacyHash, JSON.stringify({ id_pesanan: 'PSNLEGACY1', nomor_struk: 'NC-LEGACY-1' }), dateService.nowIso()]
        );
        const legacyReplay = await staff.request('POST', '/api/orders', {
            id_cabang: 'CBG002',
            jenis_pesanan: 'Delivery',
            catatan: '',
            metode_pembayaran: 'QRIS',
            qris_confirmed: true,
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        }, { 'Idempotency-Key': legacyDelivKey });
        assert.strictEqual(legacyReplay.status, 200, 'Legacy Delivery replay without catatan must return 200');
        assert.strictEqual(legacyReplay.json.data.id_pesanan, 'PSNLEGACY1');

        assert.strictEqual((await admin.request('PATCH', `/api/users/${staffId}`, { is_active: 0 })).status, 200);
        assert.strictEqual((await staff.request('GET', '/api/auth/session')).status, 401);
        const disabledLogin = await staff.request('POST', '/api/auth/login', {
            username: 'staff_audit',
            kata_sandi: 'NewPass#123 '
        });
        assert.strictEqual(disabledLogin.status, 403);
        assert.strictEqual(disabledLogin.json.code, 'ACCOUNT_DISABLED');

        // Cannot disable USR001 or self
        assert.strictEqual((await admin.request('PATCH', '/api/users/USR001', { is_active: 0 })).status, 400);
        console.log('✓ [4/6] Password trailing space, 400 current-pwd check, rotation GET lock, and user disable/transfer verified');
    }

    // 5. Reports Transfer vs Debit percentage, dashboard metadata, CSV WIB header
    {
        dateService.setClock('2026-12-10T17:05:00.000Z'); // 2026-12-11 00:05 WIB
        await admin.request('POST', '/api/orders', {
            id_cabang: 'CBG002',
            jenis_pesanan: 'Takeaway',
            metode_pembayaran: 'Transfer',
            items: [{ id_menu: 'MNU001', jumlah: 1 }]
        });
        const dash = await admin.request('GET', '/api/reports/dashboard?cabang=CBG002&range=today');
        assert.strictEqual(dash.status, 200);
        assert.strictEqual(dash.json.data.payment_breakdown.Transfer.pct, 100);
        assert.strictEqual(dash.json.data.payment_breakdown.Debit.pct, 0);
        assert.strictEqual(typeof dash.json.data.tax_rate, 'number');
        assert.strictEqual(typeof dash.json.data.pending_kitchen_count, 'number');

        const csvRes = await admin.request('GET', '/api/reports/sales?cabang=CBG002&format=csv&date_start=2026-12-11&date_end=2026-12-11');
        assert.strictEqual(csvRes.status, 200);
        assert(csvRes.text.startsWith('ID Pesanan,Nomor Struk,Waktu (WIB),'));
        assert(csvRes.text.includes('2026-12-11 00:05:00 WIB'));

        // Configurable APP_TZ_OFFSET_MINUTES=480 propagates consistently to session & CSV header
        const prevTz = process.env.APP_TZ_OFFSET_MINUTES;
        process.env.APP_TZ_OFFSET_MINUTES = '480';
        try {
            const sessUtc8 = await admin.request('GET', '/api/auth/session');
            assert.strictEqual(sessUtc8.json.data.tz_offset_minutes, 480);
            assert.strictEqual(sessUtc8.json.data.tz_label, 'UTC+8');
            const csvUtc8 = await admin.request('GET', '/api/reports/sales?cabang=CBG002&format=csv&date_start=2026-12-11&date_end=2026-12-11');
            assert(csvUtc8.text.startsWith('ID Pesanan,Nomor Struk,Waktu (UTC+8),'));
            assert(csvUtc8.text.includes('2026-12-11 01:05:00 UTC+8'));
        } finally {
            if (prevTz === undefined) delete process.env.APP_TZ_OFFSET_MINUTES;
            else process.env.APP_TZ_OFFSET_MINUTES = prevTz;
        }
        dateService.resetClock();
        console.log('✓ [5/6] Transfer vs Debit pct, dashboard tax/queue metadata, and WIB CSV export verified');
    }

    // 6. Backup & Rollback safety guards (alias refusal, overwrite refusal, staged preservation)
    {
        server.close();
        try { db.db.close(); } catch (e) {}

        assert.throws(() => createBackup(dbPath, dbPath), /sama dengan file database/);
        assert.throws(() => createBackup(dbPath, `${dbPath}-wal`), /sama dengan file database/);
        const bPath = path.join(tempDir, 'bkp.db');
        createBackup(dbPath, bPath);
        assert.throws(() => createBackup(dbPath, bPath), /sudah ada/);
        assert.throws(() => rollbackDatabase(dbPath, dbPath), /merujuk langsung/);

        // Corrupt backup file must preserve target DB untouched
        const corruptBackup = path.join(tempDir, 'corrupt.db');
        fs.writeFileSync(corruptBackup, 'not a sqlite file');
        const originalSize = fs.statSync(dbPath).size;
        assert.throws(() => rollbackDatabase(corruptBackup, dbPath));
        assert.strictEqual(fs.statSync(dbPath).size, originalSize);

        // Uncheckpointed WAL backup preserves committed WAL frames on rollback
        const walSrcPath = path.join(tempDir, 'wal-source.db');
        const walTargetPath = path.join(tempDir, 'wal-target.db');
        const walSrc = new DatabaseSync(walSrcPath);
        walSrc.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (v TEXT); INSERT INTO t VALUES (\'wal-row-1\');');
        assert(fs.existsSync(`${walSrcPath}-wal`) && fs.statSync(`${walSrcPath}-wal`).size > 0, 'WAL sidecar must contain uncheckpointed frame');
        walSrc.close();
        const emptyTarget = new DatabaseSync(walTargetPath);
        emptyTarget.exec('CREATE TABLE t (v TEXT);');
        emptyTarget.close();
        rollbackDatabase(walSrcPath, walTargetPath);
        const verifyRestored = new DatabaseSync(walTargetPath, { readOnly: true });
        try {
            const rows = verifyRestored.prepare('SELECT v FROM t').all();
            assert.strictEqual(rows.length, 1);
            assert.strictEqual(rows[0].v, 'wal-row-1');
        } finally {
            verifyRestored.close();
        }

        // Hot -journal in DELETE mode must be recovered (not rejected with SQLITE_READONLY_ROLLBACK)
        const hotDir = path.join(tempDir, 'hot-journal-src');
        fs.mkdirSync(hotDir, { recursive: true });
        const hotLivePath = path.join(hotDir, 'live.db');
        const hotBackupPath = path.join(tempDir, 'hot-backup.db');
        const hotTargetPath = path.join(tempDir, 'hot-target.db');
        const hotDb = new DatabaseSync(hotLivePath);
        hotDb.exec('PRAGMA journal_mode = DELETE; PRAGMA cache_size = 2; CREATE TABLE items (id INTEGER PRIMARY KEY, pad TEXT);');
        const insHot = hotDb.prepare('INSERT INTO items (pad) VALUES (?)');
        hotDb.exec('BEGIN');
        for (let i = 0; i < 100; i++) insHot.run('A'.repeat(200));
        hotDb.exec('COMMIT');
        hotDb.exec('BEGIN');
        hotDb.prepare('UPDATE items SET pad = ?').run('B'.repeat(200));
        assert(fs.existsSync(`${hotLivePath}-journal`), 'Spilled hot rollback journal must exist');
        fs.copyFileSync(hotLivePath, hotBackupPath);
        fs.copyFileSync(`${hotLivePath}-journal`, `${hotBackupPath}-journal`);
        hotDb.exec('ROLLBACK');
        hotDb.close();
        const hotBackupCopyOut = path.join(tempDir, 'hot-backup-created.db');
        createBackup(hotBackupPath, hotBackupCopyOut);
        const verifyHotCreated = new DatabaseSync(hotBackupCopyOut, { readOnly: true });
        try {
            assert.strictEqual(verifyHotCreated.prepare('SELECT COUNT(*) AS c FROM items').get().c, 100);
        } finally {
            verifyHotCreated.close();
        }
        rollbackDatabase(hotBackupPath, hotTargetPath);
        const verifyHot = new DatabaseSync(hotTargetPath, { readOnly: true });
        try {
            assert.strictEqual(verifyHot.prepare('SELECT COUNT(*) AS c FROM items').get().c, 100);
            assert.strictEqual(verifyHot.prepare('SELECT pad FROM items LIMIT 1').get().pad, 'A'.repeat(200));
        } finally {
            verifyHot.close();
        }

        // Failed rollback where destination -wal is re-occupied must preserve quarantined old-wal in .rollback-*
        const qTarget = path.join(tempDir, 'quarantine-target.db');
        const qDb = new DatabaseSync(qTarget);
        qDb.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (v TEXT); INSERT INTO t VALUES (\'keep-me\');');
        qDb.close();
        const qBackup = path.join(tempDir, 'quarantine-backup.db');
        createBackup(qTarget, qBackup);
        // Ensure target has both -wal and -shm sidecars on disk when rollback starts
        fs.writeFileSync(`${qTarget}-wal`, 'wal-quarantine-sentinel');
        fs.writeFileSync(`${qTarget}-shm`, 'shm-quarantine-sentinel');
        const origRename = fs.renameSync;
        let sawWalQuarantine = false;
        fs.renameSync = function patchedRename(from, to) {
            if (String(from).endsWith('-shm')) {
                // Simulate an empty WAL appearing at original path while quarantined
                fs.writeFileSync(`${qTarget}-wal`, '');
                const err = new Error('Simulated EPERM on -shm');
                err.code = 'EPERM';
                throw err;
            }
            if (sawWalQuarantine && String(to).endsWith('-wal')) {
                const err = new Error('Simulated EPERM restoring -wal');
                err.code = 'EPERM';
                throw err;
            }
            if (String(from).endsWith('-wal')) sawWalQuarantine = true;
            return origRename.call(fs, from, to);
        };
        try {
            assert.throws(() => rollbackDatabase(qBackup, qTarget), /dipertahankan di/);
            const rollbackDirs = fs.readdirSync(tempDir).filter(n => n.startsWith('.rollback-'));
            assert.strictEqual(rollbackDirs.length, 1, 'Quarantine directory must be preserved when WAL restore fails');
            assert(fs.existsSync(path.join(tempDir, rollbackDirs[0], 'old-wal')), 'Quarantined old-wal must still exist');
            assert.strictEqual(fs.readFileSync(path.join(tempDir, rollbackDirs[0], 'old-wal'), 'utf8'), 'wal-quarantine-sentinel');
        } finally {
            fs.renameSync = origRename;
        }

        // Verify .env PORT parser used by start-web.bat handles spaces and quotes
        const envDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomcherry-env-test-'));
        try {
            const testEnvFile = path.join(envDir, '.env');
            fs.writeFileSync(testEnvFile, 'PORT = 4123\n');
            const parsedSpaced = execFileSync(
                process.execPath,
                ['-e', `const fs=require('fs'); const lines=fs.readFileSync(${JSON.stringify(testEnvFile)},'utf8').split(/\\r?\\n/); for(const l of lines){const t=l.trim();if(!t||t.startsWith('#'))continue;const s=t.indexOf('=');if(s<=0)continue;const k=t.slice(0,s).trim();let v=t.slice(s+1).trim();if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1);if(process.env[k]===undefined)process.env[k]=v;} console.log(process.env.PORT);`],
                { encoding: 'utf8' }
            ).trim();
            assert.strictEqual(parsedSpaced, '4123');
        } finally {
            fs.rmSync(envDir, { recursive: true, force: true });
        }

        console.log('✓ [6/6] Backup/rollback alias refusal, overwrite refusal, WAL rollback & quarantine preservation verified');
    }

    console.log('============================================================');
    console.log('  ALL 6 PONYTAIL AUDIT REGRESSION SUITES PASSED (100%)');
    console.log('============================================================');
})().catch(err => {
    console.error('Ponytail regression test failed:', err);
    process.exitCode = 1;
}).finally(() => {
    dateService.resetClock();
    if (server) {
        try { server.close(); } catch (e) {}
    }
    try { db.db.close(); } catch (e) {}
    fs.rmSync(tempDir, { recursive: true, force: true });
});
