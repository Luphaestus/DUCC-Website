/**
- AdminExpensesAPI.ts
-
- Administrative routes for managing expenses, exclusions, and cost releasing.
 */

import ExpensesDB from '../../db/expensesDB.js';
import checkAuthentication from '../../misc/authentication.js';
import { FastifyInstance, FastifyReply } from 'fastify';
import { DatabaseWrapper } from '../../db/db.js';

export default class AdminExpensesAPI {
    app: FastifyInstance;
    db: DatabaseWrapper;

    constructor(app: FastifyInstance, db: DatabaseWrapper) {
        this.app = app;
        this.db = db;
    }

    registerRoutes() {
        /** Set exclusions for an expense. */
        this.app.post<{ Params: { id: string }, Body: { userIds: number[] } }>('/api/admin/expenses/:id/exclusions', { preHandler: [checkAuthentication('event.manage.all|event.manage.scoped')] }, async (request, reply) => {
            const { userIds } = request.body;
            const status = await ExpensesDB.setExclusions(this.db, request.params.id, userIds || []);
            return status.getResponse(reply);
        });

        /** Get exclusions for an expense. */
        this.app.get<{ Params: { id: string } }>('/api/admin/expenses/:id/exclusions', { preHandler: [checkAuthentication('event.manage.all|event.manage.scoped')] }, async (request, reply) => {
            const status = await ExpensesDB.getExclusions(this.db, request.params.id);
            return status.getResponse(reply);
        });

        /** Get financial summary/preview for an event. */
        this.app.get<{ Params: { eventId: string } }>('/api/admin/events/:eventId/finance-summary', { preHandler: [checkAuthentication('event.manage.all|event.manage.scoped')] }, async (request, reply) => {
            const status = await ExpensesDB.getFinanceSummary(this.db, request.params.eventId);
            return status.getResponse(reply);
        });

        /** Release event costs. */
        this.app.post<{ Params: { eventId: string } }>('/api/admin/events/:eventId/release-costs', { preHandler: [checkAuthentication('event.manage.all|event.manage.scoped')] }, async (request, reply) => {
            const status = await ExpensesDB.releaseEventCosts(this.db, request.params.eventId);
            return status.getResponse(reply);
        });

        /** Refund upfront fee for an attendee. */
        this.app.post<{ Params: { eventId: string, userId: string } }>('/api/admin/events/:eventId/attendees/:userId/refund-upfront', { preHandler: [checkAuthentication('transaction.manage|event.manage.all')] }, async (request, reply) => {
            const status = await ExpensesDB.refundUpfrontFee(this.db, request.params.eventId, request.params.userId);
            return status.getResponse(reply);
        });

        /** Create a new expense for an event (Admin action). */
        this.app.post<{ Params: { eventId: string }, Body: any }>('/api/admin/events/:eventId/expenses', { preHandler: [checkAuthentication('event.manage.all|event.manage.scoped')] }, async (request, reply) => {
            const { amount, shareType, clubPaidAmount, description, userId, receiptFileId, excludedUserIds } = request.body as any;
            const eventId = request.params.eventId;

            const parsedAmount = Number(amount);
            const parsedShareType = shareType || 'shared';
            const hasClubPaidAmount = clubPaidAmount !== undefined && clubPaidAmount !== null && String(clubPaidAmount).trim() !== '';
            const parsedClubPaidAmount = userId ? null : hasClubPaidAmount ? Number(clubPaidAmount) : Number.NaN;
            if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !description?.trim()
                || !['shared', 'per_person'].includes(parsedShareType)
                || (parsedClubPaidAmount !== null && (!Number.isFinite(parsedClubPaidAmount) || parsedClubPaidAmount < 0))) {
                return reply.status(400).send({ message: 'Enter valid member charges, a description, and the actual club outlay.' });
            }

            const status = await ExpensesDB.createExpense(this.db, {
                eventId,
                userId: userId || null, // null = paid by club (discard reimbursement)
                amount: parsedAmount,
                shareType: parsedShareType,
                clubPaidAmount: parsedClubPaidAmount,
                description: description.trim(),
                receiptFileId,
            });

            if (status.isError()) return status.getResponse(reply);

            const created = status.getData();
            const createdId = created?.id ?? created;
            if (createdId && Array.isArray(excludedUserIds) && excludedUserIds.length > 0) {
                const exclusionStatus = await ExpensesDB.setExclusions(this.db, String(createdId), excludedUserIds);
                if (exclusionStatus.isError()) return exclusionStatus.getResponse(reply);
            }

            return status.getResponse(reply);
        });

        /** Update an event expense and its sharing exclusions. */
        this.app.put<{ Params: { id: string }, Body: {
            amount: number;
            shareType?: 'shared' | 'per_person';
            clubPaidAmount?: number | null;
            description: string;
            userId?: number | null;
            receiptFileId?: number | null;
            excludedUserIds?: number[];
        } }>('/api/admin/expenses/:id', { preHandler: [checkAuthentication('event.manage.all|event.manage.scoped')] }, async (request, reply) => {
            const { amount, shareType, clubPaidAmount, description, userId, receiptFileId, excludedUserIds } = request.body;
            const parsedAmount = Number(amount);
            const parsedShareType = shareType || 'shared';
            const hasClubPaidAmount = clubPaidAmount !== undefined && clubPaidAmount !== null && String(clubPaidAmount).trim() !== '';
            const parsedClubPaidAmount = userId ? null : hasClubPaidAmount ? Number(clubPaidAmount) : Number.NaN;
            if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !description?.trim()
                || !['shared', 'per_person'].includes(parsedShareType)
                || (parsedClubPaidAmount !== null && (!Number.isFinite(parsedClubPaidAmount) || parsedClubPaidAmount < 0))) {
                return reply.status(400).send({ message: 'Enter a valid amount, description, and club-paid total.' });
            }

            const status = await ExpensesDB.updateExpense(this.db, request.params.id, {
                userId: userId || null,
                amount: parsedAmount,
                shareType: parsedShareType,
                clubPaidAmount: parsedClubPaidAmount,
                description: description.trim(),
                receiptFileId: receiptFileId ?? null
            });
            if (status.isError()) return status.getResponse(reply);

            if (Array.isArray(excludedUserIds)) {
                const exclusionStatus = await ExpensesDB.setExclusions(this.db, request.params.id, excludedUserIds);
                if (exclusionStatus.isError()) return exclusionStatus.getResponse(reply);
            }

            return status.getResponse(reply);
        });
    }
}