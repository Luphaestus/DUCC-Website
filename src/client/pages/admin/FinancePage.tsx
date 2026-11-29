import { createResource, createSignal, For, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import FuzzyPicker from "@/widgets/FuzzyPicker";
import PageTitle from "@/components/PageTitle";

interface FinanceMember {
    id: number;
    first_name: string;
    last_name: string;
}

interface FinanceRecord {
    id: number;
    title: string;
    description: string | null;
    amount: number;
    share_type: 'shared' | 'per_person';
    created_at: string;
    member_count: number;
    members: string;
    created_by_first_name: string | null;
    created_by_last_name: string | null;
}

export default function FinancePage() {
    const { notify } = useNotifications();
    const [users] = createResource(async () => {
        const response = await apiRequest('GET', '/api/admin/users?limit=1000&academicYearMember=false');
        return (response.users || []) as FinanceMember[];
    });
    const [records, { refetch }] = createResource(async () => {
        const response = await apiRequest('GET', '/api/admin/finance/shared');
        return (response.data || []) as FinanceRecord[];
    });
    const [title, setTitle] = createSignal('');
    const [description, setDescription] = createSignal('');
    const [amount, setAmount] = createSignal('');
    const [shareType, setShareType] = createSignal<'shared' | 'per_person'>('shared');
    const [selectedIds, setSelectedIds] = createSignal<number[]>([]);
    const [saving, setSaving] = createSignal(false);

    const toggleMember = (member: FinanceMember) => {
        setSelectedIds(current => current.includes(member.id)
            ? current.filter(id => id !== member.id)
            : [...current, member.id]);
    };

    const submit = async (event: Event) => {
        event.preventDefault();
        if (saving()) return;
        setSaving(true);
        try {
            await apiRequest('POST', '/api/admin/finance/shared', {
                title: title().trim(),
                description: description().trim(),
                amount: Number(amount()),
                shareType: shareType(),
                userIds: selectedIds()
            });
            notify('Success', 'Shared finance item added to member balances.', 'success');
            setTitle('');
            setDescription('');
            setAmount('');
            setSelectedIds([]);
            await refetch();
        } catch (error: any) {
            notify('Error', error.message, 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div class="admin-page-container">
            <PageTitle text="Shared Finance" />
            <p class="shared-finance-subtitle">Apply a shared cost directly to selected member balances without creating an event.</p>
            <div class="finance-page-grid">
                <section class="liquid-container shared-finance-form">
                    <h2>Add shared cost</h2>
                    <form class="modern-form" onSubmit={submit}>
                        <label>What is this cost for?
                            <input value={title()} onInput={event => setTitle(event.currentTarget.value)} maxLength={255} required />
                        </label>
                        <label>Details (optional)
                            <textarea value={description()} onInput={event => setDescription(event.currentTarget.value)} rows={2} />
                        </label>
                        <div class="grid-2-col">
                            <label>Charge type
                                <select value={shareType()} onChange={event => setShareType(event.currentTarget.value as 'shared' | 'per_person')}>
                                    <option value="shared">Split total across members</option>
                                    <option value="per_person">Charge each member this amount</option>
                                </select>
                            </label>
                            <label>{shareType() === 'shared' ? 'Total cost (£)' : 'Cost per member (£)'}
                                <input type="number" min="0.01" step="0.01" value={amount()} onInput={event => setAmount(event.currentTarget.value)} required />
                            </label>
                        </div>
                        <div>
                            <label>Select members</label>
                            <p class="small-text text-muted">Only selected members will be charged.</p>
                            <Show when={users()} fallback={<p aria-busy="true">Loading members…</p>}>
                                <FuzzyPicker
                                    items={users()!}
                                    selectedIds={selectedIds()}
                                    onSelect={toggleMember}
                                    getLabel={member => `${member.first_name} ${member.last_name}`}
                                    placeholder="Search members"
                                    emptyText="No matching members."
                                    class="expense-member-picker"
                                />
                            </Show>
                            <p class="small-text">{selectedIds().length} member{selectedIds().length === 1 ? '' : 's'} selected</p>
                        </div>
                        <button type="submit" class="primary" disabled={saving() || selectedIds().length === 0}>
                            {saving() ? 'Applying…' : 'Apply cost'}
                        </button>
                    </form>
                </section>

                <section class="liquid-container shared-finance-history">
                    <h2>Recent shared costs</h2>
                    <Show when={records()} fallback={<p aria-busy="true">Loading finance history…</p>}>
                        <Show when={records()!.length > 0} fallback={<p class="shared-finance-empty">No shared costs have been added.</p>}>
                            <div class="table-responsive">
                                <table class="modern-table">
                                    <thead>
                                        <tr><th>Cost</th><th>Split</th><th>Members</th><th>Date</th></tr>
                                    </thead>
                                    <tbody>
                                        <For each={records()}>
                                            {record => (
                                                <tr>
                                                    <td data-label="Cost">
                                                        <strong>{record.title}</strong>
                                                        <Show when={record.description}><small>{record.description}</small></Show>
                                                    </td>
                                                    <td data-label="Split">
                                                        <strong>£{Number(record.amount).toFixed(2)}</strong>
                                                        <small>{record.share_type === 'shared' ? 'total shared' : 'per member'}</small>
                                                    </td>
                                                    <td data-label="Members">
                                                        {record.member_count}
                                                        <Show when={record.members}><small>{record.members}</small></Show>
                                                    </td>
                                                    <td data-label="Date">{new Date(record.created_at).toLocaleDateString()}</td>
                                                </tr>
                                            )}
                                        </For>
                                    </tbody>
                                </table>
                            </div>
                        </Show>
                    </Show>
                </section>
            </div>
        </div>
    );
}
