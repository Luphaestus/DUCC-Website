import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../../../src/client/utils/api';
import {
    DEBUG_PREVIEW_PERSONA_KEY,
    DEBUG_PREVIEW_TITLE_KEY,
    DEBUG_PREVIEW_TOKEN_KEY
} from '../../../src/client/utils/debugPreview';

describe('client API cache recovery', () => {
    const storedCaches = ['ducc-v9', 'other-cache'];
    let deleteCache: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        deleteCache = vi.fn().mockResolvedValue(true);
        Object.defineProperty(window, 'caches', {
            configurable: true,
            value: {
                keys: vi.fn().mockResolvedValue(storedCaches),
                delete: deleteCache
            }
        });
    });

    afterEach(() => {
        window.sessionStorage.removeItem(DEBUG_PREVIEW_TOKEN_KEY);
        window.sessionStorage.removeItem(DEBUG_PREVIEW_TITLE_KEY);
        window.sessionStorage.removeItem(DEBUG_PREVIEW_PERSONA_KEY);
        vi.unstubAllGlobals();
    });

    it('clears browser caches when a silent request has a network failure', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('NetworkError when attempting to fetch resource.')));

        await expect(apiRequest('GET', '/api/test', null, true)).rejects.toThrow('NetworkError');
        await vi.waitFor(() => expect(deleteCache).toHaveBeenCalledTimes(storedCaches.length));

        expect(deleteCache).toHaveBeenCalledTimes(storedCaches.length);
        expect(deleteCache).toHaveBeenCalledWith('ducc-v9');
        expect(deleteCache).toHaveBeenCalledWith('other-cache');
    });

    it('keeps browser caches when the server returns an HTTP error', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            status: 500,
            ok: false,
            text: vi.fn().mockResolvedValue('{"message":"Server error"}')
        }));

        await expect(apiRequest('GET', '/api/test', null, true)).rejects.toThrow('Server error');

        expect(deleteCache).not.toHaveBeenCalled();
    });

    it('sends the isolated preview token with API requests in that tab', async () => {
        const token = 'a'.repeat(64);
        window.sessionStorage.setItem(DEBUG_PREVIEW_TOKEN_KEY, token);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            status: 200,
            ok: true,
            text: vi.fn().mockResolvedValue('{"ok":true}')
        }));

        await expect(apiRequest('GET', '/api/test', null, true)).resolves.toEqual({ ok: true });

        expect(fetch).toHaveBeenCalledWith('/api/test', expect.objectContaining({
            headers: expect.objectContaining({ 'X-Ducc-Debug-Preview': token })
        }));
    });

    it('passes preview timeouts through to fetch as an abort signal', async () => {
        const controller = new AbortController();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            status: 200,
            ok: true,
            text: vi.fn().mockResolvedValue('{"ok":true}')
        }));

        await apiRequest('GET', '/api/test', null, true, controller.signal);

        expect(fetch).toHaveBeenCalledWith('/api/test', expect.objectContaining({
            signal: controller.signal
        }));
    });
});
