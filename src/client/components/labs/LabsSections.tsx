import { For, onCleanup, onMount } from "solid-js";

/**
 * Landing sections below the hero.
 *
 * Borrows the reference's rhythm — centred headings, generous spacing, tilted
 * cards, pill filters, a big statement block, a connect block and a giant
 * closing wordmark — with kayaking-specific copy and imagery.
 */

const FEATURED = [
    {
        title: "Chill",
        body: "Gentle evening paddles and pool sessions for anyone who fancies a calm start.",
        href: "/signup",
        image: "/api/files/1/download?view=true",
        tone: "mint",
    },
    {
        title: "River Trips",
        body: "Weekend runs on the Wear, the Tees and the Scottish Highlands with the club fleet.",
        href: "/events",
        image: "/api/files/2/download?view=true",
        tone: "blue",
    },
    {
        title: "Competition",
        body: "White Water Racing, Canoe Polo, Slalom and Freestyle with the club teams.",
        href: "/exec",
        image: "/api/files/3/download?view=true",
        tone: "pink",
    },
];

const FILTERS = [
    { label: "All", href: "#experiments" },
    { label: "Paddle", href: "#experiments" },
    { label: "Compete", href: "#experiments" },
    { label: "Explore", href: "#location" },
    { label: "Learn", href: "#connect" },
];

const SHAPES = [
    { tone: "var(--color-accent-mint)", size: 260, top: "6%", left: "2%" },
    { tone: "var(--color-accent-pink)", size: 300, top: "44%", left: "72%" },
    { tone: "var(--color-accent-yellow)", size: 210, top: "62%", left: "8%" },
];

const MAP_SRC =
    "https://www.google.com/maps/embed?pb=!1m14!1m8!1m3!1d4603.299914236021!2d-1.559015!3d54.768541!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x487e87002bb2c4ad%3A0xdaca718450a9120f!2sDurham%20University%20Canoe%20Club!5e0!3m2!1sen!2suk!4v1763136022459!5m2!1sen!2suk";

interface LabsSectionsProps {
    maidenCastle?: string;
    boathouse?: string;
}

export default function LabsSections(props: LabsSectionsProps) {
    let statement: HTMLHeadingElement | undefined;
    const shapeNodes: HTMLElement[] = [];

    onMount(() => {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const amplitude = reduced ? 8 : 26;

        let frame = 0;
        let lastTint = 0;

        const tint = () => {
            if (!statement || document.hidden) return;
            const box = statement.getBoundingClientRect();

            for (const node of shapeNodes) {
                const shape = node.getBoundingClientRect();
                const overlaps =
                    shape.right > box.left &&
                    shape.left < box.right &&
                    shape.bottom > box.top &&
                    shape.top < box.bottom;

                if (overlaps) {
                    const tone = getComputedStyle(node).getPropertyValue("--shape-colour").trim();
                    // Blend only 14% so contrast is never compromised.
                    statement.style.color = `color-mix(in srgb, var(--color-text) 86%, ${tone})`;
                    return;
                }
            }

            statement.style.color = "";
        };

        const animate = (time: number) => {
            shapeNodes.forEach((node, index) => {
                const phase = index * 2.1;
                const x = Math.sin(time / 4200 + phase) * amplitude;
                const y = Math.cos(time / 5200 + phase) * amplitude * 0.8;
                const rotate = Math.sin(time / 6000 + phase) * (reduced ? 1 : 4);
                node.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${rotate}deg)`;
            });

            if (time - lastTint > 150) {
                lastTint = time;
                tint();
            }

            frame = requestAnimationFrame(animate);
        };

        frame = requestAnimationFrame(animate);
        onCleanup(() => cancelAnimationFrame(frame));
    });

    return (
        <div class="labs-sections">
            <section class="labs-section labs-featured" id="experiments">
                <h2 class="labs-section__title">Choose your water</h2>
                <p class="labs-section__lede">
                    Three ways in, whether you want a quiet evening on the river or a bib at a race.
                </p>

                <div class="labs-featured__track">
                    <For each={FEATURED}>
                        {(card, index) => (
                            <article
                                class={`labs-feature-card labs-feature-card--${card.tone}`}
                                style={{ "--tilt": `${(index() - 1) * 2}deg` }}
                            >
                                <div class="labs-feature-card__media">
                                    <img src={card.image} alt="" loading="lazy" />
                                </div>
                                <div class="labs-feature-card__body">
                                    <h3>{card.title}</h3>
                                    <p>{card.body}</p>
                                    <a class="labs-feature-card__link" href={card.href}>
                                        Learn more <span aria-hidden="true">→</span>
                                    </a>
                                </div>
                            </article>
                        )}
                    </For>
                </div>
            </section>

            <nav class="labs-filters" aria-label="Explore by discipline">
                <For each={FILTERS}>
                    {(filter, index) => (
                        <a class={`labs-filters__pill ${index() === 0 ? "is-active" : ""}`} href={filter.href}>
                            {filter.label}
                        </a>
                    )}
                </For>
            </nav>

            <section class="labs-statement" aria-labelledby="labs-statement-title">
                <For each={SHAPES}>
                    {(shape) => (
                        <span
                            class="labs-statement__shape"
                            aria-hidden="true"
                            ref={(node) => shapeNodes.push(node)}
                            style={{
                                "--shape-colour": shape.tone,
                                "--shape-size": `${shape.size}px`,
                                "--shape-top": shape.top,
                                "--shape-left": shape.left,
                            }}
                        />
                    )}
                </For>

                <p class="labs-statement__eyebrow">Durham University Canoe Club</p>
                <h2 class="labs-statement__text" id="labs-statement-title" ref={statement}>
                    Twenty-one years on the Wear, and still the friendliest club on the water. Come and
                    find your first rapid with us.
                </h2>
            </section>

            <section class="labs-section labs-location" id="location">
                <h2 class="labs-section__title">Where to find us</h2>
                <p class="labs-section__lede">
                    The boathouse sits on the Wear at Maiden Castle, a short walk from the city centre.
                </p>

                <div class="labs-location__grid">
                    <div class="labs-location__map">
                        <iframe src={MAP_SRC} title="Map to the boathouse" loading="lazy" />
                    </div>
                    <div class="labs-location__photos">
                        <img
                            src={props.maidenCastle || "/api/files/2/download?view=true"}
                            alt="Maiden Castle entrance"
                            loading="lazy"
                        />
                        <img
                            src={props.boathouse || "/api/files/3/download?view=true"}
                            alt="Path to the boathouse"
                            loading="lazy"
                        />
                    </div>
                </div>
            </section>

            <section class="labs-connect" id="connect">
                <h2 class="labs-connect__title">
                    Stay connected for early access
                    <br />
                    to our trips and sessions
                </h2>

                <div class="labs-connect__actions">
                    <a class="labs-connect__pill labs-connect__pill--solid" href="/signup">
                        Join the club
                    </a>
                    <a class="labs-connect__pill" href="/events">
                        See the calendar
                    </a>
                </div>

                <div class="labs-connect__socials">
                    <a href="https://www.instagram.com/durhamuniversitycanoe/" target="_blank" rel="noopener noreferrer" aria-label="Instagram">
                        ig
                    </a>
                    <a href="mailto:canoe.club@durham.ac.uk" aria-label="Email the club">
                        @
                    </a>
                    <a href="/exec" aria-label="Meet the exec">
                        ex
                    </a>
                </div>

                <p class="labs-connect__note">
                    Boathouse at Maiden Castle, Durham · canoe.club@durham.ac.uk
                </p>
            </section>

            <section class="labs-shapes" aria-hidden="true">
                <div class="labs-shapes__row">
                    <span class="labs-shapes__item labs-shapes__item--mint" />
                    <span class="labs-shapes__item labs-shapes__item--pink" />
                    <span class="labs-shapes__item labs-shapes__item--orange" />
                    <span class="labs-shapes__item labs-shapes__item--blue" />
                    <span class="labs-shapes__item labs-shapes__item--yellow" />
                </div>
                <div class="labs-shapes__wordmark">DUCC</div>
            </section>
        </div>
    );
}
