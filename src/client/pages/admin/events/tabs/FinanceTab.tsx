import { createSignal, createResource, For, Show, createMemo, createEffect } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import {
    FaSolidPoundSign, FaSolidPlus, FaSolidUsers,
    FaSolidWallet, FaSolidTrash, FaSolidPenToSquare, FaSolidCloudArrowDown, FaSolidEye
} from 'solid-icons/fa';
import Modal from "@/components/Modal";
import Panel from "@/components/Panel";
import { showConfirmModal } from "@/utils/modal";
import FuzzyPicker from "@/widgets/FuzzyPicker";

interface Attendee {
    id: number;
    user_id?: number;
    first_name: string;
    last_name: string;
    email?: string;
    is_attending: boolean;
    upfront_refunded: boolean;
    payment_transaction_id?: number;
}
interface ExpenseItem {
    id: number;
    user_id: number | null;
    first_name?: string;
    last_name?: string;
    user_name?: string;
    payer_name?: string;
    amount: number;
    share_type: 'shared' | 'per_person';
    club_paid_amount: number | null;
    description: string;
    receipt_file_id?: number;
}

interface FinanceItem {
    id: number;
    type: 'Expense';
    description: string;
    charged: number;
    reimbursed: number;
    receipt_file_id?: number;
}

interface FinanceSummary {
    breakdown: {
        user_id: number;
        name: string;
        spent: number;
        shared_cost_share: number;
        net: number;
        items: FinanceItem[];
    }[];
    expenses?: {
        amount: number;
        charge_total: number;
        actual_cost: number;
        club_paid_amount?: number | null;
        description: string;
        payer_name: string;
        payer_id: number | null;
    }[];
    total_income?: number;
    club_income?: number;
    profit_loss?: number;
    club_outflow?: number;
    released_at?: string;
}

interface ExpenseModalPreset {
    paidByUserId?: string;
    chargedUserIds?: number[];
    description?: string;
}

export default function FinanceTab(props: { eventId: number, costsReleased: boolean, userPerms: string[] }) {
    const { notify } = useNotifications();
    const [expenseModalPreset, setExpenseModalPreset] = createSignal<ExpenseModalPreset | null>(null);
    const [editingExpense, setEditingExpense] = createSignal<ExpenseItem | null>(null);
    const [selectedMember, setSelectedMember] = createSignal<{
        name: string;
        net: number;
        items: FinanceItem[];
    } | null>(null);
    const [showClubBreakdown, setShowClubBreakdown] = createSignal(false);
    const [showMobileMemberDetails, setShowMobileMemberDetails] = createSignal(false);

    // --- Resources ---
    const [attendees, { refetch: refetchAttendees }] = createResource(async () => {
        const res = await apiRequest('GET', `/api/event/${props.eventId}/attendees`);
        return ((res.attendees || []) as Attendee[]).map(a => ({
            ...a,
            id: Number(a.user_id ?? a.id)
        }));
    });

    const [expenses, { refetch: refetchExpenses }] = createResource(async () => {
        const res = await apiRequest('GET', `/api/events/${props.eventId}/expenses`);
        return (res.data || []) as ExpenseItem[];
    });

    const [summary, { refetch: refetchSummary }] = createResource(async () => {
        const res = await apiRequest('GET', `/api/admin/events/${props.eventId}/finance-summary`);
        return (res.data || { breakdown: [] }) as FinanceSummary;
    });

    const refreshAll = () => {
        refetchAttendees();
        refetchExpenses();
        refetchSummary();
    };

    // --- Computed ---
    const attendingList = createMemo(() => (attendees() || []).filter(a => a.is_attending));
    const clubExpenses = createMemo(() => (summary()?.expenses || []).filter(expense => expense.payer_id === null));

    const attendeeNameMap = createMemo(() => {
        const map = new Map<number, string>();
        for (const a of attendees() || []) {
            map.set(a.id, `${a.first_name} ${a.last_name}`);
        }
        return map;
    });

    const resolvePayerName = (exp: ExpenseItem) => {
        if (!exp.user_id) return 'Club (no reimbursement)';
        if (exp.user_name) return exp.user_name;
        if (exp.first_name || exp.last_name) return `${exp.first_name || ''} ${exp.last_name || ''}`.trim();
        return attendeeNameMap().get(exp.user_id) || `Member #${exp.user_id}`;
    };

    // Merge attending members with any non-attending members present in the finance breakdown.
    const memberRows = createMemo(() => {
        const breakdownMap = new Map<number, FinanceSummary['breakdown'][number]>();
        for (const row of summary()?.breakdown || []) {
            breakdownMap.set(Number(row.user_id), row);
        }

        const seen = new Set<number>();
        const rows: {
            user_id: number;
            name: string;
            charged: number;
            reimbursed: number;
            net: number;
            items: FinanceItem[];
        }[] = [];

        for (const a of attendingList()) {
            const uid = Number(a.id);
            if (seen.has(uid)) continue;
            seen.add(uid);
            const b = breakdownMap.get(uid);
            const charged = Number(b?.shared_cost_share || 0);
            const reimbursed = Number(b?.spent || 0);
            const net = b ? Number(b.net || 0) : reimbursed - charged;
            rows.push({
                user_id: uid,
                name: `${a.first_name} ${a.last_name}`,
                charged,
                reimbursed,
                net,
                items: b?.items || []
            });
        }

        for (const b of summary()?.breakdown || []) {
            const uid = Number(b.user_id);
            if (!seen.has(uid)) {
                seen.add(uid);
                const charged = Number(b.shared_cost_share || 0);
                const reimbursed = Number(b.spent || 0);
                rows.push({
                    user_id: uid,
                    name: b.name,
                    charged,
                    reimbursed,
                    net: Number(b.net ?? (reimbursed - charged)),
                    items: b.items || []
                });
            }
        }

        return rows;
    });

    const clubTotals = createMemo(() => {
        const expenses = summary()?.expenses || [];
        const clubIncome = Number(summary()?.club_income ?? summary()?.total_income ?? 0);
        const clubOutflow = Number(summary()?.club_outflow ?? expenses
            .filter(expense => expense.payer_id === null)
            .reduce((sum, expense) => sum + Number(expense.club_paid_amount ?? expense.amount), 0));
        return {
            clubIncome,
            clubOutflow,
            profitLoss: Number(summary()?.profit_loss ?? clubIncome - clubOutflow)
        };
    });

    // --- Actions ---
    const handleDeleteExpense = async (expenseId: number) => {
        const ok = await showConfirmModal('Delete Expense', 'Remove this expense from the event?');
        if (!ok) return;
        try {
            await apiRequest('DELETE', `/api/expenses/${expenseId}`);
            notify('Success', 'Expense deleted.', 'success');
            refreshAll();
        } catch (e: any) { notify('Error', e.message, 'error'); }
    };

    const handleReleaseCosts = async () => {
        const ok = await showConfirmModal(
            'Release Funds',
            'Finalize the budget and update all member balances? <strong>This cannot be undone.</strong>'
        );
        if (!ok) return;
        try {
            await apiRequest('POST', `/api/admin/events/${props.eventId}/release-costs`);
            notify('Success', 'Funds released successfully.', 'success');
            window.location.reload();
        } catch (e: any) { notify('Error', e.message, 'error'); }
    };

    const openGlobalAddExpense = () => {
        setExpenseModalPreset({
            paidByUserId: '',
            chargedUserIds: attendingList().map(a => a.id)
        });
    };

    const exportFinancePdf = () => {
        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            notify('Error', 'Allow pop-ups to export this report as a PDF.', 'error');
            return;
        }

        const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[character] || character);
        const money = (value: number) => `£${Number(value).toFixed(2)}`;
        const memberRowsHtml = memberRows().map(row => `
            <tr>
                <td>${escapeHtml(row.name)}</td>
                <td>${money(row.charged)}</td>
                <td>${money(row.reimbursed)}</td>
                <td>${money(row.net)}</td>
            </tr>`).join('');
        const expenseRowsHtml = (expenses() || []).map(expense => `
            <tr>
                <td>${escapeHtml(expense.description)}</td>
                <td>${escapeHtml(expense.payer_name || resolvePayerName(expense))}</td>
                <td>${money(expense.amount)}</td>
            </tr>`).join('');

        printWindow.document.write(`<!doctype html>
            <html><head><title>Event finance report</title>
            <style>
                body { font: 14px Arial, sans-serif; color: #222; margin: 32px; }
                h1, h2 { margin: 0 0 12px; }
                h2 { margin-top: 28px; }
                p { color: #555; }
                table { border-collapse: collapse; width: 100%; }
                th, td { border: 1px solid #bbb; padding: 8px; text-align: left; }
                th { background: #eee; }
                @media print { body { margin: 12mm; } }
            </style></head><body>
            <h1>Event finance report</h1>
            <p>Generated ${escapeHtml(new Date().toLocaleString())}</p>
            <p>Club income: ${money(clubTotals().clubIncome)} · Club paid: ${money(clubTotals().clubOutflow)} · Club profit/loss: ${money(clubTotals().profitLoss)}</p>
            <h2>Member balances</h2>
            <table><thead><tr><th>Member</th><th>Charged</th><th>Reimbursed</th><th>Net</th></tr></thead>
            <tbody>${memberRowsHtml || '<tr><td colspan="4">No member balances.</td></tr>'}</tbody></table>
            <h2>Expenses</h2>
            <table><thead><tr><th>Description</th><th>Paid by</th><th>Amount</th></tr></thead>
            <tbody>${expenseRowsHtml || '<tr><td colspan="3">No expenses.</td></tr>'}</tbody></table>
            </body></html>`);
        printWindow.document.close();
        printWindow.focus();
        printWindow.print();
        printWindow.close();
    };

    return (
        <div class="finance-management-layout flex-column gap-6">
            {/* Status Header */}
            <div class="finance-status-header">
                <Panel>
                    <div class="flex-between align-center p-4">
                        <div class="flex align-center gap-6">
                            <div class="flex-column">
                                <span class="text-muted small-text uppercase font-bold tracking-wider mb-1">Financial State</span>
                                <div class="flex align-center gap-2">
                                    <div class={`status-indicator ${props.costsReleased ? 'success' : 'warning'}`}></div>
                                    <span class="font-bold">{props.costsReleased ? 'Settlement Finalized' : 'Draft / Open for Edits'}</span>
                                </div>
                            </div>
                            <Show when={props.costsReleased && summary()?.released_at}>
                                <div class="divider-vertical"></div>
                                <div class="flex-column">
                                    <span class="text-muted small-text uppercase font-bold tracking-wider mb-1">Finalized On</span>
                                    <span class="font-bold">{new Date(summary()?.released_at || '').toLocaleDateString()}</span>
                                </div>
                            </Show>
                        </div>
                        <div class="flex align-center gap-2">
                            <button class="small-btn secondary outline" onClick={exportFinancePdf}>
                                <FaSolidCloudArrowDown /> Export PDF
                            </button>
                            <Show when={!props.costsReleased}>
                                <button class="small-btn primary" onClick={handleReleaseCosts}>Release Funds</button>
                            </Show>
                        </div>
                    </div>
                </Panel>
            </div>

            {/* Club-level profit and loss */}
            <div class="finance-summary-grid">
                <div class="liquid-container summary-card">
                    <span class="card-icon"><FaSolidPoundSign /></span>
                    <div class="card-info">
                        <span class="label">Club income</span>
                        <span class="value">£{clubTotals().clubIncome.toFixed(2)}</span>
                    </div>
                </div>
                <div class="liquid-container summary-card">
                    <span class="card-icon"><FaSolidWallet /></span>
                    <div class="card-info">
                        <span class="label">Paid by club</span>
                        <span class="value">£{clubTotals().clubOutflow.toFixed(2)}</span>
                    </div>
                </div>
                <div class="liquid-container summary-card">
                    <span class="card-icon"><FaSolidUsers /></span>
                    <div class="card-info">
                        <span class="label">Club Profit / Loss</span>
                        <span class="value" classList={{ 'text-success': clubTotals().profitLoss >= 0, 'text-error': clubTotals().profitLoss < 0 }}>
                            {clubTotals().profitLoss < 0 ? '-' : '+'}£{Math.abs(clubTotals().profitLoss).toFixed(2)}
                        </span>
                        <button class="small-btn secondary outline mini-btn mt-2" onClick={() => setShowClubBreakdown(true)}>
                            <FaSolidEye /> View breakdown
                        </button>
                    </div>
                </div>
            </div>

            {/* Per-Person Ledger Table */}
            <Panel
                title="Member Breakdown"
                icon={FaSolidPoundSign}
                action={
                    <button class="small-btn secondary outline mini-btn mobile-member-detail-toggle" onClick={() => setShowMobileMemberDetails(value => !value)}>
                        {showMobileMemberDetails() ? 'Hide details' : 'Show detailed view'}
                    </button>
                }
            >
                <div class="glass-table-container member-breakdown-desktop">
                    <div class="table-responsive">
                        <table class="glass-table matrix-table">
                            <thead>
                                <tr>
                                    <th>Member</th>
                                    <th class="text-right">Amount charged</th>
                                    <th class="text-right">Reimbursement</th>
                                    <th class="text-right">Balance change</th>
                                    <th>Details</th>
                                </tr>
                            </thead>
                            <tbody>
                                <For each={memberRows()}>
                                    {row => (
                                        <tr>
                                            <td class="primary-text">{row.name}</td>
                                            <td class="amount text-right">-£{row.charged.toFixed(2)}</td>
                                            <td class="amount text-right">+£{row.reimbursed.toFixed(2)}</td>
                                            <td class="amount text-right" classList={{ 'text-success': row.net >= 0, 'text-error': row.net < 0 }}>
                                                {row.net < 0 ? `-£${Math.abs(row.net).toFixed(2)}` : `+£${row.net.toFixed(2)}`}
                                            </td>
                                            <td>
                                                <button class="small-btn secondary outline mini-btn" onClick={() => setSelectedMember(row)}>
                                                    View breakdown
                                                </button>
                                            </td>
                                        </tr>
                                    )}
                                </For>
                                <Show when={memberRows().length === 0}>
                                    <tr>
                                        <td colspan="5" class="empty-cell">No participants found.</td>
                                    </tr>
                                </Show>
                            </tbody>
                        </table>
                    </div>
                </div>
                <div class="member-breakdown-mobile">
                    <For each={memberRows()}>
                        {row => (
                            <article class="member-breakdown-card">
                                <div class="member-breakdown-card-heading">
                                    <strong>{row.name}</strong>
                                    <span class="amount" classList={{ 'text-success': row.net >= 0, 'text-error': row.net < 0 }}>
                                        {row.net < 0 ? `-£${Math.abs(row.net).toFixed(2)}` : `+£${row.net.toFixed(2)}`}
                                    </span>
                                </div>
                                <Show when={showMobileMemberDetails()}>
                                    <dl>
                                        <div><dt>Amount charged</dt><dd>£{row.charged.toFixed(2)}</dd></div>
                                        <div><dt>Reimbursement</dt><dd>£{row.reimbursed.toFixed(2)}</dd></div>
                                    </dl>
                                </Show>
                                <button class="small-btn secondary outline" onClick={() => setSelectedMember(row)}>
                                    View breakdown
                                </button>
                            </article>
                        )}
                    </For>
                    <Show when={memberRows().length === 0}>
                        <div class="expense-empty-state">No participants found.</div>
                    </Show>
                </div>
            </Panel>

            {/* Recorded Expenses List */}
            <Panel
                title="Expenses"
                icon={FaSolidWallet}
                action={
                    <Show when={!props.costsReleased}>
                        <button class="small-btn primary" onClick={openGlobalAddExpense}>
                            <FaSolidPlus /> Add Expense
                        </button>
                    </Show>
                }
            >
                <div class="flex-column gap-3">
                    <For each={expenses()}>
                        {exp => (
                            <div class="liquid-container p-3 flex-between align-center secondary-bg">
                                <div>
                                    <div class="flex align-center gap-2">
                                        <span class="font-bold">{exp.description}</span>
                                        <span class="badge success">
                                            £{Number(exp.amount).toFixed(2)}{exp.share_type === 'per_person' ? ' per person' : ' shared'}
                                        </span>
                                    </div>
                                    <div class="small-text text-muted mt-1">
                                        Paid by {exp.payer_name || resolvePayerName(exp)}
                                        <Show when={exp.user_id === null}>
                                            {' · '}Club outlay £{Number(exp.club_paid_amount ?? exp.amount).toFixed(2)}
                                        </Show>
                                        <Show when={exp.receipt_file_id}>
                                            {' · '}
                                            <a href={`/api/files/${exp.receipt_file_id}/download?view=true`} target="_blank">View Receipt</a>
                                        </Show>
                                    </div>
                                </div>
                                <Show when={!props.costsReleased}>
                                    <div class="expense-actions">
                                        <button class="expense-action-btn secondary outline" onClick={() => setEditingExpense(exp)}>
                                            <FaSolidPenToSquare /> Edit
                                        </button>
                                        <button class="expense-action-btn delete" onClick={() => handleDeleteExpense(exp.id)}>
                                            <FaSolidTrash /> Delete
                                        </button>
                                    </div>
                                </Show>
                            </div>
                        )}
                    </For>
                    <Show when={(expenses()?.length || 0) === 0}>
                        <div class="expense-empty-state">No expenses added yet.</div>
                    </Show>
                </div>
            </Panel>

            {/* Add Expense Popup */}
            <Modal
                isOpen={!!expenseModalPreset() || !!editingExpense()}
                onClose={() => { setExpenseModalPreset(null); setEditingExpense(null); }}
                title={editingExpense() ? 'Edit Expense' : 'Add Expense'}
            >
                <Show when={expenseModalPreset() || editingExpense()}>
                    {preset => (
                        <AddExpenseForm
                            eventId={props.eventId}
                            attendees={attendingList()}
                            preset={expenseModalPreset() || { paidByUserId: '', chargedUserIds: attendingList().map(a => a.id) }}
                            expense={editingExpense()}
                            onSaved={() => { setExpenseModalPreset(null); setEditingExpense(null); refreshAll(); }}
                        />
                    )}
                </Show>
            </Modal>

            <Modal isOpen={!!selectedMember()} onClose={() => setSelectedMember(null)} title={`${selectedMember()?.name || ''} · Finance breakdown`}>
                <Show when={selectedMember()}>
                    {member => (
                        <div class="finance-breakdown-content flex-column gap-3">
                            <p class="small-text text-muted">
                                Amount charged: £{member().items.reduce((sum, item) => sum + item.charged, 0).toFixed(2)}
                                {' · '}Reimbursement: £{member().items.reduce((sum, item) => sum + item.reimbursed, 0).toFixed(2)}
                                {' · '}Balance change: £{member().net.toFixed(2)}
                            </p>
                            <div class="table-responsive">
                                <table class="glass-table">
                                    <thead>
                                        <tr><th>Item</th><th>Type</th><th class="text-right">Charged</th><th class="text-right">Reimbursed</th></tr>
                                    </thead>
                                    <tbody>
                                        <For each={member().items}>
                                            {item => (
                                                <tr>
                                                    <td>
                                                        {item.description}
                                                        <Show when={item.receipt_file_id}>
                                                            {' · '}<a href={`/api/files/${item.receipt_file_id}/download?view=true`} target="_blank">Receipt</a>
                                                        </Show>
                                                    </td>
                                                    <td>{item.type}</td>
                                                    <td class="text-right">£{item.charged.toFixed(2)}</td>
                                                    <td class="text-right">£{item.reimbursed.toFixed(2)}</td>
                                                </tr>
                                            )}
                                        </For>
                                        <Show when={member().items.length === 0}>
                                            <tr><td colspan="4" class="empty-cell">No itemised charges or reimbursements.</td></tr>
                                        </Show>
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </Show>
            </Modal>

            <Modal isOpen={showClubBreakdown()} onClose={() => setShowClubBreakdown(false)} title="Club finance breakdown">
                <div class="finance-breakdown-content flex-column gap-3">
                    <p class="small-text text-muted">
                        Club profit/loss counts event fees and charges for club-paid expenses, minus the amount the club actually paid.
                        Member-paid reimbursements are not club outflow.
                    </p>
                    <div class="table-responsive">
                        <table class="glass-table">
                            <thead>
                                <tr><th>Item</th><th class="text-right">Club income</th><th class="text-right">Club paid</th><th class="text-right">Net</th></tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td>Upfront event fees</td>
                                    <td class="text-right">£{Number(summary()?.total_income || 0).toFixed(2)}</td>
                                    <td class="text-right">£0.00</td>
                                    <td class="text-right">£{Number(summary()?.total_income || 0).toFixed(2)}</td>
                                </tr>
                                <For each={clubExpenses()}>
                                    {expense => (
                                        <tr>
                                            <td>{expense.description}</td>
                                            <td class="text-right">£{Number(expense.charge_total || 0).toFixed(2)}</td>
                                            <td class="text-right">£{Number(expense.club_paid_amount ?? expense.actual_cost ?? expense.amount).toFixed(2)}</td>
                                            <td class="text-right">
                                                £{(Number(expense.charge_total || 0) - Number(expense.club_paid_amount ?? expense.actual_cost ?? expense.amount)).toFixed(2)}
                                            </td>
                                        </tr>
                                    )}
                                </For>
                                <tr class="font-bold">
                                    <td>Total</td>
                                    <td class="text-right">£{clubTotals().clubIncome.toFixed(2)}</td>
                                    <td class="text-right">£{clubTotals().clubOutflow.toFixed(2)}</td>
                                    <td class="text-right">£{clubTotals().profitLoss.toFixed(2)}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <Show when={clubExpenses().length === 0}>
                        <p class="small-text text-muted">No club-paid expenses have been recorded.</p>
                    </Show>
                </div>
            </Modal>
        </div>
    );
}

function AddExpenseForm(props: {
    eventId: number;
    attendees: Attendee[];
    preset: ExpenseModalPreset;
    expense?: ExpenseItem | null;
    onSaved: () => void;
}) {
    const { notify } = useNotifications();
    const [description, setDescription] = createSignal(props.expense?.description || props.preset.description || '');
    const [entryMode, setEntryMode] = createSignal<'price' | 'miles'>('price');
    const [shareType, setShareType] = createSignal<'shared' | 'per_person'>(props.expense?.share_type || 'shared');
    const [priceValue, setPriceValue] = createSignal(props.expense ? String(props.expense.amount) : '');
    const [milesValue, setMilesValue] = createSignal('');
    const [ratePerMile, setRatePerMile] = createSignal('0.45');
    const [clubPaidValue, setClubPaidValue] = createSignal(
        props.expense?.user_id === null ? String(props.expense.club_paid_amount ?? props.expense.amount) : ''
    );
    const [paidByUserId, setPaidByUserId] = createSignal<string>(
        props.expense ? (props.expense.user_id === null ? '' : String(props.expense.user_id)) : props.preset.paidByUserId ?? ''
    );
    const [payerType, setPayerType] = createSignal<'club' | 'member'>(props.expense && props.expense.user_id !== null ? 'member' : 'club');
    const [chargedIds, setChargedIds] = createSignal<number[]>(
        props.expense ? props.attendees.map(a => a.id) : props.preset.chargedUserIds ?? props.attendees.map(a => a.id)
    );

    const [exclusions] = createResource(
        () => props.expense?.id,
        async (expenseId) => {
            if (!expenseId) return [] as number[];
            const result = await apiRequest('GET', `/api/admin/expenses/${expenseId}/exclusions`);
            return (result.data || []) as number[];
        }
    );

    createEffect(() => {
        const excludedIds = exclusions();
        if (props.expense && excludedIds) {
            setChargedIds(props.attendees.filter(attendee => !excludedIds.includes(attendee.id)).map(attendee => attendee.id));
        }
    });

    const toggleCharged = (id: number) => {
        setChargedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    };

    const computedAmount = createMemo(() => {
        if (entryMode() === 'price') {
            return parseFloat(priceValue()) || 0;
        }
        const miles = parseFloat(milesValue()) || 0;
        const rate = parseFloat(ratePerMile()) || 0;
        return Number((miles * rate).toFixed(2));
    });

    const perPersonCharge = createMemo(() => {
        const count = chargedIds().length;
        if (count === 0) return 0;
        return shareType() === 'per_person' ? computedAmount() : computedAmount() / count;
    });

    const totalMemberCharge = createMemo(() => {
        return shareType() === 'per_person'
            ? computedAmount() * chargedIds().length
            : computedAmount();
    });

    const handleSubmit = async (e: Event) => {
        e.preventDefault();
        const desc = description().trim();
        if (!desc) {
            notify('Error', 'Description is required.', 'error');
            return;
        }
        const amount = computedAmount();
        if (amount <= 0) {
            notify('Error', 'Enter a valid price or number of miles.', 'error');
            return;
        }
        const isClubPayer = payerType() === 'club';
        if (!isClubPayer && !paidByUserId()) {
            notify('Error', 'Choose the member who paid this expense.', 'error');
            return;
        }
        const clubPaidAmount = isClubPayer ? Number(clubPaidValue()) : null;
        if (isClubPayer && (!Number.isFinite(clubPaidAmount) || clubPaidAmount! < 0)) {
            notify('Error', 'Enter the amount actually paid by the club.', 'error');
            return;
        }
        const chargedSet = new Set(chargedIds());
        const excludedUserIds = props.attendees
            .filter(a => !chargedSet.has(a.id))
            .map(a => a.id);

        const finalDescription = entryMode() === 'miles'
            ? `${desc} (${parseFloat(milesValue())} mi @ £${(parseFloat(ratePerMile()) || 0).toFixed(2)}/mi)`
            : desc;

        try {
            const payload = {
                description: finalDescription,
                amount,
                shareType: entryMode() === 'miles' ? 'shared' : shareType(),
                clubPaidAmount,
                userId: isClubPayer ? null : Number(paidByUserId()),
                excludedUserIds,
                receiptFileId: props.expense?.receipt_file_id ?? null
            };
            if (props.expense) {
                await apiRequest('PUT', `/api/admin/expenses/${props.expense.id}`, payload);
            } else {
                await apiRequest('POST', `/api/admin/events/${props.eventId}/expenses`, payload);
            }
            notify('Success', `Expense ${props.expense ? 'updated' : 'added'}.`, 'success');
            props.onSaved();
        } catch (err: any) {
            notify('Error', err.message, 'error');
        }
    };

    return (
        <form class="expense-form" onSubmit={handleSubmit}>
            <section class="expense-form-section">
                <label>Description
                    <input
                        type="text"
                        placeholder="e.g. Pool hire, fuel, equipment"
                        value={description()}
                        onInput={e => setDescription(e.currentTarget.value)}
                        required
                    />
                </label>

                <div class="grid-2-col expense-form-grid">
                    <label>Amount entry
                        <select
                            value={entryMode()}
                            onChange={e => {
                                const nextMode = e.currentTarget.value as 'price' | 'miles';
                                setEntryMode(nextMode);
                                if (nextMode === 'miles') setShareType('shared');
                            }}
                        >
                            <option value="price">Price</option>
                            <option value="miles">Mileage</option>
                        </select>
                    </label>

                    <Show when={entryMode() === 'price'}>
                        <label>How to charge
                            <select value={shareType()} onChange={e => setShareType(e.currentTarget.value as 'shared' | 'per_person')}>
                                <option value="shared">Split a total across selected attendees</option>
                                <option value="per_person">Charge this amount per attendee</option>
                            </select>
                        </label>
                    </Show>

                    <Show when={entryMode() === 'price'} fallback={
                        <label>Miles driven
                            <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                value={milesValue()}
                                onInput={e => setMilesValue(e.currentTarget.value)}
                                required
                            />
                        </label>
                    }>
                        <label>{shareType() === 'per_person' ? 'Price per person (£)' : 'Total to share (£)'}
                            <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={priceValue()}
                                onInput={e => setPriceValue(e.currentTarget.value)}
                                required
                            />
                        </label>
                    </Show>
                </div>

                <Show when={entryMode() === 'miles'}>
                    <div class="grid-2-col">
                        <label>Rate per mile (£)
                            <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={ratePerMile()}
                                onInput={e => setRatePerMile(e.currentTarget.value)}
                                required
                            />
                        </label>
                        <div class="expense-calculation">
                            Mileage total: £{computedAmount().toFixed(2)}
                        </div>
                    </div>
                </Show>
            </section>

            <section class="expense-form-section">
                <label>Who paid?
                    <select
                        value={payerType()}
                        onChange={e => {
                            const nextType = e.currentTarget.value as 'club' | 'member';
                            setPayerType(nextType);
                            if (nextType === 'club') setPaidByUserId('');
                        }}
                    >
                        <option value="club">The club</option>
                        <option value="member">A member (reimbursement)</option>
                    </select>
                </label>
                <Show when={payerType() === 'member'}>
                    <div>
                        <span class="expense-field-label">Select the member who paid</span>
                        <FuzzyPicker
                            items={props.attendees}
                            selectedId={paidByUserId()}
                            onSelect={attendee => setPaidByUserId(String(attendee.id))}
                            getLabel={attendee => `${attendee.first_name} ${attendee.last_name}`}
                            placeholder="Search for a member"
                            emptyText="No matching attendees."
                            class="expense-member-picker"
                        />
                    </div>
                </Show>

                <Show when={payerType() === 'club'}>
                    <label>Amount actually paid by the club (£)
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={clubPaidValue()}
                            onInput={e => setClubPaidValue(e.currentTarget.value)}
                            required
                        />
                    </label>
                </Show>
            </section>

            <section class="expense-form-section">
                <div class="flex-between align-center">
                    <div>
                        <strong>Who shares this charge?</strong>
                        <div class="small-text text-muted">{chargedIds().length} of {props.attendees.length} attendees selected</div>
                    </div>
                </div>
                <label class="expense-checkbox-row">
                    <input
                        type="checkbox"
                        checked={chargedIds().length === props.attendees.length && props.attendees.length > 0}
                        onChange={e => setChargedIds(e.currentTarget.checked ? props.attendees.map(attendee => attendee.id) : [])}
                    />
                    Charge all attendees
                </label>
                <Show when={chargedIds().length !== props.attendees.length}>
                    <p class="small-text text-muted">Search for attendees to include. Everyone else is excluded.</p>
                    <FuzzyPicker
                        items={props.attendees}
                        selectedIds={chargedIds()}
                        onSelect={attendee => toggleCharged(attendee.id)}
                        getLabel={attendee => `${attendee.first_name} ${attendee.last_name}`}
                        placeholder="Search attendees"
                        emptyText="No matching attendees."
                        class="expense-member-picker"
                    />
                </Show>
            </section>

            <div class="expense-calculation">
                <div>Member charges: <strong>£{totalMemberCharge().toFixed(2)}</strong></div>
                <div>{chargedIds().length > 0 ? `£${perPersonCharge().toFixed(2)} per selected person` : 'No members selected'}</div>
                <Show when={!paidByUserId()}>
                    <div>Club outlay: <strong>£{(Number(clubPaidValue()) || 0).toFixed(2)}</strong></div>
                    <div>Projected club profit/loss: <strong>£{(totalMemberCharge() - (Number(clubPaidValue()) || 0)).toFixed(2)}</strong></div>
                </Show>
                <Show when={paidByUserId()}>
                    <div>The member payer will be reimbursed for this expense when funds are released.</div>
                </Show>
            </div>

            <button type="submit" class="primary full-width">{props.expense ? 'Save Expense' : 'Add Expense'}</button>
        </form>
    );
}