/* carview.js - the car preview strip under the centre display: the car's outside lamps as the
   app's UDS writes light them (emu.js forwards the head-unit stub's {t:'extlights'} state).
   Both views are the performance apps' painted artwork over one night floor: the rear
   (car/rear-base.webp) with the tail strips' emission as an additive layer (car/rear-light.webp),
   the front (car/front-base.webp, baked from apps/vlights/Icons/BMW_FRONT-VIEW.png) with the
   angel-eye strips' emission per side (car/front-drl-l/r.webp) and the rest of the lamps as
   glow overlays baked at the painting's own pixels (car/front-high/indl/indr/cornl/cornr/fog.webp)
   - all by kit/tools/carpreview_assets.py. The views mirror each other as a real car does:
   the car's left side is the viewer's right in the front view, the viewer's left in the rear. */

const el = (tag, attrs, ...kids) => {
    const d = document.createElement(tag);
    for (const k in attrs || {}) {
        if (k === 'className') d.className = attrs[k];
        else if (k === 'dataset') Object.assign(d.dataset, attrs[k]);
        else d.setAttribute(k, attrs[k]);
    }
    d.append(...kids);
    return d;
};

/* the rear pane's overlay spots, in fractions of the painted art (measured in carpreview_assets.py):
   the indicators burn amber at the clusters' outer ends, reverse is the white inner sections,
   the rear fog is the intense red spot low in the bumper. */
const REAR_SPOTS = [
    { cls: 'rl-indL', fn: 'indL' }, { cls: 'rl-indR', fn: 'indR' },
    { cls: 'rl-revL', fn: 'reverse' }, { cls: 'rl-revR', fn: 'reverse' },
    { cls: 'rl-rearFog', fn: 'rearFog' },
];
const REAR_POOLS = [
    { cls: 'rp-brake', fn: 'brake' }, { cls: 'rp-brake', fn: 'ess' },
    { cls: 'rp-indL', fn: 'indL' }, { cls: 'rp-indR', fn: 'indR' },
    { cls: 'rp-reverse', fn: 'reverse' },
];

/* the front pane's baked glow overlays: each an image of the whole canvas, screen-blended over the
   base. Mind the mirror: the viewer's left half of the painting is the car's RIGHT side, so the
   file baked at the viewer-left positions belongs to the car's right-hand functions. */
const FRONT_OVERLAYS = [
    { src: 'car/front-high.webp', fn: 'high' },
    { src: 'car/front-indl.webp', fn: 'indR' },     // viewer-left amber burn = the car's right indicator
    { src: 'car/front-indr.webp', fn: 'indL' },
    { src: 'car/front-cornl.webp', fn: 'cornR' },
    { src: 'car/front-cornr.webp', fn: 'cornL' },
    { src: 'car/front-fog.webp', fn: 'fog' },
];
const FRONT_POOLS = [
    { cls: 'fp-high', fn: 'high' },
    { cls: 'fp-fog', fn: 'fog' },
    { cls: 'fp-indL', fn: 'indL' }, { cls: 'fp-indR', fn: 'indR' },
    { cls: 'fp-cornL', fn: 'cornL' }, { cls: 'fp-cornR', fn: 'cornR' },
];

const CarView = {
    lamps: {},
    /* builds the strip's dom once, into #carstrip */
    mount(root) {
        this.root = root;
        const rear = el('div', { className: 'rcar' },
            el('div', { className: 'rcar-floor' }),
            el('img', { className: 'rear-base', src: 'car/rear-base.webp', alt: '' }),
            // the tail strips' emission per side (rear view: the viewer's left is the car's left),
            // each twice - a wide-blurred bloom under the sharp strip, so the light spills onto
            // the bumper the way a real lamp does instead of stopping at the lens edge
            el('img', { className: 'rear-bloom', src: 'car/rear-light-l.webp', alt: '', dataset: { side: 'l' } }),
            el('img', { className: 'rear-bloom', src: 'car/rear-light-r.webp', alt: '', dataset: { side: 'r' } }),
            el('img', { className: 'rear-light', src: 'car/rear-light-l.webp', alt: '', dataset: { side: 'l' } }),
            el('img', { className: 'rear-light', src: 'car/rear-light-r.webp', alt: '', dataset: { side: 'r' } }),
            ...REAR_SPOTS.map((s) => el('div', { className: 'rl ' + s.cls, dataset: { fn: s.fn } })),
            ...REAR_POOLS.map((s) => el('div', { className: 'rpool ' + s.cls, dataset: { fn: s.fn } })));
        this.light = rear.querySelectorAll('.rear-light,.rear-bloom');
        const front = el('div', { className: 'fcar' },
            el('div', { className: 'fcar-floor' }),
            el('img', { className: 'front-base', src: 'car/front-base.webp', alt: '' }),
            // the angel-eye strips' own emission, one layer per side: the viewer-left layer
            // (front-drl-l) is the car's RIGHT-hand parking lamp, and the other way round
            el('img', { className: 'front-drl fdrl-vl', src: 'car/front-drl-l.webp', alt: '', dataset: { fn: 'parkR' } }),
            el('img', { className: 'front-drl fdrl-vr', src: 'car/front-drl-r.webp', alt: '', dataset: { fn: 'parkL' } }),
            ...FRONT_OVERLAYS.map((o) => el('img', { className: 'foverlay', src: o.src, alt: '', dataset: { fn: o.fn } })),
            ...FRONT_POOLS.map((s) => el('div', { className: 'fpool ' + s.cls, dataset: { fn: s.fn } })));
        const plusLighter = window.CSS && CSS.supports && CSS.supports('mix-blend-mode', 'plus-lighter');
        if (!plusLighter) {
            rear.querySelectorAll('.rear-light,.rear-bloom').forEach((n) => { n.style.mixBlendMode = 'screen'; });
            front.querySelectorAll('.front-drl').forEach((n) => { n.style.mixBlendMode = 'screen'; });
        }
        root.replaceChildren(
            el('div', { className: 'pane pane-front' }, el('div', { className: 'cvtag', textContent: 'FRONT' }), front),
            el('div', { className: 'pane pane-rear' }, el('div', { className: 'cvtag', textContent: 'REAR' }), rear));
        this.front = front;
        this.rear = rear;
        this.set(this.lamps);
    },
    /* the lit functions as the head unit's BDC sim has them: { high: true, brake: true, ... } */
    set(lamps) {
        this.lamps = lamps || {};
        if (!this.root) return;
        // the painted front: the glow overlays and floor pools switch by their lamp function
        this.front.querySelectorAll('.foverlay, .fpool').forEach((n) => {
            n.style.opacity = this.lamps[n.dataset.fn] ? 1 : 0;
        });
        // the shows are a rear-lamp spectacle: the parking lamps' side chase plays on the tail
        // strips only, so the angel-eyes stay dark for parkL/parkR (the front keeps the beams,
        // the amber and the fogs, which have no rear meaning of their own)
        this.front.querySelectorAll('.front-drl').forEach((n) => {
            n.style.opacity = 0;
        });
        // the painted rear: the glow spots and floor pools
        this.rear.querySelectorAll('[data-fn]').forEach((n) => { n.style.opacity = this.lamps[n.dataset.fn] ? 1 : 0; });
        // the tail strips are the painting's own emission, side by side: the chase really
        // alternates (parkL lights the left strip only), brake / ess blast both at full;
        // the bloom copy under each strip carries the glow out onto the bumper
        const full = this.lamps.brake || this.lamps.ess;
        const vis = { l: full ? 1 : this.lamps.parkL ? 0.42 : 0, r: full ? 1 : this.lamps.parkR ? 0.42 : 0 };
        this.rear.querySelectorAll('.rear-light,.rear-bloom').forEach((n) => {
            const v = vis[n.dataset.side];
            n.style.opacity = n.className === 'rear-bloom' ? Math.min(1, v * 1.25) : v;
        });
    },
};
export default CarView;
