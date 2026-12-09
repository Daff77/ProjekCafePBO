const path = require('node:path');

const dataDir = path.resolve(__dirname, '../../data');
const legacyDatabasePath = path.resolve(__dirname, '../database/nomcherry.db');

function isDemoMode() {
    return ['true', '1'].includes(process.env.SEED_DEMO_DATA) || process.env.NOMCHERRY_DEMO_MODE === 'true';
}

function resolveDatabasePath() {
    return process.env.NOMCHERRY_DB || path.join(dataDir, isDemoMode() ? 'nomcherry-demo.db' : 'nomcherry.db');
}

module.exports = { isDemoMode, resolveDatabasePath, legacyDatabasePath };
