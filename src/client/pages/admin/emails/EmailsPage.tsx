import { createSignal, createResource, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import RichTextEditor from "@/components/RichTextEditor";
import { FaSolidEnvelope, FaSolidUsers, FaSolidUser, FaSolidInfinity } from 'solid-icons/fa';
import { showConfirmModal } from "@/utils/modal";

export default function EmailsPage() {
    const { notify } = useNotifications();
    const [subject, setSubject] = createSignal("");
    const [content, setContent] = createSignal("");
    const [target, setTarget] = createSignal<'all' | 'members' | 'recent_non_members'>('members');
    const [isSending, setIsSending] = createSignal(false);

    const [stats] = createResource(async () => {
        return await apiRequest('GET', '/api/admin/emails/stats');
    });
    const targetLabel = () => ({
        all: 'everyone',
        members: 'current members',
        recent_non_members: 'recent non-members'
    }[target()]);

    const handleSend = async (e: Event) => {
        e.preventDefault();

        if (!subject() || !content() || content() === '<p></p>') {
            notify('Error', 'Subject and content are required.', 'error');
            return;
        }

        const recipientCount = target() === 'all' ? stats()?.total : (target() === 'members' ? stats()?.members : stats()?.recent_non_members);

        if (await showConfirmModal(
            "Send Announcement?",
            `You are about to send this email to ${recipientCount} recipients (${targetLabel()}). This action cannot be undone.`
        )) {
            setIsSending(true);
            try {
                await apiRequest('POST', '/api/admin/emails/send', {
                    subject: subject(),
                    content: content(),
                    target: target()
                });
                notify('Success', 'Email sending started.', 'success');
                setSubject("");
                setContent("");
            } catch (err: any) {
                notify('Error', err.message, 'error');
            } finally {
                setIsSending(false);
            }
        }
    };

    return (
        <div class="glass-layout">
            <div class="grid-2-col" style={{ "grid-template-columns": "1fr 350px", "gap": "2rem" }}>
                <div class="email-editor-section">
                    <div class="glass-panel email-compose-panel p-4">
                        <form onSubmit={handleSend} class="modern-form email-compose-form">
                            <label>Subject
                                <input
                                    type="text"
                                    value={subject()}
                                    onInput={(e) => setSubject(e.currentTarget.value)}
                                    placeholder="e.g. Important Club Update"
                                    required
                                />
                            </label>

                            <label class="mt-4">Message Content</label>
                            <RichTextEditor
                                value={content()}
                                onInput={setContent}
                            />
                            <button
                                type="submit"
                                class="primary full-width send-announcement-btn"
                                disabled={isSending() || stats.loading}
                            >
                                <FaSolidEnvelope /> {isSending() ? 'Sending...' : 'Send Announcement'}
                            </button>
                        </form>
                    </div>
                </div>

                <aside class="email-sidebar">
                    <div class="glass-panel p-4" style={{ "border-radius": "24px" }}>
                        <h3>Target Audience</h3>
                        <p class="helper-text">Select who will receive this email.</p>

                        <div class="target-options flex-column-gap-half">
                            <button
                                class={`target-card ${target() === 'members' ? 'active' : ''}`}
                                onClick={() => setTarget('members')}
                            >
                                <div class="icon"><FaSolidUsers /></div>
                                <div class="info">
                                    <span class="label">Members Only</span>
                                    <span class="count">{stats()?.members || 0} recipients</span>
                                </div>
                            </button>

                            <button
                                class={`target-card ${target() === 'recent_non_members' ? 'active' : ''}`}
                                onClick={() => setTarget('recent_non_members')}
                            >
                                <div class="icon"><FaSolidUser /></div>
                                <div class="info">
                                    <span class="label">Recent non-members</span>
                                    <span class="count">{stats()?.recent_non_members || 0} recipients</span>
                                </div>
                            </button>

                            <button
                                class={`target-card ${target() === 'all' ? 'active' : ''}`}
                                onClick={() => setTarget('all')}
                            >
                                <div class="icon"><FaSolidInfinity /></div>
                                <div class="info">
                                    <span class="label">Everyone</span>
                                    <span class="count">{stats()?.total || 0} recipients</span>
                                </div>
                            </button>
                        </div>

                        <div class="stats-footer p-4 bg-[rgba(var(--pico-color-rgb),0.03)]" style={{ "border-radius": "16px" }}>
                            <p class="m-0 text-sm opacity-70">
                                Emails are sent only to <strong>verified</strong> users. Recent non-members joined since the start of this academic membership year (1 September).
                            </p>
                        </div>
                    </div>
                </aside>
            </div>
        </div>
    );
}
