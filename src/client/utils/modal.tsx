import { render } from "solid-js/web";
import { createSignal, JSX } from "solid-js";
import Modal from "@/components/Modal";
import { GlassButtonSmall } from "@/components/LiquidButton";

let activeModalPromise: Promise<any> | null = null;

/**
 * Utility to show an alert modal.
 */
export async function showAlertModal(title: string, message: string): Promise<void> {
    if (activeModalPromise) await activeModalPromise;

    activeModalPromise = new Promise((resolve) => {
        const mount = document.createElement('div');
        document.body.appendChild(mount);

        const [isOpen, setIsOpen] = createSignal(true);

        const close = () => {
            setIsOpen(false);
            setTimeout(() => {
                unmount();
                mount.remove();
                activeModalPromise = null;
                resolve(void 0);
            }, 400);
        };

        const unmount = render(() => (
            <Modal
                title={title}
                isOpen={isOpen()}
                onClose={close}
                maxWidth="500px"
                footer={
                    <div class="btn-group full-width">
                        <GlassButtonSmall
                            class="btn-confirm primary full-width"
                            borderRadius={16}
                            tintOpacity={0.2}
                            onClick={close}
                        >
                            OK
                        </GlassButtonSmall>
                    </div>
                }
            >
                <p innerHTML={message}></p>
            </Modal>
        ), mount);
    });

    return activeModalPromise;
}

interface ConfirmModalOptions {
    confirmText?: string;
    cancelText?: string;
}

function openChoiceModal<T>(
    title: string,
    message: string,
    onDismissValue: T,
    confirmText: string,
    cancelText: string,
    confirmValue: T,
    cancelValue: T
): Promise<T> {
    return (async () => {
        if (activeModalPromise) await activeModalPromise;

        activeModalPromise = new Promise<T>((resolve) => {
            const mount = document.createElement('div');
            document.body.appendChild(mount);

            const [isOpen, setIsOpen] = createSignal(true);

            const close = (result: T) => {
                setIsOpen(false);
                setTimeout(() => {
                    unmount();
                    mount.remove();
                    activeModalPromise = null;
                    resolve(result);
                }, 400); // Allow time for exit animation
            };

            const unmount = render(() => (
                <Modal
                    title={title}
                    isOpen={isOpen()}
                    onClose={() => close(onDismissValue)}
                    maxWidth="500px"
                    footer={
                        <>
                            <button
                                type="button"
                                class="btn-cancel secondary"
                                onClick={() => close(cancelValue)}
                            >
                                {cancelText}
                            </button>
                            <button
                                type="button"
                                class="btn-confirm primary"
                                onClick={() => close(confirmValue)}
                            >
                                {confirmText}
                            </button>
                        </>
                    }
                >
                    <p innerHTML={message}></p>
                </Modal>
            ), mount);
        });

        return activeModalPromise;
    })();
}

/**
 * Utility to show a confirmation modal.
 */
export async function showConfirmModal(
    title: string,
    message: string,
    options?: ConfirmModalOptions
): Promise<boolean> {
    return openChoiceModal<boolean>(
        title,
        message,
        false,
        options?.confirmText || 'Confirm',
        options?.cancelText || 'Cancel',
        true,
        false
    );
}

/**
 * Utility to show a Yes/No modal where dismissing returns null.
 */
export async function showYesNoModal(title: string, message: string): Promise<boolean | null> {
    return openChoiceModal<boolean | null>(
        title,
        message,
        null,
        'Yes',
        'No',
        true,
        false
    );
}

/**
 * Utility to show a password entry modal.
 */
export async function showPasswordModal(title: string, message: string): Promise<string | null> {
    if (activeModalPromise) await activeModalPromise;

    activeModalPromise = new Promise((resolve) => {
        const mount = document.createElement('div');
        document.body.appendChild(mount);

        const [isOpen, setIsOpen] = createSignal(true);
        const [password, setPassword] = createSignal("");

        const close = (result: string | null) => {
            setIsOpen(false);
            setTimeout(() => {
                unmount();
                mount.remove();
                activeModalPromise = null;
                resolve(result);
            }, 400);
        };

        const unmount = render(() => (
            <Modal
                title={title}
                isOpen={isOpen()}
                onClose={() => close(null)}
                footer={
                    <div class="btn-group full-width" style={{ gap: '1rem', display: 'flex' }}>
                        <GlassButtonSmall
                            class="btn-cancel secondary"
                            style={{ flex: 1 }}
                            borderRadius={16}
                            tintOpacity={0.1}
                            onClick={() => close(null)}
                        >
                            Cancel
                        </GlassButtonSmall>
                        <GlassButtonSmall
                            class="btn-confirm primary"
                            style={{ flex: 1 }}
                            borderRadius={16}
                            tintOpacity={0.2}
                            onClick={() => close(password())}
                        >
                            Confirm
                        </GlassButtonSmall>
                    </div>
                }
            >
                <p innerHTML={message}></p>
                <input
                    type="password"
                    class="modern-input"
                    placeholder="Enter your password"
                    value={password()}
                    onInput={e => setPassword(e.currentTarget.value)}
                    onKeyDown={e => e.key === 'Enter' && close(password())}
                    autofocus
                />
            </Modal>
        ), mount);
    });

    return activeModalPromise;
}