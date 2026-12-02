// todo clean up
import { createSignal, createResource, Show, createEffect, onMount, onCleanup } from "solid-js";
import { unwrap } from "solid-js/store";
import { useParams, useNavigate, useSearchParams } from "@solidjs/router";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import UploadWidget from "@/components/UploadWidget";
import { ProfilePictureChangedEvent } from "@/utils/events/events";
import { onUpdate } from "@/utils/updates";
import Avatar from "@/components/Avatar";
import {
    FaSolidUser, FaSolidShieldHalved, FaSolidIdCard,
    FaSolidWallet, FaSolidSwimmingPool, FaSolidGauge, FaSolidCloudArrowUp,
    FaSolidChevronLeft
} from 'solid-icons/fa';
import { TabNav } from "@/widgets/TabNav";
import OverviewTab from "./tabs/OverviewTab";
import ProfileTab from "./tabs/ProfileTab";
import AccessTab from "./tabs/AccessTab";
import TransactionsTab from "./tabs/TransactionsTab";
import AdvancedTab from "./tabs/AdvancedTab";

export default function UserDetailPage() {
    const { notify } = useNotifications();
    const params = useParams();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const userId = () => params.id ? parseInt(params.id) : null;

    const [user, { refetch }] = createResource(userId, async (id) => {
        if (id === null || isNaN(id)) return null;
        // Use a cache-buster to ensure we always get the freshest data after an update
        return await apiRequest('GET', `/api/admin/user/${id}?t=${Date.now()}`);
    });

    const [viewerPerms] = createResource(async () => {
        const res = await apiRequest('GET', '/api/user/elements/permissions').catch(() => ({}));
        return (res.permissions || []) as string[];
    });

    const canManageUsers = () => viewerPerms()?.includes('user.manage') || viewerPerms()?.includes('user.read');
    const canEditAdvanced = () => {
        const permissions = viewerPerms() || [];
        return permissions.includes('user.manage')
            || (permissions.includes('user.read') && permissions.includes('user.write'));
    };
    const canManageTransactions = () => viewerPerms()?.includes('transaction.manage') || viewerPerms()?.includes('transaction.read');
    const canWriteTransactions = () => viewerPerms()?.includes('transaction.manage') || viewerPerms()?.includes('transaction.write');
    const isExec = () => (viewerPerms()?.length || 0) > 0;

    const [stats, { refetch: refetchStats }] = createResource(
        () => ({ id: userId(), can: canManageTransactions() }),
        async ({ id, can }) => {
            if (!id || isNaN(id) || !can) return null;
            try {
                return await apiRequest('GET', `/api/admin/stats/user/${id}`);
            } catch { return null; }
        }
    );

    const [globals] = createResource(async () => {
        try {
            const res = await apiRequest('GET', '/api/globals/MinMoney');
            return {
                minMoney: Number(res.res?.MinMoney?.data || -25)
            };
        } catch {
            return { minMoney: -25 };
        }
    });

    let uploadWidgetRef: { click: () => void } | undefined;

    onMount(() => {
        const cleanup = onUpdate((event) => {
            const currentId = userId();
            if ((event.type === 'balance_update' || event.type === 'attendance_update') && currentId && Number(event.data.userId) === currentId) {
                refetch();
                refetchStats();
            }
        });

        const ppCleanup = ProfilePictureChangedEvent.subscribe(() => {
            refetch();
        });

        onCleanup(() => {
            cleanup();
            ppCleanup();
        });
    });

    const currentTab = () => (searchParams.tab as string) || 'overview';

    return (
        <>
            <UploadWidget 
                mode="hidden"
                ref={(el) => uploadWidgetRef = el}
                onImageSelect={async ({ id }) => {
                    const currentId = userId();
                    if (!id || !currentId) return;
                    try {
                        await apiRequest('POST', `/api/admin/user/${currentId}/elements`, { profile_picture_id: id });
                        notify('Success', 'Profile picture overridden.', 'success');
                        ProfilePictureChangedEvent.notify();
                        await refetch();
                    } catch (err: any) {
                        notify('Error', err.message, 'error');
                    }
                }}
            />
            <Show when={user()} fallback=
                {
                    <p aria-busy="true" class="loading-text">Loading user details...</p>
                }>
                {(u: any) => {
                    const userData = () => typeof u === 'function' ? u() : u;
                    return (
                        <div class="dashboard-container">
                            <aside class="dashboard-sidebar">
                                <div class="liquid-container user-identity-card" style={{ "display": "flex", "align-items": "center", "gap": "1rem" }}>
                                    <div class="profile-picture-container clickable" style={{ "width": "64px", "height": "64px", "flex-shrink": "0" }} onClick={() => uploadWidgetRef?.click()}>
                                        <Avatar user={userData()} classes="medium" />
                                        <div class="avatar-overlay"><FaSolidCloudArrowUp /></div>
                                    </div>
                                    <div class="user-info" style={{ "flex": "1", "min-width": "0" }}>
                                        <h2 class="text-lg m-0" style={{ "white-space": "nowrap", "overflow": "hidden", "text-overflow": "ellipsis" }}>{userData().first_name} {userData().last_name}</h2>
                                        <span class="badge neutral">ID: {userData().id}</span>
                                    </div>
                                </div>

                                <TabNav class="vertical-sidebar">
                                    <button class="nav-item" onClick={() => navigate('/admin/users')}>
                                        <FaSolidChevronLeft /> Back to Users
                                    </button>
                                    <div class="sidebar-spacer" style={{"border-top": "1px solid rgba(var(--pico-color-rgb), 0.1)", "margin": "0.5rem 0"}} />
                                    
                                    <button class="nav-item" classList={{ active: currentTab() === 'overview' }} onClick={() => setSearchParams({ tab: 'overview' })}>
                                        <FaSolidGauge /> Overview
                                    </button>
                                    <button class="nav-item" classList={{ active: currentTab() === 'profile' }} onClick={() => setSearchParams({ tab: 'profile' })}>
                                        <FaSolidUser /> Account Details
                                    </button>
                                    <Show when={canEditAdvanced()}>
                                        <button class="nav-item" classList={{ active: currentTab() === 'advanced' }} onClick={() => setSearchParams({ tab: 'advanced' })}>
                                            <FaSolidIdCard /> Advanced
                                        </button>
                                    </Show>
                                    <Show when={canManageUsers()}>
                                        <button class="nav-item" classList={{ active: currentTab() === 'access' }} onClick={() => setSearchParams({ tab: 'access' })}>
                                            <FaSolidShieldHalved /> Access
                                        </button>
                                    </Show>
                                    <Show when={canManageTransactions()}>
                                        <button class="nav-item" classList={{ active: currentTab() === 'transactions' }} onClick={() => setSearchParams({ tab: 'transactions' })}>
                                            <FaSolidWallet /> Finance
                                        </button>
                                    </Show>
                                </TabNav>
                            </aside>

                            <main class="dashboard-content">
                                <div>
                                    <Show when={currentTab() === 'overview'}>
                                        <OverviewTab
                                            user={userData()}
                                            stats={stats()}
                                            minMoney={globals()?.minMoney ?? -25}
                                            permissions={viewerPerms() || []}
                                            refetchUser={refetch}
                                        />
                                    </Show>
                                    <Show when={currentTab() === 'profile'}>
                                        <ProfileTab user={userData()} permissions={viewerPerms() || []} canManageUsers={canManageUsers() || false} isExec={isExec()} refetchUser={refetch} />
                                    </Show>
                                    <Show when={currentTab() === 'advanced' && canEditAdvanced()}>
                                        <AdvancedTab
                                            user={userData()}
                                            canManagePermanentMembership={viewerPerms()?.includes('user.manage') || false}
                                            refetchUser={refetch}
                                        />
                                    </Show>
                                    <Show when={currentTab() === 'access'}>
                                        <AccessTab user={userData()} refetchUser={refetch} />
                                    </Show>
                                    <Show when={currentTab() === 'transactions'}>
                                        <TransactionsTab userId={userData().id} canWrite={canWriteTransactions() || false} />
                                    </Show>
                                </div>
                            </main>
                        </div >
                    );
                }}
            </Show >
        </>
    );
}
