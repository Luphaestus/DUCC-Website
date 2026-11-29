/**
 * globals.js
 * 
 * Manages dynamic system-wide configuration settings stored in a JSON file.
 */

import fs from 'fs';
import config from '../config.js';
import Logger from './Logger.js';

interface GlobalItem {
    data: any;
    name: string;
    description: string;
    type: string;
    regexp: string;
    error: string;
    permission: string;
    hidden?: boolean;
}

interface GlobalCache {
    [key: string]: GlobalItem;
}

export default class Globals {
    static cache: GlobalCache | null = null;
    static instance: Globals | null = null;
    static validPermissions: string[] = [];

    public path: string;

    /**
     * Initializes the instance and ensures 'globals.json' exists with default values.
     */
    constructor() {
        Globals.instance = this;
        Globals.validPermissions = ['Guest', 'Authenticated', 'President'];

        this.path = config.paths.globals;
        const dbDir = config.paths.data;

        if (!fs.existsSync(dbDir)) {
            fs.mkdirSync(dbDir, { recursive: true });
        }

        if (!fs.existsSync(this.path)) {
            const defaults: GlobalCache = {
                Unauthorized_max_difficulty: {
                    data: 1,
                    name: "Unauthorized Max Difficulty",
                    description: "Maximum difficulty level visible to guests.",
                    type: "number",
                    regexp: "^[1-5]$",
                    error: "Value must be an integer between 1 and 5.",
                    permission: "President",
                },
                MinMoney: {
                    data: -25,
                    name: "Minimum Balance",
                    description: "Debt limit before signup restriction.",
                    type: "number",
                    regexp: "^-?\\d+$",
                    error: "Value must be an integer.",
                    permission: "Authenticated",
                },
                DebtTimeoutDays: {
                    data: 10,
                    name: "Debt Grace Period (Days)",
                    description: "Days members have to clear their debt after first exceeding the debt limit.",
                    type: "number",
                    regexp: "^(0|[1-9]\\d*)$",
                    error: "Value must be a non-negative whole number.",
                    permission: "President",
                },
                MembershipCost: {
                    data: 50,
                    name: "Membership Cost",
                    description: "Annual membership fee.",
                    type: "number",
                    regexp: "^\\d+(\\.\\d{1,2})?$",
                    error: "Value must be a valid currency amount.",
                    permission: "Authenticated",
                },
                ClubLogo: {
                    data: "/api/files/1/download?view=true",
                    name: "Club Logo",
                    description: "The main club logo used in the navigation bar and app icon.",
                    type: "image",
                    regexp: "^/(images|api/files)/.+$",
                    error: "Value must be a valid path or file API URL.",
                    permission: "Guest",
                },
                DefaultEventImage: {
                    data: "/api/files/1/download?view=true",
                    name: "Default Event Image",
                    description: "The default banner image for events if no other image is set.",
                    type: "image",
                    regexp: "^/(images|api/files)/.+$",
                    error: "Value must be a valid path or file API URL.",
                    permission: "President",
                },
                MaidenCastleImage: {
                    data: "/api/files/2/download?view=true",
                    name: "Maiden Castle Image",
                    description: "Image of the Maiden Castle sports centre.",
                    type: "image",
                    regexp: "^/(images|api/files)/.+$",
                    error: "Value must be a valid path or file API URL.",
                    permission: "President",
                    hidden: true,
                },
                BoathouseImage: {
                    data: "/api/files/3/download?view=true",
                    name: "Boathouse Image",
                    description: "Image of the club boathouse.",
                    type: "image",
                    regexp: "^/(images|api/files)/.+$",
                    error: "Value must be a valid path or file API URL.",
                    permission: "President",
                    hidden: true,
                },
                AllowFreeSignupsInDebt: {
                    data: 1,
                    name: "Allow Free Signups in Debt",
                    description: "Allow users to sign up for events with £0.00 upfront cost even if they are below the debt limit.",
                    type: "checkbox",
                    regexp: "^[01]$",
                    error: "Value must be 0 (false) or 1 (true).",
                    permission: "Authenticated",
                },
                ShowSwimMessages: {
                    data: 1,
                    name: "Show Swim Explanations",
                    description: "Allow all users to view the messages/explanations for swim records on the leaderboard.",
                    type: "checkbox",
                    regexp: "^[01]$",
                    error: "Value must be 0 (false) or 1 (true).",
                    permission: "Authenticated",
                },
                ShareWeekThemeConfig: {
                    data: "",
                    name: "Share Week Theme Config",
                    description: "Serialized JSON theme preset for Share Week export customizer.",
                    type: "text",
                    regexp: "^[\\s\\S]*$",
                    error: "Value must be a valid serialized JSON string.",
                    permission: "Authenticated",
                },
            };
            fs.writeFileSync(this.path, JSON.stringify(defaults, null, 4));
            Globals.cache = defaults;
        } else if (!Globals.cache) {
            try {
                const cache: GlobalCache = JSON.parse(fs.readFileSync(this.path, 'utf-8'));
                if (!cache.DebtTimeoutDays) {
                    cache.DebtTimeoutDays = {
                        data: 10,
                        name: "Debt Grace Period (Days)",
                        description: "Days members have to clear their debt after first exceeding the debt limit.",
                        type: "number",
                        regexp: "^(0|[1-9]\\d*)$",
                        error: "Value must be a non-negative whole number.",
                        permission: "President",
                    };
                    fs.writeFileSync(this.path, JSON.stringify(cache, null, 4));
                }
                Globals.cache = cache;
            } catch (error) {
                Logger.error('Failed to load globals.json:', error);
                Globals.cache = {};
            }
        }
    }

    /** 
     * Retrieves a full global entry from the file.
     */
    get(key: string): GlobalItem | null {
        if (!Globals.cache) {
            try {
                Globals.cache = JSON.parse(fs.readFileSync(this.path, 'utf-8'));
            } catch (error) {
                Logger.error('Failed to load globals.json:', error);
                return null;
            }
        }
        return Globals.cache ? Globals.cache[key] : null;
    }

    /**
     * Helper to retrieve a value and cast it to an integer.
     */
    getInt(key: string): number {
        const item = this.get(key);
        return item ? parseInt(item.data, 10) : 0;
    }

    /**
     * Helper to retrieve a value and cast it to a float.
     */
    getFloat(key: string): number {
        const item = this.get(key);
        return item ? parseFloat(item.data) : 0.0;
    }

    /**
     * Retrieves the entire raw configuration object.
     */
    getAll(): GlobalCache | null {
        if (!Globals.cache) this.get('dummy');
        return Globals.cache;
    }

    /**
     * Retrieves a set of keys, filtered by the requester's permission level.
     */
    getKeys(keys: string[], permission: string = Globals.validPermissions[0]): GlobalCache {
        const allowedPermissions = Globals.validPermissions.slice(0, Globals.validPermissions.indexOf(permission) + 1);

        const data = this.getAll();
        const result: GlobalCache = {};

        if (!data) return result;

        for (const key of keys) {
            if (data[key] && allowedPermissions.includes(data[key].permission)) {
                result[key] = data[key];
            }
        }

        return result;
    }

    /**
     * Updates a value in the configuration file.
     */
    set(key: string, value: any) {
        const data = this.getAll();
        if (!data) throw new Error("Could not load globals.");

        const valueContainer = data[key];

        if (key === undefined || value === undefined) {
            throw new Error("Key and value must be provided.");
        }

        if (valueContainer === undefined && typeof valueContainer !== 'object') {
            throw new Error(`Global key '${key}' does not exist.`);
        }

        const regexp = new RegExp(valueContainer.regexp);
        if (!regexp.test(value.toString())) {
            throw new Error(valueContainer.error);
        }

        valueContainer.data = value;
        data[key] = valueContainer;
        Globals.cache = data;

        try {
            fs.writeFileSync(this.path, JSON.stringify(data, null, 4));
        } catch (error) {
            Logger.error('Failed to save globals.json:', error);
        }
    }

}
