// todo clean up
import { createSignal, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import {
    FaSolidUser, FaSolidPenToSquare,
    FaSolidIdCard, FaSolidXmark,
    FaSolidFileContract, FaSolidHouse, FaSolidTruckMedical, FaSolidBriefcaseMedical,
    FaSolidFloppyDisk
} from 'solid-icons/fa';
import Panel from "@/components/Panel";
import LiquidButton from "@/components/LiquidButton";

export default function ProfileTab(props: { user: any, permissions: string[], canManageUsers: boolean, isExec: boolean, refetchUser: () => void }) {
    const { notify } = useNotifications();

    const [isEditing, setIsEditing] = createSignal(false);
    const [isDirty, setIsDirty] = createSignal(false);

    const isSigned = () => !!props.user.filled_legal_info;

    const handleSaveProfile = async (e: Event) => {
        e.preventDefault();
        const form = e.target as HTMLFormElement;
        const formData = new FormData(form);
        const data: any = Object.fromEntries(formData.entries());
        // Simple conversion for checkboxes
        data.is_member = !!formData.get('is_member');
        data.is_permanent_member = !!formData.get('is_permanent_member');
        data.is_instructor = !!formData.get('is_instructor');

        try {
            await apiRequest('POST', `/api/admin/user/${props.user.id}/elements`, data);
            notify('Success', 'Profile updated', 'success');
            setIsEditing(false);
            setIsDirty(false);
            props.refetchUser();
        } catch (e: any) { notify('Error', e.message, 'error'); }
    };

    return (
        <div class="dashboard-section active" onInput={() => setIsDirty(true)}>
            <article class="value-header no-margin">
                <div class="value-info">
                    <span class="value-title">Legal Status</span>
                    <div class="value-display" classList={{ 'positive': isSigned() }}>
                        {isSigned() ? 'Signed' : 'Missing'}
                    </div>
                </div>
                <div class="value-actions"><FaSolidFileContract /></div>
            </article>

            <div class="dual-grid">
                <Panel title="Health Information" icon={FaSolidBriefcaseMedical} class="no-margin">
                    <div class="detail-info-group" style="gap: 0">
                        <div class="medical-section">
                            <div class="info-item-modern compact">
                                <span class="label">Medical Conditions:</span>
                                <span class="badge" classList={{ warning: props.user.has_medical_conditions, success: !props.user.has_medical_conditions }}>
                                    {props.user.has_medical_conditions ? 'Yes' : 'None Reported'}
                                </span>
                            </div>
                            <Show when={props.user.has_medical_conditions}>
                                <div class="detail-info-box">{props.user.medical_conditions_details}</div>
                            </Show>
                        </div>

                        <div class="medical-section">
                            <div class="info-item-modern compact">
                                <span class="label">Medication:</span>
                                <span class="badge" classList={{ warning: props.user.takes_medication, success: !props.user.takes_medication }}>
                                    {props.user.takes_medication ? 'Yes' : 'None Reported'}
                                </span>
                            </div>
                            <Show when={props.user.takes_medication}>
                                <div class="detail-info-box">{props.user.medication_details}</div>
                            </Show>
                        </div>

                        <div class="medical-section">
                            <div class="info-item-modern compact">
                                <span class="label">Dietary Requirements:</span>
                                <span class="badge" classList={{ warning: props.user.has_dietary_info, success: !props.user.has_dietary_info }}>
                                    {props.user.has_dietary_info ? 'Yes' : 'None Reported'}
                                </span>
                            </div>
                            <Show when={props.user.has_dietary_info}>
                                <div class="detail-info-box">{props.user.dietary_info_details}</div>
                            </Show>
                        </div>
                    </div>
                </Panel>

                <Panel
                    title="Identity & Contact"
                    icon={FaSolidUser}
                    class="no-margin"
                    action={
                        <Show when={props.permissions.includes('user.manage.advanced') || props.permissions.includes('user.manage')}>
                            <LiquidButton
                                class="small-btn secondary"
                                onClick={() => setIsEditing(!isEditing())}
                                borderRadius={12}
                                tintOpacity={0.2}
                            >
                                <Show when={isEditing()} fallback={<FaSolidPenToSquare />}>
                                    <FaSolidXmark />
                                </Show> {isEditing() ? 'Cancel' : 'Edit'}
                            </LiquidButton>
                        </Show>
                    }
                >
                    <Show when={isEditing()} fallback={
                        <div class="detail-info-group">
                            <div class="detail-info-box">
                                <span class="box-label"><FaSolidIdCard /> Identity Details</span>
                                <div class="box-value-grid">
                                    <div class="row">
                                        <span class="label-sub">Email</span>
                                        <span>{props.user.email}</span>
                                    </div>
                                    <div class="row">
                                        <span class="label-sub">Phone</span>
                                        <span>{props.user.phone_number || 'N/A'}</span>
                                    </div>
                                    <div class="row">
                                        <span class="label-sub">Date of Birth</span>
                                        <span>{props.user.date_of_birth || 'N/A'}</span>
                                    </div>
                                    <div class="row">
                                        <span class="label-sub">First Aid Expiry</span>
                                        <span>{props.user.first_aid_expiry || 'N/A'}</span>
                                    </div>
                                </div>
                            </div>

                            <div class="detail-info-box">
                                <span class="box-label"><FaSolidHouse /> Home Address</span>
                                <span class="box-value">{props.user.home_address || 'N/A'}</span>
                            </div>

                            <div class="detail-info-box warning">
                                <span class="box-label"><FaSolidTruckMedical /> Emergency Contact</span>
                                <div class="box-value">
                                    <strong class="contact-name">{props.user.emergency_contact_name || 'N/A'}</strong>
                                    <span class="contact-phone">{props.user.emergency_contact_phone || 'N/A'}</span>
                                </div>
                            </div>
                        </div>
                    }>
                        <form class="modern-form" onSubmit={handleSaveProfile}>
                            <label>Email <input name="email" value={props.user.email} /></label>
                            <label>Phone <input name="phone_number" value={props.user.phone_number || ''} /></label>
                            <Show when={props.canManageUsers}>
                                <div class="grid-2-col">
                                    <label>Free Sessions <input type="number" name="free_sessions" value={props.user.free_sessions} /></label>
                                    <label>Swims (Total) <input type="number" name="swims" value={props.user.swims} /></label>
                                </div>
                                <label><input type="checkbox" name="is_member" checked={props.user.is_member} /> Is Member</label>
                                <label><input type="checkbox" name="is_permanent_member" checked={props.user.is_permanent_member} /> Lifetime Membership</label>
                            </Show>
                            <div class="form-actions">
                                <LiquidButton type="button" class="small-btn secondary outline full-width" onClick={() => { setIsEditing(false); setIsDirty(false); }} borderRadius={12}>Cancel</LiquidButton>
                            </div>
                        </form>
                    </Show>
                </Panel>
            </div>

            <Show when={isDirty()}>
                <div class="floating-action-container">
                    <button
                        type="button"
                        class="floating-save-btn prominent-btn"
                        title="Save Changes"
                        onClick={() => {
                            const profileForm = document.querySelector('form.modern-form') as HTMLFormElement;
                            if (profileForm) profileForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                        }}
                    >
                        <FaSolidFloppyDisk />
                        <span class="btn-label">Save All</span>
                    </button>
                </div>
            </Show>
        </div>
    );
}