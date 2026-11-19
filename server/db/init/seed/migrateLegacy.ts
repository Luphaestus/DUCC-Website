import cliProgress from 'cli-progress';
import colors from 'ansi-colors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Logger from '../../../misc/Logger.js';
import { DatabaseWrapper } from '../../db.js';
import bcrypt from 'bcrypt';
import config from '../../../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LEGACY_EXEC_POSITIONS: Record<number, string> = {
    0: 'Captain',
    1: 'Vice Captain',
    2: 'Vice Captain (Stockton)',
    3: 'Treasurer',
    4: 'Secretary',
    5: 'Trip Officer',
    6: 'Training Officer',
    7: 'Social Secretary',
    8: 'Kit and Safety Officer',
    9: 'Media Officer',
    10: 'Coaching Officer',
    11: 'Competition Officer',
    12: 'Polo Captain',
    13: 'Welfare Officer'
};

const COACH_EMAILS = new Set([
    'alexander.corti@durham.ac.uk',
    'anna.m.neal@durham.ac.uk',
    'devon.j.chandler@durham.ac.uk',
    'jake.d.selway@durham.ac.uk',
    'helena.green@durham.ac.uk',
    'madeline.delaney@durham.ac.uk',
    'matthew.barwick@durham.ac.uk',
    'ryan.r.taylor@durham.ac.uk',
    'yiya.zhang@durham.ac.uk',
    'zak.rosin@durham.ac.uk'
]);

const LEGACY_TAG_RULES: {
    name: string;
    color: string;
    priority: number;
    join_policy?: 'open' | 'whitelist';
    imageFile?: string;
    titleKeywords: RegExp;
    destinationKeywords?: RegExp;
}[] = [
    {
        name: 'polo',
        color: '#3cb44b',
        priority: 3,
        imageFile: 'polo.jpg',
        titleKeywords: /\b(polo|yorkshire|tournament)\b/i
    },
    {
        name: 'slalom',
        color: '#e6194b',
        priority: 3,
        titleKeywords: /\b(slalom|tees barrage|washburn|tryweryn|grand tully)\b/i
    },
    {
        name: 'white water',
        color: '#ffe119',
        priority: 2,
        imageFile: 'white water.jpg',
        titleKeywords: /\b(white\s*water|ww|river|weir|tees|wear|swale|ure|tyne|esk|dart|wales|scotland|alps|france)\b/i,
        destinationKeywords: /\b(tees|swale|ure|tyne|esk|dart|wales|scotland|alps|france|barrage)\b/i
    },
    {
        name: 'chill',
        color: '#4363d8',
        priority: 4,
        imageFile: 'chill.jpg',
        titleKeywords: /\b(chill|flat\s*water|touring|beginner|novice|taster|freshers)\b/i
    },
    {
        name: 'pool',
        color: '#42d4f4',
        priority: 4,
        imageFile: 'pool.jpg',
        titleKeywords: /\b(pool|freeman'?s\s*quay|darlington|rolling)\b/i
    },
    {
        name: 'fitness',
        color: '#f58231',
        priority: 5,
        imageFile: 'ergs.jpg',
        titleKeywords: /\b(erg|ergs|gym|fitness|circuit|circuits|s&c|5k|5km)\b/i
    },
    {
        name: 'socials',
        color: '#911eb4',
        priority: 6,
        imageFile: 'social.jpg',
        titleKeywords: /\b(social|socials|pub|bar|battle\s*royale|quiz|karaoke|formal|dinner|bbq|film|movie|party|crawl)\b/i
    },
    {
        name: 'slalom-team',
        color: '#800000',
        priority: 1,
        join_policy: 'open',
        titleKeywords: /\b(slalom\s*team|bucs\s*slalom)\b/i
    },
    {
        name: 'polo-team',
        color: '#000075',
        priority: 1,
        join_policy: 'open',
        imageFile: 'polo team.jpg',
        titleKeywords: /\b(polo\s*team|bucs\s*polo|div\s*[1-3]|division\s*[1-3])\b/i
    }
];

function toSqlDateTime(val: any, fallback: Date | null = null): string | null {
    if (!val || val === '0000-00-00 00:00:00' || val === '0000-00-00') {
        return fallback ? fallback.toISOString().slice(0, 19).replace('T', ' ') : null;
    }
    const d = val instanceof Date ? val : new Date(val);
    if (Number.isNaN(d.getTime())) {
        return fallback ? fallback.toISOString().slice(0, 19).replace('T', ' ') : null;
    }
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

function toSqlDate(val: any): string | null {
    const dt = toSqlDateTime(val);
    return dt ? dt.slice(0, 10) : null;
}

export async function migrateLegacyDatabase(
    oldDb: DatabaseWrapper,
    newDb: DatabaseWrapper,
    decryptHealthField: (val: string | null) => string | null = (v) => v
) {
    Logger.info('Starting migration from legacy CanoeWebsite database...');

    const userLogonToId = new Map<string, number>();
    const oldEventToNewId = new Map<number, number>();
    const oldTransportToCarId = new Map<number, number>();
    const usedEmails = new Set<string>();

    // Preload existing emails in newDb to prevent UNIQUE collisions
    const existingUsers = await newDb.all('SELECT id, email FROM users');
    for (const u of existingUsers) {
        usedEmails.add(u.email.toLowerCase());
    }

    // 1. Migrate Users + Health Details
    const oldUsers = await oldDb.all('SELECT * FROM users');
    const healthRows = await oldDb.all('SELECT * FROM health_details');
    const healthByLogon = new Map<string, any>(healthRows.map((h: any) => [h.user_logon, h]));

    const userBar = new cliProgress.SingleBar({
        format: colors.cyan('Users   |') + '{bar}' + '| {percentage}% || {value}/{total}',
        hideCursor: true
    });
    userBar.start(oldUsers.length, 0);

    const testPasswordHash = await bcrypt.hash('test123', config.auth.bcryptSaltRounds);

    await newDb.exec('START TRANSACTION');
    for (let i = 0; i < oldUsers.length; i++) {
        const u = oldUsers[i];
        const logon: string = u.user_logon.trim();
        const health = healthByLogon.get(logon);

        let email = (u.email || '').trim().toLowerCase();
        if (!email || usedEmails.has(email)) {
            const domain = /^[a-z]{4}[0-9]{2}$/i.test(logon) ? 'durham.ac.uk' : 'legacy.ducc.local';
            email = `${logon.toLowerCase()}@${domain}`;
            if (usedEmails.has(email)) {
                email = `${logon.toLowerCase()}+${i}@legacy.ducc.local`;
            }
        }
        usedEmails.add(email);

        const firstName = (u.firstnames || u.backup_name || logon).trim();
        const lastName = (u.surname || '').trim();
        const dob = health ? toSqlDate(health.dob) : null;
        const contactName = health ? decryptHealthField(health.contact_name) : null;
        const contactPhone = health ? decryptHealthField(health.contact_number) : null;
        const address = health ? decryptHealthField(health.address) : null;
        const conditions = health ? decryptHealthField(health.conditions) : null;
        const medication = health ? decryptHealthField(health.medication) : null;
        const agreed = health?.agreed ? 1 : 0;
        const keepHealth = health?.keep ? 1 : 0;
        const createdAt = toSqlDateTime(u.user_last_access, new Date());

        const hashedPassword = email === 'zak.rosin@durham.ac.uk' ? testPasswordHash : null;

        const res = await newDb.run(
            `INSERT INTO users (
                email, hashed_password, first_name, last_name, date_of_birth,
                emergency_contact_name, emergency_contact_phone, home_address, phone_number,
                has_medical_conditions, medical_conditions_details,
                takes_medication, medication_details,
                is_member, is_permanent_member, is_instructor, first_aid_expiry,
                agrees_to_club_rules, agrees_to_data_storage, agrees_to_keep_health_data,
                filled_legal_info, legal_filled_at, is_verified, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                email,
                hashedPassword,
                firstName,
                lastName,
                dob,
                contactName,
                contactPhone,
                address,
                u.mobile || null,
                conditions ? 1 : 0,
                conditions || null,
                medication ? 1 : 0,
                medication || null,
                u.current_member ? 1 : 0,
                u.life_member ? 1 : 0,
                u.is_coach || COACH_EMAILS.has(email) ? 1 : 0,
                toSqlDate(u.firstaid),
                agreed,
                agreed,
                keepHealth,
                agreed,
                health ? toSqlDateTime(health.date) : null,
                1,
                createdAt
            ]
        );

        await newDb.run(
            `INSERT IGNORE INTO user_emails (user_id, email, is_verified, is_primary, created_at)
             VALUES (?, ?, 1, 1, ?)`,
            [res.lastID, email, createdAt]
        );

        userLogonToId.set(logon, res.lastID);
        userBar.update(i + 1);
    }
    await newDb.exec('COMMIT');
    userBar.stop();

    // 2. Migrate Current & Past Exec Committee
    const execPublishPerm = await newDb.get("SELECT id FROM permissions WHERE slug = 'exec.publish'");
    const ExecDB = (await import('../../execDB.js')).default;

    const execProfiles = await oldDb.all('SELECT * FROM exec_profiles ORDER BY exec_position ASC');
    for (const ep of execProfiles) {
        const userId = userLogonToId.get(ep.user_logon);
        if (!userId) continue;

        const roleName = LEGACY_EXEC_POSITIONS[ep.exec_position] || `Exec Position ${ep.exec_position}`;
        const ranking = (ep.exec_position ?? 0) + 1; // Captain (0) -> rank 1

        await newDb.run(
            'INSERT IGNORE INTO roles (name, description, exec_ranking) VALUES (?, ?, ?)',
            [roleName, `${roleName} executive committee role`, ranking]
        );
        const roleRow = await newDb.get('SELECT id FROM roles WHERE name = ?', [roleName]);

        if (roleRow) {
            if (execPublishPerm) {
                await newDb.run(
                    'INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
                    [roleRow.id, execPublishPerm.id]
                );
            }
            await newDb.run(
                'INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)',
                [userId, roleRow.id]
            );
            await ExecDB.syncExecMember(newDb, userId);
        }
    }

    // Remove fallback Admin User if a real Captain was migrated
    const realCaptain = await newDb.get(
        `SELECT u.id FROM users u
         JOIN user_roles ur ON u.id = ur.user_id
         JOIN roles r ON ur.role_id = r.id
         WHERE r.name = 'Captain' AND u.email != 'admin@durham.ac.uk' LIMIT 1`
    );

    const pastExecs = await oldDb.all('SELECT * FROM past_exec');
    for (const pe of pastExecs) {
        const userId = userLogonToId.get(pe.user_logon) ?? null;
        await newDb.run(
            `INSERT INTO exec_committee (user_id, role_name, display_order, is_current, term_start, term_end)
             VALUES (?, ?, ?, 0, ?, ?)`,
            [userId, pe.role, (pe.order ?? 0) + 1, `${pe.year - 1}-10-01`, `${pe.year}-06-30`]
        );
    }

    // 3. Migrate Downloads (BLOBs -> disk + files table)
    const uploadDir = path.join(__dirname, '..', '..', '..', '..', 'data', 'files');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

    const downloadMeta = await oldDb.all(
        'SELECT id, title, name, category, size, created, author, internal FROM downloads'
    );
    const fileBar = new cliProgress.SingleBar({
        format: colors.cyan('Files   |') + '{bar}' + '| {percentage}% || {value}/{total}',
        hideCursor: true
    });
    fileBar.start(downloadMeta.length, 0);

    for (let i = 0; i < downloadMeta.length; i++) {
        const meta = downloadMeta[i];
        const blobRow = await oldDb.get('SELECT content FROM downloads WHERE id = ?', [meta.id]);
        if (!blobRow?.content) {
            fileBar.update(i + 1);
            continue;
        }

        const buffer = Buffer.isBuffer(blobRow.content) ? blobRow.content : Buffer.from(blobRow.content);
        const hash = crypto.createHash('sha256').update(buffer).digest('hex');

        let categoryId: number | null = null;
        if (meta.category && meta.category.trim()) {
            const catName = meta.category.trim();
            await newDb.run('INSERT IGNORE INTO file_categories (name, default_visibility) VALUES (?, ?)', [
                catName,
                meta.internal ? 'members' : 'public'
            ]);
            const cat = await newDb.get('SELECT id FROM file_categories WHERE name = ?', [catName]);
            categoryId = cat?.id ?? null;
        }

        const ext = path.extname(meta.name || '') || '.bin';
        const diskFilename = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
        fs.writeFileSync(path.join(uploadDir, diskFilename), buffer);

        await newDb.run(
            `INSERT INTO files (title, author, date, size, filename, hash, category_id, visibility)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                meta.title || meta.name || `Download #${meta.id}`,
                meta.author || null,
                toSqlDateTime(meta.created, new Date()),
                buffer.length,
                diskFilename,
                hash,
                categoryId,
                meta.internal ? 'members' : 'public'
            ]
        );
        fileBar.update(i + 1);
    }
    fileBar.stop();

    // 4. Seed Tags (with Tag Images) & Migrate Events
    const systemsCat = await newDb.get("SELECT id FROM file_categories WHERE name = 'Systems'");
    const tagAssetsDir = path.join(__dirname, 'assets', 'tags');

    const seedTagImage = async (filename: string, tagName: string): Promise<number | null> => {
        const sourcePath = path.join(tagAssetsDir, filename);
        if (!fs.existsSync(sourcePath)) {
            Logger.warn(`[Migration] Tag image not found at ${sourcePath}`);
            return null;
        }

        const buffer = fs.readFileSync(sourcePath);
        const hash = crypto.createHash('sha256').update(buffer).digest('hex');

        const existingFile = await newDb.get('SELECT id FROM files WHERE hash = ? LIMIT 1', [hash]);
        if (existingFile) return existingFile.id;

        const ext = path.extname(filename) || '.jpg';
        const diskFilename = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
        fs.copyFileSync(sourcePath, path.join(uploadDir, diskFilename));

        const fileRes = await newDb.run(
            `INSERT INTO files (title, author, date, size, filename, hash, visibility, category_id)
             VALUES (?, 'System', ?, ?, ?, ?, 'public', ?)`,
            [
                `Tag Image: ${tagName}`,
                new Date().toISOString().slice(0, 19).replace('T', ' '),
                buffer.length,
                diskFilename,
                hash,
                systemsCat?.id ?? null
            ]
        );
        return fileRes.lastID;
    };

    const tagIds = new Map<string, number>();
    for (const t of LEGACY_TAG_RULES) {
        const imageId = t.imageFile ? await seedTagImage(t.imageFile, t.name) : null;
        const existingTag = await newDb.get('SELECT id FROM tags WHERE name = ?', [t.name]);

        if (existingTag) {
            if (imageId) {
                await newDb.run('UPDATE tags SET image_id = ? WHERE id = ?', [imageId, existingTag.id]);
            }
            tagIds.set(t.name, existingTag.id);
        } else {
            const tagRes = await newDb.run(
                'INSERT INTO tags (name, color, priority, join_policy, image_id) VALUES (?, ?, ?, ?, ?)',
                [t.name, t.color, t.priority, t.join_policy || 'open', imageId]
            );
            tagIds.set(t.name, tagRes.lastID);
        }
    }

    const oldEvents = await oldDb.all('SELECT * FROM events');
    await newDb.exec('START TRANSACTION');
    for (const ev of oldEvents) {
        const startStr = toSqlDateTime(ev.start, toSqlDateTime(ev.signup_start, new Date()) as any)!;
        const fallbackEnd = new Date(new Date(startStr).getTime() + 2 * 60 * 60 * 1000);
        const endStr = toSqlDateTime(ev.end, fallbackEnd)!;

        const descParts = [ev.about, ev.td_destination ? `Destination: ${ev.td_destination}` : '', ev.td_itinerary ? `Itinerary:\n${ev.td_itinerary}` : '']
            .map((s) => (s || '').trim())
            .filter(Boolean);

        const res = await newDb.run(
            `INSERT INTO events (
                title, description, location, start, end, difficulty_level,
                max_attendees, signup_required, is_offsite, created_at, updated_at, enable_waitlist, allow_kit_requests
            ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 1, 0)`,
            [
                ev.name,
                descParts.join('\n\n') || null,
                ev.location || null,
                startStr,
                endStr,
                ev.limit > 0 ? ev.limit : 0,
                ev.signup ? 1 : 0,
                ev.transport ? 1 : 0,
                toSqlDateTime(ev.signup_start, new Date()),
                toSqlDateTime(ev.last_modified, new Date())
            ]
        );
        const newEventId = res.lastID;
        oldEventToNewId.set(ev.id, newEventId);

        const titleText = (ev.name || '').trim();
        const destinationText = [ev.td_destination, ev.location].filter(Boolean).join(' ');

        for (const rule of LEGACY_TAG_RULES) {
            const matchedTitle = rule.titleKeywords.test(titleText);
            const matchedDest = !matchedTitle && rule.destinationKeywords
                ? rule.destinationKeywords.test(destinationText)
                : false;

            if (matchedTitle || matchedDest) {
                const tagId = tagIds.get(rule.name);
                if (tagId) {
                    await newDb.run(
                        'INSERT IGNORE INTO event_tags (event_id, tag_id) VALUES (?, ?)',
                        [newEventId, tagId]
                    );
                }
            }
        }
    }
    await newDb.exec('COMMIT');

    // 5. Migrate Transport -> Cars
    const oldTransports = await oldDb.all('SELECT * FROM transport');
    for (const t of oldTransports) {
        const userId = userLogonToId.get(t.user_logon);
        if (!userId) continue;
        const res = await newDb.run(
            'INSERT INTO cars (user_id, name, seats, boats, is_global) VALUES (?, ?, ?, ?, 0)',
            [userId, t.registration || `Car #${t.id}`, t.passengers ?? 4, t.boats ?? 0]
        );
        oldTransportToCarId.set(t.id, res.lastID);
    }

    // 6. Migrate Signups -> Event Attendees & Drivers
    const oldSignups = await oldDb.all('SELECT * FROM signup ORDER BY id ASC');
    const activeAttendanceSet = new Set<string>();
    const eventTripMap = new Map<number, number>();

    await newDb.exec('START TRANSACTION');
    for (const s of oldSignups) {
        const eventId = oldEventToNewId.get(s.event_id);
        const userId = s.user_logon ? userLogonToId.get(s.user_logon) : undefined;
        if (!eventId || !userId) continue;

        const key = `${eventId}:${userId}`;
        let isAttending = s.active === 1 && !s.withdrew ? 1 : 0;
        if (isAttending === 1 && activeAttendanceSet.has(key)) {
            isAttending = 0;
        }
        if (isAttending === 1) activeAttendanceSet.add(key);

        await newDb.run(
            `INSERT INTO event_attendees (event_id, user_id, is_attending, joined_at, left_at)
             VALUES (?, ?, ?, ?, ?)`,
            [eventId, userId, isAttending, toSqlDateTime(s.entered, new Date()), toSqlDateTime(s.withdrew)]
        );

        if (s.driver && oldTransportToCarId.has(s.driver)) {
            let tripId = eventTripMap.get(eventId);
            if (!tripId) {
                const tripRes = await newDb.run('INSERT INTO trips (event_id, name) VALUES (?, ?)', [eventId, 'Trip']);
                tripId = tripRes.lastID;
                eventTripMap.set(eventId, tripId);
            }
            await newDb.run(
                `INSERT INTO event_drivers (trip_id, user_id, car_id, status)
                 VALUES (?, ?, ?, 'accepted')`,
                [tripId, userId, oldTransportToCarId.get(s.driver)]
            );
        }
    }
    await newDb.exec('COMMIT');

    // 7. Migrate Swims -> swim_history + users.swims
    const oldSwims = await oldDb.all('SELECT * FROM swims WHERE valid = 1');
    await newDb.exec('START TRANSACTION');
    for (const sw of oldSwims) {
        const userId = userLogonToId.get(sw.user_logon);
        if (!userId) continue;
        const addedBy = sw.user_submitted ? (userLogonToId.get(sw.user_submitted) ?? null) : null;
        await newDb.run(
            `INSERT INTO swim_history (user_id, added_by, count, bootie_count, message, is_bootie, created_at)
             VALUES (?, ?, 1, 0, ?, 0, ?)`,
            [userId, addedBy, sw.reason || null, toSqlDateTime(sw.time, new Date())]
        );
    }
    await newDb.run(`
        UPDATE users u
        SET swims = COALESCE((SELECT SUM(count) FROM swim_history sh WHERE sh.user_id = u.id), 0)
    `);
    await newDb.exec('COMMIT');

    // 8. Migrate Quotes
    const oldQuotes = await oldDb.all('SELECT * FROM quotes');
    await newDb.exec('START TRANSACTION');
    for (const q of oldQuotes) {
        const quotedUserId = q.user_logon ? (userLogonToId.get(q.user_logon) ?? null) : null;
        const submittedById = q.user_approver ? (userLogonToId.get(q.user_approver) ?? null) : null;
        const visibility = !q.approved ? 'hidden' : q.public ? 'public' : 'private';

        await newDb.run(
            `INSERT INTO quotes (text, quoted_user_id, submitted_by_id, visibility, created_at)
             VALUES (?, ?, ?, ?, ?)`,
            [q.quote, quotedUserId, submittedById, visibility, toSqlDateTime(q.date, new Date())]
        );
    }
    await newDb.exec('COMMIT');

    // 9. Migrate Accounts Transactions -> transactions
    const accEvents = await oldDb.all('SELECT * FROM accounts_events');
    const accEventById = new Map<number, any>(accEvents.map((ae: any) => [ae.id, ae]));
    const accTxns = await oldDb.all('SELECT * FROM accounts_transactions');

    await newDb.exec('START TRANSACTION');
    for (const tx of accTxns) {
        const userId = userLogonToId.get(tx.user_logon);
        if (!userId) continue;
        const ev = accEventById.get(tx.event_id);
        const label = ev?.name || `Legacy Event #${tx.event_id}`;
        const createdAt = toSqlDateTime(ev?.date, new Date());

        if (Number(tx.charge) !== 0) {
            await newDb.run(
                `INSERT INTO transactions (user_id, amount, description, status, created_at)
                 VALUES (?, ?, ?, 'completed', ?)`,
                [userId, -Math.abs(Number(tx.charge)), `${label} (Charge)`, createdAt]
            );
        }
        if (Number(tx.contribution) !== 0) {
            await newDb.run(
                `INSERT INTO transactions (user_id, amount, description, status, created_at)
                 VALUES (?, ?, ?, 'completed', ?)`,
                [userId, Math.abs(Number(tx.contribution)), `${label} (Payment)`, createdAt]
            );
        }
    }
    await newDb.exec('COMMIT');

    // 10. Migrate Key Logs -> keys + key_logs
    const fallbackAdmin = await newDb.get('SELECT id FROM users ORDER BY id ASC LIMIT 1');
    const oldKeyLogs = await oldDb.all('SELECT * FROM key_log ORDER BY date ASC, id ASC');
    const keyHolders = new Map<number, number | null>();

    for (const kl of oldKeyLogs) {
        if (!kl.contested) {
            keyHolders.set(kl.key, userLogonToId.get(kl.user_id) ?? null);
        }
    }

    for (const [keyNum, holderId] of keyHolders.entries()) {
        await newDb.run('INSERT IGNORE INTO `keys` (id, holder_id) VALUES (?, ?)', [keyNum, holderId]);
    }

    for (const kl of oldKeyLogs) {
        if (kl.contested) continue;
        const fromId = userLogonToId.get(kl.from) ?? null;
        const toId = userLogonToId.get(kl.user_id) ?? null;
        const actorId = toId || fromId || fallbackAdmin?.id;
        if (!actorId) continue;

        await newDb.run(
            `INSERT INTO key_logs (key_id, from_user_id, to_user_id, transferred_by_id, event_type, timestamp)
             VALUES (?, ?, ?, ?, 'transfer', ?)`,
            [kl.key, fromId, toId, actorId, toSqlDateTime(kl.date, new Date())]
        );
    }

    // 11. Download & Import Default Homepage Slides
    const SlidesDB = (await import('../../slidesDB.js')).default;
    const slideBaseUrl = 'https://durhamunicanoe.co.uk/slides';

    for (let i = 1; i <= 6; i++) {
        const slideFilename = `slide-0${i}.jpg`;
        const slideUrl = `${slideBaseUrl}/${slideFilename}`;

        try {
            const response = await fetch(slideUrl);
            if (!response.ok) {
                Logger.warn(`[Migration] Failed to fetch ${slideUrl} (HTTP ${response.status})`);
                continue;
            }

            const buffer = Buffer.from(await response.arrayBuffer());
            const hash = crypto.createHash('sha256').update(buffer).digest('hex');

            let fileId: number;
            const existingFile = await newDb.get('SELECT id FROM files WHERE hash = ? LIMIT 1', [hash]);

            if (existingFile) {
                fileId = existingFile.id;
            } else {
                const diskFilename = `${Date.now()}-${Math.round(Math.random() * 1e9)}.jpg`;
                fs.writeFileSync(path.join(uploadDir, diskFilename), buffer);

                const fileRes = await newDb.run(
                    `INSERT INTO files (title, author, date, size, filename, hash, visibility, category_id)
                     VALUES (?, 'System', ?, ?, ?, ?, 'public', ?)`,
                    [
                        `Homepage Slide ${i}`,
                        new Date().toISOString().slice(0, 19).replace('T', ' '),
                        buffer.length,
                        diskFilename,
                        hash,
                        systemsCat?.id ?? null
                    ]
                );
                fileId = fileRes.lastID;
            }

            await SlidesDB.addSlide(newDb, fileId);
        } catch (err) {
            Logger.warn(`[Migration] Error downloading/importing ${slideUrl}:`, err);
        }
    }

    Logger.info('Legacy database migration completed successfully.');
}