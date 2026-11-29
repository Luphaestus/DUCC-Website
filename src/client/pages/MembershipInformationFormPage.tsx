// todo clean up
import { createSignal, onMount, For, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import { requireAuth } from "@/utils/auth";
import { useBeforeLeave } from "@solidjs/router";
import { FaSolidIdCard, FaSolidPhone, FaSolidBriefcaseMedical, FaSolidFileContract } from 'solid-icons/fa';
import { LegalEvent } from "@/utils/events/events";
import { showConfirmModal } from "@/utils/modal";

import PageTitle from "@/components/PageTitle";

export default function LegalPage() {
    const { notify } = useNotifications();
    const [colleges, setColleges] = createSignal<any[]>([]);
    const [userData, setUserData] = createSignal<any>({});
    const [loading, setLoading] = createSignal(true);
    const [hasMedicalConditions, setHasMedicalConditions] = createSignal(false);
    const [takesMedication, setTakesMedication] = createSignal(false);
    const [hasDietaryInfo, setHasDietaryInfo] = createSignal(false);
    const [isDirty, setIsDirty] = createSignal(false);
    const [fieldErrors, setFieldErrors] = createSignal<Record<string, string>>({});

    const FieldError = (props: { name: string }) => (
        <Show when={fieldErrors()[props.name]}>
            {message => <small class="validation-message">{message()}</small>}
        </Show>
    );

    const clearFieldError = (name: string) => {
        if (!fieldErrors()[name]) return;
        const next = { ...fieldErrors() };
        delete next[name];
        setFieldErrors(next);
    };

    useBeforeLeave(async (e) => {
        if (isDirty()) {
            e.preventDefault();
            const confirmed = await showConfirmModal(
                "Unsaved Changes",
                "You have unsaved changes in your membership form. Are you sure you want to leave?"
            );
            if (confirmed) {
                setIsDirty(false);
                if (typeof e.retry === 'function') e.retry();
            }
        }
    });

    onMount(async () => {
        if (!await requireAuth()) return;

        try {
            const [collegesRes, userRes, userNameRes] = await Promise.all([
                apiRequest('GET', '/api/colleges'),
                apiRequest('GET', `/api/user/elements/filled_legal_info,date_of_birth,college_id,emergency_contact_name,emergency_contact_phone,home_address,phone_number,medical_conditions_details,medication_details,dietary_info_details,agrees_to_fitness_statement,agrees_to_club_rules,agrees_to_pay_debts,agrees_to_data_storage,agrees_to_keep_health_data,has_medical_conditions,takes_medication,has_dietary_info`),
                apiRequest('GET', '/api/user/elements/first_name,last_name')
            ]);

            setColleges(collegesRes || []);
            setUserData({
                ...userRes,
                name: `${userNameRes.first_name} ${userNameRes.last_name}`
            });
            setHasMedicalConditions(userRes.has_medical_conditions === 1 || userRes.has_medical_conditions === true);
            setTakesMedication(userRes.takes_medication === 1 || userRes.takes_medication === true);
            setHasDietaryInfo(userRes.has_dietary_info === 1 || userRes.has_dietary_info === true);
        } catch (e) {
            console.error("Legal page load error", e);
            notify('Error', 'Failed to load form data.', 'error');
        } finally {
            setLoading(false);
        }
    });

    const handleSubmit = async (e: Event) => {
        e.preventDefault();
        const form = e.target as HTMLFormElement;
        const formData = new FormData(form);
        const payload: Record<string, any> = {};
        setFieldErrors({});

        formData.forEach((value, key) => {
            if (key === 'college_id') payload[key] = parseInt(value as string, 10);
            else if (value === 'on') payload[key] = true;
            else payload[key] = value;
        });

        payload['has_medical_conditions'] = hasMedicalConditions();
        payload['takes_medication'] = takesMedication();
        payload['has_dietary_info'] = hasDietaryInfo();
        payload['medical_conditions_details'] = hasMedicalConditions() ? (formData.get('medical_conditions_details') || '') : '';
        payload['medication_details'] = takesMedication() ? (formData.get('medication_details') || '') : '';
        payload['dietary_info_details'] = hasDietaryInfo() ? (formData.get('dietary_info_details') || '') : '';

        const checkboxes = ['agrees_to_fitness_statement', 'agrees_to_club_rules', 'agrees_to_pay_debts', 'agrees_to_data_storage', 'agrees_to_keep_health_data'];
        checkboxes.forEach(cb => {
            if (!payload[cb]) payload[cb] = false;
        });

        try {
            await apiRequest('POST', '/api/user/elements', payload);
            setIsDirty(false);
            notify('Saved', 'Information updated successfully.', 'success');
            LegalEvent.notify();
        } catch (error: any) {
            const errors = error.data?.data?.errors || {};
            setFieldErrors(errors);
            if (Object.keys(errors).length > 0) {
                document.querySelector(`[name="${Object.keys(errors)[0]}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                notify('Error', 'Please correct the highlighted fields.', 'error');
            } else {
                notify('Error', error.message || 'Save failed.', 'error');
            }
        }
    };

    return (
        <div id="legal-view" class="view">
            <div class="legal-container" onInput={() => setIsDirty(true)}>
                <PageTitle text="Update Your Information" />
                <Show when={!loading()} fallback={<p>Loading...</p>}>
                    <form onSubmit={handleSubmit}>
                        <p class="legal-form-intro">Keep your contact, emergency, health, and dietary details up to date for club activities.</p>
                        <div class="legal-grid">
                            <div class="liquid-container">
                                <header>
                                    <h3><FaSolidIdCard /> Personal Information</h3>
                                </header>
                                <div class="grid">
                                    <label>Name* <input type="text" name="name" value={userData().name} disabled /></label>
                                    <label classList={{ 'field-invalid': !!fieldErrors().phone_number }}>Phone Number*
                                        <input type="tel" name="phone_number" value={userData().phone_number || ''} required aria-invalid={!!fieldErrors().phone_number} onInput={() => clearFieldError('phone_number')} />
                                        <FieldError name="phone_number" />
                                    </label>
                                </div>
                                <div class="grid">
                                    <label classList={{ 'field-invalid': !!fieldErrors().date_of_birth }}>Date of Birth*
                                        <input type="date" name="date_of_birth" value={userData().date_of_birth || ''} required aria-invalid={!!fieldErrors().date_of_birth} onInput={() => clearFieldError('date_of_birth')} />
                                        <FieldError name="date_of_birth" />
                                    </label>
                                    <label classList={{ 'field-invalid': !!fieldErrors().college_id }}>College*
                                        <select name="college_id" value={userData().college_id || ''} required aria-invalid={!!fieldErrors().college_id} onChange={() => clearFieldError('college_id')}>
                                            <option value="" disabled>Select your college</option>
                                            <For each={colleges()}>
                                                {(c) => <option value={c.id}>{c.name}</option>}
                                            </For>
                                        </select>
                                        <FieldError name="college_id" />
                                    </label>
                                </div>
                                <label classList={{ 'field-invalid': !!fieldErrors().home_address }}>Home Address*
                                    <textarea name="home_address" rows="3" value={userData().home_address || ''} required aria-invalid={!!fieldErrors().home_address} onInput={() => clearFieldError('home_address')}></textarea>
                                    <FieldError name="home_address" />
                                </label>
                            </div>

                            <div class="liquid-container">
                                <header>
                                    <h3><FaSolidPhone /> Emergency Contact</h3>
                                </header>
                                <label classList={{ 'field-invalid': !!fieldErrors().emergency_contact_name }}>Name*
                                    <input type="text" name="emergency_contact_name" value={userData().emergency_contact_name || ''} required aria-invalid={!!fieldErrors().emergency_contact_name} onInput={() => clearFieldError('emergency_contact_name')} />
                                    <FieldError name="emergency_contact_name" />
                                </label>
                                <label classList={{ 'field-invalid': !!fieldErrors().emergency_contact_phone }}>Phone Number*
                                    <input type="tel" name="emergency_contact_phone" value={userData().emergency_contact_phone || ''} required aria-invalid={!!fieldErrors().emergency_contact_phone} onInput={() => clearFieldError('emergency_contact_phone')} />
                                    <FieldError name="emergency_contact_phone" />
                                </label>
                            </div>

                            <div class="liquid-container">
                                <header>
                                    <h3><FaSolidBriefcaseMedical /> Medical Information</h3>
                                </header>
                                <fieldset>
                                    <legend>Medical Conditions & Allergies*</legend>
                                    <div class="grid">
                                        <label><input type="radio" name="has_medical_conditions_radio" required checked={hasMedicalConditions() === true} onChange={() => { setHasMedicalConditions(true); setIsDirty(true); }} /> Yes</label>
                                        <label><input type="radio" name="has_medical_conditions_radio" required checked={hasMedicalConditions() === false} onChange={() => { setHasMedicalConditions(false); setIsDirty(true); }} /> No</label>
                                    </div>
                                    <Show when={hasMedicalConditions()}>
                                        <label classList={{ 'field-invalid': !!fieldErrors().medical_conditions_details }}>Please describe your medical conditions or allergies*
                                            <textarea name="medical_conditions_details" placeholder="Please specify..." value={userData().medical_conditions_details || ''} required aria-invalid={!!fieldErrors().medical_conditions_details} onInput={() => clearFieldError('medical_conditions_details')}></textarea>
                                            <FieldError name="medical_conditions_details" />
                                        </label>
                                    </Show>
                                </fieldset>

                                <fieldset>
                                    <legend>Medication*</legend>
                                    <div class="grid">
                                        <label><input type="radio" name="takes_medication_radio" required checked={takesMedication() === true} onChange={() => { setTakesMedication(true); setIsDirty(true); }} /> Yes</label>
                                        <label><input type="radio" name="takes_medication_radio" required checked={takesMedication() === false} onChange={() => { setTakesMedication(false); setIsDirty(true); }} /> No</label>
                                    </div>
                                    <Show when={takesMedication()}>
                                        <label classList={{ 'field-invalid': !!fieldErrors().medication_details }}>Please specify medication*
                                            <textarea name="medication_details" placeholder="Please specify..." value={userData().medication_details || ''} required aria-invalid={!!fieldErrors().medication_details} onInput={() => clearFieldError('medication_details')}></textarea>
                                            <FieldError name="medication_details" />
                                        </label>
                                    </Show>
                                </fieldset>

                                <fieldset>
                                    <legend>Dietary Information & Allergies*</legend>
                                    <div class="grid">
                                        <label><input type="radio" name="has_dietary_info_radio" required checked={hasDietaryInfo() === true} onChange={() => { setHasDietaryInfo(true); setIsDirty(true); }} /> Yes</label>
                                        <label><input type="radio" name="has_dietary_info_radio" required checked={hasDietaryInfo() === false} onChange={() => { setHasDietaryInfo(false); setIsDirty(true); }} /> No</label>
                                    </div>
                                    <Show when={hasDietaryInfo()}>
                                        <label classList={{ 'field-invalid': !!fieldErrors().dietary_info_details }}>Please list dietary requirements or allergies*
                                            <textarea name="dietary_info_details" placeholder="Please specify..." value={userData().dietary_info_details || ''} required aria-invalid={!!fieldErrors().dietary_info_details} onInput={() => clearFieldError('dietary_info_details')}></textarea>
                                            <FieldError name="dietary_info_details" />
                                        </label>
                                    </Show>
                                </fieldset>

                                <fieldset>
                                    <label classList={{ 'field-invalid': !!fieldErrors().agrees_to_fitness_statement }}><input type="checkbox" name="agrees_to_fitness_statement" checked={userData().agrees_to_fitness_statement} required onChange={() => { setIsDirty(true); clearFieldError('agrees_to_fitness_statement'); }} /> I am not suffering from any medical condition or injury that prevents full participation.*</label>
                                    <FieldError name="agrees_to_fitness_statement" />
                                </fieldset>
                            </div>

                            <div class="liquid-container form-box full-width">
                                <header>
                                    <h3><FaSolidFileContract /> Terms and Conditions</h3>
                                </header>

                                <div>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': !!fieldErrors().agrees_to_club_rules }}><input type="checkbox" name="agrees_to_club_rules" checked={userData().agrees_to_club_rules} required onChange={() => { setIsDirty(true); clearFieldError('agrees_to_club_rules'); }} /> I agree to the club rules and safety policy.*</label>
                                        <FieldError name="agrees_to_club_rules" />
                                    </fieldset>
                                </div>
                                <div>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': !!fieldErrors().agrees_to_pay_debts }}><input type="checkbox" name="agrees_to_pay_debts" checked={userData().agrees_to_pay_debts} required onChange={() => { setIsDirty(true); clearFieldError('agrees_to_pay_debts'); }} /> I agree to pay all outstanding debts.*</label>
                                        <FieldError name="agrees_to_pay_debts" />
                                    </fieldset>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': !!fieldErrors().agrees_to_data_storage }}><input type="checkbox" name="agrees_to_data_storage" checked={userData().agrees_to_data_storage} required onChange={() => { setIsDirty(true); clearFieldError('agrees_to_data_storage'); }} /> I agree to the club storing my personal information for membership and safety purposes.*</label>
                                        <FieldError name="agrees_to_data_storage" />
                                    </fieldset>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': !!fieldErrors().agrees_to_keep_health_data }}><input type="checkbox" name="agrees_to_keep_health_data" checked={userData().agrees_to_keep_health_data} required onChange={() => { setIsDirty(true); clearFieldError('agrees_to_keep_health_data'); }} /> I agree to the club retaining relevant health and safety information while I am a member.*</label>
                                        <FieldError name="agrees_to_keep_health_data" />
                                    </fieldset>
                                </div>

                                <button type="submit">Submit Information</button>
                            </div>
                        </div>
                    </form>
                </Show>
            </div>
        </div>
    );
}
