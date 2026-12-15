/**
 * Auth Controller for NomCherry Café
 * Passwords are hashed with scrypt and sessions use signed HttpOnly cookies.
 */

const db = require('../database/db');
const passwordService = require('../services/passwordService');
const authService = require('../services/authService');
const dateService = require('../services/dateService');

const VALID_ROLES = ['admin', 'kasir', 'manager', 'owner'];
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 256;

function isValidPasswordLength(password) {
    return typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH;
}

function serverError(res, err, context) {
    console.error(`[authController] ${context}:`, err.message);
    return res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server' });
}

exports.getPublicConfig = (req, res) => {
    try {
        const userCount = db.get('SELECT COUNT(*) AS count FROM pengguna').count;
        const activeUser = authService.getSessionUser(req);
        return res.json({
            success: true,
            data: {
                demo_mode: db.isDemoMode(),
                bootstrap_required: userCount === 0,
                authenticated: Boolean(activeUser),
                session_user: activeUser
                    ? {
                        id_pengguna: activeUser.id_pengguna,
                        nama_pengguna: activeUser.nama_pengguna,
                        username: activeUser.username,
                        peran: activeUser.peran,
                        id_cabang: activeUser.id_cabang,
                        must_change_password: Boolean(activeUser.must_change_password),
                        nama_cabang: activeUser.nama_cabang,
                        alamat_cabang: activeUser.alamat_cabang,
                        no_telp_cabang: activeUser.no_telp_cabang,
                        tz_offset_minutes: dateService.getOffsetMinutes(),
                        tz_label: dateService.getTzLabel()
                    }
                    : null
            }
        });
    } catch (err) {
        return serverError(res, err, 'getPublicConfig');
    }
};

exports.login = (req, res) => {
    try {
        const { username, kata_sandi, id_cabang, remember_me } = req.body || {};

        if (!username || !kata_sandi || String(username).trim() === '' || String(kata_sandi).trim() === '') {
            return res.status(400).json({
                success: false,
                message: 'Field tidak boleh kosong'
            });
        }

        const cleanUsername = String(username).trim();
        if (cleanUsername.length > 64 || String(kata_sandi).length > 256) {
            return res.status(400).json({
                success: false,
                message: 'Panjang kredensial melebihi batas wajar'
            });
        }

        const user = db.get('SELECT * FROM pengguna WHERE username = ?', [cleanUsername]);
        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Username tidak ditemukan'
            });
        }

        if (user.is_active === 0) {
            return res.status(403).json({
                success: false,
                code: 'ACCOUNT_DISABLED',
                message: 'Akun ini sedang dinonaktifkan oleh Administrator.'
            });
        }

        if (!passwordService.verifyPassword(kata_sandi, user.kata_sandi)) {
            return res.status(401).json({
                success: false,
                message: 'Password salah'
            });
        }

        if (passwordService.needsRehash(user.kata_sandi)) {
            db.run('UPDATE pengguna SET kata_sandi = ? WHERE id_pengguna = ?', [
                passwordService.hashPassword(kata_sandi),
                user.id_pengguna
            ]);
        }

        if (id_cabang && user.peran === 'kasir') {
            if (user.id_cabang && user.id_cabang !== id_cabang) {
                return res.status(403).json({
                    success: false,
                    message: 'Anda tidak terdaftar di cabang ini'
                });
            }
        }

        const assignedCabangId = user.id_cabang || 'CBG001';
        const targetCabangId = id_cabang || assignedCabangId;
        const cabang = db.get('SELECT * FROM cabang WHERE id_cabang = ?', [targetCabangId]);
        if (!cabang) {
            return res.status(400).json({ success: false, message: 'Cabang tidak ditemukan' });
        }

        const persistent = remember_me === undefined
            ? true
            : Boolean(remember_me === true || remember_me === 'true' || remember_me === 1 || remember_me === '1');
        authService.setSessionCookie(res, authService.createSessionToken(user, req), { persistent });

        return res.json({
            success: true,
            message: 'Berhasil login ke sistem',
            data: {
                id_pengguna: user.id_pengguna,
                nama_pengguna: user.nama_pengguna,
                username: user.username,
                peran: user.peran,
                id_cabang: assignedCabangId,
                active_cabang: targetCabangId,
                must_change_password: Boolean(user.must_change_password),
                nama_cabang: cabang.nama_cabang,
                alamat_cabang: cabang.alamat,
                no_telp_cabang: cabang.no_telp,
                tz_offset_minutes: dateService.getOffsetMinutes(),
                tz_label: dateService.getTzLabel()
            }
        });
    } catch (err) {
        return serverError(res, err, 'login');
    }
};

exports.logout = (req, res) => {
    authService.revokeSession(req);
    authService.clearSessionCookie(res);
    return res.json({ success: true, message: 'Berhasil keluar dari sistem' });
};

exports.session = (req, res) => {
    return res.json({
        success: true,
        data: {
            id_pengguna: req.user.id_pengguna,
            nama_pengguna: req.user.nama_pengguna,
            username: req.user.username,
            peran: req.user.peran,
            id_cabang: req.user.id_cabang,
            must_change_password: Boolean(req.user.must_change_password),
            nama_cabang: req.user.nama_cabang,
            alamat_cabang: req.user.alamat_cabang,
            no_telp_cabang: req.user.no_telp_cabang,
            tz_offset_minutes: dateService.getOffsetMinutes(),
            tz_label: dateService.getTzLabel()
        }
    });
};

exports.changePassword = (req, res) => {
    try {
        const { kata_sandi_lama, kata_sandi_baru } = req.body || {};

        if (!kata_sandi_lama || !kata_sandi_baru) {
            return res.status(400).json({
                success: false,
                message: 'Kata sandi saat ini dan kata sandi baru wajib diisi'
            });
        }

        const newPass = String(kata_sandi_baru);
        if (!isValidPasswordLength(newPass)) {
            return res.status(400).json({
                success: false,
                message: `Kata sandi baru harus ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} karakter`
            });
        }

        const userRow = db.get('SELECT id_pengguna, kata_sandi FROM pengguna WHERE id_pengguna = ?', [req.user.id_pengguna]);
        if (!userRow) {
            return res.status(404).json({ success: false, message: 'Akun pengguna tidak ditemukan' });
        }

        if (!passwordService.verifyPassword(kata_sandi_lama, userRow.kata_sandi)) {
            return res.status(400).json({
                success: false,
                code: 'INVALID_CURRENT_PASSWORD',
                message: 'Kata sandi saat ini tidak sesuai'
            });
        }

        if (String(kata_sandi_lama) === newPass) {
            return res.status(400).json({
                success: false,
                message: 'Kata sandi baru harus berbeda dari kata sandi sebelumnya'
            });
        }

        db.transaction(() => {
            db.run(
                'UPDATE pengguna SET kata_sandi = ?, must_change_password = 0 WHERE id_pengguna = ?',
                [passwordService.hashPassword(newPass), req.user.id_pengguna]
            );
            authService.revokeUserSessions(req.user.id_pengguna, req.user.current_session_id || null);
        });

        return res.json({
            success: true,
            message: 'Kata sandi berhasil diperbarui. Sesi di perangkat lain telah dicabut.'
        });
    } catch (err) {
        return serverError(res, err, 'changePassword');
    }
};

exports.resetUserPassword = (req, res) => {
    try {
        const { id } = req.params;
        const { kata_sandi_baru } = req.body || {};

        if (!kata_sandi_baru || !isValidPasswordLength(String(kata_sandi_baru))) {
            return res.status(400).json({
                success: false,
                message: `Kata sandi baru harus ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} karakter`
            });
        }

        const existing = db.get('SELECT id_pengguna, username FROM pengguna WHERE id_pengguna = ?', [id]);
        if (!existing) {
            return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
        }

        db.transaction(() => {
            db.run(
                'UPDATE pengguna SET kata_sandi = ?, must_change_password = 1 WHERE id_pengguna = ?',
                [passwordService.hashPassword(String(kata_sandi_baru)), id]
            );
            authService.revokeUserSessions(id);
        });

        return res.json({
            success: true,
            message: `Kata sandi akun ${existing.username} berhasil direset dan seluruh sesi aktifnya telah dicabut.`
        });
    } catch (err) {
        return serverError(res, err, 'resetUserPassword');
    }
};

exports.getUsers = (req, res) => {
    try {
        const users = db.query(`
            SELECT p.id_pengguna, p.nama_pengguna, p.username, p.peran, p.id_cabang,
                   COALESCE(p.must_change_password, 0) AS must_change_password,
                   COALESCE(p.is_active, 1) AS is_active,
                   c.nama_cabang
            FROM pengguna p
            LEFT JOIN cabang c ON p.id_cabang = c.id_cabang
            ORDER BY p.id_pengguna ASC
        `);
        return res.json({ success: true, data: users });
    } catch (err) {
        return serverError(res, err, 'getUsers');
    }
};

exports.createUser = (req, res) => {
    try {
        const { nama_pengguna, username, kata_sandi, peran, id_cabang } = req.body || {};

        if (!nama_pengguna || !username || !kata_sandi || !peran) {
            return res.status(400).json({ success: false, message: 'Data user tidak lengkap' });
        }

        const cleanName = String(nama_pengguna).trim();
        const cleanUsername = String(username).trim();

        if (!cleanName || cleanName.length > 100) {
            return res.status(400).json({ success: false, message: 'Nama pengguna wajib diisi (maksimal 100 karakter)' });
        }

        if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(cleanUsername)) {
            return res.status(400).json({
                success: false,
                message: 'Username harus 3–40 karakter (huruf, angka, titik, garis bawah, atau strip tanpa spasi)'
            });
        }

        if (!isValidPasswordLength(String(kata_sandi))) {
            return res.status(400).json({
                success: false,
                message: `Kata sandi harus ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} karakter`
            });
        }

        if (!VALID_ROLES.includes(peran)) {
            return res.status(400).json({ success: false, message: 'Peran pengguna tidak valid' });
        }

        const branchId = id_cabang || 'CBG001';
        const branch = db.get('SELECT id_cabang FROM cabang WHERE id_cabang = ?', [branchId]);
        if (!branch) {
            return res.status(400).json({ success: false, message: 'Cabang tidak ditemukan' });
        }

        const existing = db.get('SELECT id_pengguna FROM pengguna WHERE LOWER(username) = LOWER(?)', [cleanUsername]);
        if (existing) {
            return res.status(400).json({ success: false, message: 'Username sudah digunakan' });
        }

        const created = db.transaction(() => {
            const maxRow = db.get("SELECT COALESCE(MAX(CAST(SUBSTR(id_pengguna, 4) AS INTEGER)), 0) AS max_id FROM pengguna WHERE id_pengguna GLOB 'USR[0-9]*'");
            const newId = 'USR' + String((maxRow ? maxRow.max_id : 0) + 1).padStart(3, '0');
            db.run(
                'INSERT INTO pengguna (id_pengguna, nama_pengguna, username, kata_sandi, peran, id_cabang, must_change_password, is_active) VALUES (?, ?, ?, ?, ?, ?, 1, 1)',
                [
                    newId,
                    cleanName,
                    cleanUsername,
                    passwordService.hashPassword(kata_sandi),
                    peran,
                    branchId
                ]
            );
            return newId;
        });

        return res.json({
            success: true,
            message: 'User berhasil disimpan (wajib ganti kata sandi saat login pertama)',
            data: { id_pengguna: created, nama_pengguna: cleanName, username: cleanUsername, peran, id_cabang: branchId, must_change_password: true, is_active: 1 }
        });
    } catch (err) {
        return serverError(res, err, 'createUser');
    }
};

exports.updateUser = (req, res) => {
    try {
        const { id } = req.params;
        const { is_active, id_cabang, peran } = req.body || {};

        if (id_cabang !== undefined) {
            const branch = db.get('SELECT id_cabang FROM cabang WHERE id_cabang = ?', [id_cabang]);
            if (!branch) {
                return res.status(400).json({ success: false, message: 'Cabang tidak ditemukan' });
            }
        }
        if (peran !== undefined && !VALID_ROLES.includes(peran)) {
            return res.status(400).json({ success: false, message: 'Peran pengguna tidak valid' });
        }

        const txResult = db.transaction(() => {
            const existing = db.get(
                'SELECT id_pengguna, username, peran, id_cabang, COALESCE(is_active, 1) AS is_active FROM pengguna WHERE id_pengguna = ?',
                [id]
            );
            if (!existing) {
                return { errorStatus: 404, errorMessage: 'User tidak ditemukan' };
            }

            const nextActive = is_active !== undefined
                ? (is_active === true || is_active === 1 || is_active === '1' ? 1 : 0)
                : existing.is_active;
            const nextRole = peran !== undefined ? peran : existing.peran;
            const nextBranch = id_cabang !== undefined ? id_cabang : existing.id_cabang;

            if (nextActive === 0) {
                if (id === 'USR001') {
                    return { errorStatus: 400, errorMessage: 'Tidak dapat menonaktifkan Admin Utama' };
                }
                if (req.user && req.user.id_pengguna === id) {
                    return { errorStatus: 400, errorMessage: 'Tidak dapat menonaktifkan akun sendiri' };
                }
            }

            if (req.user && req.user.id_pengguna === id && nextRole !== existing.peran) {
                return { errorStatus: 400, errorMessage: 'Tidak dapat mengubah peran akun sendiri' };
            }

            const wasActiveAdmin = existing.peran === 'admin' && existing.is_active === 1;
            const willBeActiveAdmin = nextRole === 'admin' && nextActive === 1;
            if (wasActiveAdmin && !willBeActiveAdmin) {
                const activeAdmins = db.get("SELECT COUNT(*) AS count FROM pengguna WHERE peran = 'admin' AND COALESCE(is_active, 1) = 1").count;
                if (activeAdmins <= 1) {
                    return { errorStatus: 400, errorMessage: 'Tidak dapat menonaktifkan atau menurunkan peran satu-satunya Administrator aktif' };
                }
            }

            db.run(
                'UPDATE pengguna SET is_active = ?, peran = ?, id_cabang = ? WHERE id_pengguna = ?',
                [nextActive, nextRole, nextBranch, id]
            );

            if (nextActive === 0) {
                authService.revokeUserSessions(id);
            }

            return {
                user: {
                    id_pengguna: id,
                    username: existing.username,
                    peran: nextRole,
                    id_cabang: nextBranch,
                    is_active: nextActive
                }
            };
        });

        if (txResult.errorStatus) {
            return res.status(txResult.errorStatus).json({ success: false, message: txResult.errorMessage });
        }

        return res.json({
            success: true,
            message: txResult.user.is_active ? 'Data akun pengguna diperbarui' : `Akun @${txResult.user.username} dinonaktifkan dan sesi aktifnya dicabut`,
            data: txResult.user
        });
    } catch (err) {
        return serverError(res, err, 'updateUser');
    }
};

exports.deleteUser = (req, res) => {
    try {
        const { id } = req.params;

        if (id === 'USR001') {
            return res.status(400).json({ success: false, message: 'Tidak dapat menghapus Admin Utama' });
        }

        if (req.user && req.user.id_pengguna === id) {
            return res.status(400).json({ success: false, message: 'Tidak dapat menghapus akun sendiri' });
        }

        const txResult = db.transaction(() => {
            const existing = db.get('SELECT id_pengguna, peran, COALESCE(is_active, 1) AS is_active FROM pengguna WHERE id_pengguna = ?', [id]);
            if (!existing) {
                return { errorStatus: 404, errorMessage: 'User tidak ditemukan' };
            }

            if (existing.peran === 'admin' && existing.is_active === 1) {
                const adminCount = db.get("SELECT COUNT(*) AS count FROM pengguna WHERE peran = 'admin' AND COALESCE(is_active, 1) = 1").count;
                if (adminCount <= 1) {
                    return { errorStatus: 400, errorMessage: 'Tidak dapat menghapus satu-satunya akun Administrator aktif' };
                }
            }

            try {
                db.run('DELETE FROM pengguna WHERE id_pengguna = ?', [id]);
            } catch (err) {
                if (/FOREIGN KEY/i.test(err.message)) {
                    return { errorStatus: 409, errorMessage: 'User memiliki riwayat transaksi dan tidak dapat dihapus. Nonaktifkan akun sebagai gantinya.' };
                }
                throw err;
            }
            return { deleted: true };
        });

        if (txResult.errorStatus) {
            return res.status(txResult.errorStatus).json({ success: false, message: txResult.errorMessage });
        }

        return res.json({ success: true, message: 'User berhasil terhapus' });
    } catch (err) {
        return serverError(res, err, 'deleteUser');
    }
};
