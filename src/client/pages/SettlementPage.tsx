// todo clean up
import { createSignal, createResource, For, Show, onMount, onCleanup } from "solid-js";
import { Portal } from "solid-js/web";
import { useParams, useNavigate } from "@solidjs/router";
import { apiRequest } from "@/utils/api";
import { FaSolidPoundSign, FaSolidXmark } from 'solid-icons/fa';
import { incrementModals, decrementModals } from "@/utils/modal-state";

export default function SettlementPage() {
    const params = useParams();
    const navigate = useNavigate();
    const eventId = () => params.id;

    onMount(() => {
        incrementModals();
        onCleanup(() => {
            decrementModals();
        });
    });

    const [data] = createResource(eventId, async (id) => {
        const [eventRes, settlementRes] = await Promise.all([
            apiRequest('GET', `/api/event/${id}`),
            apiRequest('GET', `/api/events/${id}/settlement`)
        ]);
        return { event: eventRes.event, summary: settlementRes.data };
    });

    const handleBackdropClick = (e: MouseEvent) => {
        if (e.target === e.currentTarget) {
            navigate(-1);
        }
    };

    return (
        <Portal>
            <div id="settlement-view" class="view c-modal-overlay visible" onClick={handleBackdropClick}>
                <div class="c-modal-content modal-lg">
                    <button class="c-modal-close-btn" onClick={() => navigate(-1)}><FaSolidXmark /></button>
                    <div class="c-modal-body">
                        <Show when={data()} fallback={<p>Loading settlement...</p>}>
                            {(res) => (
                                <>
                                    <h1><FaSolidPoundSign /> Financial breakdown: {res().event.title}</h1>

                                    <div class="liquid-container p-4">
                                        <h3>Summary</h3>
                                        <p>Total event expenses: £{Number(res().summary?.total_expenses || 0).toFixed(2)}</p>
                                    </div>

                                    <For each={res().summary?.breakdown || []}>
                                        {(row: any) => (
                                            <div class="liquid-container table-responsive">
                                                <h3>{row.name}</h3>
                                                <table class="glass-table">
                                                    <thead>
                                                        <tr>
                                                            <th>Item</th>
                                                            <th>Type</th>
                                                            <th>Amount charged</th>
                                                            <th>Reimbursement</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        <For each={row.items || []}>
                                                            {(item: any) => (
                                                                <tr>
                                                                    <td>{item.description}</td>
                                                                    <td>{item.type}</td>
                                                                    <td>£{Number(item.charged).toFixed(2)}</td>
                                                                    <td>£{Number(item.reimbursed).toFixed(2)}</td>
                                                                </tr>
                                                            )}
                                                        </For>
                                                        <Show when={(row.items || []).length === 0}>
                                                            <tr><td colspan="4">No itemised charges or reimbursements.</td></tr>
                                                        </Show>
                                                        <tr>
                                                            <th colspan="2">Balance change</th>
                                                            <th colspan="2" class={row.net >= 0 ? 'text-success' : 'text-error'}>
                                                                {row.net < 0 ? '-' : '+'}£{Math.abs(Number(row.net)).toFixed(2)}
                                                            </th>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </div>
                                        )}
                                    </For>
                                </>
                            )}
                        </Show>
                    </div>
                </div>
            </div>
        </Portal>
    );
}
