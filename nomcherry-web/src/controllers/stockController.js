/**
 * Stock & Inventory Controller for NomCherry Café
 * Uses dateService for consistent business-day expiry evaluation and strict date validation.
 */

const db = require('../database/db');
const dateService = require('../services/dateService');
const settingsService = require('../services/settingsService');
const { resolveAuthorizedBranch } = require('../services/authService');

const VALID_MOVEMENT_TYPES = ['MASUK', 'KELUAR', 'PENYESUAIAN', 'OPNAME', 'RUSAK', 'KADALUARSA'];

function serverError(res, err, context) {
    console.error(`[stockController] ${context}:`, err.message);
    return res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server' });
}

exports.getStockList = (req, res) => {
    try {
        const { cabang, kategori, search, status, include_inactive } = req.query || {};
        const resolved = resolveAuthorizedBranch(req, cabang);
        if (resolved.errorStatus) {
            return res.status(resolved.errorStatus).json({ success: false, message: resolved.errorMessage });
        }
        const activeBranchId = resolved.branchId;

        const branchRow = db.get('SELECT id_cabang, nama_cabang FROM cabang WHERE id_cabang = ?', [activeBranchId]) || {
            id_cabang: activeBranchId,
            nama_cabang: activeBranchId === 'CBG002' ? 'NomCherry Cabang Timur (Rungkut)' : 'NomCherry Pusat (Jemur)'
        };

        const includeInactiveWithStock = include_inactive === '1' || include_inactive === 'true';
        let sql = `
            SELECT m.id_menu, m.nama_menu, m.harga, m.stok AS menu_stok,
                   COALESCE(m.min_stok, 5) AS menu_min_stok,
                   m.kategori, m.gambar, m.id_cabang AS menu_cabang,
                   COALESCE(m.is_available, 1) AS is_available
            FROM menu m
            LEFT JOIN stok_cabang sc ON sc.id_menu = m.id_menu AND sc.id_cabang = ?
            WHERE ${includeInactiveWithStock ? '(COALESCE(m.is_available, 1) = 1 OR COALESCE(sc.stok, 0) > 0)' : 'COALESCE(m.is_available, 1) = 1'}
        `;
        const params = [activeBranchId];

        if (kategori && kategori !== 'Semua' && kategori !== 'all') {
            sql += ' AND m.kategori = ?';
            params.push(kategori);
        }

        if (search && search.trim() !== '') {
            sql += ' AND (m.nama_menu LIKE ? OR m.id_menu LIKE ?)';
            const term = `%${search.trim()}%`;
            params.push(term, term);
        }

        const rawItems = db.query(sql, params);
        const businessToday = dateService.today();
        const defaultMin = settingsService.getLowStockThreshold();
        const branchStockMap = db.syncBranchStockBatch(activeBranchId, rawItems);

        let enhanced = rawItems.map(item => {
            const branchStock = branchStockMap.get(item.id_menu);
            const stok = branchStock ? branchStock.stok : item.menu_stok;
            const minStok = branchStock && Number.isInteger(branchStock.min_stok)
                ? branchStock.min_stok
                : (Number.isInteger(item.menu_min_stok) ? item.menu_min_stok : defaultMin);

            const expDate = branchStock ? branchStock.tanggal_kadaluarsa : null;
            const expInfo = dateService.evaluateExpiry(expDate, businessToday);

            let statusStok = 'Aman';
            if (stok <= 0) {
                statusStok = 'Habis';
            } else if (stok <= minStok) {
                statusStok = 'Menipis';
            }

            return {
                id_menu: item.id_menu,
                nama_menu: item.nama_menu,
                harga: item.harga,
                stok,
                min_stok: minStok,
                kategori: item.kategori,
                gambar: item.gambar,
                is_available: item.is_available,
                id_cabang: branchRow.id_cabang,
                nama_cabang: branchRow.nama_cabang,
                tanggal_kadaluarsa: expInfo.tanggal_kadaluarsa,
                days_until_expiry: expInfo.days_until_expiry,
                is_expired: expInfo.is_expired,
                is_near_expiry: expInfo.is_near_expiry,
                status_stok: statusStok
            };
        });

        enhanced.sort((a, b) => a.stok - b.stok || a.nama_menu.localeCompare(b.nama_menu));

        const summary = {
            id_cabang: branchRow.id_cabang,
            nama_cabang: branchRow.nama_cabang,
            business_today: businessToday,
            total_items: enhanced.length,
            safe_count: enhanced.filter(i => i.status_stok === 'Aman' && !i.is_expired).length,
            low_stock_count: enhanced.filter(i => i.status_stok === 'Menipis').length,
            out_of_stock_count: enhanced.filter(i => i.status_stok === 'Habis').length,
            expired_count: enhanced.filter(i => i.is_expired).length,
            near_expiry_count: enhanced.filter(i => i.is_near_expiry).length
        };

        if (status && status !== 'all' && status !== 'Semua') {
            if (status === 'Expired') {
                enhanced = enhanced.filter(i => i.is_expired || i.is_near_expiry);
            } else {
                enhanced = enhanced.filter(i => i.status_stok === status);
            }
        }

        return res.json({ success: true, data: enhanced, summary });
    } catch (err) {
        return serverError(res, err, 'getStockList');
    }
};

exports.adjustStock = (req, res) => {
    try {
        const body = req.body || {};
        const {
            id_menu,
            id_cabang,
            id_pengguna,
            jenis,
            jumlah,
            min_stok,
            tanggal_kadaluarsa,
            keterangan
        } = body;

        if (!id_menu || jumlah === undefined || jumlah === null || String(jumlah).trim() === '') {
            return res.status(400).json({ success: false, message: 'Data penyesuaian stok tidak valid' });
        }

        const movementType = String(jenis || 'PENYESUAIAN').toUpperCase();
        if (!VALID_MOVEMENT_TYPES.includes(movementType)) {
            return res.status(400).json({ success: false, message: 'Jenis mutasi stok tidak valid' });
        }

        const qty = Number(jumlah);
        const allowZeroQty = movementType === 'PENYESUAIAN' || movementType === 'OPNAME';
        if (!Number.isInteger(qty) || (allowZeroQty ? qty < 0 : qty <= 0) || qty > 100000) {
            return res.status(400).json({
                success: false,
                message: allowZeroQty
                    ? 'Jumlah stok harus berupa angka bulat 0 atau lebih'
                    : 'Jumlah perubahan stok harus berupa angka bulat positif'
            });
        }

        if (min_stok !== undefined && min_stok !== null && String(min_stok).trim() !== '') {
            const parsedMin = Number(min_stok);
            if (!Number.isInteger(parsedMin) || parsedMin < 0 || parsedMin > 10000) {
                return res.status(400).json({ success: false, message: 'Batas minimum stok harus berupa angka bulat >= 0' });
            }
        }

        if (tanggal_kadaluarsa !== undefined && tanggal_kadaluarsa !== null && String(tanggal_kadaluarsa).trim() !== '') {
            const expCheck = dateService.validateDateParam(tanggal_kadaluarsa, 'Tanggal kedaluwarsa');
            if (!expCheck.valid) {
                return res.status(400).json({ success: false, message: expCheck.message });
            }
        }

        const menu = db.get('SELECT * FROM menu WHERE id_menu = ?', [id_menu]);
        if (!menu) {
            return res.status(404).json({ success: false, message: 'Menu tidak ditemukan' });
        }

        const resolved = resolveAuthorizedBranch(req, id_cabang || menu.id_cabang || 'CBG001');
        if (resolved.errorStatus) {
            return res.status(resolved.errorStatus).json({ success: false, message: resolved.errorMessage });
        }
        const activeCabangId = resolved.branchId;
        const activeUserId = (req.user && req.user.id_pengguna) || id_pengguna || 'USR001';

        let validationError = null;
        const businessToday = dateService.today();
        const result = db.transaction(() => {
            const branchRow = db.syncBranchStockRow(activeCabangId, id_menu);
            const stokSebelum = branchRow ? branchRow.stok : menu.stok;
            let stokBaru = stokSebelum;

            if (movementType === 'MASUK') {
                const existingExp = branchRow ? dateService.evaluateExpiry(branchRow.tanggal_kadaluarsa, businessToday) : { is_expired: false };
                if (stokSebelum > 0 && existingExp.is_expired) {
                    validationError = {
                        code: 'EXPIRED_STOCK_MUST_BE_DISPOSED',
                        message: `Masih terdapat ${stokSebelum} porsi stok kedaluwarsa (${existingExp.tanggal_kadaluarsa}). Catat pemusnahan (KADALUARSA) terlebih dahulu sebelum restock baru.`
                    };
                    return null;
                }
                stokBaru = stokSebelum + qty;
            } else if (movementType === 'KELUAR' || movementType === 'RUSAK' || movementType === 'KADALUARSA') {
                if (qty > stokSebelum) {
                    validationError = {
                        message: `Stok saat ini (${stokSebelum}) tidak mencukupi untuk pengurangan ${qty}`
                    };
                    return null;
                }
                stokBaru = stokSebelum - qty;
            } else {
                stokBaru = qty;
            }

            const expToStore = tanggal_kadaluarsa !== undefined
                ? (tanggal_kadaluarsa && String(tanggal_kadaluarsa).trim() !== '' ? String(tanggal_kadaluarsa).trim() : null)
                : (stokBaru === 0 ? null : undefined);

            const updated = db.applyBranchStockChange({
                id_cabang: activeCabangId,
                id_menu,
                stokBaru,
                minStok: min_stok !== undefined && String(min_stok).trim() !== '' ? Number(min_stok) : undefined,
                tanggalKadaluarsa: expToStore
            });

            const nowIso = dateService.nowIso();
            const stkId = 'STK' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            const selisih = stokBaru - stokSebelum;

            const defaultLabels = {
                MASUK: `Restock barang masuk (+${qty})`,
                KELUAR: `Pengurangan stok manual (-${qty})`,
                RUSAK: `Stok rusak / waste (-${qty})`,
                KADALUARSA: `Pemusnahan stok kedaluwarsa (-${qty})`,
                PENYESUAIAN: `Penyesuaian stok manual (${stokSebelum} -> ${stokBaru})`,
                OPNAME: `Stock Opname (${stokSebelum} -> ${stokBaru})`
            };
            const finalNote = (typeof keterangan === 'string' && keterangan.trim() !== '')
                ? keterangan.trim()
                : (defaultLabels[movementType] || `Mutasi stok (${movementType})`);

            db.run(
                `INSERT INTO stok (id_stok, id_menu, id_cabang, id_pengguna, tanggal, jenis, stok_awal, perubahan, stok_sisa, tanggal_kadaluarsa, keterangan)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    stkId,
                    id_menu,
                    activeCabangId,
                    activeUserId,
                    nowIso,
                    movementType,
                    stokSebelum,
                    selisih,
                    stokBaru,
                    updated.tanggal_kadaluarsa,
                    finalNote
                ]
            );

            return {
                id_stok: stkId,
                id_cabang: activeCabangId,
                jenis: movementType,
                stok_sebelum: stokSebelum,
                stok_baru: stokBaru,
                selisih,
                min_stok: updated.min_stok,
                tanggal_kadaluarsa: updated.tanggal_kadaluarsa,
                keterangan: finalNote
            };
        });

        if (validationError) {
            return res.status(400).json({
                success: false,
                ...(validationError.code ? { code: validationError.code } : {}),
                message: validationError.message
            });
        }

        return res.json({
            success: true,
            message: 'Perubahan stok berhasil disimpan',
            data: { id_menu, nama_menu: menu.nama_menu, ...result }
        });
    } catch (err) {
        return serverError(res, err, 'adjustStock');
    }
};

exports.performStockOpname = (req, res) => {
    try {
        const body = req.body || {};
        const { id_cabang, catatan, items } = body;

        const opnameItems = Array.isArray(items)
            ? items
            : (body.id_menu ? [{ id_menu: body.id_menu, stok_fisik: body.stok_fisik, keterangan: body.keterangan }] : []);

        if (opnameItems.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Daftar item Stock Opname tidak boleh kosong'
            });
        }

        const resolved = resolveAuthorizedBranch(req, id_cabang || 'CBG001');
        if (resolved.errorStatus) {
            return res.status(resolved.errorStatus).json({ success: false, message: resolved.errorMessage });
        }
        const activeCabangId = resolved.branchId;
        const activeUserId = (req.user && req.user.id_pengguna) || body.id_pengguna || 'USR001';

        const seenMenuIds = new Set();
        for (const entry of opnameItems) {
            if (!entry || !entry.id_menu) {
                return res.status(400).json({ success: false, message: 'ID menu pada Stock Opname wajib diisi' });
            }
            if (seenMenuIds.has(entry.id_menu)) {
                return res.status(400).json({ success: false, message: `Duplikat menu pada Stock Opname: ${entry.id_menu}` });
            }
            seenMenuIds.add(entry.id_menu);
            if (entry.stok_fisik === undefined || entry.stok_fisik === null || String(entry.stok_fisik).trim() === '') {
                return res.status(400).json({ success: false, message: `Stok fisik untuk ${entry.id_menu} wajib diisi` });
            }
            const fisik = Number(entry.stok_fisik);
            if (!Number.isInteger(fisik) || fisik < 0 || fisik > 100000) {
                return res.status(400).json({
                    success: false,
                    message: `Stok fisik untuk ${entry.id_menu} harus berupa angka bulat >= 0`
                });
            }
            const exists = db.get('SELECT id_menu FROM menu WHERE id_menu = ?', [entry.id_menu]);
            if (!exists) {
                return res.status(404).json({
                    success: false,
                    message: `Menu dengan ID ${entry.id_menu} tidak ditemukan`
                });
            }
        }

        const nowIso = dateService.nowIso();
        const generalNote = typeof catatan === 'string' && catatan.trim() !== ''
            ? catatan.trim()
            : 'Pencocokan stok fisik (Stock Opname)';

        let conflictError = null;
        const opnameResults = db.transaction(() => {
            const results = [];

            for (let idx = 0; idx < opnameItems.length; idx++) {
                const entry = opnameItems[idx];
                const menu = db.get('SELECT id_menu, nama_menu, stok FROM menu WHERE id_menu = ?', [entry.id_menu]);
                const branchRow = db.syncBranchStockRow(activeCabangId, entry.id_menu);
                const stokSistem = branchRow ? branchRow.stok : menu.stok;
                if (
                    entry.expected_stok_sistem !== undefined &&
                    entry.expected_stok_sistem !== null &&
                    Number.isInteger(Number(entry.expected_stok_sistem)) &&
                    stokSistem !== Number(entry.expected_stok_sistem)
                ) {
                    conflictError = `Stok sistem untuk ${menu.nama_menu} berubah (${entry.expected_stok_sistem} -> ${stokSistem}) saat opname berlangsung. Hitung ulang item tersebut.`;
                    throw new Error('OPNAME_CONFLICT');
                }
                const stokFisik = Number(entry.stok_fisik);
                const selisih = stokFisik - stokSistem;

                const updated = db.applyBranchStockChange({
                    id_cabang: activeCabangId,
                    id_menu: entry.id_menu,
                    stokBaru: stokFisik,
                    tanggalKadaluarsa: stokFisik === 0 ? null : undefined
                });

                const itemReason = typeof entry.keterangan === 'string' && entry.keterangan.trim() !== ''
                    ? entry.keterangan.trim()
                    : generalNote;
                const fullNote = `[Stock Opname] Sistem: ${stokSistem}, Fisik: ${stokFisik}, Selisih: ${selisih >= 0 ? '+' + selisih : selisih} — ${itemReason}`;

                const stkId = 'STK' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + idx;
                db.run(
                    `INSERT INTO stok (id_stok, id_menu, id_cabang, id_pengguna, tanggal, jenis, stok_awal, perubahan, stok_sisa, tanggal_kadaluarsa, keterangan)
                     VALUES (?, ?, ?, ?, ?, 'OPNAME', ?, ?, ?, ?, ?)`,
                    [
                        stkId,
                        entry.id_menu,
                        activeCabangId,
                        activeUserId,
                        nowIso,
                        stokSistem,
                        selisih,
                        stokFisik,
                        updated ? updated.tanggal_kadaluarsa : null,
                        fullNote
                    ]
                );

                results.push({
                    id_stok: stkId,
                    id_menu: entry.id_menu,
                    nama_menu: menu.nama_menu,
                    stok_sistem: stokSistem,
                    stok_fisik: stokFisik,
                    selisih,
                    status_opname: selisih === 0 ? 'Sesuai' : (selisih > 0 ? 'Surplus' : 'Defisit'),
                    keterangan: fullNote
                });
            }

            return results;
        });

        const discrepancyCount = opnameResults.filter(r => r.selisih !== 0).length;

        return res.json({
            success: true,
            message: `Stock Opname berhasil disimpan (${opnameResults.length} item diperiksa, ${discrepancyCount} selisih tercatat)`,
            data: {
                id_cabang: activeCabangId,
                tanggal: nowIso,
                total_checked: opnameResults.length,
                discrepancy_count: discrepancyCount,
                items: opnameResults
            }
        });
    } catch (err) {
        if (err && err.message === 'OPNAME_CONFLICT') {
            return res.status(409).json({
                success: false,
                code: 'STOCK_CHANGED',
                message: 'Stok sistem berubah saat Stock Opname berlangsung. Muat ulang stok lalu hitung ulang item yang berubah.'
            });
        }
        return serverError(res, err, 'performStockOpname');
    }
};

exports.getMutationLogs = (req, res) => {
    try {
        const { id_menu, cabang, jenis, search } = req.query || {};
        const resolved = resolveAuthorizedBranch(req, cabang, { allowAll: true });
        if (resolved.errorStatus) {
            return res.status(resolved.errorStatus).json({ success: false, message: resolved.errorMessage });
        }

        const rawLimit = parseInt(req.query.limit, 10);
        const limit = Number.isInteger(rawLimit) ? Math.min(500, Math.max(1, rawLimit)) : 50;

        let sql = `
            SELECT s.id_stok, s.id_menu, s.id_cabang, s.id_pengguna, s.tanggal, s.jenis,
                   COALESCE(s.stok_awal, s.stok_sisa - s.perubahan) AS stok_awal,
                   s.perubahan, s.stok_sisa, s.tanggal_kadaluarsa, s.keterangan,
                   m.nama_menu, m.kategori, p.nama_pengguna, c.nama_cabang
            FROM stok s
            LEFT JOIN menu m ON s.id_menu = m.id_menu
            LEFT JOIN pengguna p ON s.id_pengguna = p.id_pengguna
            LEFT JOIN cabang c ON s.id_cabang = c.id_cabang
            WHERE 1=1
        `;
        const params = [];

        if (id_menu) {
            sql += ' AND s.id_menu = ?';
            params.push(id_menu);
        }

        if (resolved.branchId && resolved.branchId !== 'all') {
            sql += ' AND s.id_cabang = ?';
            params.push(resolved.branchId);
        }

        if (jenis && jenis !== 'all' && jenis !== 'Semua') {
            const normalized = String(jenis).toUpperCase().trim();
            if (normalized === 'WASTE') {
                sql += " AND s.jenis IN ('RUSAK', 'KADALUARSA', 'KELUAR')";
            } else {
                const types = normalized.split(',').map(t => t.trim()).filter(Boolean);
                if (types.length === 1) {
                    sql += ' AND s.jenis = ?';
                    params.push(types[0]);
                } else if (types.length > 1) {
                    sql += ` AND s.jenis IN (${types.map(() => '?').join(',')})`;
                    params.push(...types);
                }
            }
        }

        if (search && search.trim() !== '') {
            sql += ' AND (m.nama_menu LIKE ? OR s.keterangan LIKE ? OR p.nama_pengguna LIKE ?)';
            const term = `%${search.trim()}%`;
            params.push(term, term, term);
        }

        sql += ' ORDER BY s.tanggal DESC, s.id_stok DESC LIMIT ?';
        params.push(limit);

        const logs = db.query(sql, params);
        return res.json({ success: true, data: logs });
    } catch (err) {
        return serverError(res, err, 'getMutationLogs');
    }
};

exports.restockAll = (req, res) => {
    try {
        const body = req.body || {};
        const requested = Number(body.jumlah ?? 10);
        if (!Number.isInteger(requested) || requested <= 0 || requested > 1000) {
            return res.status(400).json({ success: false, message: 'Jumlah restock harus berupa angka bulat antara 1 dan 1000' });
        }

        if (body.tanggal_kadaluarsa !== undefined && body.tanggal_kadaluarsa !== null && String(body.tanggal_kadaluarsa).trim() !== '') {
            const expCheck = dateService.validateDateParam(body.tanggal_kadaluarsa, 'Tanggal kedaluwarsa');
            if (!expCheck.valid) {
                return res.status(400).json({ success: false, message: expCheck.message });
            }
        }

        const resolved = resolveAuthorizedBranch(req, body.id_cabang || 'CBG001');
        if (resolved.errorStatus) {
            return res.status(resolved.errorStatus).json({ success: false, message: resolved.errorMessage });
        }
        const activeCabangId = resolved.branchId;

        const onlyLowStock = body.only_low_stock === true || body.only_low_stock === 'true' || body.only_low_stock === 1;
        const expiryDate = typeof body.tanggal_kadaluarsa === 'string' && body.tanggal_kadaluarsa.trim() !== ''
            ? body.tanggal_kadaluarsa.trim()
            : undefined;
        const customNote = typeof body.keterangan === 'string' && body.keterangan.trim() !== ''
            ? body.keterangan.trim()
            : `Restock terkontrol (+${requested})`;

        const menus = db.query('SELECT id_menu, nama_menu, stok FROM menu WHERE COALESCE(is_available, 1) = 1');
        const activeUserId = (req.user && req.user.id_pengguna) || 'USR001';

        const businessToday = dateService.today();
        const restockResult = db.transaction(() => {
            const nowIso = dateService.nowIso();
            let count = 0;
            let skippedExpired = 0;

            menus.forEach((menu, idx) => {
                const branchRow = db.syncBranchStockRow(activeCabangId, menu.id_menu);
                const currentStock = branchRow ? branchRow.stok : menu.stok;
                const minStock = branchRow ? branchRow.min_stok : 5;

                if (onlyLowStock && currentStock > minStock) {
                    return;
                }

                const expInfo = branchRow ? dateService.evaluateExpiry(branchRow.tanggal_kadaluarsa, businessToday) : { is_expired: false };
                if (currentStock > 0 && expInfo.is_expired) {
                    skippedExpired += 1;
                    return;
                }

                const newStock = currentStock + requested;
                const updated = db.applyBranchStockChange({
                    id_cabang: activeCabangId,
                    id_menu: menu.id_menu,
                    stokBaru: newStock,
                    tanggalKadaluarsa: expiryDate
                });

                const stkId = 'STK' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + idx;
                db.run(
                    `INSERT INTO stok (id_stok, id_menu, id_cabang, id_pengguna, tanggal, jenis, stok_awal, perubahan, stok_sisa, tanggal_kadaluarsa, keterangan)
                     VALUES (?, ?, ?, ?, ?, 'MASUK', ?, ?, ?, ?, ?)`,
                    [
                        stkId,
                        menu.id_menu,
                        activeCabangId,
                        activeUserId,
                        nowIso,
                        currentStock,
                        requested,
                        newStock,
                        updated.tanggal_kadaluarsa,
                        customNote
                    ]
                );
                count += 1;
            });

            return { count, skippedExpired };
        });

        const skipNote = restockResult.skippedExpired > 0
            ? ` (${restockResult.skippedExpired} item kedaluwarsa dilewati — musnahkan terlebih dahulu)`
            : '';

        return res.json({
            success: true,
            message: restockResult.count > 0
                ? `Restock +${requested} berhasil diterapkan ke ${restockResult.count} menu pada cabang ${activeCabangId}${skipNote}`
                : `Tidak ada item yang dapat direstock${skipNote}`,
            data: {
                id_cabang: activeCabangId,
                menu_count: restockResult.count,
                skipped_expired: restockResult.skippedExpired,
                jumlah: requested
            }
        });
    } catch (err) {
        return serverError(res, err, 'restockAll');
    }
};

/**
 * Read-only stock reconciliation report comparing stok_cabang vs cumulative stok ledger per branch & menu.
 * Does NOT auto-correct operational stock silently.
 */
exports.getReconciliation = (req, res) => {
    try {
        const resolved = resolveAuthorizedBranch(req, req.query && req.query.cabang, { allowAll: true });
        if (resolved.errorStatus) {
            return res.status(resolved.errorStatus).json({ success: false, message: resolved.errorMessage });
        }

        const params = [];
        let branchClause = '';
        if (resolved.branchId && resolved.branchId !== 'all') {
            branchClause = 'WHERE sc.id_cabang = ?';
            params.push(resolved.branchId);
        }

        const rows = db.query(`
            SELECT sc.id_cabang, c.nama_cabang, sc.id_menu, m.nama_menu,
                   sc.stok AS stok_aktif,
                   COALESCE((SELECT SUM(s.perubahan) FROM stok s WHERE s.id_cabang = sc.id_cabang AND s.id_menu = sc.id_menu), 0) AS total_mutasi_log,
                   (SELECT COUNT(*) FROM stok s WHERE s.id_cabang = sc.id_cabang AND s.id_menu = sc.id_menu) AS jumlah_log
            FROM stok_cabang sc
            JOIN menu m ON sc.id_menu = m.id_menu
            LEFT JOIN cabang c ON sc.id_cabang = c.id_cabang
            ${branchClause}
            ORDER BY sc.id_cabang ASC, sc.id_menu ASC
        `, params).map(r => ({
            ...r,
            selisih_audit: r.stok_aktif - r.total_mutasi_log,
            status_rekonsiliasi: r.stok_aktif === r.total_mutasi_log ? 'Sesuai' : 'Perlu Tinjauan Opname'
        }));

        return res.json({
            success: true,
            data: {
                total_checked: rows.length,
                mismatch_count: rows.filter(r => r.selisih_audit !== 0).length,
                items: rows
            }
        });
    } catch (err) {
        return serverError(res, err, 'getReconciliation');
    }
};
