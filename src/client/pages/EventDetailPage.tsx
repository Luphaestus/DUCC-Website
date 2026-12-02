// todo clean up
import { createSignal, createResource, For, Show, createMemo } from "solid-js";
import { Portal } from "solid-js/web";
import { useParams, useNavigate, useSearchParams } from "@solidjs/router";
import { apiRequest } from "@/utils/api";
import { notifyAccountBalanceChanged, saveImportantIssue } from "@/utils/importantIssues";
import { useNotifications } from "@/stores/notifications";
import { 
    FaSolidUsers, FaSolidPoundSign, FaSolidCircleInfo, 
    FaSolidXmark, FaSolidCalendarDays, FaSolidLocationDot,
    FaSolidClock, FaSolidFileLines, 
    FaSolidGear
} from 'solid-icons/fa';
import { Tag } from '../widgets/Tag';
import Avatar from "@/components/Avatar";
import Markdown from "@/components/Markdown";
import Modal from "@/components/Modal";
import { showConfirmModal, showYesNoModal } from "@/utils/modal";

export default function EventDetailPage() {
    const params = useParams();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { notify } = useNotifications();
    const eventId = () => params.id;

    const [isAttendeesExpanded, setIsAttendeesExpanded] = createSignal(false);

    const [eventData, { refetch: refetchEvent }] = createResource(eventId, async (id) => {
        try {
            const res = await apiRequest('GET', `/api/event/${id}`, null, true);
            return res.event;
        } catch (e) {
            console.error("Failed to fetch event data:", e);
            throw e;
        }
    });

    const [attendees, { refetch: refetchAttendees }] = createResource(eventId, async (id) => {
        try {
            const res = await apiRequest('GET', `/api/event/${id}/attendees`, null, true);
            return res.attendees || [];
        } catch (e) {
            console.error("Failed to fetch attendees:", e);
            return [];
        }
    });

    const [coachCount, { refetch: refetchCoachCount }] = createResource(eventId, async (id) => {
        try {
            const res = await apiRequest('GET', `/api/event/${id}/coachCount`, null, true);
            return res.count || 0;
        } catch (e) {
            console.error("Failed to fetch coach count:", e);
            return 0;
        }
    });

    const [userStatus, { refetch: refetchUserStatus }] = createResource(async () => {
        try {
            const auth = await apiRequest('GET', '/api/auth/status', null, true).catch(() => ({ authenticated: false }));
            if (!auth.authenticated) return null;
            return await apiRequest('GET', '/api/user/elements/filled_legal_info,balance,is_member,free_sessions,is_instructor,permissions,id');
        } catch (e) {
            console.error("Failed to fetch user status:", e);
            return null;
        }
    });

    const [debtStatus, { refetch: refetchDebtStatus }] = createResource(userStatus, async user => {
        if (!user) return null;
        return await apiRequest('GET', '/api/user/debt-status');
    });

    const [allowFreeSignupsInDebt] = createResource(async () => {
        try {
            const res = await apiRequest('GET', '/api/globals/AllowFreeSignupsInDebt');
            return Number(res.res?.AllowFreeSignupsInDebt?.data || 0) === 1;
        } catch { return false; }
    });
    const [isDebtContactOpen, setIsDebtContactOpen] = createSignal(false);
    const [debtContact, setDebtContact] = createSignal<any>(null);
    const [debtContactMessage, setDebtContactMessage] = createSignal('');
    const [isLoadingDebtContact, setIsLoadingDebtContact] = createSignal(false);

    const openDebtContact = async () => {
        setIsLoadingDebtContact(true);
        try {
            const contact = await apiRequest('GET', '/api/user/debt-contact');
            setDebtContact(contact);
            setDebtContactMessage(`Hi ${contact.first_name}, I'm currently over the club's debt limit. Could we discuss a realistic repayment plan and agree a timeline that works for both of us? Thank you.`);
            setIsDebtContactOpen(true);
        } catch (error: any) {
            notify('Error', error.message || 'Could not load the finance contact.', 'error');
        } finally {
            setIsLoadingDebtContact(false);
        }
    };

    const whatsappUrl = () => {
        const number = String(debtContact()?.phone_number || '').replace(/\D/g, '');
        if (!number) return null;
        const internationalNumber = number.startsWith('0') ? `44${number.slice(1)}` : number;
        return `https://wa.me/${internationalNumber}?text=${encodeURIComponent(debtContactMessage())}`;
    };

    const [waitlistInfo, { refetch: refetchWaitlist }] = createResource(
        eventId,
        async id => {
            if (!id) return { count: 0, isOnWaitlist: false };
            try {
                return await apiRequest('GET', `/api/event/${id}/waitlist`, null, true);
            } catch (e) {
                console.error("Failed to fetch waitlist information:", e);
                return { count: 0, isOnWaitlist: false };
            }
        }
    );
    const [isAcceptingOffer, setIsAcceptingOffer] = createSignal(false);
    const acceptWaitlistOffer = async () => {
        const token = typeof searchParams.waitlistToken === 'string' ? searchParams.waitlistToken : undefined;
        if (!token && !waitlistInfo()?.offerPending) return;
        setIsAcceptingOffer(true);
        try {
            await apiRequest('POST', `/api/event/${eventId()}/waitlist/accept`, token ? { token } : {});
            const upfrontCost = Number(eventData()?.upfront_cost || 0);
            if (upfrontCost > 0) notifyAccountBalanceChanged();
            saveImportantIssue(Number(userStatus()?.id), {
                id: `waitlist-accepted:${userStatus()?.id}:${eventId()}:${Date.now()}`,
                tone: 'success',
                title: 'Waitlist place accepted',
                message: upfrontCost > 0
                    ? `You are now attending ${eventData()?.title}. £${upfrontCost.toFixed(2)} was charged to your balance.`
                    : `You are now attending ${eventData()?.title}.`,
                actions: [
                    { label: 'View event', path: `/event/${eventId()}` },
                    ...(upfrontCost > 0 ? [{ label: 'View balance', path: '/profile/balance' }] : [])
                ]
            });
            notify('Success', 'Offer accepted. You are now attending this event.', 'success');
            setSearchParams({ waitlistToken: undefined });
            refetchAttendees();
            refetchEvent();
            refetchCoachCount();
            refetchWaitlist();
            refetchUserStatus();
        } catch (error: any) {
            refetchWaitlist();
            refetchEvent();
            notify('Error', error.message || 'Could not accept the waitlist offer.', 'error');
        } finally {
            setIsAcceptingOffer(false);
        }
    };
    const signInToAcceptOffer = () => {
        try {
            sessionStorage.setItem('redirect_after_login', `${window.location.pathname}${window.location.search}`);
            navigate('/login');
        } catch {
            notify('Error', 'Could not save your offer link. Please sign in, then reopen the link from your email.', 'error');
        }
    };

    const canManage = createMemo(() => (userStatus()?.permissions?.length || 0) > 0);
    const isOnWaitlist = createMemo(() => !!waitlistInfo()?.isOnWaitlist);
    const isAttending = createMemo(() => attendees()?.some((a: any) => a.id === userStatus()?.id && (a.is_attending === undefined || a.is_attending === 1)));

    const eventStatus = createMemo(() => {
        const e = eventData();
        if (!e) return 'loading';
        const now = new Date();
        if (now >= new Date(e.end)) return 'ended';
        if (now >= new Date(e.start)) return 'started';
        if (e.is_canceled) return 'canceled';
        if (e.max_attendees > 0 && (e.attendee_count || 0) >= e.max_attendees) return 'full';
        return 'open';
    });

    const joinButtonInfo = createMemo(() => {
        const status = eventStatus();
        const user = userStatus();
        const event = eventData();
        const coaches = coachCount() || 0;
        const waiting = isOnWaitlist();

        if (status === 'ended') {
            return { text: 'Event Ended', disabled: true, class: 'secondary outline' };
        }

        if (status === 'canceled' && !user?.is_instructor) {
            return {
                text: 'Event Canceled',
                disabled: true,
                class: 'secondary outline',
                message: 'This event has been canceled.'
            };
        }

        const refundCutoff = event?.upfront_refund_cutoff ? new Date(event.upfront_refund_cutoff) : null;
        const refundPassed = refundCutoff && new Date() > refundCutoff;

        if (isAttending()) {
            return {
                text: 'Leave Event',
                action: handleLeave,
                class: 'secondary outline',
                message: refundPassed ? 'The refund deadline has passed. If you leave now, you may not receive a refund.' : null
            };
        }

        if (!user) {
            return { text: 'Join Event', disabled: false, class: 'primary' };
        }

        if (!user.filled_legal_info) {
            return {
                text: 'Membership Form',
                action: () => navigate('/legal'),
                class: 'primary',
                message: 'You must complete the membership form before joining an event.'
            };
        }

        const eventRequiresCoach = event?.requires_coach === undefined || (event?.requires_coach !== false && event?.requires_coach !== 0);
        if (eventRequiresCoach && coaches === 0 && !user.is_instructor) {
            return {
                text: 'No Coach Attending',
                disabled: true,
                class: 'secondary outline',
                message: 'This event requires a coach to attend. Once a coach joins, you will be able to sign up.'
            };
        }

        const upfrontCost = Number(event?.upfront_cost || 0);
        const debtRestricted = !!debtStatus()?.restricted
            && !(allowFreeSignupsInDebt() && upfrontCost === 0);
        if (debtRestricted) {
            return {
                text: 'Banned',
                disabled: true,
                class: 'error',
                message: 'Your debt grace period has expired. Contact the finance officer to discuss a repayment plan.'
            };
        }

        if (waiting) {
            if (waitlistInfo()?.offerPending) {
                return {
                    text: 'Offer Sent',
                    disabled: true,
                    class: 'secondary outline',
                    message: 'A place is being held for you. Accept it from the offer link or leave the waitlist.'
                };
            }
            return {
                text: 'On Waitlist',
                action: handleLeaveWaitlist,
                class: 'secondary outline',
                message: 'You are currently on the waitlist for this event.'
            };
        }

        if (status === 'full') {
            return {
                text: 'Join Waitlist',
                action: handleJoinWaitlist,
                class: 'warning',
                message: 'This event is currently full. You can join the waitlist.'
            };
        }

        if (!user.is_member && Number(user.free_sessions ?? 0) <= 0) {
            return { text: 'Join Event', disabled: true, class: 'primary' };
        }

        return {
            text: 'Join Event',
            action: handleAttend,
            class: 'primary',
            message: status === 'canceled' && user?.is_instructor
                ? 'This event is currently canceled. When you join, you can choose whether to uncancel it.'
                : debtStatus()?.overLimit
                    ? `Your balance is below the club debt limit. You have ${debtStatus()?.daysRemaining ?? 0} day(s) to agree a repayment plan.`
                    : refundPassed ? 'The refund deadline for this event has passed. If you join and then leave, you may not be refunded.' : null
        };
    });

    const freeSessionsNotice = createMemo(() => {
        const user = userStatus();
        if (!user || user.is_member || isAttending()) return null;

        const freeSessions = Math.max(0, Number(user.free_sessions ?? 0));
        if (freeSessions === 0) {
            return 'You cannot join events because you are not a member.';
        }

        return `You have ${freeSessions} free event${freeSessions === 1 ? '' : 's'} left.`;
    });

    const handleAttend = async () => {
        if (!userStatus()) {
            navigate('/login');
            return;
        }
        try {
            let uncancelChoice: boolean | undefined = undefined;
            if (eventData()?.is_canceled && userStatus()?.is_instructor) {
                const choice = await showYesNoModal(
                    'Uncancel Event?',
                    'Do you want to uncancel the event?'
                );
                if (choice === null) return;
                uncancelChoice = choice;
            }

            await apiRequest('POST', `/api/event/${eventId()}/attend`, uncancelChoice !== undefined ? { uncancel: uncancelChoice } : {});
            const upfrontCost = Number(eventData()?.upfront_cost || 0);
            if (upfrontCost > 0) {
                notifyAccountBalanceChanged();
                saveImportantIssue(Number(userStatus()?.id), {
                    id: `event-charge:${userStatus()?.id}:${eventId()}:${Date.now()}`,
                    tone: 'info',
                    title: 'Event payment charged',
                    message: `£${upfrontCost.toFixed(2)} was charged for ${eventData()?.title}.`,
                    actions: [
                        { label: 'View event', path: `/event/${eventId()}` },
                        { label: 'View balance', path: '/profile/balance' }
                    ]
                });
            }
            notify(
                'Success',
                uncancelChoice === true
                    ? 'Joined event and uncanceled it!'
                    : uncancelChoice === false
                        ? 'Joined event (event remains canceled).'
                        : 'Joined event!',
                'success'
            );
            refetchAttendees();
            refetchEvent();
            refetchCoachCount();
            refetchUserStatus();
            refetchDebtStatus();
        } catch (e: any) {
            notify('Error', e.message, 'error');
        }
    };

    const handleLeave = async () => {
        try {
            const event = eventData();
            const user = userStatus();
            const eventRequiresCoach = event?.requires_coach === undefined || (event?.requires_coach !== false && event?.requires_coach !== 0);
            const hasStarted = event ? new Date() >= new Date(event.start) : false;

            if (!event?.is_canceled && !hasStarted && user?.is_instructor && eventRequiresCoach) {
                let currentCoaches = coachCount() || 0;
                try {
                    const res = await apiRequest('GET', `/api/event/${eventId()}/coachCount`, null, true);
                    if (typeof res?.count === 'number') currentCoaches = res.count;
                } catch {
                    // Fall back to cached coachCount
                }

                if (currentCoaches <= 1) {
                    const confirmed = await showConfirmModal(
                        'Leave Event?',
                        'Leaving this event will cancel it. Are you sure you want to leave?',
                        { confirmText: 'Yes', cancelText: 'No' }
                    );
                    if (!confirmed) return;
                }
            }

            const leaveResult = await apiRequest('POST', `/api/event/${eventId()}/leave`, {});
            const upfrontCost = Number(eventData()?.upfront_cost || 0);
            const refundCutoff = eventData()?.upfront_refund_cutoff
                ? new Date(eventData()?.upfront_refund_cutoff)
                : null;
            const refundPassed = !!refundCutoff && new Date() > refundCutoff;
            if (upfrontCost > 0 && (leaveResult.refundReleased || refundPassed)) {
                notifyAccountBalanceChanged();
                const wasRefunded = leaveResult.refundReleased === true;
                saveImportantIssue(Number(userStatus()?.id), {
                    id: `event-payment-release:${userStatus()?.id}:${eventId()}:${Date.now()}`,
                    tone: wasRefunded ? 'success' : 'warning',
                    title: wasRefunded ? 'Event payment released' : 'Event payment was not refunded',
                    message: wasRefunded
                        ? `£${upfrontCost.toFixed(2)} for ${eventData()?.title} was returned to your balance.`
                        : `You left ${eventData()?.title} after the refund deadline, so its £${upfrontCost.toFixed(2)} charge remains.`,
                    actions: [
                        { label: 'View balance', path: '/profile/balance' },
                        { label: 'View event', path: `/event/${eventId()}` }
                    ]
                });
            }
            notify('Success', leaveResult?.canceled ? 'Left event. The event has been canceled.' : 'Left event', 'success');
            refetchAttendees();
            refetchEvent();
            refetchCoachCount();
            refetchUserStatus();
        } catch (e: any) {
            notify('Error', e.message, 'error');
        }
    };

    const handleJoinWaitlist = async () => {
        try {
            await apiRequest('POST', `/api/event/${eventId()}/waitlist/join`, {});
            notify('Success', 'Joined waitlist!', 'success');
            refetchWaitlist();
            refetchEvent();
        } catch (e: any) {
            notify('Error', e.message, 'error');
        }
    };

    const handleLeaveWaitlist = async () => {
        try {
            await apiRequest('POST', `/api/event/${eventId()}/waitlist/leave`, {});
            notify('Success', 'Left waitlist', 'success');
            refetchWaitlist();
            refetchEvent();
        } catch (e: any) {
            notify('Error', e.message, 'error');
        }
    };

    const handleBackdropClick = (e: MouseEvent) => {
        if (e.target === e.currentTarget) {
            navigate(-1);
        }
    };

    return (
        <Portal>
            <div id="event-view" class="view c-modal-overlay visible" onClick={handleBackdropClick}>
                <div class="c-modal-content modal-lg">
                    <button class="c-modal-close-btn" onClick={() => navigate(-1)}><FaSolidXmark /></button>
                    <Show when={eventData()} fallback={<div id="event-detail" class="c-modal-body"><p aria-busy="true">Loading event...</p></div>}>
                        {(event) => (
                            <div id="event-detail">
                                <div class="event-modal-header event-image-header" style={{ "--event-image-url": `url('${event().image_url || '/api/files/1/download?view=true'}')` }}>
                                    <div class="header-content">
                                        <div class="event-tags">
                                            <Show when={event().is_canceled}>
                                                <Tag name="Canceled" color="red" dimmed={true} />
                                            </Show>
                                            <Show when={event().status && !['confirmed', 'pending', 'scheduled'].includes(event().status.toLowerCase())}>
                                                <Tag name={event().status} color="orange" dimmed={true} />
                                            </Show>
                                            <For each={event().tags}>
                                                {(tag) => <Tag name={tag.name} color={tag.color} dimmed={true} />}
                                            </For>
                                        </div>
                                        <h2 class="event-title">{event().title}</h2>
                                        <p class="event-location"><FaSolidLocationDot /> {event().location || 'Location TBD'}</p>
                                    </div>
                                </div>
                                <div class="event-modal-body">
                                    <Show when={event().is_canceled}>
                                        <div class="event-top-banner canceled-banner">
                                            <div>
                                                <strong>This event has been canceled</strong>
                                                <p>
                                                    {userStatus()?.is_instructor
                                                        ? 'As a coach, you can still join this event and choose whether to uncancel it.'
                                                        : 'Signups are currently closed because this event is canceled.'}
                                                </p>
                                            </div>
                                        </div>
                                    </Show>
                                    <Show when={event().enable_waitlist &&
                                        !isAttending() &&
                                        !searchParams.waitlistToken &&
                                        !waitlistInfo()?.offerPending &&
                                        !waitlistInfo()?.offerExpired &&
                                        (eventStatus() === 'full' || (isOnWaitlist() && Number(waitlistInfo()?.count || 0) > 0))}>
                                        <div class="event-top-banner waitlist-open-banner">
                                            <div>
                                                <strong>
                                                    {isOnWaitlist()
                                                        ? `You are on the waitlist${waitlistInfo()?.position ? ` · position ${waitlistInfo()?.position}` : ''}`
                                                        : 'This event is full — join the waitlist'}
                                                </strong>
                                                <p>
                                                    {isOnWaitlist()
                                                        ? 'If a place opens, invitations are sent in queue order. You will have a limited time to accept; if you miss it, you stay on the waitlist while the next person is invited.'
                                                        : 'Join the waitlist below to be notified if a place opens. Offers have a time limit, then move to the next person without removing you from the queue.'}
                                                </p>
                                            </div>
                                            <Show when={!isOnWaitlist() && !isAttending()}>
                                                <button class="warning" onClick={() => userStatus() ? handleJoinWaitlist() : navigate('/login')}>Join waitlist</button>
                                            </Show>
                                        </div>
                                    </Show>

                                    <Show when={searchParams.waitlistToken || waitlistInfo()?.offerPending || waitlistInfo()?.offerExpired}>
                                        <div class="event-top-banner waitlist-offer-banner" classList={{ expired: !!waitlistInfo()?.offerExpired }}>
                                            <Show when={waitlistInfo()?.offerExpired} fallback={
                                                <>
                                                    <div>
                                                        <strong>
                                                            {waitlistInfo()?.offerPending
                                                                ? 'A place has been offered to you'
                                                                : 'Your waitlist offer link'}
                                                        </strong>
                                                        <p>
                                                            {waitlistInfo()?.offerExpiresAt
                                                                ? `Accept by ${new Date(waitlistInfo()?.offerExpiresAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. If it expires, you remain on the waitlist and the next person is invited.`
                                                                : 'You can accept this offer here or from your email before its deadline. If it expires, you remain on the waitlist and the next person is invited.'}
                                                        </p>
                                                        <p class="small-text">You will only be charged the upfront event cost after accepting.</p>
                                                    </div>
                                                    <Show when={searchParams.waitlistToken || waitlistInfo()?.offerPending}>
                                                        <Show when={userStatus()} fallback={
                                                            <a class="button primary" href="/login" onClick={event => { event.preventDefault(); signInToAcceptOffer(); }}>Sign in to accept</a>
                                                        }>
                                                            <button class="primary" onClick={acceptWaitlistOffer} disabled={isAcceptingOffer() || !waitlistInfo()?.offerPending}>
                                                                {isAcceptingOffer() ? 'Accepting…' : 'Accept place'}
                                                            </button>
                                                        </Show>
                                                    </Show>
                                                </>
                                            }>
                                                <div>
                                                    <strong>Your previous offer is no longer active, but you are still on the waitlist</strong>
                                                    <p>The next person can be invited while you remain in queue, and you may be offered a place again if another one opens.</p>
                                                </div>
                                            </Show>
                                        </div>
                                    </Show>

                                    <div class="event-info-boxes">
                                        <div class="info-box">
                                            <span class="box-title"><FaSolidCalendarDays /> DATE</span>
                                            <span class="box-value">{new Date(event().start).toLocaleDateString()}</span>
                                        </div>
                                        <div class="info-box">
                                            <span class="box-title"><FaSolidClock /> DURATION</span>
                                            <span class="box-value">
                                                {(() => {
                                                    const diff = new Date(event().end).getTime() - new Date(event().start).getTime();
                                                    const hours = diff / (1000 * 60 * 60);
                                                    return hours % 1 === 0 ? hours.toFixed(0) : hours.toFixed(1);
                                                })()} hrs
                                            </span>
                                        </div>
                                        <div class="info-box">
                                            <span class="box-title"><FaSolidPoundSign /> PRICE</span>
                                            <span class="box-value">{event().upfront_cost > 0 ? `£${event().upfront_cost.toFixed(2)}` : 'Free'}</span>
                                        </div>
                                        <div class="info-box">
                                            <span class="box-title"><FaSolidUsers /> CAPACITY</span>
                                            <span class="box-value">{event().max_attendees == 0? '∞': `${event().attendee_count || 0}/${event().max_attendees}`}</span>
                                        </div>
                                    </div>

                                    <Show when={event().costs_released && isAttending()}>
                                        <div class="liquid-container p-3 mt-3 flex-between align-center">
                                            <div>
                                                <strong>Event finances are ready</strong>
                                                <p class="small-text text-muted m-0">View your charges and any reimbursements for this event.</p>
                                            </div>
                                            <button class="small-btn primary" onClick={() => navigate(`/settlement/${event().id}`)}>
                                                <FaSolidPoundSign /> View breakdown
                                            </button>
                                        </div>
                                    </Show>

                                    <div class="liquid-container event-details-content">
                                        <div class="description-section">
                                            <h3 class="section-title"><FaSolidFileLines /> Description</h3>
                                            <div class="description-text">
                                                <Markdown content={event().description || 'No description provided.'} />
                                            </div>
                                        </div>

                                        <div class="attendees-section">
                                            <h3 class="section-title"><FaSolidUsers /> Attendees ({attendees()?.length || 0})</h3>
                                            <div class="attendee-list-modern" classList={{ expanded: isAttendeesExpanded() }}>
                                                <For each={attendees()}>
                                                    {(a) => (
                                                        <div class="attendee-row">
                                                            <Avatar user={a} classes="mini" />
                                                            <div class="attendee-info">
                                                                <span class="attendee-name">{a.first_name} {a.last_name}</span>
                                                                <Show when={a.is_instructor}>
                                                                    <span class="badge success">Coach</span>
                                                                </Show>
                                                                <Show when={canManage() && a.has_dietary_info && a.dietary_info_details}>
                                                                    <span class="attendee-dietary-info">Dietary: {a.dietary_info_details}</span>
                                                                </Show>
                                                            </div>
                                                        </div>
                                                    )}
                                                </For>
                                            </div>

                                            <Show when={(attendees()?.length || 0) > 6}>
                                                <button class="expand-attendees-btn" onClick={() => setIsAttendeesExpanded(!isAttendeesExpanded())}>
                                                    {isAttendeesExpanded() ? 'Show Less' : `Show All (${attendees()?.length})`}
                                                </button>
                                            </Show>
                                        </div>

                                    </div>



                                    <div class="event-actions-container">
                                        <Show when={event().enable_waitlist && Number(waitlistInfo()?.count || 0) > 0}>
                                            <div class="action-notice waitlist-count-notice">
                                                <FaSolidUsers />
                                                <p>{waitlistInfo()?.count} {Number(waitlistInfo()?.count) === 1 ? 'person is' : 'people are'} on the waitlist.</p>
                                                <Show when={isOnWaitlist() && waitlistInfo()?.position}>
                                                    <p>You are #{waitlistInfo()?.position} in the queue.</p>
                                                </Show>
                                            </div>
                                        </Show>
                                        <Show when={debtStatus()?.restricted && !(allowFreeSignupsInDebt() && Number(event().upfront_cost) === 0)}>
                                            <div class="liquid-container debt-restriction-notice">
                                                <strong>Banned from joining events</strong>
                                                <p>Your debt grace period has expired. Contact the finance officer to discuss a manageable repayment timeline.</p>
                                                <button class="small-btn primary" disabled={isLoadingDebtContact()} onClick={openDebtContact}>
                                                    {isLoadingDebtContact() ? 'Loading contact…' : 'Discuss a repayment plan'}
                                                </button>
                                            </div>
                                        </Show>
                                        <Show when={freeSessionsNotice()}>
                                            {(message) => (
                                                <div class="action-notice">
                                                    <FaSolidCircleInfo />
                                                    <p>{message()}</p>
                                                </div>
                                            )}
                                        </Show>
                                        <Show when={joinButtonInfo().message}>
                                            <div class="action-notice">
                                                <FaSolidCircleInfo />
                                                <p>{joinButtonInfo().message}</p>
                                            </div>
                                        </Show>

                                        <div class="event-actions">
                                            <Show when={userStatus()} fallback={
                                                <div class="auth-actions" style="display: flex; gap: 1rem; width: 100%;">
                                                    <button class="primary" style="flex: 1;" onClick={() => navigate('/login')}>Sign In</button>
                                                    <button class="secondary" style="flex: 1;" onClick={() => navigate('/signup')}>Sign Up</button>
                                                </div>
                                            }>
                                                <button
                                                    class={joinButtonInfo().class}
                                                    onClick={joinButtonInfo().action}
                                                    disabled={joinButtonInfo().disabled}
                                                >
                                                    {joinButtonInfo().text}
                                                </button>
                                            </Show>

                                            <Show when={canManage()}>
                                                <button class="secondary" onClick={() => navigate(`/admin/event/${event().id}`)}>
                                                    <FaSolidGear /> Edit
                                                </button>
                                            </Show>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                    </Show>

                </div>
            </div>
            <Modal isOpen={isDebtContactOpen()} onClose={() => setIsDebtContactOpen(false)} title="Contact the finance officer">
                <Show when={debtContact()}>
                    <div class="modern-form">
                        <p>Message {debtContact()!.first_name} {debtContact()!.last_name} ({debtContact()!.role_name}) to agree a realistic timeline for repaying your balance.</p>
                        <label>Edit your message
                            <textarea rows={5} value={debtContactMessage()} onInput={event => setDebtContactMessage(event.currentTarget.value)} />
                        </label>
                        <Show when={whatsappUrl()} fallback={
                            <a class="button primary full-width" href={`mailto:${debtContact()!.email}?subject=${encodeURIComponent('Debt repayment plan')}&body=${encodeURIComponent(debtContactMessage())}`}>
                                Email {debtContact()!.first_name}
                            </a>
                        }>
                            <a class="button primary full-width" href={whatsappUrl()!} target="_blank" rel="noopener noreferrer">
                                Open WhatsApp
                            </a>
                        </Show>
                    </div>
                </Show>
            </Modal>
        </Portal>
    );
}