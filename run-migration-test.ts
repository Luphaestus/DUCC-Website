import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect } from './server/db/db.js';
import { createTables } from './server/db/init/tables.js';
import { seedEssential } from './server/db/init/seed/essential.js';
import { migrateLegacyDatabase } from './server/db/init/seed/migrateLegacy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const seedUpcomingWeek = !process.argv.includes('--no-seed') && process.env.SEED_UPCOMING !== 'false';

const DB_CONFIG = {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: 'root',
    password: process.env.DB_ROOT_PASSWORD || 'password'
};
const TARGET_DB = process.env.DB_NAME || 'ducc_website';

async function main() {
    // 1. Connect without a default database to drop and recreate target DB
    const rootDb = await connect(DB_CONFIG);
    await rootDb.exec(`DROP DATABASE IF EXISTS \`${TARGET_DB}\``);
    await rootDb.exec(`CREATE DATABASE \`${TARGET_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    if (process.env.DB_USER && process.env.DB_USER !== 'root') {
        await rootDb.exec(`GRANT ALL PRIVILEGES ON \`${TARGET_DB}\`.* TO '${process.env.DB_USER}'@'%'; FLUSH PRIVILEGES;`);
    }
    await rootDb.close();

    // 2. Clear extracted files in data/files/
    const filesDir = path.join(__dirname, 'data', 'files');
    if (fs.existsSync(filesDir)) {
        for (const entry of fs.readdirSync(filesDir)) {
            if (entry === '.gitkeep') continue;
            fs.rmSync(path.join(filesDir, entry), { recursive: true, force: true });
        }
    }

    // 3. Connect to legacy & fresh target databases
    const oldDb = await connect({ ...DB_CONFIG, database: 'CanoeWebsite_legacy' });
    const newDb = await connect({ ...DB_CONFIG, database: TARGET_DB });

    const newlyCreatedTables = await createTables(newDb);
    await seedEssential(newDb, newlyCreatedTables);
    await migrateLegacyDatabase(oldDb, newDb, (v) => v, seedUpcomingWeek);

    // 4. Print quick verification summary
    const userStats = await newDb.get(
        'SELECT COUNT(*) AS total, SUM(is_verified = 1) AS verified FROM users'
    );
    const emailStats = await newDb.get(
        'SELECT COUNT(*) AS total, SUM(is_verified = 1) AS verified FROM user_emails'
    );
    const fileStats = await newDb.get('SELECT COUNT(*) AS total FROM files');
    console.log('Migration complete:', { users: userStats, user_emails: emailStats, files: fileStats });

    await oldDb.close();
    await newDb.close();
    process.exit(0);
}

main().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});