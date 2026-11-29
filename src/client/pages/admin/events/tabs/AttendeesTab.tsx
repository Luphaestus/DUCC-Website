import { createResource, createSignal, For, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import FuzzyPicker from "@/widgets/FuzzyPicker";
import Modal from "@/components/Modal";
import RichTextEditor from "@/components/RichTextEditor";
import Panel from "@/components/Panel";
import { FaSolidUsers, FaSolidBullhorn, FaSolidTrashCan } from "solid-icons/fa";

interface Attendee {
    id: number;
    first_name: string;
    last_name: string;
    is_instructor: boolean;
    is_attending: boolean;
    has_medical_conditions: boolean;
    medical_conditions_details: string | null;
    takes_medication: boolean;
    medication_details: string | null;
    has_dietary_info: boolean;
    dietary_info_details: string | null;
    joined_at: string;
}

interface Candidate {
    id: number;
    first_name: string;
    last_name: string;
    is_instructor: boolean;
}

interface WaitlistMember {
    id: number;
    first_name: string;
    last_name: string;
    joined_at: string;
    offer_pending: boolean | number;
    offer_expired: boolean | number;
    offer_expires_at: string | null;
}

export default function AttendeesTab(props: { eventId: number; eventTitle: string; costsReleased: boolean }) {
    const { notify } = useNotifications();
    const [selectedCandidate, setSelectedCandidate] = createSignal<Candidate | null>(null);
    const [selectedWaitlistCandidate, setSelectedWaitlistCandidate] = createSignal<Candidate | null>(null);
    const [isAdding, setIsAdding] = createSignal(false);
    const [isAnnouncementOpen, setIsAnnouncementOpen] = createSignal(false);
    const [subject, setSubject] = createSignal("");
    const [content, setContent] = createSignal("");
    const [isSending, setIsSending] = createSignal(false);

    const [attendees, { refetch: refetchAttendees }] = createResource(
        () => props.eventId,
        async eventId => {
            const result = await apiRequest("GET", `/api/admin/event/${eventId}/attendees`);
            return (result.attendees || []) as Attendee[];
        }
    );
    const [candidates, { refetch: refetchCandidates }] = createResource(
        () => props.eventId,
        async eventId => {
            const result = await apiRequest("GET", `/api/admin/event/${eventId}/attendee-candidates`);
            return (result.users || []) as Candidate[];
        }
    );
    const [waitlist, { refetch: refetchWaitlist }] = createResource(
        () => props.eventId,
        async eventId => {
            const result = await apiRequest("GET", `/api/admin/event/${eventId}/waitlist`);
            return (result.waitlist || []) as WaitlistMember[];
        }
    );
    const [waitlistCandidates, { refetch: refetchWaitlistCandidates }] = createResource(
        () => props.eventId,
        async eventId => {
            const result = await apiRequest("GET", `/api/admin/event/${eventId}/waitlist-candidates`);
            return (result.users || []) as Candidate[];
        }
    );

    const attending = () => (attendees() || []).filter(attendee => attendee.is_attending);
    const history = () => (attendees() || []).filter(attendee => !attendee.is_attending);

    const refresh = () => {
        refetchAttendees();
        refetchCandidates();
        refetchWaitlist();
        refetchWaitlistCandidates();
    };

    const addToWaitlist = async () => {
        const candidate = selectedWaitlistCandidate();
        if (!candidate) return;
        try {
            await apiRequest("POST", `/api/admin/event/${props.eventId}/waitlist`, { userId: candidate.id });
            notify("Success", `${candidate.first_name} ${candidate.last_name} added to the waitlist.`, "success");
            setSelectedWaitlistCandidate(null);
            refresh();
        } catch (error: any) {
            notify("Error", error.message, "error");
        }
    };

    const removeFromWaitlist = async (member: WaitlistMember) => {
        try {
            await apiRequest("DELETE", `/api/admin/event/${props.eventId}/waitlist/${member.id}`);
            notify("Success", `${member.first_name} ${member.last_name} removed from the waitlist.`, "success");
            refresh();
        } catch (error: any) {
            notify("Error", error.message, "error");
        }
    };

    const moveWaitlistMember = async (index: number, offset: -1 | 1) => {
        const updated = [...(waitlist() || [])];
        const target = index + offset;
        if (target < 0 || target >= updated.length) return;
        [updated[index], updated[target]] = [updated[target], updated[index]];
        try {
            await apiRequest("PUT", `/api/admin/event/${props.eventId}/waitlist/order`, {
                userIds: updated.map(member => member.id)
            });
            refetchWaitlist();
        } catch (error: any) {
            notify("Error", error.message, "error");
            refetchWaitlist();
        }
    };

    const addAttendee = async () => {
        const candidate = selectedCandidate();
        if (!candidate) return;
        setIsAdding(true);
        try {
            await apiRequest("POST", `/api/admin/event/${props.eventId}/attendees`, { userId: candidate.id });
            notify("Success", `${candidate.first_name} ${candidate.last_name} added to the attendee list. No payment or balance change was made.`, "success");
            setSelectedCandidate(null);
            refresh();
        } catch (error: any) {
            notify("Error", error.message, "error");
        } finally {
            setIsAdding(false);
        }
    };

    const removeAttendee = async (attendee: Attendee) => {
        try {
            await apiRequest("DELETE", `/api/admin/event/${props.eventId}/attendees/${attendee.id}`);
            notify("Success", `${attendee.first_name} ${attendee.last_name} removed from the attendee list.`, "success");
            refresh();
        } catch (error: any) {
            notify("Error", error.message, "error");
        }
    };

    const sendAnnouncement = async (event: Event) => {
        event.preventDefault();
        const plainContent = content().replace(/<[^>]*>/g, "").trim();
        if (!subject().trim() || !plainContent) {
            notify("Error", "Add a subject and message before sending.", "error");
            return;
        }
        setIsSending(true);
        try {
            const result = await apiRequest("POST", `/api/admin/event/${props.eventId}/announcement`, {
                subject: subject().trim(),
                content: content()
            });
            notify("Success", result.message || "Announcement sent to current attendees.", "success");
            setIsAnnouncementOpen(false);
            setSubject("");
            setContent("");
        } catch (error: any) {
            notify("Error", error.message, "error");
        } finally {
            setIsSending(false);
        }
    };

    const attendeeName = (attendee: Attendee) => `${attendee.first_name} ${attendee.last_name}`;
    const candidateName = (candidate: Candidate) => `${candidate.first_name} ${candidate.last_name}`;

    return (
        <div class="event-attendees-tab">
            <Panel
                title="Event Attendees"
                icon={FaSolidUsers}
                action={
                    <button class="secondary small-btn" onClick={() => setIsAnnouncementOpen(true)} disabled={attending().length === 0}>
                        <FaSolidBullhorn /> Announce to Attendees
                    </button>
                }
            >
                <div class="event-attendees-content">
                    <p class="helper-text">
                        Dietary, allergy, medical, and medication details are private and visible only to event managers.
                    </p>
                    <Show when={!props.costsReleased} fallback={<p class="helper-text">The attendee list is locked because event costs have been released.</p>}>
                        <div class="attendee-manual-edit">
                            <FuzzyPicker
                                items={candidates() || []}
                                selectedId={selectedCandidate()?.id}
                                onSelect={setSelectedCandidate}
                                getLabel={candidateName}
                                placeholder="Search members to add"
                                emptyText="No available members found."
                            />
                            <button class="primary" onClick={addAttendee} disabled={!selectedCandidate() || isAdding()}>
                                {isAdding() ? "Adding..." : "Add to Event"}
                            </button>
                        </div>
                        <p class="helper-text">
                            Manual roster changes do not create or alter event charges, refunds, or member balances.
                        </p>
                    </Show>

                    <Show when={attendees()} fallback={<p class="loading-placeholder" aria-busy="true">Loading attendees...</p>}>
                        <div class="event-attendee-list">
                            <h3>Attending ({attending().length})</h3>
                            <For each={attending()} fallback={<p class="text-muted">No attendees yet.</p>}>
                                {attendee => (
                                    <article class="event-attendee-card">
                                        <header class="event-attendee-heading">
                                            <div>
                                                <strong>{attendeeName(attendee)}</strong>
                                                <Show when={attendee.is_instructor}><span class="attendee-role">Coach</span></Show>
                                            </div>
                                            <Show when={!props.costsReleased}>
                                                <button class="secondary outline small-btn attendee-remove-button" onClick={() => removeAttendee(attendee)} aria-label={`Remove ${attendeeName(attendee)}`}>
                                                    <FaSolidTrashCan /> Remove
                                                </button>
                                            </Show>
                                        </header>
                                        <div class="attendee-details-grid">
                                            <section>
                                                <h4>Dietary requirements & allergies</h4>
                                                <p>{attendee.has_dietary_info ? attendee.dietary_info_details || "Details not provided" : "None reported"}</p>
                                            </section>
                                            <section>
                                                <h4>Medical conditions & allergies</h4>
                                                <p>{attendee.has_medical_conditions ? attendee.medical_conditions_details || "Details not provided" : "None reported"}</p>
                                            </section>
                                            <section>
                                                <h4>Medication</h4>
                                                <p>{attendee.takes_medication ? attendee.medication_details || "Details not provided" : "None reported"}</p>
                                            </section>
                                        </div>
                                    </article>
                                )}
                            </For>

                            <Show when={history().length > 0}>
                                <details class="event-attendee-history">
                                    <summary>Previous attendees ({history().length})</summary>
                                    <ul>
                                        <For each={history()}>
                                            {attendee => <li>{attendeeName(attendee)}</li>}
                                        </For>
                                    </ul>
                                </details>
                            </Show>
                        </div>
                    </Show>
                </div>
            </Panel>

            <Panel title={`Waitlist (${waitlist()?.length ?? 0})`} icon={FaSolidUsers}>
                <div class="event-attendees-content event-waitlist-content">
                    <p class="helper-text">Members are offered an open place in this order. They are charged only after accepting the emailed offer.</p>
                    <Show when={!props.costsReleased} fallback={<p class="helper-text">The waitlist is locked because event costs have been released.</p>}>
                        <div class="attendee-manual-edit">
                            <FuzzyPicker
                                items={waitlistCandidates() || []}
                                selectedId={selectedWaitlistCandidate()?.id}
                                onSelect={setSelectedWaitlistCandidate}
                                getLabel={candidateName}
                                placeholder="Search members to add to waitlist"
                                emptyText="No available members found."
                            />
                            <button class="primary" onClick={addToWaitlist} disabled={!selectedWaitlistCandidate()}>
                                Add to Waitlist
                            </button>
                        </div>
                    </Show>
                    <Show when={waitlist()} fallback={<p class="loading-placeholder" aria-busy="true">Loading waitlist...</p>}>
                        <ol class="event-waitlist-list">
                            <For each={waitlist()} fallback={<li class="text-muted">No one is waiting for a place.</li>}>
                                {(member, index) => (
                                    <li class="event-waitlist-row">
                                        <span class="event-waitlist-position">{index() + 1}</span>
                                        <div class="event-waitlist-member">
                                            <strong>{member.first_name} {member.last_name}</strong>
                                            <Show when={member.offer_pending}>
                                                <span class="attendee-role">
                                                    Offer sent · expires {member.offer_expires_at
                                                        ? new Date(member.offer_expires_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
                                                        : 'soon'}
                                                </span>
                                            </Show>
                                            <Show when={member.offer_expired}>
                                                <span class="attendee-role">Offer no longer active · member remains on the waitlist</span>
                                            </Show>
                                        </div>
                                        <Show when={!props.costsReleased}>
                                            <div class="event-waitlist-actions">
                                                <button class="secondary outline small-btn" onClick={() => moveWaitlistMember(index(), -1)} disabled={index() === 0} aria-label={`Move ${member.first_name} up`}>Move up</button>
                                                <button class="secondary outline small-btn" onClick={() => moveWaitlistMember(index(), 1)} disabled={index() === (waitlist()?.length || 0) - 1} aria-label={`Move ${member.first_name} down`}>Move down</button>
                                                <button class="secondary outline small-btn attendee-remove-button" onClick={() => removeFromWaitlist(member)} aria-label={`Remove ${member.first_name} ${member.last_name} from waitlist`}>
                                                    <FaSolidTrashCan /> Remove
                                                </button>
                                            </div>
                                        </Show>
                                    </li>
                                )}
                            </For>
                        </ol>
                    </Show>
                </div>
            </Panel>

            <Modal isOpen={isAnnouncementOpen()} onClose={() => setIsAnnouncementOpen(false)} title="Announce to Attendees">
                <form class="modern-form event-attendee-announcement" onSubmit={sendAnnouncement}>
                    <p>This message will be emailed to verified members currently attending this event ({attending().length}).</p>
                    <label>Subject
                        <input value={subject()} onInput={event => setSubject(event.currentTarget.value)} required />
                    </label>
                    <label>Message</label>
                    <RichTextEditor value={content()} onInput={setContent} placeholder="Write an update for event attendees..." />
                    <div class="form-actions">
                        <button type="button" class="secondary" onClick={() => setIsAnnouncementOpen(false)}>Cancel</button>
                        <button type="submit" class="primary" disabled={isSending()}>{isSending() ? "Sending..." : "Send Announcement"}</button>
                    </div>
                </form>
            </Modal>
        </div>
    );
}
