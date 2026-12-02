/**
 * ValidationRules.ts
 *
 * Provides centralized input validation logic.
 */

interface ValidationRule {
    pattern: RegExp;
    message: string;
    minLength?: number;
    maxLength?: number;
}

const PHONE_MIN_LENGTH = 7;
const PHONE_MAX_LENGTH = 15;

export default class ValidationRules {
    /**
     * Predefined regular expression patterns and error messages.
     */
    static validation: Record<string, ValidationRule> = {
        email: {
            pattern: /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,
            message: 'Please enter a valid email address.'
        },
        name: {
            pattern: /^[a-zA-Z\s,.'-]{1,100}$/,
            message: 'Invalid name. Allowed characters: letters, spaces, hyphens, apostrophes, dots, and commas.'
        },
        phone: {
            pattern: new RegExp(`^\\+?[0-9\\s\\-()]{${PHONE_MIN_LENGTH},${PHONE_MAX_LENGTH}}$`),
            message: `Invalid phone number. Must be ${PHONE_MIN_LENGTH}-${PHONE_MAX_LENGTH} characters, optionally formatted with +, spaces, hyphens, or parentheses.`,
            minLength: PHONE_MIN_LENGTH,
            maxLength: PHONE_MAX_LENGTH
        },
        totp: {
            pattern: /^\d{6}$/,
            message: 'Invalid code format. Must be 6 digits.'
        },
        password: {
            pattern: /^.{8,72}$/,
            message: 'Password must be between 8 and 72 characters.'
        }
    };

    /**
     * Evaluates a value against a specific validation type.
     */
    static validate(type: string, value: any, required: boolean = true): string | null {
        if (value === null || value === undefined || value === '') {
            if (required) return `${type} is required.`;
            return null;
        }

        if (type === 'date_of_birth') {
            const d = new Date(value);
            if (isNaN(d.getTime())) return 'Invalid date format.';

            const age = new Date().getFullYear() - d.getFullYear();
            if (age < 17) return 'You must be at least 17 years old.';
            if (age > 90) return 'Invalid age.';
            return null;
        }

        if (type === 'boolean') {
            if (typeof value !== 'boolean' && value !== 0 && value !== 1) return 'Must be a boolean value.';
            return null;
        }

        if (type === 'presence') {
            return null;
        }

        if (type === 'password') {
            const pw = String(value);
            if (pw.length < 8 || pw.length > 72) {
                return this.validation.password.message;
            }

            let pool = 0;
            if (/[a-z]/.test(pw)) pool += 26;
            if (/[A-Z]/.test(pw)) pool += 26;
            if (/\d/.test(pw)) pool += 10;
            if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;

            const entropy = pool > 0 ? pw.length * Math.log2(pool) : 0;
            if (new Set(pw).size < 4 || entropy < 36) {
                return 'Password is too weak. Use a longer passphrase or mix character types.';
            }

            return null;
        }

        const rule = this.validation[type];
        if (rule) {
            if (rule.pattern && !rule.pattern.test(String(value))) {
                return rule.message;
            }
        }

        return null;
    }
}