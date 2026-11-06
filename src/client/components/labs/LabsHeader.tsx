import { For, createSignal, onCleanup, onMount } from "solid-js";
import { FaBrandsInstagram, FaSolidEnvelope, FaSolidUser } from "solid-icons/fa";

/**
 * Google Labs-style header.
 *
 * Mirrors the reference structure: a fixed 3-column grid (brand / centred links
 * / circular icon buttons) with five stacked, gradient-masked blur layers
 * standing in for a solid background, plus floating shapes that expand behind
 * the full-screen mobile menu.
 */

const LINKS = [
    { label: "About", href: "#about" },
    { label: "Events", href: "/events" },
    { label: "Stay connected", href: "#stay-connected" },
];

interface LabsHeaderProps {
    /** True when the header sits over the dark hero (light text + scrim). */
    onDark?: boolean;
}

export default function LabsHeader(props: LabsHeaderProps) {
    const [open, setOpen] = createSignal(false);
    const [scrolled, setScrolled] = createSignal(false);

    onMount(() => {
        const onScroll = () => setScrolled(window.scrollY > 16);
        onScroll();
        window.addEventListener("scroll", onScroll, { passive: true });
        onCleanup(() => window.removeEventListener("scroll", onScroll));
    });

    onMount(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setOpen(false);
        };
        window.addEventListener("keydown", onKey);
        onCleanup(() => window.removeEventListener("keydown", onKey));
    });

    return (
        <header
            class="labs-header"
            classList={{
                "is-scrolled": scrolled(),
                "is-open": open(),
                "is-on-dark": Boolean(props.onDark),
            }}
            data-open={open()}
        >
            <nav class="labs-header__nav" aria-label="Main navigation">
                <div class="labs-header__blur" aria-hidden="true">
                    <For each={[1, 2, 3, 4, 5]}>
                        {(n) => <span class={`labs-header__blur-layer labs-header__blur-layer--${n}`} />}
                    </For>
                </div>

                <a class="labs-header__brand" href="/" aria-label="DUCC home" onClick={() => setOpen(false)}>
                    <img class="labs-header__mark" src="/images/icons/kayaking.svg" alt="" width="26" height="26" />
                    <span class="labs-header__wordmark">DUCC</span>
                </a>

                <ul class="labs-header__links">
                    <For each={LINKS}>
                        {(link) => (
                            <li>
                                <a href={link.href} onClick={() => setOpen(false)}>
                                    {link.label}
                                </a>
                            </li>
                        )}
                    </For>
                </ul>

                <ul class="labs-header__socials">
                    <li>
                        <a
                            href="https://www.instagram.com/durhamuniversitycanoe/"
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Instagram (opens in a new tab)"
                        >
                            <FaBrandsInstagram />
                        </a>
                    </li>
                    <li>
                        <a href="mailto:canoe.club@durham.ac.uk" aria-label="Email the club">
                            <FaSolidEnvelope />
                        </a>
                    </li>
                    <li>
                        <a href="/profile" aria-label="Your profile">
                            <FaSolidUser />
                        </a>
                    </li>
                </ul>

                <button
                    class="labs-header__menu-button"
                    type="button"
                    aria-label={open() ? "Close menu" : "Open menu"}
                    aria-expanded={open()}
                    onClick={() => setOpen((value) => !value)}
                >
                    <span class="labs-header__menu-icon labs-header__menu-icon--open" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                    </span>
                    <span class="labs-header__menu-icon labs-header__menu-icon--close" aria-hidden="true">
                        <span />
                        <span />
                    </span>
                </button>
            </nav>

            <div class="labs-header__mobile" aria-hidden={!open()}>
                <ul>
                    <For each={LINKS}>
                        {(link) => (
                            <li>
                                <a href={link.href} onClick={() => setOpen(false)}>
                                    {link.label}
                                </a>
                            </li>
                        )}
                    </For>
                </ul>
            </div>

            <div class="labs-header__shapes" aria-hidden="true">
                <span class="labs-header__shape labs-header__shape--hexagon">
                    <svg viewBox="0 0 100 88" class="labs-shape labs-shape--hexagon">
                        <polygon points="25,2 75,2 98,44 75,86 25,86 2,44" />
                    </svg>
                </span>
                <span class="labs-header__shape labs-header__shape--circle">
                    <svg viewBox="0 0 100 100" class="labs-shape labs-shape--circle">
                        <circle cx="50" cy="50" r="48" />
                    </svg>
                </span>
                <span class="labs-header__shape labs-header__shape--square">
                    <svg viewBox="0 0 100 100" class="labs-shape labs-shape--square">
                        <rect x="2" y="2" width="96" height="96" rx="18" />
                    </svg>
                </span>
            </div>
        </header>
    );
}
