/**
 * userDB.test.js
 * 
 * User DB tests.
 */

import TestWorld from '../utils/TestWorld.js';
import UserDB, { getAcademicMembershipCutoff } from '../../server/db/userDB.js';

describe('db/userDB', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    test('academic membership cutoff keeps the prior year through November', () => {
        expect(getAcademicMembershipCutoff(new Date('2026-09-01T12:00:00Z'))).toBe('2025-09-01 00:00:00');
        expect(getAcademicMembershipCutoff(new Date('2026-11-30T12:00:00Z'))).toBe('2025-09-01 00:00:00');
        expect(getAcademicMembershipCutoff(new Date('2026-12-01T12:00:00Z'))).toBe('2026-09-01 00:00:00');
        expect(getAcademicMembershipCutoff(new Date('2026-08-31T12:00:00Z'))).toBe('2025-09-01 00:00:00');
    });

    test('getElementsById correctly retrieves specific user columns', async () => {
        await world.createUser('user', { first_name: 'John', email: 'john@test.com' });
        const userId = world.data.users['user'];

        const res = await UserDB.getElementsById(world.db, userId, ['first_name', 'email']);
        expect(res.getData()).toEqual({ first_name: 'John', email: 'john@test.com' });
    });

    test('getElementsById forces is_member to true for permanent members', async () => {
        await world.createUser('perm_user', { first_name: 'President', email: 'president@test.com', is_member: 0 });
        const permUserId = world.data.users['perm_user'];
        await world.db.run('UPDATE users SET is_permanent_member = 1 WHERE id = ?', [permUserId]);

        const res = await UserDB.getElementsById(world.db, permUserId, ['is_member']);
        expect(res.getData().is_member).toBe(1);
    });

    test('writeElements correctly updates user record data', async () => {
        await world.createUser('user', { first_name: 'Old Name' });
        const userId = world.data.users['user'];

        await UserDB.writeElements(world.db, userId, { first_name: 'New Name' });
        
        const user = await world.db.get('SELECT first_name FROM users WHERE id = ?', [userId]);
        expect(user.first_name).toBe('New Name');
    });

    /** Test user listings with balance. */
    test('getUsers correctly calculates and returns balances in the listing', async () => {
        await world.createUser('user', { first_name: 'John' });
        const userId = world.data.users['user'];
        await world.addTransaction('user', 50.0);

        const perms = { canManageUsers: true };
        const res = await UserDB.getUsers(world.db, perms, { page: 1, limit: 10 });
        const user = res.getData().users.find(u => u.id === userId);
        
        expect(user.first_name).toBe('John');
        expect(user.balance).toBe(50.0);
    });

    test('getUsers filters correctly with isMember, considering permanent members', async () => {
        await world.createUser('member', { first_name: 'Regular', is_member: 1 });
        await world.createUser('non_member', { first_name: 'Guest', is_member: 0 });
        await world.createUser('perm_member', { first_name: 'Ex-Pres', is_member: 0 }); // Initially non-member
        const permUserId = world.data.users['perm_member'];
        await world.db.run('UPDATE users SET is_permanent_member = 1 WHERE id = ?', [permUserId]); // Make permanent

        const perms = { canManageUsers: true };

        // Test filtering for members
        let res = await UserDB.getUsers(world.db, perms, { isMember: 'true' });
        let userNames = res.getData().users.map(u => u.first_name).sort();
        expect(userNames).toEqual(['Ex-Pres', 'Regular']); // Should include both regular member and permanent member

        // Test filtering for non-members
        res = await UserDB.getUsers(world.db, perms, { isMember: 'false' });
        userNames = res.getData().users.map(u => u.first_name).sort();
        expect(userNames).toEqual(['Guest']); // Should only include actual non-members, exclude permanent members
    });

    test('academic membership filter includes current members, permanent members, and legacy members without fee records', async () => {
        await world.createUser('current_member', { first_name: 'Current', is_member: 1 });
        await world.createUser('old_member', { first_name: 'Old', is_member: 1 });
        await world.createUser('legacy_member', { first_name: 'Legacy', is_member: 1 });
        await world.createUser('permanent_member', { first_name: 'Permanent', is_permanent_member: 1 });
        await world.createUser('guest', { first_name: 'Guest' });

        const cutoff = getAcademicMembershipCutoff();
        const currentMemberId = world.data.users.current_member;
        const oldMemberId = world.data.users.old_member;
        await world.db.run(
            "INSERT INTO transactions (user_id, amount, description, status, created_at) VALUES (?, -20, 'Membership Fee', 'completed', ?)",
            [currentMemberId, cutoff.replace('00:00:00', '12:00:00')]
        );
        await world.db.run(
            "INSERT INTO transactions (user_id, amount, description, status, created_at) VALUES (?, -20, 'Membership Fee', 'completed', '2010-09-01 12:00:00')",
            [oldMemberId]
        );

        const perms = { canManageUsers: true };
        const result = await UserDB.getUsers(world.db, perms, { academicYearMember: 'true', limit: 100 });
        const userNames = result.getData().users.map(user => user.first_name).sort();
        expect(userNames).toEqual(['Current', 'Legacy', 'Permanent']);
        expect(result.getData().users.every(user => user.has_current_membership === 1)).toBe(true);

        const allUsers = await UserDB.getUsers(world.db, perms, { academicYearMember: 'false', limit: 100 });
        const oldMember = allUsers.getData().users.find(user => user.first_name === 'Old');
        expect(oldMember.has_current_membership).toBe(0);
    });

    /** Test soft-delete logic. */
    test('removeUser successfully performs a soft-delete (anonymization)', async () => {
        await world.createUser('user', { first_name: 'Gone', email: 'gone@test.com' });
        const userId = world.data.users['user'];

        // soft delete
        await UserDB.removeUser(world.db, userId, false);
        
        const user = await world.db.get('SELECT * FROM users WHERE id = ?', [userId]);
        // unique constraint freed via prefix, but data kept for auditing
        expect(user.email).toBe('deleted:gone@test.com');
        expect(user.first_name).toBe('Gone');
    });
});