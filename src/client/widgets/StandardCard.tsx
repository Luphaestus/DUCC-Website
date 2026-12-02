import { useNavigate } from "@solidjs/router";
import {
    FaSolidCheck, FaSolidLocationDot, FaSolidClock, FaSolidUsers, FaSolidPoundSign
} from 'solid-icons/fa';
import { Tag } from './Tag';
import { Show, For } from "solid-js";
import { useAuth } from "@/stores/auth";
import { underline } from "ansi-colors";

export interface EventData {
    id: number;
    start: string | Date;
    end: string | Date;
    status?: string;
    is_canceled: boolean;
    tags?: any[];
    is_offsite: boolean;
    image_url?: string;
    title: string;
    attendee_count?: number | string;
    coach_count?: number | string;
    max_attendees: number;
    enable_waitlist: boolean;
    signup_required?: boolean;
    requires_coach?: boolean;
    upfront_cost: number;
    can_attend?: boolean;
    can_attend_reason?: string | null;
    has_coach?: boolean;
    is_attending?: boolean;
    location?: string;
}

export function StandardCard(props: { event: EventData, paused?: boolean }) {
    const navigate = useNavigate();
    const { user } = useAuth();

    const startDate = () => new Date(props.event.start);
    const endDate = () => new Date(props.event.end);
    const isPast = () => endDate() < new Date();
    const isCanceled = () => props.event.is_canceled;
    const isStarted = () => new Date() >= startDate() && !isPast();
    const isCurrent = () => {
        const now = new Date();
        return now >= startDate() && now <= endDate() && !isCanceled();
    };

    const progress = () => {
        if (!isCurrent()) return 0;
        const now = new Date().getTime();
        const start = startDate().getTime();
        const end = endDate().getTime();
        return Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
    };

    const timeOptions: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true };
    const startTime = () => startDate().toLocaleTimeString('en-UK', timeOptions);
    const endTime = () => endDate().toLocaleTimeString('en-UK', timeOptions);

    const imageUrl = () => props.event.image_url || '/api/files/1/download?view=true';

    const count = () => props.event.attendee_count !== undefined ? Number(props.event.attendee_count) : 0;
    const max = () => props.event.max_attendees;
    const attendanceDisplay = () => max() > 0 ? `${count()}/${max()}` : `${count()}/∞`;
    const attendanceTitle = () => max() > 0 ? `${count()}/${max()} Attending` : `${count()} / Unlimited Attending`;

    const isFull = () => max() > 0 && count() >= max();
    const isWaitlistActive = () => isFull() && props.event.enable_waitlist;
    const isAttending = () => !!props.event.is_attending;

    const needsCoach = () => {
        const req = props.event.requires_coach === undefined ? true : !!props.event.requires_coach;
        const hasCoach = props.event.has_coach !== undefined
            ? props.event.has_coach
            : Number(props.event.coach_count || 0) > 0;
        return req && !hasCoach;
    };

    // Visible only to coaches or users already signed up for this event
    const showNoCoachBadge = () => !isCanceled() && !isPast() && needsCoach() && (!!user()?.is_instructor || isAttending());

    const customStatus = () => {
        const s = props.event.status?.trim();
        if (!s || ['confirmed', 'pending', 'scheduled'].includes(s.toLowerCase())) return null;
        return s;
    };

    const formatReasonLabel = (reason?: string | null): string | null => {
        if (!reason) return null;
        const r = reason.trim();
        if (r === 'Already attending') return null;
        if (r === 'No coach attending') return null; // Handled exclusively by showNoCoachBadge
        if (r === 'Event is full') return isWaitlistActive() ? null : 'Full';
        if (r === 'Signup is not required for this event') return 'No Signup';
        if (r === 'Event has started') return 'In Progress';
        if (r === 'Event has ended') return 'Ended';
        if (r === 'Legal info incomplete') return 'Legal Info Needed';
        if (r === 'Outstanding debts') return 'Debt Limit';
        if (r === 'No free sessions remaining') return 'Members Only';
        if (r === 'User not authenticated') return 'Sign In Required';
        return r;
    };

    const statusBadge = (): { label: string; variant: 'error' | 'warning' | 'neutral' } | null => {
        if (isCanceled()) return { label: 'Canceled', variant: 'error' };
        if (isPast()) return { label: 'Ended', variant: 'neutral' };
        if (isStarted() && !isAttending()) return { label: 'In Progress', variant: 'neutral' };
        if (isAttending()) return null;

        if (isFull()) {
            return isWaitlistActive()
                ? { label: 'Waitlist', variant: 'warning' }
                : { label: 'Full', variant: 'neutral' };
        }

        if (props.event.can_attend === false) {
            const label = formatReasonLabel(props.event.can_attend_reason);
            if (!label) return null;
            const isWarning = ['Legal Info Needed', 'Debt Limit', 'Members Only'].includes(label);
            return { label, variant: isWarning ? 'warning' : 'neutral' };
        }

        return null;
    };

    // Only grey out full/unavailable events when the user is NOT already signed up
    const isGreyedOut = () => {
        if (isAttending()) return false;
        if (isFull() && !isWaitlistActive()) {
            return true;
        }
        if (props.event.can_attend === false && props.event.attendee_count != 0) {
            if (props.event.can_attend_reason == "Sign in to join")
                return false;
            
            // Don't grey out non-coaches solely because no coach has signed up yet
            if (props.event.can_attend_reason === 'No coach attending') return false;
            return true;
        }
        return false;
    };

    return (
        <div
            class="liquid-container"
            classList={{
                'event-card': true,
                'past-event': isPast(),
                'canceled-event': isCanceled(),
                'in-progress': isCurrent(),
                'waitlist-active': isWaitlistActive(),
                'unavailable-event': isGreyedOut()
            }}
            style={{ "--progress": `${progress()}%` }}
            onClick={() => navigate(`/event/${props.event.id}${location.search}`)}
            role="button"
            tabindex="0"
            {...{ paused: props.paused } as any}
        >
            <Show when={isCurrent()}>
                <div class="event-progress-bar">
                    <div class="progress-fill" style={{ width: `${progress()}%` }}></div>
                </div>
            </Show>
            <div class="event-image-container">
                <div class="event-image event-image-header" style={{ "--event-image-url": `url('${imageUrl()}')` }}></div>
                <div class="image-overlay"></div>
                <div class="event-image-content">
                    <div class="event-tags">
                        <Show when={props.event.is_offsite}>
                            {(tag) => <Tag name={"External"} color={'red'} />}
                        </Show>
                        <For each={props.event.tags || []}>
                            {(tag) => <Tag name={tag.name} color={tag.color} />}
                        </For>
                    </div>
                    <h3 class={`event-title-bold ${isCanceled() ? 'strikethrough error' : ''}`}>
                        {props.event.title || 'Untitled Event'}
                    </h3>
                </div>
            </div>

            <div class="event-card-content">
                <div class="event-info-block">
                    <div class="info-item time">
                        <FaSolidClock />
                        <span>{startTime()} - {endTime()}</span>
                    </div>
                    <div class="info-item location">
                        <FaSolidLocationDot />
                        <span>{props.event.location || 'Location TBD'}</span>
                    </div>
                    <Show when={props.event.upfront_cost > 0}>
                        <div class="info-item cost" title="Upfront Cost">
                            <FaSolidPoundSign />
                            <span>£{props.event.upfront_cost.toFixed(2)}</span>
                        </div>
                    </Show>
                </div>

                <div class="card-footer">
                    <div class="footer-left">
                        <div class="attendance-count" classList={{ highlight: isWaitlistActive() }} title={attendanceTitle()}>
                            <FaSolidUsers /> <span>{attendanceDisplay()}</span>
                        </div>
                        <Show when={isAttending()}>
                            <div class="attendance-status">
                                <FaSolidCheck /> Attending
                            </div>
                        </Show>
                    </div>
                    <div class="footer-right" style={{ display: 'flex', gap: '0.4rem', 'align-items': 'center' }}>
                        <Show when={showNoCoachBadge()}>
                            <span class="status-badge error">No Coach</span>
                        </Show>
                        <Show when={!isCanceled() && !isPast() && customStatus()}>
                            {(label) => <span class="status-badge warning">{label()}</span>}
                        </Show>
                        <Show when={statusBadge()}>
                            {(badge) => (
                                <span class={`status-badge ${badge().variant}`}>{badge().label}</span>
                            )}
                        </Show>
                    </div>
                </div>
            </div>
        </div>
    );
}