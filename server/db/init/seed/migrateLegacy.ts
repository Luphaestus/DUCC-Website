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
    decryptHealthField: (val: string | null) => string | null = (v) => v,
    seedUpcomingWeek: boolean = true
) {
    Logger.info('Starting migration from legacy CanoeWebsite database...');

    const userLogonToId = new Map<string, number>();
    const oldEventToNewId = new Map<number, number>();
    const usedEmails = new Set<string>();

    // Preload existing emails in newDb to prevent UNIQUE collisions
    const existingUsers = await newDb.all('SELECT id, email FROM users');
    for (const u of existingUsers) {
        usedEmails.add(u.email.toLowerCase());
    }

    // 1. Migrate Users + Health Details
    const oldUsers = await oldDb.all('SELECT * FROM users');
    const healthRows = await oldDb.all('SELECT * FROM health_details');
    const healthByLogon = new Map<string, any>(
        healthRows.map((h: any) => [String(h.user_logon || '').trim().toLowerCase(), h])
    );

    const userBar = new cliProgress.SingleBar({
        format: colors.cyan('Users   |') + '{bar}' + '| {percentage}% || {value}/{total}',
        hideCursor: true
    });
    userBar.start(oldUsers.length, 0);

    await newDb.exec('START TRANSACTION');
    for (let i = 0; i < oldUsers.length; i++) {
        const u = oldUsers[i];
        const logon: string = String(u.user_logon || '').trim();
        const logonKey = logon.toLowerCase();
        const health = healthByLogon.get(logonKey);

        let email = (u.email || '').trim().toLowerCase();
        if (!email || usedEmails.has(email)) {
            const domain = /^[a-z]{4}[0-9]{2}$/i.test(logon) ? 'durham.ac.uk' : 'legacy.ducc.local';
            email = `${logonKey}@${domain}`;
            if (usedEmails.has(email)) {
                email = `${logonKey}+${i}@legacy.ducc.local`;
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
                null,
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

        await newDb.run(
            `INSERT IGNORE INTO user_notification_settings (
                user_id, email_payments, email_events, email_news, email_event_reminders
             ) VALUES (?, 0, 0, 0, 0)`,
            [res.lastID]
        );

        userLogonToId.set(logonKey, res.lastID);
        userBar.update(i + 1);
    }
    await newDb.exec('COMMIT');
    userBar.stop();

    // 2. Migrate Current & Past Exec Committee
    const execPublishPerm = await newDb.get("SELECT id FROM permissions WHERE slug = 'exec.publish'");
    const ExecDB = (await import('../../execDB.js')).default;

    const execProfiles = await oldDb.all('SELECT * FROM exec_profiles ORDER BY exec_position ASC');
    for (const ep of execProfiles) {
        const logonKey = String(ep.user_logon || '').trim().toLowerCase();
        const userId = userLogonToId.get(logonKey);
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

    // Remove fallback Admin User from current exec if real current exec members were migrated
    if (execProfiles.length > 0) {
        await newDb.run(
            `DELETE ec FROM exec_committee ec
             JOIN users u ON ec.user_id = u.id
             WHERE u.email = 'admin@durham.ac.uk' AND ec.is_current = 1`
        );
    }

    const pastExecs = await oldDb.all('SELECT * FROM past_exec ORDER BY year DESC, `order` ASC');
    for (const pe of pastExecs) {
        const logonKey = String(pe.user_logon || '').trim().toLowerCase();
        const userId = userLogonToId.get(logonKey) ?? null;
        const cleanRole = String(pe.role || '').replace(/\s+/g, ' ').trim();
        const endYear = Number(pe.year);
        if (!Number.isFinite(endYear) || endYear <= 0) continue;

        await newDb.run(
            `INSERT INTO exec_committee (user_id, role_name, display_order, is_current, term_start, term_end)
             VALUES (?, ?, ?, 0, ?, ?)`,
            [userId, cleanRole, (pe.order ?? 0) + 1, `${endYear - 1}-10-01`, `${endYear}-06-30`]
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
                max_attendees, signup_required, is_offsite, created_at, updated_at, enable_waitlist
            ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 1)`,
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

    // 5. Migrate Signups -> Event Attendees
    const oldSignups = await oldDb.all('SELECT * FROM signup ORDER BY id ASC');
    const activeAttendanceSet = new Set<string>();

    await newDb.exec('START TRANSACTION');
    for (const s of oldSignups) {
        const eventId = oldEventToNewId.get(s.event_id);
        const logonKey = String(s.user_logon || '').trim().toLowerCase();
        const userId = logonKey ? userLogonToId.get(logonKey) : undefined;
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
    }
    await newDb.exec('COMMIT');

    // 7. Migrate Swims -> swim_history + users.swims
    const oldSwims = await oldDb.all('SELECT * FROM swims WHERE valid = 1');
    await newDb.exec('START TRANSACTION');
    for (const sw of oldSwims) {
        const userId = userLogonToId.get(String(sw.user_logon || '').trim().toLowerCase());
        if (!userId) continue;
        const addedBy = sw.user_submitted ? (userLogonToId.get(String(sw.user_submitted).trim().toLowerCase()) ?? null) : null;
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
        const quotedUserId = q.user_logon ? (userLogonToId.get(String(q.user_logon).trim().toLowerCase()) ?? null) : null;
        const submittedById = q.user_approver ? (userLogonToId.get(String(q.user_approver).trim().toLowerCase()) ?? null) : null;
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
        const userId = userLogonToId.get(String(tx.user_logon || '').trim().toLowerCase());
        if (!userId) continue;
        const ev = accEventById.get(tx.event_id);
        const label = ev?.name || `Legacy Event #${tx.event_id}`;
        const createdAt = toSqlDateTime(ev?.date, new Date());

        if (Number(tx.charge) !== 0) {
            await newDb.run(
                `INSERT INTO transactions (user_id, amount, description, status, created_at)
                 VALUES (?, ?, ?, 'completed', ?)`,
                [userId, -Math.abs(Number(tx.charge)) / 100, `${label} (Charge)`, createdAt]
            );
        }
        if (Number(tx.contribution) !== 0) {
            await newDb.run(
                `INSERT INTO transactions (user_id, amount, description, status, created_at)
                 VALUES (?, ?, ?, 'completed', ?)`,
                [userId, Math.abs(Number(tx.contribution)) / 100, `${label} (Payment)`, createdAt]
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
            keyHolders.set(kl.key, userLogonToId.get(String(kl.user_id || '').trim().toLowerCase()) ?? null);
        }
    }

    for (const [keyNum, holderId] of keyHolders.entries()) {
        await newDb.run('INSERT IGNORE INTO `keys` (id, holder_id) VALUES (?, ?)', [keyNum, holderId]);
    }

    for (const kl of oldKeyLogs) {
        if (kl.contested) continue;
        const fromId = userLogonToId.get(String(kl.from || '').trim().toLowerCase()) ?? null;
        const toId = userLogonToId.get(String(kl.user_id || '').trim().toLowerCase()) ?? null;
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
    const seededSlideFileIds: number[] = [];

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

            seededSlideFileIds.push(fileId);
            await SlidesDB.addSlide(newDb, fileId);
        } catch (err) {
            Logger.warn(`[Migration] Error downloading/importing ${slideUrl}:`, err);
        }
    }

    // 12. Optional: Seed Live Upcoming Week Events & Random Signups
    if (seedUpcomingWeek) {
        Logger.info('[Migration] Seeding upcoming week events and random live signups...');

        const ergsTagRow = await newDb.get("SELECT id FROM tags WHERE name = 'ergs'");
        if (ergsTagRow) {
            tagIds.set('ergs', ergsTagRow.id);
        } else {
            const ergsRes = await newDb.run(
                'INSERT INTO tags (name, color, priority, join_policy) VALUES (?, ?, ?, ?)',
                ['ergs', '#f58231', 5, 'open']
            );
            tagIds.set('ergs', ergsRes.lastID);
        }

        const now = new Date();
        const endDate = new Date(now);
        endDate.setDate(now.getDate() + 7);

        const tomorrow = new Date(now);
        tomorrow.setDate(now.getDate() + 1);

        const refundTestDate = new Date(now);
        refundTestDate.setDate(now.getDate() + 2);

        const specialDate = new Date(now);
        specialDate.setDate(now.getDate() + 3);

        const topicalNames = ['Pub Night', 'Board Games', 'Quiz Night', 'Karaoke', 'Bar Crawl'];
        const ergTypes = ['polo', 'white water', 'slalom'];

        const formatDate = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
        const setTime = (date: Date, h: number, m: number) => {
            const d = new Date(date);
            d.setHours(h, m, 0, 0);
            return formatDate(d);
        };

        const createSeededEvent = async (data: any) => {
            const res = await newDb.run(
                `INSERT INTO events (title, description, location, start, end, difficulty_level, max_attendees, upfront_cost, upfront_refund_cutoff, image_id, is_canceled, enable_waitlist)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    data.title,
                    data.description,
                    data.location,
                    data.start,
                    data.end,
                    data.difficulty_level || 1,
                    data.max_attendees !== undefined ? data.max_attendees : 20,
                    data.upfront_cost,
                    data.upfront_refund_cutoff || null,
                    data.image_id || null,
                    data.is_canceled ? 1 : 0,
                    data.enable_waitlist !== undefined ? (data.enable_waitlist ? 1 : 0) : 1
                ]
            );
            if (data.tags) {
                for (const tagId of data.tags) {
                    if (tagId) {
                        await newDb.run('INSERT IGNORE INTO event_tags (event_id, tag_id) VALUES (?, ?)', [res.lastID, tagId]);
                    }
                }
            }
            return res.lastID;
        };

        const joinSeededEvent = async (eventId: number, userId: number, upfrontCost: number, title: string) => {
            let transactionId: number | null = null;
            if (upfrontCost > 0) {
                const txRes = await newDb.run(
                    'INSERT INTO transactions (user_id, amount, description, created_at, event_id) VALUES (?, ?, ?, ?, ?)',
                    [userId, -upfrontCost, `Joined Event: ${title}`, formatDate(new Date()), eventId]
                );
                transactionId = txRes.lastID;
            }
            await newDb.run(
                'INSERT IGNORE INTO event_attendees (event_id, user_id, is_attending, payment_transaction_id) VALUES (?, ?, 1, ?)',
                [eventId, userId, transactionId]
            );
        };

        const allUsers = await newDb.all('SELECT id FROM users');
        const instructors = await newDb.all('SELECT id FROM users WHERE is_instructor = 1');

        let currentDate = new Date(now);
        await newDb.exec('START TRANSACTION');

        while (currentDate <= endDate) {
            const day = currentDate.getDay();
            const imageId = seededSlideFileIds.length > 0
                ? seededSlideFileIds[Math.floor(Math.random() * seededSlideFileIds.length)]
                : null;

            const isToday = currentDate.getDate() === now.getDate() &&
                currentDate.getMonth() === now.getMonth() &&
                currentDate.getFullYear() === now.getFullYear();

            const isTomorrow = currentDate.getDate() === tomorrow.getDate() &&
                currentDate.getMonth() === tomorrow.getMonth() &&
                currentDate.getFullYear() === tomorrow.getFullYear();

            const isRefundTestDay = currentDate.getDate() === refundTestDate.getDate() &&
                currentDate.getMonth() === refundTestDate.getMonth() &&
                currentDate.getFullYear() === refundTestDate.getFullYear();

            const isSpecialDay = currentDate.getDate() === specialDate.getDate() &&
                currentDate.getMonth() === specialDate.getMonth() &&
                currentDate.getFullYear() === specialDate.getFullYear();

            if (isToday) {
                const event1Start = new Date(now);
                event1Start.setHours(now.getHours() - 1);
                const event1End = new Date(now);
                event1End.setMinutes(now.getMinutes() + 30);

                const event2Start = new Date(now);
                event2Start.setHours(now.getHours() + 1);
                const event2End = new Date(now);
                event2End.setHours(now.getHours() + 2);

                const ev1Id = await createSeededEvent({
                    title: 'Ongoing Event',
                    description: 'This event started an hour ago and ends in 30 minutes. It features shared expenses.',
                    location: 'Tees Barrage',
                    start: formatDate(event1Start),
                    end: formatDate(event1End),
                    upfront_cost: 5.00,
                    tags: [tagIds.get('white water')],
                    image_id: imageId
                });
                await newDb.run('UPDATE events SET is_offsite = 1 WHERE id = ?', [ev1Id]);

                const ev2Id = await createSeededEvent({
                    title: 'Upcoming Event',
                    description: 'This event starts in an hour and lasts for an hour.',
                    location: 'Wear Weir',
                    start: formatDate(event2Start),
                    end: formatDate(event2End),
                    upfront_cost: 10.00,
                    tags: [tagIds.get('polo')],
                    image_id: imageId
                });
                await newDb.run('UPDATE events SET is_offsite = 1 WHERE id = ?', [ev2Id]);

                const primaryUser = (await newDb.get("SELECT id FROM users WHERE email = 'zak.rosin@durham.ac.uk'"))
                    || (await newDb.get("SELECT id FROM users WHERE email = 'admin@durham.ac.uk'"))
                    || allUsers[0];

                if (primaryUser && allUsers.length >= 7) {
                    const otherUsers = allUsers.filter(u => u.id !== primaryUser.id).slice(0, 10).map(u => u.id);
                    const attendees = [primaryUser.id, ...otherUsers];
                    for (const ev of [{ id: ev1Id, title: 'Ongoing Event', cost: 5.00 }, { id: ev2Id, title: 'Upcoming Event', cost: 10.00 }]) {
                        for (const userId of attendees) {
                            await joinSeededEvent(ev.id, userId, ev.cost, ev.title);
                        }

                        const foodExpense = await newDb.run(
                            'INSERT INTO event_expenses (event_id, user_id, amount, description, receipt_file_id) VALUES (?, ?, ?, ?, ?)',
                            [ev.id, primaryUser.id, 45.00, 'Post-paddle Pizza', seededSlideFileIds[0] ?? null]
                        );
                        await newDb.run('INSERT INTO expense_exclusions (expense_id, user_id) VALUES (?, ?)', [foodExpense.lastID, attendees[5]]);
                        await newDb.run('INSERT INTO expense_exclusions (expense_id, user_id) VALUES (?, ?)', [foodExpense.lastID, attendees[6]]);
                    }
                }

                currentDate.setDate(currentDate.getDate() + 1);
                continue;
            }

            if (isTomorrow) {
                const ev1 = await createSeededEvent({
                    title: 'Pub Social',
                    description: 'A social at the pub.',
                    location: 'The Swan',
                    start: setTime(currentDate, 19, 0),
                    end: setTime(currentDate, 22, 0),
                    upfront_cost: 0,
                    tags: [tagIds.get('socials')],
                    image_id: imageId
                });
                const ev2 = await createSeededEvent({
                    title: 'Morning Ergs',
                    description: 'Morning ergs session.',
                    location: 'Boathouse Gym',
                    start: setTime(currentDate, 7, 0),
                    end: setTime(currentDate, 8, 30),
                    upfront_cost: 0,
                    tags: [tagIds.get('ergs')],
                    image_id: imageId
                });
                const ev3 = await createSeededEvent({
                    title: 'Chill Paddle',
                    description: 'Chill paddle session.',
                    location: 'Boathouse',
                    start: setTime(currentDate, 12, 0),
                    end: setTime(currentDate, 13, 30),
                    upfront_cost: 0,
                    tags: [tagIds.get('chill')],
                    image_id: imageId
                });

                if (instructors.length > 0) {
                    await joinSeededEvent(ev1, instructors[0].id, 0, 'Pub Social');
                    await joinSeededEvent(ev2, instructors[0].id, 0, 'Morning Ergs');
                    await joinSeededEvent(ev3, instructors[0].id, 0, 'Chill Paddle');
                }

                currentDate.setDate(currentDate.getDate() + 1);
                continue;
            }

            if (isRefundTestDay) {
                const ev1 = await createSeededEvent({
                    title: 'Refund Test (No Deadline)',
                    description: 'Event costing £5 with no refund deadline.',
                    location: 'River Wear',
                    start: setTime(currentDate, 14, 0),
                    end: setTime(currentDate, 16, 0),
                    upfront_cost: 5,
                    upfront_refund_cutoff: null,
                    image_id: imageId
                });

                const passedDeadline = new Date(now);
                passedDeadline.setHours(now.getHours() - 1);

                const ev2 = await createSeededEvent({
                    title: 'Refund Test (Deadline Passed)',
                    description: 'Event costing £6 with a deadline that has already passed.',
                    location: 'River Wear',
                    start: setTime(currentDate, 16, 0),
                    end: setTime(currentDate, 18, 0),
                    upfront_cost: 6,
                    upfront_refund_cutoff: formatDate(passedDeadline),
                    image_id: imageId
                });

                if (instructors.length > 0) {
                    await joinSeededEvent(ev1, instructors[0].id, 5, 'Refund Test (No Deadline)');
                    await joinSeededEvent(ev2, instructors[0].id, 6, 'Refund Test (Deadline Passed)');
                }

                currentDate.setDate(currentDate.getDate() + 1);
                continue;
            }

            if (isSpecialDay) {
                const ev1 = await createSeededEvent({
                    title: 'Elite Slalom Training',
                    description: 'Advanced training for the team.',
                    location: 'Tees Barrage',
                    start: setTime(currentDate, 10, 0),
                    end: setTime(currentDate, 13, 0),
                    difficulty_level: 3,
                    max_attendees: 10,
                    upfront_cost: 0,
                    tags: [tagIds.get('slalom-team')],
                    image_id: imageId
                });

                const ev2 = await createSeededEvent({
                    title: 'Canceled Social',
                    description: 'This event has been canceled.',
                    location: 'The Pub',
                    start: setTime(currentDate, 18, 0),
                    end: setTime(currentDate, 20, 0),
                    difficulty_level: 1,
                    max_attendees: 20,
                    upfront_cost: 0,
                    tags: [tagIds.get('socials')],
                    image_id: imageId,
                    is_canceled: true
                });

                const waitlistEventId = await createSeededEvent({
                    title: 'Popular Workshop (Waitlist)',
                    description: 'This event is full, join the waitlist!',
                    location: 'Classroom',
                    start: setTime(currentDate, 14, 0),
                    end: setTime(currentDate, 15, 0),
                    difficulty_level: 1,
                    max_attendees: 5,
                    upfront_cost: 5,
                    image_id: imageId
                });
                for (let k = 0; k < Math.min(5, allUsers.length); k++) {
                    await joinSeededEvent(waitlistEventId, allUsers[k].id, 5, 'Popular Workshop (Waitlist)');
                }
                for (let k = 5; k < Math.min(8, allUsers.length); k++) {
                    await newDb.run('INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)', [waitlistEventId, allUsers[k].id]);
                }

                const noWaitlistEventId = await createSeededEvent({
                    title: 'Exclusive Session (No Waitlist)',
                    description: 'Full and no waitlist available.',
                    location: 'Private Room',
                    start: setTime(currentDate, 16, 0),
                    end: setTime(currentDate, 17, 0),
                    difficulty_level: 2,
                    max_attendees: 5,
                    upfront_cost: 10,
                    image_id: imageId,
                    enable_waitlist: false
                });
                for (let k = 0; k < 5 && k + 10 < allUsers.length; k++) {
                    await joinSeededEvent(noWaitlistEventId, allUsers[k + 10].id, 10, 'Exclusive Session (No Waitlist)');
                }

                await createSeededEvent({
                    title: 'No Coach Attending',
                    description: 'An event with nobody attending.',
                    location: 'River Wear',
                    start: setTime(currentDate, 8, 0),
                    end: setTime(currentDate, 9, 0),
                    difficulty_level: 1,
                    max_attendees: 10,
                    upfront_cost: 0,
                    image_id: imageId
                });

                if (instructors.length > 0) {
                    await joinSeededEvent(ev1, instructors[0].id, 0, 'Elite Slalom Training');
                    await joinSeededEvent(ev2, instructors[0].id, 0, 'Canceled Social');
                    await joinSeededEvent(waitlistEventId, instructors[0].id, 5, 'Popular Workshop (Waitlist)');
                    await joinSeededEvent(noWaitlistEventId, instructors[0].id, 10, 'Exclusive Session (No Waitlist)');
                }

                currentDate.setDate(currentDate.getDate() + 1);
                continue;
            }

            // Remaining days in the upcoming week
            const seedEventAttendanceAndTrips = async (seededEventId: number, title: string, cost: number, eventMaxAttendees: number) => {
                const isOffsite = [4, 6].includes(day) || Math.random() > 0.8;
                if (isOffsite) await newDb.run('UPDATE events SET is_offsite = 1 WHERE id = ?', [seededEventId]);

                let numAttendees = 0;
                const isPopular = Math.random() > 0.8;

                if (eventMaxAttendees === 0) {
                    numAttendees = Math.floor(Math.random() * 15) + (isPopular ? 20 : 0);
                } else if (eventMaxAttendees === 5) {
                    numAttendees = isPopular ? 5 + Math.floor(Math.random() * 3) : Math.floor(Math.random() * 4);
                } else {
                    numAttendees = isPopular ? 20 + Math.floor(Math.random() * 5) : Math.floor(Math.random() * 10);
                }

                const shuffledUsers = [...allUsers].sort(() => 0.5 - Math.random());

                if (instructors.length > 0 && Math.random() > 0.2) {
                    await joinSeededEvent(seededEventId, instructors[0].id, cost, title);
                }

                let currentCount = 1;
                const attendeeIds: number[] = [];
                for (const user of shuffledUsers) {
                    if (user.id === (instructors[0] ? instructors[0].id : -1)) continue;

                    if (eventMaxAttendees === 0 || currentCount < eventMaxAttendees) {
                        if (currentCount < numAttendees) {
                            await joinSeededEvent(seededEventId, user.id, cost, title);
                            attendeeIds.push(user.id);
                            currentCount++;
                        }
                    } else if (currentCount < numAttendees) {
                        await newDb.run('INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)', [seededEventId, user.id]);
                        currentCount++;
                    }
                }

                if (isOffsite && attendeeIds.length > 0) {
                    const expensePayerId = attendeeIds[Math.floor(Math.random() * attendeeIds.length)];
                    await newDb.run(
                        'INSERT INTO event_expenses (event_id, user_id, amount, description) VALUES (?, ?, ?, ?)',
                        [seededEventId, expensePayerId, (Math.random() * 20 + 5).toFixed(2), 'Misc Group Expense']
                    );
                }
            };

            const plannedEvents: { title: string; cost: number; maxAttendees: number; eventId: number }[] = [];

            if (day === 2) {
                const tuesdayErgType = ergTypes[Math.floor(Math.random() * ergTypes.length)];
                const tuesdayErgsTitle = `${tuesdayErgType.toUpperCase()} Ergs`;
                const tuesdayErgsId = await createSeededEvent({
                    title: tuesdayErgsTitle,
                    description: 'Morning ergs session.',
                    location: 'Boathouse Gym',
                    start: setTime(currentDate, 7, 0),
                    end: setTime(currentDate, 8, 0),
                    upfront_cost: 0,
                    max_attendees: 5,
                    tags: [tagIds.get('ergs'), tagIds.get(tuesdayErgType)],
                    image_id: imageId
                });
                plannedEvents.push({ title: tuesdayErgsTitle, cost: 0, maxAttendees: 5, eventId: tuesdayErgsId });

                const poloTheoryId = await createSeededEvent({
                    title: 'Polo Theory',
                    description: 'Tactics, positioning, and game review.',
                    location: 'Club Room',
                    start: setTime(currentDate, 19, 45),
                    end: setTime(currentDate, 20, 45),
                    upfront_cost: 0,
                    max_attendees: 20,
                    tags: [tagIds.get('polo')],
                    image_id: imageId
                });
                plannedEvents.push({ title: 'Polo Theory', cost: 0, maxAttendees: 20, eventId: poloTheoryId });
            } else if (day === 3) {
                const chillSessionId = await createSeededEvent({
                    title: 'Chill Paddle Session',
                    description: 'Low-pressure paddling and technique refresh.',
                    location: 'Boathouse',
                    start: setTime(currentDate, 13, 30),
                    end: setTime(currentDate, 15, 30),
                    upfront_cost: 0,
                    max_attendees: 20,
                    tags: [tagIds.get('chill')],
                    image_id: imageId
                });
                plannedEvents.push({ title: 'Chill Paddle Session', cost: 0, maxAttendees: 20, eventId: chillSessionId });

                const socialTitle = `Social: ${topicalNames[Math.floor(Math.random() * topicalNames.length)]}`;
                const socialId = await createSeededEvent({
                    title: socialTitle,
                    description: 'A fun social event.',
                    location: 'The Pub',
                    start: setTime(currentDate, 20, 0),
                    end: setTime(currentDate, 23, 0),
                    upfront_cost: 0,
                    max_attendees: 0,
                    tags: [tagIds.get('socials')],
                    image_id: imageId
                });
                plannedEvents.push({ title: socialTitle, cost: 0, maxAttendees: 0, eventId: socialId });
            } else if (day === 4) {
                const thursdayErgType = ergTypes[Math.floor(Math.random() * ergTypes.length)];
                const thursdayErgsTitle = `${thursdayErgType.toUpperCase()} Ergs`;
                const thursdayErgsId = await createSeededEvent({
                    title: thursdayErgsTitle,
                    description: 'Evening ergs session.',
                    location: 'Boathouse Gym',
                    start: setTime(currentDate, 20, 0),
                    end: setTime(currentDate, 21, 0),
                    upfront_cost: 0,
                    max_attendees: 5,
                    tags: [tagIds.get('ergs'), tagIds.get(thursdayErgType)],
                    image_id: imageId
                });
                plannedEvents.push({ title: thursdayErgsTitle, cost: 0, maxAttendees: 5, eventId: thursdayErgsId });
            } else if (day === 5) {
                const fiveKmId = await createSeededEvent({
                    title: '5km Session',
                    description: 'Morning 5km effort and pacing work.',
                    location: 'River Wear',
                    start: setTime(currentDate, 7, 0),
                    end: setTime(currentDate, 8, 30),
                    upfront_cost: 0,
                    max_attendees: 20,
                    tags: [tagIds.get('chill')],
                    image_id: imageId
                });
                plannedEvents.push({ title: '5km Session', cost: 0, maxAttendees: 20, eventId: fiveKmId });

                const poolSessionId = await createSeededEvent({
                    title: 'Polo Pool Session',
                    description: 'Pool-based polo training.',
                    location: "Freeman's Quay",
                    start: setTime(currentDate, 17, 0),
                    end: setTime(currentDate, 18, 30),
                    upfront_cost: 6,
                    max_attendees: 20,
                    tags: [tagIds.get('polo')],
                    image_id: imageId
                });
                plannedEvents.push({ title: 'Polo Pool Session', cost: 6, maxAttendees: 20, eventId: poolSessionId });
            } else if (day === 0) {
                const sundayPoloId = await createSeededEvent({
                    title: 'Polo Session',
                    description: 'Sunday polo session.',
                    location: "Freeman's Quay",
                    start: setTime(currentDate, 10, 0),
                    end: setTime(currentDate, 12, 0),
                    upfront_cost: 0,
                    max_attendees: 20,
                    tags: [tagIds.get('polo')],
                    image_id: imageId
                });
                plannedEvents.push({ title: 'Polo Session', cost: 0, maxAttendees: 20, eventId: sundayPoloId });
            }

            if ([1, 6].includes(day) && Math.random() < 0.5) {
                const extraErgType = ergTypes[Math.floor(Math.random() * ergTypes.length)];
                const extraErgTitle = `${extraErgType.toUpperCase()} Ergs (Extra)`;
                const extraErgId = await createSeededEvent({
                    title: extraErgTitle,
                    description: 'Additional ergs session.',
                    location: 'Boathouse Gym',
                    start: setTime(currentDate, 7, 0),
                    end: setTime(currentDate, 8, 0),
                    upfront_cost: 0,
                    max_attendees: 5,
                    tags: [tagIds.get('ergs'), tagIds.get(extraErgType)],
                    image_id: imageId
                });
                plannedEvents.push({ title: extraErgTitle, cost: 0, maxAttendees: 5, eventId: extraErgId });
            }

            for (const planned of plannedEvents) {
                await seedEventAttendanceAndTrips(planned.eventId, planned.title, planned.cost, planned.maxAttendees);
            }

            currentDate.setDate(currentDate.getDate() + 1);
        }

        await newDb.exec('COMMIT');
        Logger.info('[Migration] Upcoming week events seeded successfully.');
    }

    Logger.info('Legacy database migration completed successfully.');
}