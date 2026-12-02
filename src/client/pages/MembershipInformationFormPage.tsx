import { createSignal, onMount, For, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import { requireAuth } from "@/utils/auth";
import { useBeforeLeave } from "@solidjs/router";
import { FaSolidIdCard, FaSolidPhone, FaSolidBriefcaseMedical, FaSolidFileContract } from 'solid-icons/fa';
import { LegalEvent } from "@/utils/events/events";
import { showConfirmModal } from "@/utils/modal";
import ValidationRules from "../../../server/rules/ValidationRules";

import PageTitle from "@/components/PageTitle";

type TriState = boolean | null;

const toTriState = (val: unknown): TriState => {
    if (val === 1 || val === true || val === "1" || val === "true") return true;
    if (val === 0 || val === false || val === "0" || val === "false") return false;
    return null;
};

const toBool = (val: unknown): boolean =>
    val === 1 || val === true || val === "1" || val === "true";

const isPhoneField = (name: string) =>
    name === 'phone_number' || name === 'emergency_contact_phone';

const isDateOfBirthField = (name: string) => name === 'date_of_birth';

const isPresenceError = (message: string) =>
    message === 'presence is required.' ||
    message === 'Agreement required.' ||
    message.startsWith('Please select ') ||
    message.startsWith('You must ') ||
    message.endsWith(' is required.');

export default function LegalPage() {
    const { notify } = useNotifications();
    const [colleges, setColleges] = createSignal<any[]>([]);
    const [userData, setUserData] = createSignal<any>({});
    const [loading, setLoading] = createSignal(true);

    const [hasMedicalConditions, setHasMedicalConditions] = createSignal<TriState>(null);
    const [takesMedication, setTakesMedication] = createSignal<TriState>(null);
    const [hasDietaryInfo, setHasDietaryInfo] = createSignal<TriState>(null);

    const [isDirty, setIsDirty] = createSignal(false);
    const [submitted, setSubmitted] = createSignal(false);
    const [fieldErrors, setFieldErrors] = createSignal<Record<string, string>>({});
    const [editingFields, setEditingFields] = createSignal<Record<string, boolean>>({});

    const getPhoneStatus = (name: string): 'neutral' | 'invalid' | 'valid' => {
        const value = String(userData()[name] ?? '');
        const rule = ValidationRules.validation.phone;
        if (value.length < (rule.minLength ?? 0)) return 'neutral';
        if (value.length > (rule.maxLength ?? Infinity)) return 'invalid';
        return ValidationRules.validate('phone', value) ? 'invalid' : 'valid';
    };

    const getDateOfBirthStatus = (): 'neutral' | 'invalid' | 'valid' => {
        const value = String(userData().date_of_birth ?? '');
        if (!value) return 'neutral';
        return ValidationRules.validate('date_of_birth', value) ? 'invalid' : 'valid';
    };

    const setFieldValue = (key: string, value: any) => {
        setUserData((prev: any) => ({ ...prev, [key]: value }));
    };

    const startEditingField = (name: string) => {
        setIsDirty(true);
        setEditingFields((prev) => ({ ...prev, [name]: true }));
        if (fieldErrors()[name]) {
            setFieldErrors((prev) => {
                const next = { ...prev };
                delete next[name];
                return next;
            });
        }
    };

    const isFieldInvalid = (name: string) => {
        if (isPhoneField(name)) return getPhoneStatus(name) === 'invalid';
        if (isDateOfBirthField(name)) return getDateOfBirthStatus() === 'invalid';
        return submitted() && !editingFields()[name] && !!fieldErrors()[name];
    };

    const isFieldValid = (name: string) => {
        if (isPhoneField(name)) return getPhoneStatus(name) === 'valid';
        if (isDateOfBirthField(name)) return getDateOfBirthStatus() === 'valid';
        return submitted() && !editingFields()[name] && !fieldErrors()[name];
    };

    const getFieldError = (name: string) =>
        isPhoneField(name) && editingFields()[name]
            ? ValidationRules.validate('phone', String(userData()[name] ?? '')) || ''
            : isDateOfBirthField(name) && editingFields()[name]
                ? ValidationRules.validate('date_of_birth', String(userData().date_of_birth ?? '')) || ''
                : fieldErrors()[name] || '';

    const FieldError = (props: { name: string }) => {
        const message = () => getFieldError(props.name);
        const hasError = () =>
            isPhoneField(props.name) ? !!message() : isFieldInvalid(props.name) && !!message();

        return (
            <Show when={hasError() && !isPresenceError(message())}>
                <small class="validation-message error-text">{message()}</small>
            </Show>
        );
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
                name: `${userNameRes.first_name || ''} ${userNameRes.last_name || ''}`.trim()
            });
            const hasSavedLegalInfo = toBool(userRes.filled_legal_info);
            setHasMedicalConditions(hasSavedLegalInfo ? toTriState(userRes.has_medical_conditions) : null);
            setTakesMedication(hasSavedLegalInfo ? toTriState(userRes.takes_medication) : null);
            setHasDietaryInfo(hasSavedLegalInfo ? toTriState(userRes.has_dietary_info) : null);
        } catch (e) {
            console.error("Legal page load error", e);
            notify('Error', 'Failed to load form data.', 'error');
        } finally {
            setLoading(false);
        }
    });

    const handleSubmit = async (e: Event) => {
        e.preventDefault();
        setSubmitted(true);
        setEditingFields({});
        setFieldErrors({});

        const form = e.target as HTMLFormElement;
        const formData = new FormData(form);
        const payload: Record<string, any> = {};

        formData.forEach((value, key) => {
            if (key.endsWith('_radio')) return;
            if (key === 'college_id') payload[key] = parseInt(value as string, 10);
            else if (value === 'on') payload[key] = true;
            else payload[key] = value;
        });

        payload['has_medical_conditions'] = hasMedicalConditions();
        payload['takes_medication'] = takesMedication();
        payload['has_dietary_info'] = hasDietaryInfo();
        payload['medical_conditions_details'] = hasMedicalConditions() === true ? String(formData.get('medical_conditions_details') || '') : '';
        payload['medication_details'] = takesMedication() === true ? String(formData.get('medication_details') || '') : '';
        payload['dietary_info_details'] = hasDietaryInfo() === true ? String(formData.get('dietary_info_details') || '') : '';

        const checkboxes = ['agrees_to_fitness_statement', 'agrees_to_club_rules', 'agrees_to_pay_debts', 'agrees_to_data_storage', 'agrees_to_keep_health_data'];
        checkboxes.forEach(cb => {
            payload[cb] = !!payload[cb];
        });

        try {
            await apiRequest('POST', '/api/user/elements', payload);
            setIsDirty(false);
            notify('Saved', 'Information updated successfully.', 'success');
            LegalEvent.notify();
        } catch (error: any) {
            const errors: Record<string, string> =
                error?.errors ||
                error?.data?.errors ||
                error?.data?.data?.errors ||
                {};

            if (Object.keys(errors).length > 0) {
                setFieldErrors(errors);
                const firstKey = Object.keys(errors)[0];
                const el = form.querySelector(`[name="${firstKey}"]`) as HTMLElement | null;
                el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                const firstDetailedError = Object.values(errors).find((message) => !isPresenceError(message));
                if (firstDetailedError) notify('Error', firstDetailedError, 'error');
            } else {
                const detail =
                    error?.data?.message ||
                    error?.message ||
                    'Failed to save information.';
                notify('Error', detail, 'error');
            }
        }
    };

    return (
        <div id="legal-view" class="view">
            <style>{`
                #legal-view input,
                #legal-view select,
                #legal-view textarea,
                #legal-view input:valid,
                #legal-view input:user-valid,
                #legal-view select:valid,
                #legal-view select:user-valid,
                #legal-view textarea:valid,
                #legal-view textarea:user-valid {
                    border-color: var(--pico-form-element-border-color, #6b7280);
                }
                #legal-view .field-valid input,
                #legal-view .field-valid select,
                #legal-view .field-valid textarea {
                    border-color: var(--pico-ins-color, #2e7d32);
                }
                #legal-view .field-invalid input,
                #legal-view .field-invalid select,
                #legal-view .field-invalid textarea {
                    border-color: var(--pico-del-color, #c62828);
                }
                #legal-view .liquid-container .validation-message {
                    display: block;
                    margin-top: 0.4rem;
                    padding: 0.5rem 0.75rem;
                    border-left: 3px solid var(--color-bad);
                    border-radius: 0.35rem;
                    background: rgba(var(--color-bad-rgb), 0.08);
                    color: var(--color-bad);
                    font-size: 0.875rem;
                    font-weight: 500;
                    line-height: 1.45;
                }
            `}</style>
            <div class="legal-container" onInput={() => setIsDirty(true)}>
                <PageTitle text="Update Your Information" centered />
                <Show when={!loading()} fallback={<p>Loading...</p>}>
                    <form onSubmit={handleSubmit} novalidate>
                        <div class="legal-grid">
                            <div class="liquid-container">
                                <header>
                                    <h3><FaSolidIdCard /> Personal Information</h3>
                                </header>
                                <div class="grid">
                                    <label>Name* <input type="text" name="name" value={userData().name || ''} disabled /></label>
                                    <label
                                        classList={{
                                            'field-invalid': isFieldInvalid('phone_number'),
                                            'field-valid': isFieldValid('phone_number')
                                        }}
                                    >
                                        Phone Number*
                                        <input
                                            type="tel"
                                            name="phone_number"
                                            value={userData().phone_number || ''}
                                            aria-invalid={isFieldInvalid('phone_number') || undefined}
                                            onInput={(e) => {
                                                setFieldValue('phone_number', e.currentTarget.value);
                                                startEditingField('phone_number');
                                            }}
                                        />
                                        <FieldError name="phone_number" />
                                    </label>
                                </div>
                                <div class="grid">
                                    <label
                                        classList={{
                                            'field-invalid': isFieldInvalid('date_of_birth'),
                                            'field-valid': isFieldValid('date_of_birth')
                                        }}
                                    >
                                        Date of Birth*
                                        <input
                                            type="date"
                                            name="date_of_birth"
                                            value={userData().date_of_birth || ''}
                                            aria-invalid={isFieldInvalid('date_of_birth') || undefined}
                                            onInput={(e) => {
                                                setFieldValue('date_of_birth', e.currentTarget.value);
                                                startEditingField('date_of_birth');
                                            }}
                                        />
                                        <FieldError name="date_of_birth" />
                                    </label>
                                    <label
                                        classList={{
                                            'field-invalid': isFieldInvalid('college_id'),
                                            'field-valid': isFieldValid('college_id')
                                        }}
                                    >
                                        College*
                                        <select
                                            name="college_id"
                                            value={userData().college_id || ''}
                                            aria-invalid={isFieldInvalid('college_id') || undefined}
                                            onChange={(e) => {
                                                setFieldValue('college_id', e.currentTarget.value);
                                                startEditingField('college_id');
                                            }}
                                        >
                                            <option value="" disabled>Select your college</option>
                                            <For each={colleges()}>
                                                {(c) => <option value={c.id}>{c.name}</option>}
                                            </For>
                                        </select>
                                        <FieldError name="college_id" />
                                    </label>
                                </div>
                                <label
                                    classList={{
                                        'field-invalid': isFieldInvalid('home_address'),
                                        'field-valid': isFieldValid('home_address')
                                    }}
                                >
                                    Home Address*
                                    <textarea
                                        name="home_address"
                                        rows="3"
                                        value={userData().home_address || ''}
                                        aria-invalid={isFieldInvalid('home_address') || undefined}
                                        onInput={(e) => {
                                            setFieldValue('home_address', e.currentTarget.value);
                                            startEditingField('home_address');
                                        }}
                                    ></textarea>
                                    <FieldError name="home_address" />
                                </label>
                            </div>

                            <div class="liquid-container">
                                <header>
                                    <h3><FaSolidPhone /> Emergency Contact</h3>
                                </header>
                                <label
                                    classList={{
                                        'field-invalid': isFieldInvalid('emergency_contact_name'),
                                        'field-valid': isFieldValid('emergency_contact_name')
                                    }}
                                >
                                    Name*
                                    <input
                                        type="text"
                                        name="emergency_contact_name"
                                        value={userData().emergency_contact_name || ''}
                                        aria-invalid={isFieldInvalid('emergency_contact_name') || undefined}
                                        onInput={(e) => {
                                            setFieldValue('emergency_contact_name', e.currentTarget.value);
                                            startEditingField('emergency_contact_name');
                                        }}
                                    />
                                    <FieldError name="emergency_contact_name" />
                                </label>
                                <label
                                    classList={{
                                        'field-invalid': isFieldInvalid('emergency_contact_phone'),
                                        'field-valid': isFieldValid('emergency_contact_phone')
                                    }}
                                >
                                    Phone Number*
                                    <input
                                        type="tel"
                                        name="emergency_contact_phone"
                                        value={userData().emergency_contact_phone || ''}
                                        aria-invalid={isFieldInvalid('emergency_contact_phone') || undefined}
                                        onInput={(e) => {
                                            setFieldValue('emergency_contact_phone', e.currentTarget.value);
                                            startEditingField('emergency_contact_phone');
                                        }}
                                    />
                                    <FieldError name="emergency_contact_phone" />
                                </label>
                            </div>

                            <div class="liquid-container">
                                <header>
                                    <h3><FaSolidBriefcaseMedical /> Medical Information</h3>
                                </header>
                                <fieldset classList={{ 'field-invalid': isFieldInvalid('has_medical_conditions'), 'field-valid': isFieldValid('has_medical_conditions') }}>
                                    <legend>Medical Conditions & Allergies*</legend>
                                    <div class="grid">
                                        <label>
                                            <input
                                                type="radio"
                                                name="has_medical_conditions_radio"
                                                checked={hasMedicalConditions() === true}
                                                onChange={() => {
                                                    setHasMedicalConditions(true);
                                                    startEditingField('has_medical_conditions');
                                                }}
                                            /> Yes
                                        </label>
                                        <label>
                                            <input
                                                type="radio"
                                                name="has_medical_conditions_radio"
                                                checked={hasMedicalConditions() === false}
                                                onChange={() => {
                                                    setHasMedicalConditions(false);
                                                    startEditingField('has_medical_conditions');
                                                    startEditingField('medical_conditions_details');
                                                }}
                                            /> No
                                        </label>
                                    </div>
                                    <FieldError name="has_medical_conditions" />
                                    <Show when={hasMedicalConditions() === true}>
                                        <label
                                            classList={{
                                                'field-invalid': isFieldInvalid('medical_conditions_details'),
                                                'field-valid': isFieldValid('medical_conditions_details')
                                            }}
                                        >
                                            Please describe your medical conditions or allergies*
                                            <textarea
                                                name="medical_conditions_details"
                                                placeholder="Please specify..."
                                                value={userData().medical_conditions_details || ''}
                                                aria-invalid={isFieldInvalid('medical_conditions_details') || undefined}
                                                onInput={(e) => {
                                                    setFieldValue('medical_conditions_details', e.currentTarget.value);
                                                    startEditingField('medical_conditions_details');
                                                }}
                                            ></textarea>
                                            <FieldError name="medical_conditions_details" />
                                        </label>
                                    </Show>
                                </fieldset>

                                <fieldset classList={{ 'field-invalid': isFieldInvalid('takes_medication'), 'field-valid': isFieldValid('takes_medication') }}>
                                    <legend>Medication*</legend>
                                    <div class="grid">
                                        <label>
                                            <input
                                                type="radio"
                                                name="takes_medication_radio"
                                                checked={takesMedication() === true}
                                                onChange={() => {
                                                    setTakesMedication(true);
                                                    startEditingField('takes_medication');
                                                }}
                                            /> Yes
                                        </label>
                                        <label>
                                            <input
                                                type="radio"
                                                name="takes_medication_radio"
                                                checked={takesMedication() === false}
                                                onChange={() => {
                                                    setTakesMedication(false);
                                                    startEditingField('takes_medication');
                                                    startEditingField('medication_details');
                                                }}
                                            /> No
                                        </label>
                                    </div>
                                    <FieldError name="takes_medication" />
                                    <Show when={takesMedication() === true}>
                                        <label
                                            classList={{
                                                'field-invalid': isFieldInvalid('medication_details'),
                                                'field-valid': isFieldValid('medication_details')
                                            }}
                                        >
                                            Please specify medication*
                                            <textarea
                                                name="medication_details"
                                                placeholder="Please specify..."
                                                value={userData().medication_details || ''}
                                                aria-invalid={isFieldInvalid('medication_details') || undefined}
                                                onInput={(e) => {
                                                    setFieldValue('medication_details', e.currentTarget.value);
                                                    startEditingField('medication_details');
                                                }}
                                            ></textarea>
                                            <FieldError name="medication_details" />
                                        </label>
                                    </Show>
                                </fieldset>

                                <fieldset classList={{ 'field-invalid': isFieldInvalid('has_dietary_info'), 'field-valid': isFieldValid('has_dietary_info') }}>
                                    <legend>Dietary Information & Allergies*</legend>
                                    <div class="grid">
                                        <label>
                                            <input
                                                type="radio"
                                                name="has_dietary_info_radio"
                                                checked={hasDietaryInfo() === true}
                                                onChange={() => {
                                                    setHasDietaryInfo(true);
                                                    startEditingField('has_dietary_info');
                                                }}
                                            /> Yes
                                        </label>
                                        <label>
                                            <input
                                                type="radio"
                                                name="has_dietary_info_radio"
                                                checked={hasDietaryInfo() === false}
                                                onChange={() => {
                                                    setHasDietaryInfo(false);
                                                    startEditingField('has_dietary_info');
                                                    startEditingField('dietary_info_details');
                                                }}
                                            /> No
                                        </label>
                                    </div>
                                    <FieldError name="has_dietary_info" />
                                    <Show when={hasDietaryInfo() === true}>
                                        <label
                                            classList={{
                                                'field-invalid': isFieldInvalid('dietary_info_details'),
                                                'field-valid': isFieldValid('dietary_info_details')
                                            }}
                                        >
                                            Please list dietary requirements or allergies*
                                            <textarea
                                                name="dietary_info_details"
                                                placeholder="Please specify..."
                                                value={userData().dietary_info_details || ''}
                                                aria-invalid={isFieldInvalid('dietary_info_details') || undefined}
                                                onInput={(e) => {
                                                    setFieldValue('dietary_info_details', e.currentTarget.value);
                                                    startEditingField('dietary_info_details');
                                                }}
                                            ></textarea>
                                            <FieldError name="dietary_info_details" />
                                        </label>
                                    </Show>
                                </fieldset>

                                <fieldset>
                                    <label classList={{ 'field-invalid': isFieldInvalid('agrees_to_fitness_statement'), 'field-valid': isFieldValid('agrees_to_fitness_statement') }}>
                                        <input
                                            type="checkbox"
                                            name="agrees_to_fitness_statement"
                                            checked={toBool(userData().agrees_to_fitness_statement)}
                                            onChange={(e) => {
                                                setFieldValue('agrees_to_fitness_statement', e.currentTarget.checked);
                                                startEditingField('agrees_to_fitness_statement');
                                            }}
                                        /> I am not suffering from any medical condition or injury that prevents full participation.*
                                    </label>
                                    <FieldError name="agrees_to_fitness_statement" />
                                </fieldset>
                            </div>

                            <div class="liquid-container form-box full-width">
                                <header>
                                    <h3><FaSolidFileContract /> Terms and Conditions</h3>
                                </header>

                                <div>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': isFieldInvalid('agrees_to_club_rules'), 'field-valid': isFieldValid('agrees_to_club_rules') }}>
                                            <input
                                                type="checkbox"
                                                name="agrees_to_club_rules"
                                                checked={toBool(userData().agrees_to_club_rules)}
                                                onChange={(e) => {
                                                    setFieldValue('agrees_to_club_rules', e.currentTarget.checked);
                                                    startEditingField('agrees_to_club_rules');
                                                }}
                                            /> I agree to the club rules and safety policy.*
                                        </label>
                                        <FieldError name="agrees_to_club_rules" />
                                    </fieldset>
                                </div>
                                <div>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': isFieldInvalid('agrees_to_pay_debts'), 'field-valid': isFieldValid('agrees_to_pay_debts') }}>
                                            <input
                                                type="checkbox"
                                                name="agrees_to_pay_debts"
                                                checked={toBool(userData().agrees_to_pay_debts)}
                                                onChange={(e) => {
                                                    setFieldValue('agrees_to_pay_debts', e.currentTarget.checked);
                                                    startEditingField('agrees_to_pay_debts');
                                                }}
                                            /> I agree to pay all outstanding debts.*
                                        </label>
                                        <FieldError name="agrees_to_pay_debts" />
                                    </fieldset>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': isFieldInvalid('agrees_to_data_storage'), 'field-valid': isFieldValid('agrees_to_data_storage') }}>
                                            <input
                                                type="checkbox"
                                                name="agrees_to_data_storage"
                                                checked={toBool(userData().agrees_to_data_storage)}
                                                onChange={(e) => {
                                                    setFieldValue('agrees_to_data_storage', e.currentTarget.checked);
                                                    startEditingField('agrees_to_data_storage');
                                                }}
                                            /> I agree to the club storing my personal information for membership and safety purposes.*
                                        </label>
                                        <FieldError name="agrees_to_data_storage" />
                                    </fieldset>
                                    <fieldset>
                                        <label classList={{ 'field-invalid': isFieldInvalid('agrees_to_keep_health_data'), 'field-valid': isFieldValid('agrees_to_keep_health_data') }}>
                                            <input
                                                type="checkbox"
                                                name="agrees_to_keep_health_data"
                                                checked={toBool(userData().agrees_to_keep_health_data)}
                                                onChange={(e) => {
                                                    setFieldValue('agrees_to_keep_health_data', e.currentTarget.checked);
                                                    startEditingField('agrees_to_keep_health_data');
                                                }}
                                            /> I agree to the club retaining relevant health and safety information while I am a member.*
                                        </label>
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