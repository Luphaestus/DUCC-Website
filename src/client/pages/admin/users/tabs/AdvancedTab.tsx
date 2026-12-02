import { createResource, For, Show, createSignal } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import Panel from "@/components/Panel";

interface AdvancedTabProps {
    user: any;
    canManagePermanentMembership: boolean;
    refetchUser: () => void;
}

const booleanFields = [
    "is_member",
    "is_instructor",
    "filled_legal_info",
    "has_medical_conditions",
    "takes_medication",
    "has_dietary_info",
    "agrees_to_fitness_statement",
    "agrees_to_club_rules",
    "agrees_to_pay_debts",
    "agrees_to_data_storage",
    "agrees_to_keep_health_data"
];

export default function AdvancedTab(props: AdvancedTabProps) {
    const { notify } = useNotifications();
    const [saving, setSaving] = createSignal(false);
    const [colleges] = createResource(async () => await apiRequest("GET", "/api/colleges"));

    const dateInputValue = (value: unknown) => String(value ?? "").slice(0, 10);
    const dateTimeInputValue = (value: unknown) =>
        String(value ?? "").replace(" ", "T").slice(0, 16);

    const handleSave = async (event: Event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget as HTMLFormElement);
        const formValue = (name: string) => String(formData.get(name) ?? "");
        const numberValue = (name: string) => Number(formValue(name));
        const dateTimeValue = (name: string) => {
            const value = formValue(name);
            return value ? `${value.replace("T", " ")}:00` : null;
        };

        const data: Record<string, unknown> = {
            email: formValue("email").trim(),
            first_name: formValue("first_name").trim(),
            last_name: formValue("last_name").trim(),
            date_of_birth: formValue("date_of_birth") || null,
            college_id: formValue("college_id") ? numberValue("college_id") : null,
            emergency_contact_name: formValue("emergency_contact_name").trim(),
            emergency_contact_phone: formValue("emergency_contact_phone").trim(),
            home_address: formValue("home_address"),
            phone_number: formValue("phone_number").trim(),
            medical_conditions_details: formValue("medical_conditions_details"),
            medication_details: formValue("medication_details"),
            dietary_info_details: formValue("dietary_info_details"),
            free_sessions: numberValue("free_sessions"),
            first_aid_expiry: formValue("first_aid_expiry") || null,
            difficulty_level: numberValue("difficulty_level"),
            swims: numberValue("swims"),
            booties: numberValue("booties"),
            debt_limit: numberValue("debt_limit"),
            debt_limit_expires_at: dateTimeValue("debt_limit_expires_at")
        };

        for (const field of booleanFields) {
            data[field] = !!formData.get(field);
        }
        if (props.canManagePermanentMembership) {
            data.is_permanent_member = !!formData.get("is_permanent_member");
        }

        setSaving(true);
        try {
            await apiRequest("POST", `/api/admin/user/${props.user.id}/elements`, data);
            await props.refetchUser();
            notify("Success", "Advanced user details saved.", "success");
        } catch (error: any) {
            notify("Error", error?.message || "Could not save advanced user details.", "error");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div class="dashboard-section active">
            <Panel title="Advanced user details" class="no-margin">
                <p class="small-text text-muted">
                    Edit profile, membership, legal, health, activity, and debt settings. Permissions and transactions are managed in their respective tabs.
                </p>
                <form class="modern-form advanced-user-form" onSubmit={handleSave}>
                    <fieldset>
                        <legend>Identity and contact</legend>
                        <div class="grid-2-col">
                            <label>Email <input name="email" type="email" value={props.user.email || ""} required /></label>
                            <label>First name <input name="first_name" value={props.user.first_name || ""} required /></label>
                            <label>Last name <input name="last_name" value={props.user.last_name || ""} required /></label>
                            <label>Date of birth <input name="date_of_birth" type="date" value={dateInputValue(props.user.date_of_birth)} /></label>
                            <label>
                                College
                                <Show when={!colleges.loading} fallback={<span aria-busy="true">Loading colleges…</span>}>
                                    <Show when={!colleges.error} fallback={<span class="error-text">Could not load colleges.</span>}>
                                        <select name="college_id" value={props.user.college_id ?? ""}>
                                            <option value="">No college</option>
                                            <For each={colleges() || []}>
                                                {(college: any) => <option value={college.id}>{college.name}</option>}
                                            </For>
                                        </select>
                                    </Show>
                                </Show>
                            </label>
                            <label>Phone <input name="phone_number" type="tel" value={props.user.phone_number || ""} /></label>
                            <label>Emergency contact name <input name="emergency_contact_name" value={props.user.emergency_contact_name || ""} /></label>
                            <label>Emergency contact phone <input name="emergency_contact_phone" type="tel" value={props.user.emergency_contact_phone || ""} /></label>
                        </div>
                        <label>Home address <textarea name="home_address" rows={3} value={props.user.home_address || ""} /></label>
                    </fieldset>

                    <fieldset>
                        <legend>Membership and account status</legend>
                        <div class="grid-2-col">
                            <label>Free trial events <input name="free_sessions" type="number" min="0" step="1" value={props.user.free_sessions ?? 0} required /></label>
                            <label>Difficulty level <input name="difficulty_level" type="number" min="1" step="1" value={props.user.difficulty_level ?? 1} required /></label>
                        </div>
                        <div class="grid-2-col">
                            <label><input name="is_member" type="checkbox" checked={!!props.user.is_member} /> Is a member</label>
                            <Show when={props.canManagePermanentMembership}>
                                <label><input name="is_permanent_member" type="checkbox" checked={!!props.user.is_permanent_member} /> Lifetime membership</label>
                            </Show>
                            <label><input name="is_instructor" type="checkbox" checked={!!props.user.is_instructor} /> Is an instructor</label>
                            <label><input name="filled_legal_info" type="checkbox" checked={!!props.user.filled_legal_info} /> Legal information complete</label>
                        </div>
                    </fieldset>

                    <fieldset>
                        <legend>Health and legal declarations</legend>
                        <label><input name="has_medical_conditions" type="checkbox" checked={!!props.user.has_medical_conditions} /> Has medical conditions or allergies</label>
                        <label>Medical conditions details <textarea name="medical_conditions_details" rows={2} value={props.user.medical_conditions_details || ""} /></label>
                        <label><input name="takes_medication" type="checkbox" checked={!!props.user.takes_medication} /> Takes medication</label>
                        <label>Medication details <textarea name="medication_details" rows={2} value={props.user.medication_details || ""} /></label>
                        <label><input name="has_dietary_info" type="checkbox" checked={!!props.user.has_dietary_info} /> Has dietary requirements or allergies</label>
                        <label>Dietary information details <textarea name="dietary_info_details" rows={2} value={props.user.dietary_info_details || ""} /></label>
                        <label><input name="agrees_to_fitness_statement" type="checkbox" checked={!!props.user.agrees_to_fitness_statement} /> Fitness statement agreed</label>
                        <label><input name="agrees_to_club_rules" type="checkbox" checked={!!props.user.agrees_to_club_rules} /> Club rules agreed</label>
                        <label><input name="agrees_to_pay_debts" type="checkbox" checked={!!props.user.agrees_to_pay_debts} /> Outstanding debts agreement</label>
                        <label><input name="agrees_to_data_storage" type="checkbox" checked={!!props.user.agrees_to_data_storage} /> Personal data storage agreed</label>
                        <label><input name="agrees_to_keep_health_data" type="checkbox" checked={!!props.user.agrees_to_keep_health_data} /> Health data retention agreed</label>
                    </fieldset>

                    <fieldset>
                        <legend>Activity and debt settings</legend>
                        <div class="grid-2-col">
                            <label>Swims <input name="swims" type="number" min="0" step="1" value={props.user.swims ?? 0} required /></label>
                            <label>Booties <input name="booties" type="number" min="0" step="1" value={props.user.booties ?? 0} required /></label>
                            <label>First aid expiry <input name="first_aid_expiry" type="date" value={dateInputValue(props.user.first_aid_expiry)} /></label>
                            <label>Debt limit <input name="debt_limit" type="number" step="0.01" value={props.user.debt_limit ?? 0} required /></label>
                            <label>Debt limit expiry <input name="debt_limit_expires_at" type="datetime-local" value={dateTimeInputValue(props.user.debt_limit_expires_at)} /></label>
                        </div>
                    </fieldset>

                    <div class="form-actions">
                        <button type="submit" class="primary" disabled={saving()}>
                            {saving() ? "Saving…" : "Save advanced details"}
                        </button>
                    </div>
                </form>
            </Panel>
        </div>
    );
}
