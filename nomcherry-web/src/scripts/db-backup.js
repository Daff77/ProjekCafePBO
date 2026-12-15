/**
 * SQLite Backup & Rollback Utility for NomCherry Café
 * Usage:
 *   node src/scripts/db-backup.js backup [custom-backup-path]
 *   node src/scripts/db-backup.js rollback <backup-file-path>
 */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

require('../config/env');
const { resolveDatabasePath, legacyDatabasePath } = require('../config/databasePath');
const defaultDbPath = resolveDatabasePath();
const backupRoot = path.join(__dirname, '../../../backups');

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
}

function isSameOrSidecarPath(candidatePath, targetPath) {
    const resolvedCandidate = path.resolve(candidatePath).toLowerCase();
    const resolvedTarget = path.resolve(targetPath).toLowerCase();
    return ['', '-wal', '-shm', '-journal'].some(suffix => resolvedCandidate === resolvedTarget + suffix);
}

function stageCleanDatabaseSnapshot(sourceDbPath, stagedOutPath, stagingDir) {
    const hasHotJournal = fs.existsSync(`${sourceDbPath}-journal`);

    const copyAndVacuumReadWrite = () => {
        const srcCopyDir = path.join(stagingDir, 'src');
        const srcCopyDb = path.join(srcCopyDir, 'source.db');
        ensureDir(srcCopyDir);
        try {
            for (const suffix of ['', '-wal', '-shm', '-journal']) {
                const srcSide = `${sourceDbPath}${suffix}`;
                if (fs.existsSync(srcSide)) {
                    fs.copyFileSync(srcSide, `${srcCopyDb}${suffix}`);
                }
            }

            const srcDb = new DatabaseSync(srcCopyDb);
            try {
                const row = srcDb.prepare('PRAGMA integrity_check').get();
                if (!row || row.integrity_check !== 'ok') {
                    throw new Error(`Integritas file database gagal: ${JSON.stringify(row)}`);
                }
                srcDb.prepare('VACUUM INTO ?').run(stagedOutPath);
            } finally {
                srcDb.close();
            }
        } finally {
            if (fs.existsSync(srcCopyDir)) {
                try { fs.rmSync(srcCopyDir, { recursive: true, force: true }); } catch (e) {}
            }
        }
    };

    if (hasHotJournal) {
        copyAndVacuumReadWrite();
    } else {
        // Use SQLite's own transactional read snapshot across main DB + WAL when no hot rollback journal exists.
        try {
            const srcDb = new DatabaseSync(sourceDbPath, { readOnly: true });
            try {
                srcDb.prepare('VACUUM INTO ?').run(stagedOutPath);
            } finally {
                srcDb.close();
            }
        } catch (err) {
            if (!err || !String(err.message || '').includes('readonly')) {
                throw err;
            }
            if (fs.existsSync(stagedOutPath)) {
                try { fs.unlinkSync(stagedOutPath); } catch (e) {}
            }
            copyAndVacuumReadWrite();
        }
    }

    const checkDb = new DatabaseSync(stagedOutPath, { readOnly: true });
    try {
        const row = checkDb.prepare('PRAGMA integrity_check').get();
        if (!row || row.integrity_check !== 'ok') {
            throw new Error(`Integritas file snapshot gagal: ${JSON.stringify(row)}`);
        }
    } finally {
        checkDb.close();
    }
}

function publishFileExclusively(stagedPath, outPath) {
    try {
        fs.linkSync(stagedPath, outPath);
    } catch (linkErr) {
        if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EACCES', 'EINVAL'].includes(linkErr && linkErr.code)) {
            throw linkErr;
        }
        fs.copyFileSync(stagedPath, outPath, fs.constants.COPYFILE_EXCL);
    }
}

function createBackup(targetDbPath = defaultDbPath, explicitOutPath = null) {
    const resolvedSource = path.resolve(targetDbPath);
    if (!fs.existsSync(resolvedSource)) {
        throw new Error(`File database tidak ditemukan: ${resolvedSource}`);
    }

    ensureDir(backupRoot);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = explicitOutPath
        ? path.resolve(explicitOutPath)
        : path.join(backupRoot, `nomcherry-backup-${stamp}.db`);

    if (isSameOrSidecarPath(outPath, resolvedSource)) {
        throw new Error('Lokasi output backup tidak boleh sama dengan file database sumber atau sidecar-nya.');
    }
    if (fs.existsSync(outPath)) {
        throw new Error(`File tujuan backup sudah ada: ${outPath}. Gunakan nama file baru.`);
    }

    ensureDir(path.dirname(outPath));
    const staging = fs.mkdtempSync(path.join(path.dirname(outPath), '.backup-'));
    const stagedOut = path.join(staging, 'backup.db');
    try {
        stageCleanDatabaseSnapshot(resolvedSource, stagedOut, staging);
        publishFileExclusively(stagedOut, outPath);
        return outPath;
    } finally {
        if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
    }
}

function rollbackDatabase(backupFilePath, targetDbPath = defaultDbPath) {
    const resolvedBackup = path.resolve(backupFilePath);
    const resolvedTarget = path.resolve(targetDbPath);
    if (!fs.existsSync(resolvedBackup)) {
        throw new Error(`File backup tidak ditemukan: ${resolvedBackup}`);
    }
    if (isSameOrSidecarPath(resolvedBackup, resolvedTarget)) {
        throw new Error('File backup tidak boleh merujuk langsung ke file database aktif.');
    }

    ensureDir(path.dirname(resolvedTarget));
    const staging = fs.mkdtempSync(path.join(path.dirname(resolvedTarget), '.rollback-'));
    const stagedDb = path.join(staging, 'restore.db');
    const backupPrevPath = fs.existsSync(resolvedTarget) ? path.join(staging, 'prev.db') : null;
    const movedSidecars = [];
    let preserveStaging = false;

    const restoreQuarantined = () => {
        let allRestored = true;
        if (backupPrevPath && fs.existsSync(backupPrevPath)) {
            if (fs.existsSync(resolvedTarget)) {
                allRestored = false;
            } else {
                try {
                    fs.renameSync(backupPrevPath, resolvedTarget);
                } catch (e) {
                    allRestored = false;
                }
            }
        }
        for (const s of movedSidecars) {
            if (fs.existsSync(s.moved)) {
                if (fs.existsSync(s.original)) {
                    allRestored = false;
                } else {
                    try {
                        fs.renameSync(s.moved, s.original);
                    } catch (e) {
                        allRestored = false;
                    }
                }
            }
        }
        return allRestored;
    };

    try {
        stageCleanDatabaseSnapshot(resolvedBackup, stagedDb, staging);

        // Remove/quarantine sidecars BEFORE replacing the live target so any Windows sharing violation aborts cleanly before mutating target.
        for (const suffix of ['-wal', '-shm', '-journal']) {
            const candidate = `${resolvedTarget}${suffix}`;
            if (fs.existsSync(candidate)) {
                const movedPath = path.join(staging, `old${suffix}`);
                fs.renameSync(candidate, movedPath);
                movedSidecars.push({ original: candidate, moved: movedPath });
            }
        }

        if (backupPrevPath) {
            fs.renameSync(resolvedTarget, backupPrevPath);
        }

        publishFileExclusively(stagedDb, resolvedTarget);

        for (const s of movedSidecars) {
            if (fs.existsSync(s.moved)) {
                try { fs.unlinkSync(s.moved); } catch (e) {}
            }
        }
        if (backupPrevPath && fs.existsSync(backupPrevPath)) {
            try { fs.unlinkSync(backupPrevPath); } catch (e) {}
        }

        return targetDbPath;
    } catch (err) {
        if (!restoreQuarantined()) {
            preserveStaging = true;
            err.message = `${err.message} (File cadangan sementara dipertahankan di ${staging})`;
        }
        throw err;
    } finally {
        if (!preserveStaging) {
            if (fs.existsSync(staging)) {
                try { fs.rmSync(staging, { recursive: true, force: true }); } catch (e) {}
            }
        }
    }
}

function migrateLegacyDatabase(source = legacyDatabasePath, target = defaultDbPath) {
    const destination = path.resolve(target);
    if (['', '-wal', '-shm', '-journal'].some(suffix => fs.existsSync(destination + suffix))) {
        throw new Error(`Tujuan sudah ada: ${destination}. Tentukan lokasi lain melalui NOMCHERRY_DB.`);
    }
    if (!fs.existsSync(source)) throw new Error(`Database sumber tidak ditemukan: ${source}`);

    ensureDir(path.dirname(destination));
    const staging = fs.mkdtempSync(path.join(path.dirname(destination), '.migration-'));
    const snapshot = path.join(staging, 'snapshot.db');
    try {
        stageCleanDatabaseSnapshot(path.resolve(source), snapshot, staging);
        // Publish the verified snapshot without replacing a destination created concurrently.
        publishFileExclusively(snapshot, destination);
        return destination;
    } finally {
        if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
    }
}

if (require.main === module) {
    const [, , action, arg] = process.argv;
    try {
        if (action === 'backup') {
            const saved = createBackup(defaultDbPath, arg || null);
            console.log(`Backup database berhasil dibuat: ${saved}`);
        } else if (action === 'migrate') {
            const saved = migrateLegacyDatabase(arg ? path.resolve(arg) : legacyDatabasePath);
            console.log(`Salinan database lama berhasil dibuat: ${saved}`);
        } else if (action === 'rollback') {
            if (!arg) {
                console.error('Gunakan: node src/scripts/db-backup.js rollback <path-file-backup>');
                process.exit(1);
            }
            const restored = rollbackDatabase(arg, defaultDbPath);
            console.log(`Database berhasil dipulihkan ke: ${restored}`);
        } else {
            console.log('Perintah tersedia: backup [output] | migrate [database-sumber] | rollback <backup-file>');
            process.exit(1);
        }
    } catch (err) {
        console.error(`[db-backup] Gagal: ${err.message}`);
        process.exit(1);
    }
}

module.exports = {
    createBackup,
    migrateLegacyDatabase,
    rollbackDatabase
};
