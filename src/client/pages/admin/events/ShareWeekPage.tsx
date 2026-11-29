import { createEffect, createMemo, createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useSearchParams } from "@solidjs/router";
import PageTitle from "@/components/PageTitle";
import { useNotifications } from "@/stores/notifications";

interface ImageLayer {
    id: string;
    name: string;
    src: string;
    x: number;        // center X in canvas px
    y: number;        // center Y in canvas px
    scale: number;    // width as % of panelWidth
    rotation: number; // degrees (-180 to 180)
    opacity: number;  // 0 to 1
    zIndex: number;   // 0 = behind wave, 2-9 = between wave & cards, 11+ = above cards
    visible: boolean;
}

type BgLayoutType = 'wave' | 'diagonal' | 'gradient' | 'radial' | 'solid';
type CardColorMode = 'alternating' | 'primary-only' | 'secondary-only';
type HeaderFontStyle = 'condensed-italic' | 'condensed-bold' | 'modern-sans';
type FooterDisplayMode = 'auto' | 'always' | 'never';
type EditorTab = 'layers' | 'background' | 'cards' | 'events';

export default function ShareWeekPage() {
    const { notify } = useNotifications();
    const [searchParams, setSearchParams] = useSearchParams();
    const [weekOverrideDate, setWeekOverrideDate] = createSignal<string>(
        (searchParams.date as string) || ''
    );

    // Effective reference date: manual override -> URL query param -> today
    const date = createMemo(() => {
        const override = weekOverrideDate().trim();
        if (override) {
            const [y, m, d] = override.split('-').map(Number);
            if (y && m && d) return new Date(y, m - 1, d);
        }
        return new Date();
    });

    // Canvas dimensions & viewport preview scaling
    const [panelWidth, setPanelWidth] = createSignal(1080);
    const [panelHeight, setPanelHeight] = createSignal(1350);
    const [previewScale, setPreviewScale] = createSignal(0.52);
    const [zoomOverride, setZoomOverride] = createSignal<'auto' | number>('auto');

    // Two-stage overflow scales: padding shrinks first (1 -> 0.34), text shrinks second (1 -> 0.50)
    const [padScale, setPadScale] = createSignal(1);
    const [textScale, setTextScale] = createSignal(1);

    // Editor UI state
    const [isEditorOpen, setIsEditorOpen] = createSignal(false);
    const [activeTab, setActiveTab] = createSignal<EditorTab>('layers');

    // Header & Typography controls
    const [headerTitle, setHeaderTitle] = createSignal("Durham Uni Canoe Club");
    const [weekSubtitleOverride, setWeekSubtitleOverride] = createSignal("");
    const [headerFontStyle, setHeaderFontStyle] = createSignal<HeaderFontStyle>('condensed-italic');
    const [headerAlign, setHeaderAlign] = createSignal<'center' | 'left'>('center');
    const [headerTitleScale, setHeaderTitleScale] = createSignal(1.06);
    const [headerTitleColor, setHeaderTitleColor] = createSignal("#611c6b");
    const [headerSubtitleColor, setHeaderSubtitleColor] = createSignal("#2d0b34");

    // Background Layout controls
    const [bgLayout, setBgLayout] = createSignal<BgLayoutType>('wave');
    const [bgPrimaryColor, setBgPrimaryColor] = createSignal("#f5c6ff");
    const [bgSecondaryColor, setBgSecondaryColor] = createSignal("#d5e8ff");
    const [waveSplitPercent, setWaveSplitPercent] = createSignal(65); // % from top
    const [waveCurveDepth, setWaveCurveDepth] = createSignal(110);    // px wave amplitude
    const [waveFlip, setWaveFlip] = createSignal(false);
    const [gradientAngle, setGradientAngle] = createSignal(155);

    // Card Layout & Style controls
    const [cardColorMode, setCardColorMode] = createSignal<CardColorMode>('alternating');
    const [maxDayGap, setMaxDayGap] = createSignal(34);
    const [cardTextScale, setCardTextScale] = createSignal(1.12);
    const [cardRadius, setCardRadius] = createSignal(38);
    const [cardBorderWidth, setCardBorderWidth] = createSignal(5);
    const [cardShadow, setCardShadow] = createSignal<number>(0);
    const [showVerticalDivider, setShowVerticalDivider] = createSignal(true);
    const [timeDisplayFormat, setTimeDisplayFormat] = createSignal<'range' | 'start-only'>('range');
    const [stripWeekdayPrefix, setStripWeekdayPrefix] = createSignal(true);

    const [primaryCardBg, setPrimaryCardBg] = createSignal("#63206c");
    const [primaryCardText, setPrimaryCardText] = createSignal("#ffffff");
    const [primaryBorderStart, setPrimaryBorderStart] = createSignal("#f5d0fe");
    const [primaryBorderEnd, setPrimaryBorderEnd] = createSignal("#7ee8fa");

    const [secondaryCardBg, setSecondaryCardBg] = createSignal("#faf8fc");
    const [secondaryCardText, setSecondaryCardText] = createSignal("#63206c");
    const [secondaryBorderStart, setSecondaryBorderStart] = createSignal("#7e22ce");
    const [secondaryBorderEnd, setSecondaryBorderEnd] = createSignal("#0d5c63");

    // Space-aware bottom signup callout
    const [footerMode, setFooterMode] = createSignal<FooterDisplayMode>('auto');
    const [hasFooterSpace, setHasFooterSpace] = createSignal(true);
    const [signupText, setSignupText] = createSignal("Signups open at 17:00 · Book your spot at durhamunicanoe.co.uk");
    const [footerTextScale, setFooterTextScale] = createSignal(1.0);

    // Imported Image Layers & Interactive Canvas Drag/Resize state
    const [imageLayers, setImageLayers] = createSignal<ImageLayer[]>([]);
    const [selectedLayerId, setSelectedLayerId] = createSignal<string | null>(null);
    const [interactionState, setInteractionState] = createSignal<{
        mode: 'move' | 'resize';
        id: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        origScale: number;
    } | null>(null);

    // Event editing state
    const [eventTitleOverrides, setEventTitleOverrides] = createSignal<Record<number, string>>({});
    const [hiddenEventIds, setHiddenEventIds] = createSignal<number[]>([]);
    const [customEvents, setCustomEvents] = createSignal<any[]>([]);
    const [nextCustomEventId, setNextCustomEventId] = createSignal(1_000_000);
    const [exportScale, setExportScale] = createSignal<1 | 2>(1);

    let stageWrapperRef: HTMLDivElement | undefined;
    let captureAreaRef: HTMLDivElement | undefined;
    let pillsStackRef: HTMLDivElement | undefined;

    // Mon-Sat stay in their current week; Sunday (getDay() === 0) jumps forward to tomorrow's Monday (+1 day)
    const getMondayOfWeek = (d: Date) => {
        const monday = new Date(d);
        const day = d.getDay();
        const diff = day === 0 ? 1 : 1 - day;
        monday.setDate(d.getDate() + diff);
        monday.setHours(0, 0, 0, 0);
        return monday;
    };

    const formatInputDate = (d: Date) => {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    };

    const shiftTargetWeek = (deltaWeeks: number) => {
        const baseMonday = getMondayOfWeek(date());
        baseMonday.setDate(baseMonday.getDate() + deltaWeeks * 7);
        const nextStr = formatInputDate(baseMonday);
        setWeekOverrideDate(nextStr);
        setSearchParams({ date: nextStr });
    };

    const setTargetWeekFromInput = (value: string) => {
        setWeekOverrideDate(value);
        setSearchParams({ date: value || undefined });
    };

    const parseEventDate = (val: string | Date): Date => {
        if (val instanceof Date) return val;
        if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(val)) {
            return new Date(val.replace(' ', 'T'));
        }
        return new Date(val);
    };

    const formatDisplayEventTitle = (rawTitle: string): string => {
        const trimmed = (rawTitle || '').trim();
        if (!stripWeekdayPrefix()) return trimmed;
        const stripped = trimmed.replace(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+/i, '').trim();
        return stripped || trimmed;
    };

    // Month crossover detection across Mon-Sun of the target week
    const weekSpanInfo = createMemo(() => {
        const monday = getMondayOfWeek(date());
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);

        const startMonthShort = monday.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase();
        const endMonthShort = sunday.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase();
        const isCrossover = monday.getMonth() !== sunday.getMonth();

        return {
            monday,
            sunday,
            startMonthShort,
            endMonthShort,
            isCrossover,
        };
    });

    const [events] = createResource(date, async (d) => {
        const startOfWeek = getMondayOfWeek(d);
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);
        endOfWeek.setHours(23, 59, 59, 999);

        const params = new URLSearchParams({
            start: startOfWeek.toISOString(),
            end: endOfWeek.toISOString(),
        });

        const res = await apiRequest('GET', `/api/events/range?${params.toString()}`);

        return (res.events || [])
            .filter((e: any) => e.status !== 'pending' && !e.is_canceled)
            .sort((a: any, b: any) => parseEventDate(a.start).getTime() - parseEventDate(b.start).getTime());
    });

    const [savedThemeConfig] = createResource(async () => {
        try {
            const res = await apiRequest('GET', '/api/globals/ShareWeekThemeConfig');
            return res.res?.ShareWeekThemeConfig?.data || '';
        } catch {
            return '';
        }
    });

    const editableEvents = createMemo(() => {
        const merged = [...(events() || []), ...customEvents()];
        return merged.sort((a: any, b: any) => parseEventDate(a.start).getTime() - parseEventDate(b.start).getTime());
    });

    const visibleEvents = createMemo(() => {
        const hidden = new Set(hiddenEventIds());
        const overrides = eventTitleOverrides();

        return editableEvents()
            .filter((event: any) => !hidden.has(event.id))
            .map((event: any) => {
                const hasManualOverride = overrides[event.id] !== undefined && overrides[event.id].trim() !== '';
                const baseTitle = hasManualOverride ? overrides[event.id].trim() : formatDisplayEventTitle(event.title);
                return {
                    ...event,
                    title: baseTitle || event.title
                };
            });
    });

    const groupedEvents = createMemo(() => {
        const groups = new Map<string, {
            key: string;
            weekdayShort: string;
            dayNum: string;
            monthShort: string;
            isNewMonthStart: boolean;
            events: any[];
        }>();

        for (const event of visibleEvents() || []) {
            const start = parseEventDate(event.start);
            const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
            if (!groups.has(key)) {
                groups.set(key, {
                    key,
                    weekdayShort: start.toLocaleDateString('en-GB', { weekday: 'short' }).toUpperCase(),
                    dayNum: String(start.getDate()),
                    monthShort: start.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase(),
                    isNewMonthStart: start.getDate() === 1,
                    events: []
                });
            }
            groups.get(key)!.events.push(event);
        }

        return Array.from(groups.values());
    });

    const computedWeekSubtitle = createMemo(() => {
        if (weekSubtitleOverride().trim()) return weekSubtitleOverride().trim();
        const info = weekSpanInfo();
        if (info.isCrossover) {
            return `Week Of ${info.startMonthShort} ${info.monday.getDate()} – ${info.endMonthShort} ${info.sunday.getDate()}`;
        }
        return `Week Of ${info.startMonthShort} ${info.monday.getDate()}`;
    });

    const shouldRenderFooter = createMemo(() => {
        if (!signupText().trim()) return false;
        if (footerMode() === 'never') return false;
        if (footerMode() === 'always') return true;
        return hasFooterSpace();
    });

    const formatTime = (value: string | Date) => parseEventDate(value).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    });

    const formatEventTimeDisplay = (event: any) => {
        const startStr = formatTime(event.start);
        if (timeDisplayFormat() === 'start-only' || !event.end) return startStr;
        const endStr = formatTime(event.end);
        return startStr === endStr ? startStr : `${startStr}-${endStr}`;
    };

    // Dynamic SVG path for wave / diagonal backgrounds
    const waveSvgPath = createMemo(() => {
        const w = panelWidth();
        const h = panelHeight();
        const baseY = Math.round((waveSplitPercent() / 100) * h);
        const amp = waveCurveDepth();

        if (bgLayout() === 'diagonal') {
            const leftY = waveFlip() ? baseY + amp : baseY - amp;
            const rightY = waveFlip() ? baseY - amp : baseY + amp;
            return `M 0 ${leftY} L ${w} ${rightY} L ${w} ${h} L 0 ${h} Z`;
        }

        const dir = waveFlip() ? -1 : 1;
        const c1y = baseY - amp * dir;
        const c2y = baseY + amp * dir;
        const endY = baseY - Math.round(amp * 0.45 * dir);
        return `M 0 ${baseY + Math.round(amp * 0.35 * dir)} C ${Math.round(w * 0.3)} ${c1y}, ${Math.round(w * 0.68)} ${c2y}, ${w} ${endY} L ${w} ${h} L 0 ${h} Z`;
    });

    const canvasBackgroundStyle = createMemo(() => {
        const layout = bgLayout();
        if (layout === 'gradient') {
            return `linear-gradient(${gradientAngle()}deg, ${bgPrimaryColor()} 0%, ${bgSecondaryColor()} 100%)`;
        }
        if (layout === 'radial') {
            return `radial-gradient(circle at 50% 25%, ${bgPrimaryColor()} 0%, ${bgSecondaryColor()} 100%)`;
        }
        return bgPrimaryColor();
    });

    const headerFontFamily = createMemo(() => {
        if (headerFontStyle() === 'modern-sans') return '"Plus Jakarta Sans", Inter, sans-serif';
        if (headerFontStyle() === 'condensed-italic') return '"Anton", "Barlow Condensed", Impact, sans-serif';
        return '"Barlow Condensed", Impact, sans-serif';
    });

    // Two-stage fitting: shrink padding first, then text size only if still overflowing, plus auto-footer space check
    const fitContentToCanvas = () => {
        const canvasEl = captureAreaRef;
        const stackEl = pillsStackRef;
        if (!canvasEl || !stackEl) return;

        const MIN_PAD = 0.34;
        const MIN_TEXT = 0.50;

        // Measure only the actual cards + gaps so shadows extending outside the stack don't trigger false compression
        const getCardsNaturalHeight = () => {
            const cards = Array.from(stackEl.children) as HTMLElement[];
            if (cards.length === 0) return 0;
            const gap = parseFloat(getComputedStyle(stackEl).rowGap || getComputedStyle(stackEl).gap || '0') || 0;
            const cardsSum = cards.reduce((acc, el) => acc + el.offsetHeight, 0);
            return cardsSum + gap * Math.max(0, cards.length - 1);
        };

        const overflows = () => {
            const headerEl = canvasEl.querySelector('.canva-header') as HTMLElement | null;
            const headerH = headerEl ? headerEl.offsetHeight : 0;
            const style = getComputedStyle(canvasEl);
            const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
            return headerH + getCardsNaturalHeight() + padY > canvasEl.clientHeight + 1;
        };

        canvasEl.style.setProperty('--pad-scale', '1');
        canvasEl.style.setProperty('--text-scale', '1');

        let resolvedPad = 1;
        let resolvedText = 1;

        if (overflows()) {
            // Stage 1: Shrink padding down to MIN_PAD while keeping textScale = 1
            canvasEl.style.setProperty('--pad-scale', String(MIN_PAD));
            if (!overflows()) {
                let low = MIN_PAD;
                let high = 1.0;
                for (let i = 0; i < 10; i++) {
                    const mid = (low + high) / 2;
                    canvasEl.style.setProperty('--pad-scale', String(mid));
                    if (overflows()) high = mid;
                    else low = mid;
                }
                resolvedPad = Number(low.toFixed(3));
                canvasEl.style.setProperty('--pad-scale', String(resolvedPad));
            } else {
                // Stage 2: Padding is at MIN_PAD and still overflowing -> shrink text size
                resolvedPad = MIN_PAD;
                canvasEl.style.setProperty('--pad-scale', String(MIN_PAD));
                let low = MIN_TEXT;
                let high = 1.0;
                for (let i = 0; i < 10; i++) {
                    const mid = (low + high) / 2;
                    canvasEl.style.setProperty('--text-scale', String(mid));
                    if (overflows()) high = mid;
                    else low = mid;
                }
                resolvedText = Number(low.toFixed(3));
                canvasEl.style.setProperty('--text-scale', String(resolvedText));
            }
        }

        setPadScale(resolvedPad);
        setTextScale(resolvedText);

        // Measure leftover vertical space for the automatic bottom signup callout
        const headerEl = canvasEl.querySelector('.canva-header') as HTMLElement | null;
        const headerH = headerEl ? headerEl.offsetHeight : 0;
        const verticalPad = 56 * resolvedPad;
        const leftoverSpace = canvasEl.clientHeight - (headerH + stackEl.offsetHeight + verticalPad);
        setHasFooterSpace(leftoverSpace >= 74);
    };

    const recalculatePreviewScale = () => {
        const override = zoomOverride();
        if (override !== 'auto') {
            setPreviewScale(override);
            return;
        }

        if (isEditorOpen() && stageWrapperRef) {
            const rect = stageWrapperRef.getBoundingClientRect();
            const availW = Math.max(260, rect.width - 64);
            const availH = Math.max(300, rect.height - 64);
            setPreviewScale(Math.min(1, availW / panelWidth(), availH / panelHeight()));
            return;
        }

        const maxAvailableWidth = Math.max(300, window.innerWidth - 64);
        const maxAvailableHeight = Math.max(400, window.innerHeight - 230);
        setPreviewScale(Math.min(1, maxAvailableWidth / panelWidth(), maxAvailableHeight / panelHeight()));
    };

    createEffect(() => {
        groupedEvents();
        panelWidth();
        panelHeight();
        headerTitle();
        computedWeekSubtitle();
        headerTitleScale();
        headerFontStyle();
        maxDayGap();
        cardTextScale();
        footerTextScale();
        cardBorderWidth();
        footerMode();
        signupText();
        isEditorOpen();
        requestAnimationFrame(() => {
            recalculatePreviewScale();
            fitContentToCanvas();
        });
    });

    const [navOffsetTop, setNavOffsetTop] = createSignal(0);

    createEffect(() => {
        const footerEl = document.querySelector('footer:not(.canva-footer)') as HTMLElement | null;
        if (isEditorOpen()) {
            const navEl = document.querySelector('nav, .navbar, header:not(.studio-topbar)') as HTMLElement | null;
            const rect = navEl?.getBoundingClientRect();
            const bottom = rect && rect.height > 0 ? Math.max(0, Math.round(rect.bottom)) : 0;
            setNavOffsetTop(bottom);
            document.documentElement.style.overflow = 'hidden';
            document.body.style.overflow = 'hidden';
            if (footerEl) footerEl.style.display = 'none';
            requestAnimationFrame(recalculatePreviewScale);
        } else {
            document.documentElement.style.overflow = '';
            document.body.style.overflow = '';
            if (footerEl) footerEl.style.display = '';
        }
    });

    onCleanup(() => {
        document.documentElement.style.overflow = '';
        document.body.style.overflow = '';
        const footerEl = document.querySelector('footer:not(.canva-footer)') as HTMLElement | null;
        if (footerEl) footerEl.style.display = '';
    });

    // Pointer drag & corner-resize handlers for canvas layers
    const handleWindowPointerMove = (e: PointerEvent) => {
        const act = interactionState();
        if (!act) return;
        const scale = previewScale() || 1;
        const dx = (e.clientX - act.startClientX) / scale;
        const dy = (e.clientY - act.startClientY) / scale;

        if (act.mode === 'move') {
            updateImageLayer(act.id, {
                x: Math.round(act.origX + dx),
                y: Math.round(act.origY + dy),
            });
        } else {
            const deltaPct = ((dx + dy) * 0.5 / panelWidth()) * 200;
            const nextScale = Math.max(5, Math.min(250, Math.round(act.origScale + deltaPct)));
            updateImageLayer(act.id, { scale: nextScale });
        }
    };

    const handleWindowPointerUp = () => {
        if (interactionState()) {
            setInteractionState(null);
        }
    };

    // Keyboard nudging & deletion for selected canvas layer in Editor mode
    const handleKeyDown = (e: KeyboardEvent) => {
        if (!isEditorOpen()) return;
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

        const selId = selectedLayerId();
        if (!selId) {
            if (e.key === 'Escape') setIsEditorOpen(false);
            return;
        }

        const layer = imageLayers().find(l => l.id === selId);
        if (!layer) return;

        const step = e.shiftKey ? 15 : 2;
        if (e.key === 'ArrowLeft') { e.preventDefault(); updateImageLayer(selId, { x: layer.x - step }); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); updateImageLayer(selId, { x: layer.x + step }); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); updateImageLayer(selId, { y: layer.y - step }); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); updateImageLayer(selId, { y: layer.y + step }); }
        else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeImageLayer(selId); }
        else if (e.key === 'Escape') { setSelectedLayerId(null); }
    };

    onMount(() => {
        recalculatePreviewScale();
        requestAnimationFrame(fitContentToCanvas);
        window.addEventListener('resize', recalculatePreviewScale);
        window.addEventListener('pointermove', handleWindowPointerMove);
        window.addEventListener('pointerup', handleWindowPointerUp);
        window.addEventListener('keydown', handleKeyDown);
    });

    onCleanup(() => {
        window.removeEventListener('resize', recalculatePreviewScale);
        window.removeEventListener('pointermove', handleWindowPointerMove);
        window.removeEventListener('pointerup', handleWindowPointerUp);
        window.removeEventListener('keydown', handleKeyDown);
    });

    // Image Layer CRUD helpers
    const addImageLayersFromFiles = (files: FileList | null) => {
        if (!files || files.length === 0) return;
        Array.from(files).forEach((file, idx) => {
            const reader = new FileReader();
            reader.onload = () => {
                if (typeof reader.result === 'string') {
                    const id = `layer-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
                    const newLayer: ImageLayer = {
                        id,
                        name: file.name.replace(/\.[^.]+$/, '') || 'Imported Image',
                        src: reader.result,
                        x: Math.round(panelWidth() / 2),
                        y: Math.round(panelHeight() * 0.14),
                        scale: 80,
                        rotation: 0,
                        opacity: 0.35,
                        zIndex: 5,
                        visible: true,
                    };
                    setImageLayers(prev => [...prev, newLayer]);
                    setSelectedLayerId(id);
                }
            };
            reader.readAsDataURL(file);
        });
    };

    const addBlankUrlLayer = () => {
        const id = `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const newLayer: ImageLayer = {
            id,
            name: `Layer ${imageLayers().length + 1}`,
            src: '',
            x: Math.round(panelWidth() / 2),
            y: Math.round(panelHeight() * 0.14),
            scale: 80,
            rotation: 0,
            opacity: 0.35,
            zIndex: 5,
            visible: true,
        };
        setImageLayers(prev => [...prev, newLayer]);
        setSelectedLayerId(id);
    };

    const duplicateImageLayer = (layer: ImageLayer) => {
        const id = `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const copy: ImageLayer = {
            ...layer,
            id,
            name: `${layer.name} Copy`,
            x: layer.x + 28,
            y: layer.y + 28,
        };
        setImageLayers(prev => [...prev, copy]);
        setSelectedLayerId(id);
    };

    const updateImageLayer = (id: string, updates: Partial<ImageLayer>) => {
        setImageLayers(prev => prev.map(layer => layer.id === id ? { ...layer, ...updates } : layer));
    };

    const removeImageLayer = (id: string) => {
        setImageLayers(prev => prev.filter(layer => layer.id !== id));
        if (selectedLayerId() === id) setSelectedLayerId(null);
    };

    const startLayerInteraction = (e: PointerEvent, layer: ImageLayer, mode: 'move' | 'resize') => {
        if (!isEditorOpen()) return;
        e.preventDefault();
        e.stopPropagation();
        setSelectedLayerId(layer.id);
        setActiveTab('layers');
        setInteractionState({
            mode,
            id: layer.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            origX: layer.x,
            origY: layer.y,
            origScale: layer.scale,
        });
    };

    const selectedLayer = createMemo(() =>
        imageLayers().find(l => l.id === selectedLayerId()) || null
    );

    // Pixel-exact 1:1 export using an unscaled off-screen clone
    const handleDownloadJpg = async () => {
        const sourcePanel = captureAreaRef;
        if (!sourcePanel) return;

        const targetW = panelWidth();
        const targetH = panelHeight();
        const scale = exportScale();

        const offscreenHost = document.createElement('div');
        offscreenHost.style.position = 'fixed';
        offscreenHost.style.left = '-10000px';
        offscreenHost.style.top = '0';
        offscreenHost.style.width = `${targetW}px`;
        offscreenHost.style.height = `${targetH}px`;
        offscreenHost.style.overflow = 'hidden';
        offscreenHost.style.zIndex = '-1';
        offscreenHost.style.pointerEvents = 'none';

        const clone = sourcePanel.cloneNode(true) as HTMLDivElement;
        clone.style.transform = 'none';
        clone.style.width = `${targetW}px`;
        clone.style.height = `${targetH}px`;
        clone.style.margin = '0';

        // Remove interactive editor selection frames & handles from exported image
        clone.querySelectorAll('.editor-only-chrome').forEach(el => el.remove());
        clone.querySelectorAll('.is-selected-layer').forEach(el => el.classList.remove('is-selected-layer'));

        offscreenHost.appendChild(clone);
        document.body.appendChild(offscreenHost);

        try {
            const docFonts = (document as any).fonts;
            if (docFonts?.ready) {
                await docFonts.ready;
            }

            const images = Array.from(clone.querySelectorAll('img'));
            await Promise.all(images.map(async (img) => {
                if ('decode' in img) {
                    try { await img.decode(); } catch { }
                }
            }));

            const { default: html2canvas } = await import('html2canvas');
            const canvas = await html2canvas(clone, {
                scale,
                useCORS: true,
                allowTaint: false,
                backgroundColor: bgPrimaryColor(),
                width: targetW,
                height: targetH,
                windowWidth: targetW,
                windowHeight: targetH,
            });

            const link = document.createElement('a');
            const stamp = getMondayOfWeek(date()).toISOString().slice(0, 10);
            link.download = `ducc-share-week-${stamp}.jpg`;
            link.href = canvas.toDataURL('image/jpeg', 0.96);
            link.click();
        } catch (error) {
            console.error('Failed to export share panel as JPG', error);
            notify('Export Failed', 'Could not generate JPG image.', 'error');
        } finally {
            document.body.removeChild(offscreenHost);
        }
    };

    const updateEventTitle = (eventId: number, title: string) => {
        setEventTitleOverrides(prev => ({ ...prev, [eventId]: title }));
    };

    const toggleEventVisibility = (eventId: number, visible: boolean) => {
        setHiddenEventIds(prev => {
            const next = new Set(prev);
            if (visible) next.delete(eventId);
            else next.add(eventId);
            return Array.from(next);
        });
    };

    const resetCustomizations = () => {
        setPanelWidth(1080);
        setPanelHeight(1350);
        setHeaderTitle("Durham Uni Canoe Club");
        setWeekSubtitleOverride("");
        setHeaderFontStyle('condensed-italic');
        setHeaderAlign('center');
        setHeaderTitleScale(1.06);
        setHeaderTitleColor("#611c6b");
        setHeaderSubtitleColor("#2d0b34");
        setBgLayout('wave');
        setBgPrimaryColor("#f5c6ff");
        setBgSecondaryColor("#d5e8ff");
        setWaveSplitPercent(65);
        setWaveCurveDepth(110);
        setWaveFlip(false);
        setGradientAngle(155);
        setCardColorMode('alternating');
        setMaxDayGap(34);
        setCardTextScale(1.12);
        setCardRadius(38);
        setCardBorderWidth(5);
        setCardShadow(0);
        setShowVerticalDivider(true);
        setTimeDisplayFormat('range');
        setStripWeekdayPrefix(true);
        setPrimaryCardBg("#63206c");
        setPrimaryCardText("#ffffff");
        setPrimaryBorderStart("#f5d0fe");
        setPrimaryBorderEnd("#7ee8fa");
        setSecondaryCardBg("#faf8fc");
        setSecondaryCardText("#63206c");
        setSecondaryBorderStart("#7e22ce");
        setSecondaryBorderEnd("#0d5c63");
        setFooterMode('auto');
        setSignupText("Signups open at 17:00 · Book your spot at durhamunicanoe.co.uk");
        setImageLayers([]);
        setSelectedLayerId(null);
        setExportScale(1);
        setEventTitleOverrides({});
        setHiddenEventIds([]);
        setCustomEvents([]);
        setNextCustomEventId(1_000_000);
        setFooterTextScale(1.0);
    };

    const handleSaveThemeConfig = async () => {
        const payload = {
            editor: {
                panelWidth: panelWidth(),
                panelHeight: panelHeight(),
                headerTitle: headerTitle(),
                headerFontStyle: headerFontStyle(),
                headerAlign: headerAlign(),
                headerTitleScale: headerTitleScale(),
                headerTitleColor: headerTitleColor(),
                headerSubtitleColor: headerSubtitleColor(),
                bgLayout: bgLayout(),
                bgPrimaryColor: bgPrimaryColor(),
                bgSecondaryColor: bgSecondaryColor(),
                waveSplitPercent: waveSplitPercent(),
                waveCurveDepth: waveCurveDepth(),
                waveFlip: waveFlip(),
                gradientAngle: gradientAngle(),
                cardColorMode: cardColorMode(),
                maxDayGap: maxDayGap(),
                cardTextScale: cardTextScale(),
                cardRadius: cardRadius(),
                cardBorderWidth: cardBorderWidth(),
                cardShadow: cardShadow(),
                showVerticalDivider: showVerticalDivider(),
                timeDisplayFormat: timeDisplayFormat(),
                stripWeekdayPrefix: stripWeekdayPrefix(),
                primaryCardBg: primaryCardBg(),
                primaryCardText: primaryCardText(),
                primaryBorderStart: primaryBorderStart(),
                primaryBorderEnd: primaryBorderEnd(),
                secondaryCardBg: secondaryCardBg(),
                secondaryCardText: secondaryCardText(),
                secondaryBorderStart: secondaryBorderStart(),
                secondaryBorderEnd: secondaryBorderEnd(),
                footerMode: footerMode(),
                signupText: signupText(),
                imageLayers: imageLayers(),
                footerTextScale: footerTextScale(),
            }
        };

        try {
            await apiRequest('POST', '/api/globals/ShareWeekThemeConfig', { value: JSON.stringify(payload) });
            notify('Saved', 'Share editor design and layers saved.', 'success');
        } catch (error: any) {
            notify('Error', error?.message || 'Failed to save design.', 'error');
        }
    };

    const toDateTimeLocalValue = (value: Date) => {
        const year = value.getFullYear();
        const month = String(value.getMonth() + 1).padStart(2, '0');
        const day = String(value.getDate()).padStart(2, '0');
        const hours = String(value.getHours()).padStart(2, '0');
        const minutes = String(value.getMinutes()).padStart(2, '0');
        return `${year}-${month}-${day}T${hours}:${minutes}`;
    };

    const addCustomEvent = () => {
        const startOfWeek = getMondayOfWeek(date());
        startOfWeek.setHours(18, 0, 0, 0);
        const endOfWeekEvent = new Date(startOfWeek);
        endOfWeekEvent.setHours(19, 0, 0, 0);

        const customEventId = nextCustomEventId();
        setNextCustomEventId(customEventId + 1);

        setCustomEvents(prev => [
            ...prev,
            {
                id: customEventId,
                title: 'New Event',
                start: toDateTimeLocalValue(startOfWeek),
                end: toDateTimeLocalValue(endOfWeekEvent),
                isCustom: true,
                status: 'confirmed'
            }
        ]);
    };

    const updateCustomEvent = (eventId: number, updates: Partial<{ title: string; start: string; end: string }>) => {
        setCustomEvents(prev => prev.map(event => event.id === eventId ? { ...event, ...updates } : event));
        if (updates.title !== undefined) {
            setEventTitleOverrides(prev => ({ ...prev, [eventId]: updates.title || '' }));
        }
    };

    const removeCustomEvent = (eventId: number) => {
        setCustomEvents(prev => prev.filter(event => event.id !== eventId));
        setHiddenEventIds(prev => prev.filter(id => id !== eventId));
        setEventTitleOverrides(prev => {
            const next = { ...prev };
            delete next[eventId];
            return next;
        });
    };

    createEffect(() => {
        const loadedEvents = editableEvents() || [];
        if (!loadedEvents.length) return;
        const validIds = new Set(loadedEvents.map((event: any) => event.id));
        setHiddenEventIds(prev => prev.filter(id => validIds.has(id)));
    });

    createEffect(() => {
        const rawConfig = savedThemeConfig();
        if (!rawConfig) return;

        try {
            const parsed = typeof rawConfig === 'string' ? JSON.parse(rawConfig) : rawConfig;
            const c = parsed?.editor || parsed?.canva;
            if (!c) return;
            if (c.panelWidth) setPanelWidth(c.panelWidth);
            if (c.panelHeight) setPanelHeight(c.panelHeight);
            if (c.headerTitle) setHeaderTitle(c.headerTitle);
            if (c.headerFontStyle) setHeaderFontStyle(c.headerFontStyle);
            if (c.headerAlign) setHeaderAlign(c.headerAlign);
            if (c.headerTitleScale) setHeaderTitleScale(c.headerTitleScale);
            if (c.headerTitleColor) setHeaderTitleColor(c.headerTitleColor);
            if (c.headerSubtitleColor) setHeaderSubtitleColor(c.headerSubtitleColor);
            if (c.bgLayout) setBgLayout(c.bgLayout);
            if (c.bgPrimaryColor || c.topWaveColor) setBgPrimaryColor(c.bgPrimaryColor || c.topWaveColor);
            if (c.bgSecondaryColor || c.bottomWaveColor) setBgSecondaryColor(c.bgSecondaryColor || c.bottomWaveColor);
            if (c.waveSplitPercent !== undefined) setWaveSplitPercent(c.waveSplitPercent);
            if (c.waveCurveDepth !== undefined) setWaveCurveDepth(c.waveCurveDepth);
            if (c.waveFlip !== undefined) setWaveFlip(!!c.waveFlip);
            if (c.gradientAngle !== undefined) setGradientAngle(c.gradientAngle);
            if (c.cardColorMode) setCardColorMode(c.cardColorMode);
            if (c.maxDayGap !== undefined) setMaxDayGap(c.maxDayGap);
            if (c.cardTextScale !== undefined) setCardTextScale(c.cardTextScale);
            if (c.cardRadius !== undefined) setCardRadius(c.cardRadius);
            if (c.cardBorderWidth !== undefined) setCardBorderWidth(c.cardBorderWidth);
            if (c.cardShadow !== undefined) {
                setCardShadow(typeof c.cardShadow === 'number' ? c.cardShadow : c.cardShadow === 'strong' ? 80 : c.cardShadow === 'soft' ? 45 : 0);
            }
            if (c.showVerticalDivider !== undefined) setShowVerticalDivider(!!c.showVerticalDivider);
            if (c.timeDisplayFormat) setTimeDisplayFormat(c.timeDisplayFormat);
            if (c.stripWeekdayPrefix !== undefined) setStripWeekdayPrefix(!!c.stripWeekdayPrefix);
            if (c.primaryCardBg || c.purpleCardBg) setPrimaryCardBg(c.primaryCardBg || c.purpleCardBg);
            if (c.primaryCardText || c.purpleCardText) setPrimaryCardText(c.primaryCardText || c.purpleCardText);
            if (c.primaryBorderStart || c.purpleBorderStart) setPrimaryBorderStart(c.primaryBorderStart || c.purpleBorderStart);
            if (c.primaryBorderEnd || c.purpleBorderEnd) setPrimaryBorderEnd(c.primaryBorderEnd || c.purpleBorderEnd);
            if (c.secondaryCardBg || c.whiteCardBg) setSecondaryCardBg(c.secondaryCardBg || c.whiteCardBg);
            if (c.secondaryCardText || c.whiteCardText) setSecondaryCardText(c.secondaryCardText || c.whiteCardText);
            if (c.secondaryBorderStart || c.whiteBorderStart) setSecondaryBorderStart(c.secondaryBorderStart || c.whiteBorderStart);
            if (c.secondaryBorderEnd || c.whiteBorderEnd) setSecondaryBorderEnd(c.secondaryBorderEnd || c.whiteBorderEnd);
            if (c.footerMode) setFooterMode(c.footerMode);
            else if (c.showFooter !== undefined) setFooterMode(c.showFooter ? 'always' : 'auto');
            if (c.signupText !== undefined) setSignupText(c.signupText);
            if (Array.isArray(c.imageLayers)) setImageLayers(c.imageLayers);
            if (c.footerTextScale !== undefined) setFooterTextScale(c.footerTextScale);
        } catch {
        }
    });

    // Reusable Canvas Graphic Renderer
    const renderCanvasGraphic = () => (
        <div
            class="preview-stage"
            style={{
                width: `${Math.round(panelWidth() * previewScale())}px`,
                height: `${Math.round(panelHeight() * previewScale())}px`,
            }}
        >
            <div
                ref={captureAreaRef}
                id="capture-area"
                class="canva-share-canvas"
                onPointerDown={() => {
                    if (isEditorOpen()) setSelectedLayerId(null);
                }}
                style={{
                    width: `${panelWidth()}px`,
                    height: `${panelHeight()}px`,
                    background: canvasBackgroundStyle(),
                    transform: `scale(${previewScale()})`,
                    "transform-origin": "top left",
                    "--pad-scale": String(padScale()),
                    "--text-scale": String(textScale()),
                    "--card-text-scale": String(cardTextScale()),
                    "--footer-text-scale": String(footerTextScale()),
                    "--max-day-gap": `${maxDayGap()}px`,
                }}
            >
                {/* Base Background Layer */}
                <Show when={bgLayout() === 'wave' || bgLayout() === 'diagonal'}>
                    <svg
                        class="canva-wave-bg"
                        width={panelWidth()}
                        height={panelHeight()}
                        viewBox={`0 0 ${panelWidth()} ${panelHeight()}`}
                        preserveAspectRatio="none"
                        aria-hidden="true"
                    >
                        <rect width={panelWidth()} height={panelHeight()} fill={bgPrimaryColor()} />
                        <path d={waveSvgPath()} fill={bgSecondaryColor()} />
                    </svg>
                </Show>

                {/* User Imported Image Layers */}
                <For each={imageLayers()}>
                    {(layer) => {
                        const isSelected = () => isEditorOpen() && selectedLayerId() === layer.id;
                        const layerPixelWidth = () => Math.round((layer.scale / 100) * panelWidth());
                        return (
                            <Show when={layer.visible && !!layer.src.trim()}>
                                <div
                                    onPointerDown={(e) => startLayerInteraction(e, layer, 'move')}
                                    class={`imported-layer-box ${isEditorOpen() ? 'is-interactive' : ''} ${isSelected() ? 'is-selected-layer' : ''}`}
                                    style={{
                                        left: `${layer.x}px`,
                                        top: `${layer.y}px`,
                                        width: `${layerPixelWidth()}px`,
                                        transform: `translate(-50%, -50%) rotate(${layer.rotation}deg)`,
                                        "z-index": layer.zIndex,
                                    }}
                                >
                                    <img
                                        src={layer.src}
                                        alt={layer.name}
                                        draggable={false}
                                        class="imported-layer-img"
                                        style={{ opacity: layer.opacity }}
                                    />
                                    <Show when={isSelected()}>
                                        <div class="editor-only-chrome layer-floating-bar" onPointerDown={(e) => e.stopPropagation()}>
                                            <button
                                                type="button"
                                                title="Send Backward"
                                                onClick={() => updateImageLayer(layer.id, { zIndex: Math.max(0, layer.zIndex - 1) })}
                                            >
                                                ↓ z:{layer.zIndex}
                                            </button>
                                            <button
                                                type="button"
                                                title="Bring Forward"
                                                onClick={() => updateImageLayer(layer.id, { zIndex: Math.min(30, layer.zIndex + 1) })}
                                            >
                                                ↑
                                            </button>
                                            <button
                                                type="button"
                                                title="Duplicate"
                                                onClick={() => duplicateImageLayer(layer)}
                                            >
                                                Copy
                                            </button>
                                            <button
                                                type="button"
                                                class="danger-mini"
                                                title="Delete"
                                                onClick={() => removeImageLayer(layer.id)}
                                            >
                                                ×
                                            </button>
                                        </div>
                                        <div
                                            class="editor-only-chrome layer-resize-handle"
                                            title="Drag to resize"
                                            onPointerDown={(e) => startLayerInteraction(e, layer, 'resize')}
                                        />
                                    </Show>
                                </div>
                            </Show>
                        );
                    }}
                </For>

                {/* Header (z-index: 10) */}
                <header
                    class="canva-header"
                    style={{
                        "text-align": headerAlign(),
                        "align-items": headerAlign() === 'left' ? 'flex-start' : 'center',
                    }}
                >
                    <h1
                        class="canva-main-title"
                        style={{
                            color: headerTitleColor(),
                            "font-family": headerFontFamily(),
                            "font-style": headerFontStyle() === 'condensed-italic' ? 'italic' : 'normal',
                            "font-weight": headerFontStyle() === 'condensed-italic' ? '400' : '800',
                            "font-size": `calc(${Math.round(108 * headerTitleScale())}px * var(--text-scale))`,
                            "white-space": "pre-line",
                        }}
                    >
                        {headerTitle()}
                    </h1>
                    <p
                        class="canva-sub-title"
                        style={{
                            color: headerSubtitleColor(),
                            "font-family": headerFontFamily(),
                            "font-style": headerFontStyle() === 'condensed-italic' ? 'italic' : 'normal',
                            "font-weight": headerFontStyle() === 'condensed-italic' ? '400' : '800',
                            "font-size": `calc(${Math.round(74 * headerTitleScale())}px * var(--text-scale))`,
                        }}
                    >
                        {computedWeekSubtitle()}
                    </p>
                </header>

                {/* Top-Justified Event Day Cards Stack (z-index: 10) */}
                <div ref={pillsStackRef} class="canva-pills-stack">
                    <For
                        each={groupedEvents()}
                        fallback={
                            <div
                                class="canva-empty-state"
                                style={{ color: headerTitleColor() }}
                            >
                                No events published this week.
                            </div>
                        }
                    >
                        {(group, index) => {
                            const usePrimary = () => {
                                if (cardColorMode() === 'primary-only') return true;
                                if (cardColorMode() === 'secondary-only') return false;
                                return index() % 2 === 0;
                            };

                            const cardBg = () => usePrimary() ? primaryCardBg() : secondaryCardBg();
                            const cardText = () => usePrimary() ? primaryCardText() : secondaryCardText();
                            const borderStart = () => usePrimary() ? primaryBorderStart() : secondaryBorderStart();
                            const borderEnd = () => usePrimary() ? primaryBorderEnd() : secondaryBorderEnd();

                            const resolvedRadiusPx = () => Math.round(cardRadius() * (0.65 + 0.35 * padScale()));
                            const bw = () => cardBorderWidth();

                            const borderSvgUrl = () => {
                                if (bw() <= 0) return 'none';
                                const half = bw() / 2;
                                const r = Math.max(0, resolvedRadiusPx() - half);
                                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
                                    <defs>
                                        <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
                                            <stop offset="0%" stop-color="${borderStart()}"/>
                                            <stop offset="100%" stop-color="${borderEnd()}"/>
                                        </linearGradient>
                                    </defs>
                                    <rect x="${half}" y="${half}" width="calc(100% - ${bw()}px)" height="calc(100% - ${bw()}px)"
                                          rx="${r}" ry="${r}" fill="none" stroke="url(#g)" stroke-width="${bw()}"/>
                                </svg>`;
                                return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
                            };

                            // Soft blurred shadow SVG driven by 0..100 slider (renders identically in html2canvas)
                            const shadowSvgUrl = () => {
                                const amt = cardShadow();
                                if (amt <= 0) return 'none';
                                const blur = Math.round(4 + (amt / 100) * 18);
                                const dy = Math.round(2 + (amt / 100) * 14);
                                const opacity = Number(((amt / 100) * 0.42).toFixed(2));
                                const pad = blur * 3;
                                const r = resolvedRadiusPx();
                                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
                                    <defs>
                                        <filter id="s" x="-20%" y="-30%" width="140%" height="170%">
                                            <feDropShadow dx="0" dy="${dy}" stdDeviation="${blur}" flood-color="#180624" flood-opacity="${opacity}"/>
                                        </filter>
                                    </defs>
                                    <rect x="${pad}" y="${pad}" width="calc(100% - ${pad * 2}px)" height="calc(100% - ${pad * 2}px)"
                                          rx="${r}" ry="${r}" fill="${cardBg()}" filter="url(#s)"/>
                                </svg>`;
                                return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
                            };

                            const shadowPadPx = () => Math.round(4 + (cardShadow() / 100) * 18) * 3;

                            const pillGridColumns = () => {
                                const dayCol = 'calc(142px * var(--text-scale) * var(--card-text-scale))';
                                return `${dayCol} minmax(0, 1fr)`;
                            };

                            return (
                                <div
                                    class="canva-pill-card"
                                    style={{
                                        background: cardBg(),
                                        color: cardText(),
                                        "border-radius": `${resolvedRadiusPx()}px`,
                                        "grid-template-columns": pillGridColumns(),
                                    }}
                                >
                                    {/* Soft Shadow Layer (outside card bounds, html2canvas-safe) */}
                                    <Show when={cardShadow() > 0}>
                                        <div
                                            aria-hidden="true"
                                            style={{
                                                position: "absolute",
                                                inset: `-${shadowPadPx()}px`,
                                                "background-image": shadowSvgUrl(),
                                                "background-size": "100% 100%",
                                                "pointer-events": "none",
                                                "z-index": -1,
                                            }}
                                        />
                                    </Show>

                                    {/* Crisp Gradient Border Overlay */}
                                    <Show when={bw() > 0}>
                                        <div
                                            aria-hidden="true"
                                            style={{
                                                position: "absolute",
                                                inset: "0",
                                                "background-image": borderSvgUrl(),
                                                "background-size": "100% 100%",
                                                "pointer-events": "none",
                                                "border-radius": `${resolvedRadiusPx()}px`,
                                                "z-index": 2,
                                            }}
                                        />
                                    </Show>

                                    {/* Column 1: Day + Date + Optional Crossover Month */}
                                    <div class="canva-day-col">
                                        <span class="canva-day-name">{group.weekdayShort}</span>
                                        <span class="canva-day-num">{group.dayNum}</span>
                                        <Show when={weekSpanInfo().isCrossover}>
                                            <span
                                                class={`canva-month-badge ${group.isNewMonthStart ? 'is-new-month' : ''}`}
                                                style={{
                                                    background: group.isNewMonthStart ? cardText() : 'transparent',
                                                    color: group.isNewMonthStart ? cardBg() : cardText(),
                                                    border: `1.5px solid ${cardText()}`,
                                                }}
                                            >
                                                {group.monthShort}
                                            </span>
                                        </Show>
                                    </div>

                                    {/* Columns 2–4: Paired Event Rows (Title | Full-Height Divider | Time) */}
                                    <div class="canva-events-rows">
                                        <Show when={showVerticalDivider()}>
                                            <div
                                                class="canva-full-divider"
                                                style={{
                                                    background: cardText(),
                                                    right: timeDisplayFormat() === 'start-only'
                                                        ? 'calc(142px * var(--text-scale) * var(--card-text-scale) + 18px)'
                                                        : 'calc(252px * var(--text-scale) * var(--card-text-scale) + 18px)',
                                                }}
                                            />
                                        </Show>
                                        <For each={group.events}>
                                            {(event: any) => (
                                                <div
                                                    class="canva-event-row"
                                                    style={{
                                                        "grid-template-columns": timeDisplayFormat() === 'start-only'
                                                            ? 'minmax(0, 1fr) calc(142px * var(--text-scale) * var(--card-text-scale))'
                                                            : 'minmax(0, 1fr) calc(252px * var(--text-scale) * var(--card-text-scale))',
                                                    }}
                                                >
                                                    <div class="canva-event-title">{event.title}</div>
                                                    <div class="canva-event-time">
                                                        {formatEventTimeDisplay(event)}
                                                    </div>
                                                </div>
                                            )}
                                        </For>
                                    </div>
                                </div>
                            );
                        }}
                    </For>
                </div>

                <Show when={shouldRenderFooter()}>
                    <footer
                        class="canva-footer"
                        style={{ color: headerSubtitleColor(), "white-space": "pre-line" }}
                    >
                        {signupText()}
                    </footer>
                </Show>
            </div>
        </div>
    );

    return (
        <div id="share-week-view" class="view">
            <Show when={!isEditorOpen()}>
                <PageTitle text="Share Week" centered={true} />

                {renderCanvasGraphic()}

                <div class="share-controls no-print">
                    <div class="week-override-control" title="Target week (Sundays automatically advance to Monday)">
                        <span>Week</span>
                        <button
                            type="button"
                            class="secondary mini-step-btn"
                            onClick={() => shiftTargetWeek(-1)}
                            title="Previous week"
                        >
                            ‹
                        </button>
                        <input
                            type="date"
                            value={weekOverrideDate() || formatInputDate(weekSpanInfo().monday)}
                            onInput={(e) => setTargetWeekFromInput(e.currentTarget.value)}
                        />
                        <button
                            type="button"
                            class="secondary mini-step-btn"
                            onClick={() => shiftTargetWeek(1)}
                            title="Next week"
                        >
                            ›
                        </button>
                        <Show when={!!weekOverrideDate()}>
                            <button
                                type="button"
                                class="secondary mini-step-btn"
                                onClick={() => setTargetWeekFromInput('')}
                                title="Reset to automatic week"
                            >
                                Auto
                            </button>
                        </Show>
                    </div>

                    <button class="secondary" onClick={() => setIsEditorOpen(true)}>Open Visual Editor</button>
                    <label class="export-scale-control">
                        <span>Export</span>
                        <select
                            value={String(exportScale())}
                            onChange={(event) => setExportScale(event.currentTarget.value === '2' ? 2 : 1)}
                        >
                            <option value="1">Exact (1x)</option>
                            <option value="2">High-res (2x)</option>
                        </select>
                    </label>
                    <button class="primary" onClick={handleDownloadJpg}>Download JPG</button>
                    <p class="muted-text">
                        {Math.round(panelWidth() * exportScale())} × {Math.round(panelHeight() * exportScale())} px
                        {weekSpanInfo().isCrossover ? ` · Month Crossover (${weekSpanInfo().startMonthShort}→${weekSpanInfo().endMonthShort})` : ''}
                        {' · '}Pad {Math.round(padScale() * 100)}% · Text {Math.round(textScale() * 100)}%
                    </p>
                </div>
            </Show>

            {/* Full Split-Pane Visual Editor */}
            <Show when={isEditorOpen()}>
                <div class="studio-shell no-print" style={{ top: `${navOffsetTop()}px` }}>
                    {/* Top Studio Bar */}
                    <header class="studio-topbar">
                        <div class="studio-topbar-left">
                            <strong>DUCC Share Graphic Editor</strong>
                            <span class="studio-badge">
                                {panelWidth()} × {panelHeight()} px
                            </span>
                            <Show when={weekSpanInfo().isCrossover}>
                                <span class="studio-badge crossover-badge">
                                    Month Crossover: {weekSpanInfo().startMonthShort} → {weekSpanInfo().endMonthShort}
                                </span>
                            </Show>
                            <span class="studio-badge">
                                Auto-Fit: Pad {Math.round(padScale() * 100)}% · Text {Math.round(textScale() * 100)}%
                            </span>
                        </div>

                        <div class="studio-topbar-right">
                            <label class="studio-zoom-select">
                                <span>Zoom</span>
                                <select
                                    value={String(zoomOverride())}
                                    onChange={(e) => {
                                        const v = e.currentTarget.value;
                                        setZoomOverride(v === 'auto' ? 'auto' : Number(v));
                                        recalculatePreviewScale();
                                    }}
                                >
                                    <option value="auto">Fit ({Math.round(previewScale() * 100)}%)</option>
                                    <option value="0.4">40%</option>
                                    <option value="0.55">55%</option>
                                    <option value="0.75">75%</option>
                                    <option value="1">100%</option>
                                </select>
                            </label>

                            <label class="studio-btn secondary">
                                + Add Image
                                <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    style={{ display: "none" }}
                                    onChange={(e) => {
                                        addImageLayersFromFiles(e.currentTarget.files);
                                        setActiveTab('layers');
                                        e.currentTarget.value = '';
                                    }}
                                />
                            </label>

                            <button class="studio-btn secondary" type="button" onClick={handleSaveThemeConfig}>
                                Save Config
                            </button>
                            <button class="studio-btn secondary" type="button" onClick={resetCustomizations}>
                                Reset
                            </button>
                            <button class="studio-btn primary" type="button" onClick={handleDownloadJpg}>
                                Download JPG
                            </button>
                            <button class="studio-btn done-btn" type="button" onClick={() => setIsEditorOpen(false)}>
                                Done
                            </button>
                        </div>
                    </header>

                    {/* Main Split Workspace */}
                    <div class="studio-body">
                        {/* Left Interactive Preview Stage */}
                        <div
                            ref={stageWrapperRef}
                            class="studio-canvas-stage"
                            onPointerDown={() => setSelectedLayerId(null)}
                        >
                            {renderCanvasGraphic()}
                            <p class="studio-stage-tip">
                                Click any imported image on the canvas to drag, corner-resize, or nudge with arrow keys
                            </p>
                        </div>

                        {/* Right Tabbed Inspector Sidebar */}
                        <aside class="studio-inspector">
                            <nav class="studio-tabs">
                                <button
                                    type="button"
                                    class={activeTab() === 'layers' ? 'active' : ''}
                                    onClick={() => setActiveTab('layers')}
                                >
                                    Images ({imageLayers().length})
                                </button>
                                <button
                                    type="button"
                                    class={activeTab() === 'background' ? 'active' : ''}
                                    onClick={() => setActiveTab('background')}
                                >
                                    Layout &amp; BG
                                </button>
                                <button
                                    type="button"
                                    class={activeTab() === 'cards' ? 'active' : ''}
                                    onClick={() => setActiveTab('cards')}
                                >
                                    Cards &amp; Style
                                </button>
                                <button
                                    type="button"
                                    class={activeTab() === 'events' ? 'active' : ''}
                                    onClick={() => setActiveTab('events')}
                                >
                                    Events ({visibleEvents().length})
                                </button>
                            </nav>

                            <div class="studio-tab-content">
                                {/* TAB 1: IMAGES & LAYERS */}
                                <Show when={activeTab() === 'layers'}>
                                    <div class="inspector-section">
                                        <div class="inspector-row-between">
                                            <h4>Image Layers</h4>
                                            <div class="inspector-btn-group">
                                                <label class="studio-btn secondary">
                                                    + Upload
                                                    <input
                                                        type="file"
                                                        accept="image/*"
                                                        multiple
                                                        style={{ display: "none" }}
                                                        onChange={(e) => {
                                                            addImageLayersFromFiles(e.currentTarget.files);
                                                            e.currentTarget.value = '';
                                                        }}
                                                    />
                                                </label>
                                                <button class="studio-btn secondary" type="button" onClick={addBlankUrlLayer}>
                                                    + URL
                                                </button>
                                            </div>
                                        </div>

                                        <Show when={imageLayers().length === 0}>
                                            <p class="inspector-muted">
                                                Import transparent PNG cutouts (like the DUCC paddlers graphic or logos), then drag and resize them directly on the preview.
                                            </p>
                                        </Show>

                                        <div class="layer-stack-list">
                                            <For each={[...imageLayers()].sort((a, b) => b.zIndex - a.zIndex)}>
                                                {(layer) => (
                                                    <div
                                                        class={`layer-stack-item ${selectedLayerId() === layer.id ? 'selected' : ''}`}
                                                        onClick={() => setSelectedLayerId(layer.id)}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={layer.visible}
                                                            title="Toggle visibility"
                                                            onClick={(e) => e.stopPropagation()}
                                                            onChange={(e) => updateImageLayer(layer.id, { visible: e.currentTarget.checked })}
                                                        />
                                                        <span class="layer-stack-name">{layer.name}</span>
                                                        <span class="layer-z-pill">z:{layer.zIndex}</span>
                                                        <button
                                                            type="button"
                                                            class="mini-icon-btn"
                                                            title="Move Layer Up"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                updateImageLayer(layer.id, { zIndex: Math.min(30, layer.zIndex + 1) });
                                                            }}
                                                        >
                                                            ↑
                                                        </button>
                                                        <button
                                                            type="button"
                                                            class="mini-icon-btn"
                                                            title="Move Layer Down"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                updateImageLayer(layer.id, { zIndex: Math.max(0, layer.zIndex - 1) });
                                                            }}
                                                        >
                                                            ↓
                                                        </button>
                                                    </div>
                                                )}
                                            </For>
                                        </div>

                                        <Show when={selectedLayer()}>
                                            {(sel) => (
                                                <div class="selected-layer-panel">
                                                    <div class="inspector-row-between">
                                                        <h5>Selected Layer Properties</h5>
                                                        <div class="inspector-btn-group">
                                                            <button
                                                                type="button"
                                                                class="studio-btn secondary"
                                                                onClick={() => duplicateImageLayer(sel())}
                                                            >
                                                                Duplicate
                                                            </button>
                                                            <button
                                                                type="button"
                                                                class="studio-btn danger"
                                                                onClick={() => removeImageLayer(sel().id)}
                                                            >
                                                                Delete
                                                            </button>
                                                        </div>
                                                    </div>

                                                    <label class="inspector-field">
                                                        <span>Layer Name</span>
                                                        <input
                                                            value={sel().name}
                                                            onInput={(e) => updateImageLayer(sel().id, { name: e.currentTarget.value })}
                                                        />
                                                    </label>

                                                    <Show when={!sel().src.startsWith('data:')}>
                                                        <label class="inspector-field">
                                                            <span>Image URL / Path</span>
                                                            <input
                                                                value={sel().src}
                                                                placeholder="/images/misc/..."
                                                                onInput={(e) => updateImageLayer(sel().id, { src: e.currentTarget.value })}
                                                            />
                                                        </label>
                                                    </Show>

                                                    <div class="inspector-grid-2">
                                                        <label class="inspector-field">
                                                            <span>X Position ({sel().x}px)</span>
                                                            <input
                                                                type="range"
                                                                min={-Math.round(panelWidth() * 0.4)}
                                                                max={Math.round(panelWidth() * 1.4)}
                                                                value={sel().x}
                                                                onInput={(e) => updateImageLayer(sel().id, { x: Number(e.currentTarget.value) })}
                                                            />
                                                        </label>
                                                        <label class="inspector-field">
                                                            <span>Y Position ({sel().y}px)</span>
                                                            <input
                                                                type="range"
                                                                min={-Math.round(panelHeight() * 0.4)}
                                                                max={Math.round(panelHeight() * 1.4)}
                                                                value={sel().y}
                                                                onInput={(e) => updateImageLayer(sel().id, { y: Number(e.currentTarget.value) })}
                                                            />
                                                        </label>
                                                        <label class="inspector-field">
                                                            <span>Scale ({sel().scale}%)</span>
                                                            <input
                                                                type="range"
                                                                min="5"
                                                                max="240"
                                                                value={sel().scale}
                                                                onInput={(e) => updateImageLayer(sel().id, { scale: Number(e.currentTarget.value) })}
                                                            />
                                                        </label>
                                                        <label class="inspector-field">
                                                            <span>Opacity ({Math.round(sel().opacity * 100)}%)</span>
                                                            <input
                                                                type="range"
                                                                min="0"
                                                                max="1"
                                                                step="0.02"
                                                                value={sel().opacity}
                                                                onInput={(e) => updateImageLayer(sel().id, { opacity: Number(e.currentTarget.value) })}
                                                            />
                                                        </label>
                                                        <label class="inspector-field">
                                                            <span>Rotation ({sel().rotation}°)</span>
                                                            <input
                                                                type="range"
                                                                min="-180"
                                                                max="180"
                                                                value={sel().rotation}
                                                                onInput={(e) => updateImageLayer(sel().id, { rotation: Number(e.currentTarget.value) })}
                                                            />
                                                        </label>
                                                        <label class="inspector-field">
                                                            <span>Layer Height (z-index)</span>
                                                            <input
                                                                type="number"
                                                                min="0"
                                                                max="30"
                                                                value={sel().zIndex}
                                                                onInput={(e) => updateImageLayer(sel().id, { zIndex: Number(e.currentTarget.value) || 0 })}
                                                            />
                                                        </label>
                                                    </div>

                                                    <div class="depth-presets">
                                                        <button
                                                            type="button"
                                                            class="studio-btn secondary"
                                                            onClick={() => updateImageLayer(sel().id, { zIndex: 5 })}
                                                        >
                                                            Behind Cards (z:5)
                                                        </button>
                                                        <button
                                                            type="button"
                                                            class="studio-btn secondary"
                                                            onClick={() => updateImageLayer(sel().id, { zIndex: 15 })}
                                                        >
                                                            Above Cards (z:15)
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </Show>
                                    </div>
                                </Show>

                                {/* TAB 2: BACKGROUND & LAYOUT */}
                                <Show when={activeTab() === 'background'}>
                                    <div class="inspector-section">
                                        <h4>Canvas Size &amp; Presets</h4>
                                        <div class="depth-presets">
                                            <button type="button" class="studio-btn secondary" onClick={() => { setPanelWidth(1080); setPanelHeight(1350); }}>
                                                4:5 Post (1080×1350)
                                            </button>
                                            <button type="button" class="studio-btn secondary" onClick={() => { setPanelWidth(1080); setPanelHeight(1080); }}>
                                                1:1 Square (1080×1080)
                                            </button>
                                            <button type="button" class="studio-btn secondary" onClick={() => { setPanelWidth(1080); setPanelHeight(1920); }}>
                                                9:16 Story (1080×1920)
                                            </button>
                                        </div>

                                        <div class="inspector-grid-2">
                                            <label class="inspector-field">
                                                <span>Width (px)</span>
                                                <input
                                                    type="number"
                                                    min="400"
                                                    max="2400"
                                                    value={panelWidth()}
                                                    onInput={(e) => setPanelWidth(Math.max(400, Number(e.currentTarget.value) || 1080))}
                                                />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Height (px)</span>
                                                <input
                                                    type="number"
                                                    min="400"
                                                    max="2400"
                                                    value={panelHeight()}
                                                    onInput={(e) => setPanelHeight(Math.max(400, Number(e.currentTarget.value) || 1350))}
                                                />
                                            </label>
                                        </div>

                                        <h4>Background Style</h4>
                                        <div class="inspector-grid-2">
                                            <label class="inspector-field">
                                                <span>Pattern / Split</span>
                                                <select value={bgLayout()} onChange={(e) => setBgLayout(e.currentTarget.value as BgLayoutType)}>
                                                    <option value="wave">Diagonal Wave</option>
                                                    <option value="diagonal">Straight Diagonal</option>
                                                    <option value="gradient">Linear Gradient</option>
                                                    <option value="radial">Radial Glow</option>
                                                    <option value="solid">Solid Color</option>
                                                </select>
                                            </label>
                                            <label class="inspector-field">
                                                <span>Top / Primary Color</span>
                                                <input type="color" value={bgPrimaryColor()} onInput={(e) => setBgPrimaryColor(e.currentTarget.value)} />
                                            </label>
                                            <Show when={bgLayout() !== 'solid'}>
                                                <label class="inspector-field">
                                                    <span>Bottom / Secondary Color</span>
                                                    <input type="color" value={bgSecondaryColor()} onInput={(e) => setBgSecondaryColor(e.currentTarget.value)} />
                                                </label>
                                            </Show>
                                            <Show when={bgLayout() === 'gradient'}>
                                                <label class="inspector-field">
                                                    <span>Gradient Angle ({gradientAngle()}°)</span>
                                                    <input
                                                        type="range"
                                                        min="0"
                                                        max="360"
                                                        value={gradientAngle()}
                                                        onInput={(e) => setGradientAngle(Number(e.currentTarget.value))}
                                                    />
                                                </label>
                                            </Show>
                                        </div>

                                        <Show when={bgLayout() === 'wave' || bgLayout() === 'diagonal'}>
                                            <div class="inspector-grid-2">
                                                <label class="inspector-field">
                                                    <span>Split Position ({waveSplitPercent()}%)</span>
                                                    <input
                                                        type="range"
                                                        min="15"
                                                        max="90"
                                                        value={waveSplitPercent()}
                                                        onInput={(e) => setWaveSplitPercent(Number(e.currentTarget.value))}
                                                    />
                                                </label>
                                                <label class="inspector-field">
                                                    <span>Curve / Angle Depth ({waveCurveDepth()}px)</span>
                                                    <input
                                                        type="range"
                                                        min="0"
                                                        max="260"
                                                        value={waveCurveDepth()}
                                                        onInput={(e) => setWaveCurveDepth(Number(e.currentTarget.value))}
                                                    />
                                                </label>
                                                <label class="inspector-checkbox">
                                                    <input
                                                        type="checkbox"
                                                        checked={waveFlip()}
                                                        onChange={(e) => setWaveFlip(e.currentTarget.checked)}
                                                    />
                                                    <span>Flip Wave Direction</span>
                                                </label>
                                            </div>
                                        </Show>

                                        <h4>Header &amp; Bottom Signup Callout</h4>
                                        <label class="inspector-field">
                                            <span>Club Title (Enter for new line)</span>
                                            <textarea rows={2} value={headerTitle()} onInput={(e) => setHeaderTitle(e.currentTarget.value)} />
                                        </label>
                                        <label class="inspector-field">
                                            <span>Week Subtitle (Blank = Auto Crossover Detection)</span>
                                            <textarea
                                                rows={2}
                                                value={weekSubtitleOverride()}
                                                placeholder={computedWeekSubtitle()}
                                                onInput={(e) => setWeekSubtitleOverride(e.currentTarget.value)}
                                            />
                                        </label>

                                        <div class="inspector-grid-2">
                                            <label class="inspector-field">
                                                <span>Header Font</span>
                                                <select value={headerFontStyle()} onChange={(e) => setHeaderFontStyle(e.currentTarget.value as HeaderFontStyle)}>
                                                    <option value="condensed-italic">Tall Condensed Italic (Canva)</option>
                                                    <option value="condensed-bold">Condensed Bold</option>
                                                    <option value="modern-sans">Modern Sans</option>
                                                </select>
                                            </label>
                                            <label class="inspector-field">
                                                <span>Header Alignment</span>
                                                <select value={headerAlign()} onChange={(e) => setHeaderAlign(e.currentTarget.value as 'center' | 'left')}>
                                                    <option value="center">Centered</option>
                                                    <option value="left">Left Aligned</option>
                                                </select>
                                            </label>
                                            <label class="inspector-field">
                                                <span>Header Scale ({Math.round(headerTitleScale() * 100)}%)</span>
                                                <input
                                                    type="range"
                                                    min="0.65"
                                                    max="1.35"
                                                    step="0.05"
                                                    value={headerTitleScale()}
                                                    onInput={(e) => setHeaderTitleScale(Number(e.currentTarget.value))}
                                                />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Title Color</span>
                                                <input type="color" value={headerTitleColor()} onInput={(e) => setHeaderTitleColor(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Subtitle Color</span>
                                                <input type="color" value={headerSubtitleColor()} onInput={(e) => setHeaderSubtitleColor(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Bottom Callout</span>
                                                <select value={footerMode()} onChange={(e) => setFooterMode(e.currentTarget.value as FooterDisplayMode)}>
                                                    <option value="auto">Auto (When Space Fits)</option>
                                                    <option value="always">Always Show</option>
                                                    <option value="never">Hidden</option>
                                                </select>
                                            </label>
                                        </div>

                                        <Show when={footerMode() !== 'never'}>
                                            <label class="inspector-field">
                                                <span>Signup Callout Text (Enter for new line)</span>
                                                <textarea rows={2} value={signupText()} onInput={(e) => setSignupText(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Footer Text Size ({Math.round(footerTextScale() * 100)}%)</span>
                                                <input
                                                    type="range"
                                                    min="0.6"
                                                    max="1.6"
                                                    step="0.05"
                                                    value={footerTextScale()}
                                                    onInput={(e) => setFooterTextScale(Number(e.currentTarget.value))}
                                                />
                                            </label>
                                        </Show>
                                    </div>
                                </Show>

                                {/* TAB 3: CARDS & STYLE */}
                                <Show when={activeTab() === 'cards'}>
                                    <div class="inspector-section">
                                        <h4>Card Geometry &amp; Typography</h4>
                                        <div class="inspector-grid-2">
                                            <label class="inspector-field">
                                                <span>Card Color Pattern</span>
                                                <select value={cardColorMode()} onChange={(e) => setCardColorMode(e.currentTarget.value as CardColorMode)}>
                                                    <option value="alternating">Alternating (Style A / B)</option>
                                                    <option value="primary-only">All Style A</option>
                                                    <option value="secondary-only">All Style B</option>
                                                </select>
                                            </label>
                                            <label class="inspector-field">
                                                <span>Time Format</span>
                                                <select value={timeDisplayFormat()} onChange={(e) => setTimeDisplayFormat(e.currentTarget.value as 'range' | 'start-only')}>
                                                    <option value="range">Start–End (08:00-09:00)</option>
                                                    <option value="start-only">Start Only (08:00)</option>
                                                </select>
                                            </label>
                                            <label class="inspector-field">
                                                <span>Card Text Size ({Math.round(cardTextScale() * 100)}%)</span>
                                                <input
                                                    type="range"
                                                    min="0.75"
                                                    max="1.45"
                                                    step="0.02"
                                                    value={cardTextScale()}
                                                    onInput={(e) => setCardTextScale(Number(e.currentTarget.value))}
                                                />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Max Day Separation ({maxDayGap()}px)</span>
                                                <input
                                                    type="range"
                                                    min="14"
                                                    max="90"
                                                    value={maxDayGap()}
                                                    onInput={(e) => setMaxDayGap(Number(e.currentTarget.value))}
                                                />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Corner Radius ({cardRadius()}px)</span>
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="56"
                                                    value={cardRadius()}
                                                    onInput={(e) => setCardRadius(Number(e.currentTarget.value))}
                                                />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Border Thickness ({cardBorderWidth()}px)</span>
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="12"
                                                    value={cardBorderWidth()}
                                                    onInput={(e) => setCardBorderWidth(Number(e.currentTarget.value))}
                                                />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Drop Shadow ({cardShadow()}%)</span>
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="100"
                                                    value={cardShadow()}
                                                    onInput={(e) => setCardShadow(Number(e.currentTarget.value))}
                                                />
                                            </label>
                                            <label class="inspector-checkbox">
                                                <input
                                                    type="checkbox"
                                                    checked={showVerticalDivider()}
                                                    onChange={(e) => setShowVerticalDivider(e.currentTarget.checked)}
                                                />
                                                <span>Full-Height Vertical Divider</span>
                                            </label>
                                            <label class="inspector-checkbox">
                                                <input
                                                    type="checkbox"
                                                    checked={stripWeekdayPrefix()}
                                                    onChange={(e) => setStripWeekdayPrefix(e.currentTarget.checked)}
                                                />
                                                <span>Strip Leading Weekday Name</span>
                                            </label>
                                        </div>

                                        <h4>Style A Colors (Odd Cards)</h4>
                                        <div class="inspector-grid-2">
                                            <label class="inspector-field">
                                                <span>Card Fill</span>
                                                <input type="color" value={primaryCardBg()} onInput={(e) => setPrimaryCardBg(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Text &amp; Divider</span>
                                                <input type="color" value={primaryCardText()} onInput={(e) => setPrimaryCardText(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Border Start</span>
                                                <input type="color" value={primaryBorderStart()} onInput={(e) => setPrimaryBorderStart(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Border End</span>
                                                <input type="color" value={primaryBorderEnd()} onInput={(e) => setPrimaryBorderEnd(e.currentTarget.value)} />
                                            </label>
                                        </div>

                                        <h4>Style B Colors (Even Cards)</h4>
                                        <div class="inspector-grid-2">
                                            <label class="inspector-field">
                                                <span>Card Fill</span>
                                                <input type="color" value={secondaryCardBg()} onInput={(e) => setSecondaryCardBg(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Text &amp; Divider</span>
                                                <input type="color" value={secondaryCardText()} onInput={(e) => setSecondaryCardText(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Border Start</span>
                                                <input type="color" value={secondaryBorderStart()} onInput={(e) => setSecondaryBorderStart(e.currentTarget.value)} />
                                            </label>
                                            <label class="inspector-field">
                                                <span>Border End</span>
                                                <input type="color" value={secondaryBorderEnd()} onInput={(e) => setSecondaryBorderEnd(e.currentTarget.value)} />
                                            </label>
                                        </div>
                                    </div>
                                </Show>

                                {/* TAB 4: EVENTS */}
                                <Show when={activeTab() === 'events'}>
                                    <div class="inspector-section">
                                        <div class="inspector-row-between">
                                            <h4>Target Week</h4>
                                            <Show when={!!weekOverrideDate()}>
                                                <button
                                                    class="studio-btn secondary"
                                                    type="button"
                                                    onClick={() => setTargetWeekFromInput('')}
                                                >
                                                    Reset to Auto
                                                </button>
                                            </Show>
                                        </div>

                                        <div class="inspector-week-picker">
                                            <button type="button" class="studio-btn secondary" onClick={() => shiftTargetWeek(-1)}>
                                                ‹ Prev
                                            </button>
                                            <input
                                                type="date"
                                                value={weekOverrideDate() || formatInputDate(weekSpanInfo().monday)}
                                                onInput={(e) => setTargetWeekFromInput(e.currentTarget.value)}
                                            />
                                            <button type="button" class="studio-btn secondary" onClick={() => shiftTargetWeek(1)}>
                                                Next ›
                                            </button>
                                        </div>

                                        <div class="inspector-row-between">
                                            <h4>Week Schedule</h4>
                                            <button class="studio-btn secondary" type="button" onClick={addCustomEvent}>
                                                + Add Event
                                            </button>
                                        </div>

                                        <div class="inspector-events-list">
                                            <For each={editableEvents() || []}>
                                                {(event: any) => {
                                                    const hidden = () => hiddenEventIds().includes(event.id);
                                                    const dObj = parseEventDate(event.start);
                                                    const dayBadge = dObj.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
                                                    return (
                                                        <div class={`inspector-event-card ${hidden() ? 'is-hidden' : ''}`}>
                                                            <div class="inspector-event-top">
                                                                <label class="inspector-checkbox compact">
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={!hidden()}
                                                                        onChange={(e) => toggleEventVisibility(event.id, e.currentTarget.checked)}
                                                                    />
                                                                    <span>{dayBadge}</span>
                                                                </label>
                                                                <span class="inspector-event-time">{formatEventTimeDisplay(event)}</span>
                                                            </div>

                                                            <textarea
                                                                rows={2}
                                                                class="inspector-event-title"
                                                                value={eventTitleOverrides()[event.id] ?? formatDisplayEventTitle(event.title)}
                                                                onInput={(e) => event.isCustom
                                                                    ? updateCustomEvent(event.id, { title: e.currentTarget.value })
                                                                    : updateEventTitle(event.id, e.currentTarget.value)}
                                                            />

                                                            <Show when={event.isCustom}>
                                                                <div class="inspector-custom-dates">
                                                                    <input
                                                                        type="datetime-local"
                                                                        value={event.start}
                                                                        onInput={(e) => updateCustomEvent(event.id, { start: e.currentTarget.value })}
                                                                    />
                                                                    <input
                                                                        type="datetime-local"
                                                                        value={event.end}
                                                                        onInput={(e) => updateCustomEvent(event.id, { end: e.currentTarget.value })}
                                                                    />
                                                                    <button
                                                                        class="studio-btn danger"
                                                                        type="button"
                                                                        onClick={() => removeCustomEvent(event.id)}
                                                                    >
                                                                        Remove
                                                                    </button>
                                                                </div>
                                                            </Show>
                                                        </div>
                                                    );
                                                }}
                                            </For>
                                        </div>
                                    </div>
                                </Show>
                            </div>
                        </aside>
                    </div>
                </div>
            </Show>

            <style>{`
                @import url('https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:ital,wght@0,700;0,800;1,700;1,800&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap');

                #share-week-view {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    padding: 2rem;
                    background: #0f172a;
                    min-height: 100vh;
                }
                .preview-stage {
                    position: relative;
                    overflow: hidden;
                    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
                    border-radius: 6px;
                    flex-shrink: 0;
                }
                .canva-share-canvas {
                    position: relative;
                    box-sizing: border-box;
                    overflow: hidden;
                    display: flex;
                    flex-direction: column;
                    padding: calc(18px * var(--pad-scale)) 56px calc(38px * var(--pad-scale));
                    font-family: "Plus Jakarta Sans", Inter, "Segoe UI", sans-serif;
                }
                .canva-wave-bg {
                    position: absolute;
                    inset: 0;
                    width: 100%;
                    height: 100%;
                    z-index: 1;
                    pointer-events: none;
                }
                .imported-layer-box {
                    position: absolute;
                    user-select: none;
                    pointer-events: none;
                }
                .imported-layer-box.is-interactive {
                    pointer-events: auto;
                    cursor: grab;
                }
                .imported-layer-box.is-interactive:hover {
                    outline: 2px dashed rgba(56, 189, 248, 0.65);
                    outline-offset: 2px;
                }
                .imported-layer-box.is-interactive:active {
                    cursor: grabbing;
                }
                .imported-layer-box.is-selected-layer {
                    outline: 3px solid #38bdf8 !important;
                    outline-offset: 3px;
                }
                .imported-layer-img {
                    display: block;
                    width: 100%;
                    height: auto;
                    pointer-events: none;
                }
                .layer-floating-bar {
                    position: absolute;
                    top: -48px;
                    left: 50%;
                    transform: translateX(-50%);
                    display: flex;
                    align-items: center;
                    gap: 4px;
                    background: #0f172a;
                    border: 1px solid rgba(255, 255, 255, 0.25);
                    padding: 4px 6px;
                    border-radius: 6px;
                    box-shadow: 0 8px 20px rgba(0,0,0,0.45);
                    white-space: nowrap;
                    z-index: 50;
                }
                .layer-floating-bar button {
                    background: rgba(255,255,255,0.12);
                    color: #fff;
                    border: none;
                    border-radius: 4px;
                    padding: 4px 8px;
                    font-size: 16px;
                    font-weight: 700;
                    cursor: pointer;
                }
                .layer-floating-bar button:hover {
                    background: rgba(255,255,255,0.24);
                }
                .layer-floating-bar button.danger-mini {
                    background: #dc2626;
                }
                .layer-resize-handle {
                    position: absolute;
                    right: -12px;
                    bottom: -12px;
                    width: 24px;
                    height: 24px;
                    border-radius: 50%;
                    background: #38bdf8;
                    border: 3px solid #0f172a;
                    cursor: nwse-resize;
                    box-shadow: 0 4px 10px rgba(0,0,0,0.4);
                    z-index: 50;
                }
                .canva-header {
                    position: relative;
                    z-index: 10;
                    padding: 0 0 calc(20px * var(--pad-scale));
                    display: flex;
                    flex-direction: column;
                    justify-content: center;
                    flex-shrink: 0;
                }
                .canva-main-title {
                    margin: 0;
                    line-height: 0.96;
                    letter-spacing: -0.015em;
                    background: none;
                }
                .canva-sub-title {
                    margin: calc(8px * var(--pad-scale)) 0 0;
                    line-height: 1;
                    letter-spacing: 0;
                }
                .canva-pills-stack {
                    position: relative;
                    z-index: 10;
                    display: flex;
                    flex-direction: column;
                    justify-content: flex-start;
                    margin: 0;
                    flex: 0 1 auto;
                    min-height: 0;
                    overflow: visible;
                    gap: calc(var(--max-day-gap, 34px) * var(--pad-scale));
                }
                .canva-empty-state {
                    text-align: center;
                    font-size: calc(34px * var(--text-scale));
                    font-weight: 800;
                    margin: 40px 0;
                }
                .canva-pill-card {
                    position: relative;
                    box-sizing: border-box;
                    flex-shrink: 0;
                    padding: calc(20px * var(--pad-scale)) 28px;
                    min-height: calc(150px * var(--pad-scale));
                    display: grid;
                    align-items: center;
                    column-gap: 18px;
                }
                .canva-day-col {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    text-align: center;
                    line-height: 1.02;
                }
                .canva-day-name {
                    font-size: calc(44px * var(--text-scale) * var(--card-text-scale));
                    font-weight: 800;
                    letter-spacing: 0.01em;
                }
                .canva-day-num {
                    font-size: calc(46px * var(--text-scale) * var(--card-text-scale));
                    font-weight: 800;
                    margin-top: calc(2px * var(--pad-scale));
                }
                .canva-month-badge {
                    margin-top: calc(6px * var(--pad-scale));
                    padding: calc(2px * var(--pad-scale)) calc(12px * var(--text-scale));
                    border-radius: 999px;
                    font-size: calc(19px * var(--text-scale));
                    font-weight: 800;
                    letter-spacing: 0.06em;
                    line-height: 1.15;
                }
                .canva-events-rows {
                    position: relative;
                    display: flex;
                    flex-direction: column;
                    justify-content: center;
                    gap: calc(12px * var(--pad-scale));
                    min-width: 0;
                }
                .canva-event-row {
                    display: grid;
                    align-items: center;
                    column-gap: 40px;
                    min-width: 0;
                }
                .canva-event-title {
                    font-size: calc(33px * var(--text-scale) * var(--card-text-scale));
                    font-weight: 800;
                    line-height: 1.15;
                    white-space: pre-line;
                    word-break: break-word;
                }
                .canva-full-divider {
                    position: absolute;
                    top: 0;
                    bottom: 0;
                    width: 4px;
                    border-radius: 2px;
                    opacity: 0.92;
                    pointer-events: none;
                }
                .canva-event-time {
                    font-size: calc(33px * var(--text-scale) * var(--card-text-scale));
                    font-weight: 800;
                    line-height: 1.15;
                    font-variant-numeric: tabular-nums;
                    white-space: nowrap;
                    text-align: left;
                }
                .canva-footer {
                    position: relative;
                    z-index: 10;
                    text-align: center;
                    margin-top: auto;
                    padding-top: calc(16px * var(--pad-scale));
                    font-size: calc(27px * var(--text-scale) * var(--footer-text-scale, 1));
                    font-weight: 800;
                    letter-spacing: 0.02em;
                    flex-shrink: 0;
                }
                .share-controls {
                    margin-top: 1.5rem;
                    text-align: center;
                    display: flex;
                    align-items: center;
                    gap: 0.65rem;
                    flex-wrap: wrap;
                    justify-content: center;
                }
                .week-override-control {
                    display: inline-flex;
                    align-items: center;
                    gap: 0.35rem;
                    font-size: 0.88rem;
                }
                .week-override-control input[type="date"],
                .inspector-week-picker input[type="date"] {
                    width: auto;
                    margin: 0;
                    border: 1px solid rgba(255, 255, 255, 0.25);
                    background: rgba(255, 255, 255, 0.08);
                    color: #fff;
                    border-radius: 6px;
                    padding: 0.32rem 0.45rem;
                    font-size: 0.84rem;
                    color-scheme: dark;
                }
                .mini-step-btn {
                    padding: 0.32rem 0.55rem;
                    line-height: 1.1;
                }
                .inspector-week-picker {
                    display: grid;
                    grid-template-columns: auto 1fr auto;
                    gap: 0.4rem;
                    align-items: center;
                }
                .export-scale-control {
                    display: inline-flex;
                    align-items: center;
                    gap: 0.35rem;
                    font-size: 0.88rem;
                }
                .export-scale-control select {
                    border: 1px solid rgba(255,255,255,0.25);
                    background: rgba(255,255,255,0.08);
                    color: #fff;
                    border-radius: 6px;
                    padding: 0.35rem 0.45rem;
                }

                /* Full-Screen Split Visual Editor */
                .studio-shell {
                    position: fixed;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    top: 0;
                    z-index: 900;
                    background: #090d16;
                    color: #f8fafc;
                    display: flex;
                    flex-direction: column;
                    overflow: hidden;
                }
                .studio-topbar {
                    min-height: 54px;
                    background: #0f172a;
                    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
                    padding: 0.45rem 1rem;
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 0.75rem;
                    flex-wrap: wrap;
                    flex-shrink: 0;
                    z-index: 20;
                }
                .studio-topbar-left,
                .studio-topbar-right {
                    display: flex;
                    align-items: center;
                    gap: 0.5rem;
                    flex-wrap: wrap;
                }
                .studio-badge {
                    font-size: 0.78rem;
                    padding: 0.22rem 0.55rem;
                    border-radius: 999px;
                    background: rgba(255, 255, 255, 0.08);
                    color: rgba(255, 255, 255, 0.85);
                }
                .studio-badge.crossover-badge {
                    background: rgba(168, 85, 247, 0.25);
                    border: 1px solid rgba(216, 180, 254, 0.4);
                    color: #f3e8ff;
                }
                .studio-zoom-select {
                    display: inline-flex;
                    align-items: center;
                    gap: 0.35rem;
                    font-size: 0.82rem;
                }
                .studio-zoom-select select {
                    background: rgba(255, 255, 255, 0.08);
                    color: #fff;
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    border-radius: 6px;
                    padding: 0.3rem 0.45rem;
                }
                .studio-btn {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    padding: 0.38rem 0.72rem;
                    border-radius: 6px;
                    font-size: 0.84rem;
                    font-weight: 600;
                    cursor: pointer;
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    background: rgba(255, 255, 255, 0.08);
                    color: #fff;
                }
                .studio-btn:hover {
                    background: rgba(255, 255, 255, 0.16);
                }
                .studio-btn.primary {
                    background: #2563eb;
                    border-color: #3b82f6;
                }
                .studio-btn.primary:hover {
                    background: #1d4ed8;
                }
                .studio-btn.done-btn {
                    background: #16a34a;
                    border-color: #22c55e;
                }
                .studio-btn.danger {
                    background: rgba(220, 38, 38, 0.25);
                    border-color: rgba(248, 113, 113, 0.5);
                    color: #fecaca;
                }
                .studio-body {
                    flex: 1;
                    min-height: 0;
                    overflow: hidden;
                    display: grid;
                    grid-template-columns: minmax(0, 1fr) 410px;
                }
                .studio-canvas-stage {
                    position: relative;
                    min-height: 0;
                    overflow: auto;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    padding: 1.5rem;
                    background: radial-gradient(circle at center, #131c31 0%, #090d16 100%);
                }
                .studio-stage-tip {
                    margin: 0.75rem 0 0;
                    font-size: 0.8rem;
                    color: rgba(255, 255, 255, 0.55);
                }
                .studio-inspector {
                    background: #0f172a;
                    border-left: 1px solid rgba(255, 255, 255, 0.12);
                    display: flex;
                    flex-direction: column;
                    min-height: 0;
                    overflow: hidden;
                }
                .studio-tabs {
                    display: grid;
                    grid-template-columns: repeat(4, 1fr);
                    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
                    flex-shrink: 0;
                }
                .studio-tabs button {
                    background: transparent;
                    border: none;
                    border-bottom: 2px solid transparent;
                    color: rgba(255, 255, 255, 0.65);
                    padding: 0.7rem 0.4rem;
                    font-size: 0.8rem;
                    font-weight: 700;
                    cursor: pointer;
                }
                .studio-tabs button.active {
                    color: #38bdf8;
                    border-bottom-color: #38bdf8;
                    background: rgba(56, 189, 248, 0.06);
                }
                .studio-tab-content {
                    flex: 1;
                    min-height: 0;
                    overflow-y: auto;
                    overscroll-behavior: contain;
                    padding: 1rem;
                }
                .inspector-section {
                    display: flex;
                    flex-direction: column;
                    gap: 0.75rem;
                }
                .inspector-section h4 {
                    margin: 0.35rem 0 0;
                    font-size: 0.9rem;
                    color: #e2e8f0;
                    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
                    padding-bottom: 0.35rem;
                }
                .inspector-section h5 {
                    margin: 0;
                    font-size: 0.84rem;
                    color: #38bdf8;
                }
                .inspector-row-between {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 0.5rem;
                }
                .inspector-btn-group {
                    display: flex;
                    gap: 0.4rem;
                }
                .inspector-muted {
                    font-size: 0.82rem;
                    color: rgba(255, 255, 255, 0.6);
                    margin: 0;
                    line-height: 1.4;
                }
                .inspector-grid-2 {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 0.6rem;
                }
                .inspector-field {
                    display: flex;
                    flex-direction: column;
                    gap: 0.3rem;
                    font-size: 0.8rem;
                    color: rgba(255, 255, 255, 0.82);
                }
                .inspector-field input[type="text"],
                .inspector-field input:not([type]),
                .inspector-field input[type="number"],
                .inspector-field textarea,
                .inspector-field select {
                    background: rgba(255, 255, 255, 0.07);
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    color: #fff;
                    border-radius: 6px;
                    padding: 0.4rem 0.5rem;
                    font-size: 0.84rem;
                    font-family: inherit;
                    resize: vertical;
                }
                .inspector-field input[type="color"] {
                    width: 100%;
                    height: 2.1rem;
                    padding: 0.15rem;
                    background: rgba(255, 255, 255, 0.07);
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    border-radius: 6px;
                }
                .inspector-checkbox {
                    display: flex;
                    align-items: center;
                    gap: 0.45rem;
                    font-size: 0.82rem;
                    cursor: pointer;
                }
                .layer-stack-list {
                    display: flex;
                    flex-direction: column;
                    gap: 0.4rem;
                }
                .layer-stack-item {
                    display: flex;
                    align-items: center;
                    gap: 0.45rem;
                    padding: 0.45rem 0.55rem;
                    border-radius: 6px;
                    background: rgba(255, 255, 255, 0.05);
                    border: 1px solid rgba(255, 255, 255, 0.12);
                    cursor: pointer;
                    font-size: 0.82rem;
                }
                .layer-stack-item.selected {
                    border-color: #38bdf8;
                    background: rgba(56, 189, 248, 0.12);
                }
                .layer-stack-name {
                    flex: 1;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
                .layer-z-pill {
                    font-size: 0.72rem;
                    padding: 0.1rem 0.4rem;
                    border-radius: 4px;
                    background: rgba(255, 255, 255, 0.12);
                }
                .mini-icon-btn {
                    background: rgba(255, 255, 255, 0.1);
                    border: none;
                    color: #fff;
                    border-radius: 4px;
                    padding: 0.15rem 0.4rem;
                    cursor: pointer;
                }
                .selected-layer-panel {
                    margin-top: 0.35rem;
                    padding: 0.75rem;
                    border-radius: 8px;
                    background: rgba(255, 255, 255, 0.04);
                    border: 1px solid rgba(56, 189, 248, 0.35);
                    display: flex;
                    flex-direction: column;
                    gap: 0.65rem;
                }
                .depth-presets {
                    display: flex;
                    gap: 0.45rem;
                    flex-wrap: wrap;
                }
                .inspector-events-list {
                    display: flex;
                    flex-direction: column;
                    gap: 0.55rem;
                }
                .inspector-event-card {
                    padding: 0.55rem;
                    border-radius: 7px;
                    background: rgba(255, 255, 255, 0.05);
                    border: 1px solid rgba(255, 255, 255, 0.12);
                    display: flex;
                    flex-direction: column;
                    gap: 0.4rem;
                }
                .inspector-event-card.is-hidden {
                    opacity: 0.5;
                }
                .inspector-event-top {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    font-size: 0.78rem;
                }
                .inspector-event-time {
                    color: #d8b4fe;
                    font-weight: 700;
                }
                .inspector-event-title {
                    background: rgba(255, 255, 255, 0.08);
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    color: #fff;
                    border-radius: 5px;
                    padding: 0.35rem 0.5rem;
                    font-size: 0.84rem;
                }
                .inspector-custom-dates {
                    display: flex;
                    flex-direction: column;
                    gap: 0.35rem;
                }
                .inspector-custom-dates input {
                    background: rgba(255, 255, 255, 0.08);
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    color: #fff;
                    border-radius: 5px;
                    padding: 0.3rem 0.45rem;
                    font-size: 0.8rem;
                }
                @media (max-width: 900px) {
                    .studio-body {
                        grid-template-columns: 1fr;
                        grid-template-rows: 1fr 48vh;
                    }
                    .studio-inspector {
                        border-left: none;
                        border-top: 1px solid rgba(255, 255, 255, 0.12);
                    }
                }
                @media print {
                    .no-print { display: none; }
                    body { background: white; }
                    #share-week-view { padding: 0; }
                }
            `}</style>
        </div>
    );
}