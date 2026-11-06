import { For, createSignal, onCleanup, onMount } from "solid-js";
import { apiRequest } from "@/utils/api";

/**
 * Google Labs-style featured hero.
 *
 * One full-bleed image per slide, a centred display line, one cream pill CTA,
 * thin progress dots and circular arrows at the bottom edges.
 *
 * Slide change: the incoming image is revealed through a small centred kayak
 * mask that grows, overshoots, settles, then expands to fill the viewport while
 * the outgoing image stays visible behind it.
 */

const DURATION = 4500;
const REVEAL_MS = 2200;

const FALLBACK_IMAGES = [
    "/api/files/2/download?view=true",
    "/api/files/3/download?view=true",
    "/images/misc/share-week-watermark.png",
];

const CAPTIONS = [
    {
        title: "Paddle.",
        subtitle: "Weekly sessions on the Wear and Tees, plus pool training through the winter.",
        cta: "Join the club",
        href: "/signup",
    },
    {
        title: "Compete.",
        subtitle: "White Water Racing, Canoe Polo, Slalom and Freestyle, all year round.",
        cta: "Meet the teams",
        href: "/exec",
    },
    {
        title: "Explore.",
        subtitle: "Weekend missions across the UK and an annual trip to the Alps.",
        cta: "See the calendar",
        href: "/events",
    },
];

export default function LabsHero() {
    const [images, setImages] = createSignal<string[]>(FALLBACK_IMAGES);
    const [index, setIndex] = createSignal(0);
    const [previous, setPrevious] = createSignal(-1);
    const [revealing, setRevealing] = createSignal(false);
    const [progress, setProgress] = createSignal(0);
    const [paused, setPaused] = createSignal(false);

    let elapsed = 0;
    let last = 0;
    let frame = 0;
    let revealTimer: ReturnType<typeof setTimeout> | undefined;

    const count = () => images().length;
    const caption = (i: number) => CAPTIONS[i % CAPTIONS.length];

    const goTo = (next: number) => {
        const total = count();
        if (total < 2) return;
        const normalized = ((next % total) + total) % total;
        if (normalized === index()) return;

        setPrevious(index());
        setIndex(normalized);
        setRevealing(true);
        elapsed = 0;
        setProgress(0);

        if (revealTimer) clearTimeout(revealTimer);
        revealTimer = setTimeout(() => {
            setRevealing(false);
            setPrevious(-1);
        }, REVEAL_MS);
    };

    const step = (now: number) => {
        if (!last) last = now;
        const delta = Math.min(now - last, 64);
        last = now;

        if (!paused() && !document.hidden) {
            elapsed += delta;
            if (elapsed >= DURATION) {
                goTo(index() + 1);
            } else {
                setProgress(elapsed / DURATION);
            }
        }

        frame = requestAnimationFrame(step);
    };

    onMount(() => {
        frame = requestAnimationFrame(step);

        apiRequest("GET", "/api/slides/images")
            .then((data) => {
                const fetched: string[] = data?.images?.filter(Boolean) ?? [];
                if (fetched.length > 0) {
                    setImages(fetched.slice(0, 6));
                    setIndex(0);
                    setPrevious(-1);
                    elapsed = 0;
                    setProgress(0);
                }
            })
            .catch(() => {
                /* keep the fallback images */
            });

        onCleanup(() => {
            cancelAnimationFrame(frame);
            if (revealTimer) clearTimeout(revealTimer);
        });
    });

    return (
        <section
            class="labs-hero"
            aria-roledescription="carousel"
            aria-label="Club highlights"
            onPointerEnter={() => setPaused(true)}
            onPointerLeave={() => setPaused(false)}
        >
            <div class="labs-hero__stage">
                <For each={images()}>
                    {(src, i) => (
                        <div
                            class="labs-hero__slide"
                            classList={{
                                "is-active": i() === index(),
                                "is-previous": i() === previous() && revealing(),
                                "is-revealing": i() === index() && revealing(),
                            }}
                            aria-hidden={i() !== index()}
                        >
                            {/* The text lives inside the masked wrapper so the
                                kayak wipe crops image and type together, and the
                                outgoing slide's text stays visible outside it. */}
                            <div class="labs-hero__media-wrap">
                                <img class="labs-hero__media" src={src} alt="" draggable={false} />
                                <div class="labs-hero__gradient" aria-hidden="true" />

                                <div class="labs-hero__text">
                                    <h2 class="labs-hero__heading">{caption(i()).title}</h2>
                                    <p class="labs-hero__subheading">{caption(i()).subtitle}</p>
                                    <a class="labs-hero__cta" href={caption(i()).href}>
                                        <span>{caption(i()).cta}</span>
                                    </a>
                                </div>
                            </div>
                        </div>
                    )}
                </For>
            </div>

            <div class="labs-hero__controls">
                <button
                    type="button"
                    class="labs-hero__arrow labs-hero__arrow--prev"
                    aria-label="Previous slide"
                    onClick={() => goTo(index() - 1)}
                >
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M15 5 8 12l7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                </button>

                <div class="labs-hero__progress-group" role="tablist" aria-label="Choose slide">
                    <For each={images()}>
                        {(_, i) => (
                            <button
                                type="button"
                                role="tab"
                                class="labs-hero__progress"
                                classList={{ "is-active": i() === index() }}
                                aria-selected={i() === index()}
                                aria-label={`Slide ${i() + 1} of ${count()}`}
                                onClick={() => goTo(i())}
                            >
                                <span class="labs-hero__progress-track" aria-hidden="true" />
                                <span
                                    class="labs-hero__progress-fill"
                                    aria-hidden="true"
                                    style={{ width: i() === index() ? `${Math.round(progress() * 100)}%` : "0%" }}
                                />
                            </button>
                        )}
                    </For>
                </div>

                <button
                    type="button"
                    class="labs-hero__arrow labs-hero__arrow--next"
                    aria-label="Next slide"
                    onClick={() => goTo(index() + 1)}
                >
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M15 5 8 12l7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                </button>
            </div>
        </section>
    );
}
