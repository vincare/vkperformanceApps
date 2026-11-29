'use strict';
/**
 * page.js - VLights' own centre-screen page, built with the same OEM menu
 * components the VClusters "Cluster Themes" app uses (apps/vclusters/page.js,
 * instrumentMenu mode): a bottom main menu with the red OEM selection, pages
 * with the title + hairline rule, a small chevron back, the graphite left list
 * (red edge heading, dark rows, red selection), radio options and the focus bar.
 * The tabs and what they do stay VLights' own.
 *
 *   new Page(ctx, core, { tabs: [...] }).start()
 *   core: { get(k), set(k, v), lamps, parked(), demo(), play(name), stop() }
 */
const G = require('./kit/gauges');
const themes = require('./kit/themes');

const W = 1600, H = 520;
const MAIN_MENU = [
    ['welcome', 'Welcome'],
    ['shows', 'Shows'],
    ['settings', 'Settings'],
];
const SHOW = {
    party: { name: 'Party', desc: 'Every lamp the body controller offers, in turn', dots: ['high', 'cornL', 'cornR', 'fog', 'indL', 'indR', 'parkL', 'parkR'] },
    police: { name: 'Police', desc: 'High-beam bursts, like the warning strobe', dots: ['high', 'high', 'high', 'high', 'pause', 'pause'] },
    alternate: { name: 'Alternate', desc: 'The cornering lights, side to side', dots: ['cornL', 'cornR'] },
    flash: { name: 'Flash', desc: 'High beam and fog light, over and over', dots: ['high', 'fog'] },
};
const F = { font: 'label', literal: true };
// the OEM menu palette, copied from the VClusters instrument pages
const O = {
    text: '#f1f1f2', caption: '#c7cad0', dim: '#8a8f9a',
    head: '#1a1b22', edge: '#b73446', panel: '#111318', sel: '#301921',
    optBg: '#1b1e25', optSel: '#381b23', divider: '#343740', focus: '#bb6671',
    ring: '#bdc1cb', dot: '#dd485c', split: '#30343c', rule: '#484d56', back: '#d5d8df',
};
// the kit's own chrome (header, bar) in BMW M red, to match the menus
Object.assign(themes.THEMES.m_tricolour, { sel: '#d31c34', selText: '#ffffff', accent2: '#ec5968', bg: '#050507' });

class Page {
    constructor(ctx, core, cfg) {
        this.ctx = ctx; this.core = core; this.cfg = cfg;
        this.page = null;                 // null: the landing menu; else 'welcome' | 'shows' | 'settings'
        this.menuSelection = 'welcome';
        this.loop = null;
    }
    start() {
        const ctx = this.ctx;
        if (ctx.display) {
            ctx.display.hideBar = true;
            ctx.display.customBackBtn = false;
            ctx.display.hideBackBtn = true;
            ctx.display.onBack = () => this.backFromMenu();
        }
        this.loop = ctx.loop('MAIN', 10, () => this.render());
        ctx.settings.onChange(() => this.kick());
        ctx.onLayout(() => this.kick());
        if (this.core.lamps) this.core.lamps.on('change', () => this.kick());
        this.render();
    }
    kick() { if (this.loop && this.loop.kick) this.loop.kick(); }
    backFromMenu() {
        if (!this.page) return false;
        this.page = null;
        this.kick();
        return true;
    }

    /* ---------- settings ---------- */
    get(k) { return this.ctx.settings.get(k); }
    set(k, v) { if (this.ctx.settings.get(k) !== v) this.ctx.settings.set(k, v); this.kick(); }
    item(k) { return this.ctx.settings.item(k); }
    optLabel(k, v) {
        const s = this.item(k), o = s && (s.options || []).find((x) => x[0] === v);
        return o ? o[1] : String(v);
    }

    /* ---------- drawing ---------- */
    render() {
        const cv = this.ctx.canvas(W, H);
        cv.hideTargetMark = true;
        cv.clear('#000000');
        const bottom = G.pageBottom(cv);
        const playing = this.core.lamps.playing;
        G.frame(cv, this.ctx.theme(), [], -1, [
            this.core.demo() ? { text: 'DEMO', color: '#ffb020' } : null,
            { text: playing ? (playing + ' RUNNING').toUpperCase() : this.get('armed') ? 'ARMED' : 'OFF',
                color: playing ? '#ec5968' : this.get('armed') ? '#3ddc84' : O.dim },
        ]);
        if (this.page === 'welcome') this.welcomePage(cv);
        else if (this.page === 'shows') this.showsPage(cv);
        else if (this.page === 'settings') this.settingsPage(cv);
        else this.landing(cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }

    /* ---------- the landing: hero above the bottom main menu ---------- */
    landing(cv, bottom) {
        const h = 110, w = W / MAIN_MENU.length, y = bottom + 8 - h;
        const focus = this.ctx.display && this.ctx.display.focusKey;
        const active = MAIN_MENU.find(([id]) => focus === 'tgt:menu:' + id);
        const selected = active ? active[0] : this.menuSelection;
        cv.gradientRect(0, 0, W, y, [[0, '#11131a'], [1, '#050507']]);
        // the car's front, placed like the vehicle model image in VClusters
        this.carFront(cv, W - 880, Math.round((y - 300) / 2), 760, 280);
        cv.gradientRect(0, y, W, h, [[0, '#17191f'], [1, '#09090b']]);
        MAIN_MENU.forEach(([id, title], i) => {
            const x = i * w, center = x + w / 2;
            if (selected === id) cv.gradientRect(x, y, w, h, [[0, '#79212c'], [0.45, '#3d111a'], [1, '#09090b']]);
            icon(cv, id === 'welcome' ? 'star' : id === 'shows' ? 'lamps' : 'cog', center, y + 38, 1.5, O.text);
            cv.text(title, center, y + 86, 28, O.text, Object.assign({ align: 'center' }, F));
            cv.target(x, y, w, h, () => {
                this.menuSelection = id;
                this.page = id;
                this.kick();
            }, 'menu:' + id, 0);
        });
        cv.fillRect(0, y, W, 1, '#8e929b');
    }

    /* ---------- shared OEM page chrome ---------- */
    drawMenuBack(cv) {
        cv.line(92, 246, 80, 258, 3, O.back);
        cv.line(80, 258, 92, 270, 3, O.back);
        cv.target(67, 229, 35, 58, () => this.backFromMenu(), 'menu-back', 0);
    }
    title(cv, s, right) {
        cv.text(s, 112, 88, 36, O.text, F);
        cv.fillRect(112, 108, right - 112, 1, O.rule);
    }
    /** The heading cell of a left list: graphite, the red left edge, big label. */
    heading(cv, x, y, w, s) {
        cv.fillRect(x, y, w, 60, O.head);
        cv.fillRect(x, y, 4, 60, O.edge);
        cv.text(s, x + 20, y + 39, 29, O.text, F);
    }
    /** A flat OEM list row; active = the red selection, focused = the top focus bar. */
    rowBox(cv, x, y, w, h, active, key) {
        const focus = this.ctx.display && this.ctx.display.focusKey;
        cv.fillRect(x, y, w, h, active ? O.sel : O.panel);
        cv.fillRect(x, y + h - 1, w, 1, O.divider);
        if (key && focus === 'tgt:' + key) cv.fillRect(x, y, w, 2, O.focus);
    }
    radio(cv, x, y, on) {
        cv.arc(x, y, 8, 10, 0, 360, O.ring);
        if (on) cv.circle(x, y, 5, O.dot);
    }
    /** The OEM toggle pill, in menu red when on. */
    toggle(cv, x, y, on) {
        cv.roundRect(x, y, 66, 32, 16, on ? '#d31c34' : '#ffffff1f');
        cv.circle(on ? x + 50 : x + 16, y + 16, 12, on ? '#ffffff' : '#c9d1dc');
    }
    toggleRow(cv, x, y, w, h, name, key) {
        const on = this.get(key) === true;
        this.rowBox(cv, x, y, w, h, false, 'set:' + key);
        cv.text(name, x + 20, y + h / 2 + 9, 25, O.text, F);
        this.toggle(cv, x + w - 86, y + h / 2 - 16, on);
        cv.target(x, y, w, h, () => this.set(key, !on), 'set:' + key, 0);
        return y + h;
    }

    /* ---------- Welcome ---------- */
    welcomePage(cv) {
        const left = 112, top = 134, split = 658, right = W - 48;
        const listX = left - 10, listW = split - listX - 27;
        this.drawMenuBack(cv);
        this.title(cv, 'Welcome show', right);
        cv.fillRect(split, top, 1, 346, O.split);
        // the left list: the play control as the heading cell, then the options
        const playing = this.core.lamps.playing;
        const running = playing === 'welcome';
        this.heading(cv, listX, top, listW, running ? 'Stop the show' : playing ? 'Stop ' + playing : 'Play now');
        cv.target(listX, top, listW, 60, () => {
            playing ? this.core.stop() : this.core.play('welcome');
        }, 'welcome:play', 0);
        let y = top + 66;
        y = this.toggleRow(cv, listX, y, listW, 52, 'Play when the engine starts', 'welcomeOn');
        // the sweep speed as the OEM radio option list under a slim group label
        cv.text('SWEEP SPEED', listX + 20, y + 30, 15, O.dim, { font: 'bold', spacing: 2.4, literal: true });
        y += 38;
        const s = this.item('showSpeed'), opts = (s && s.options) || [], cur = this.get('showSpeed');
        opts.forEach(([value, label]) => {
            const key = 'speed:' + value;
            this.rowBox(cv, listX, y, listW, 43, value === cur, key);
            this.radio(cv, listX + 26, y + 21, value === cur);
            cv.text(label, listX + 52, y + 32, 27, O.text, F);
            cv.target(listX, y, listW, 43, () => this.set('showSpeed', value), key, 0);
            y += 43;
        });
        // right: caption + the car, its lamps glow while the show runs
        const rx = split + 37, rw = right - rx;
        cv.text('A sweep of the lamps when the engine starts.', rx, top + 34, 28, O.caption, F);
        const cw = Math.min(760, rw), cx = rx + (rw - cw) / 2;
        this.carFront(cv, cx, top + 63, cw, 280);
        const note = this.core.lamps.note || (this.core.parked() ? 'Tap Play now to run it on the spot.'
            : 'Shows run only while the car is parked.');
        cv.text(note, rx, top + 380, 22, this.core.lamps.noteType === 'warn' ? '#e0a340' : O.dim, F);
    }

    /* ---------- Shows ---------- */
    showsPage(cv) {
        const left = 112, top = 134, split = 658, right = W - 48;
        const listX = left - 10, listW = split - listX - 27;
        this.drawMenuBack(cv);
        this.title(cv, 'Parked shows', right);
        cv.fillRect(split, top, 1, 346, O.split);
        this.heading(cv, listX, top, listW, this.core.parked() ? 'Tap a show to play' : 'Stop the car to play');
        const keys = Object.keys(SHOW), playing = this.core.lamps.playing;
        keys.forEach((id, i) => {
            const y = top + 66 + i * 43, key = 'show:' + id, on = playing === id;
            this.rowBox(cv, listX, y, listW, 43, on, key);
            this.radio(cv, listX + 26, y + 21, on);
            cv.text(SHOW[id].name, listX + 52, y + 32, 27, O.text, F);
            cv.target(listX, y, listW, 43, () => { on ? this.core.stop() : this.core.play(id); }, key, 0);
        });
        // right: the preview of the running (or hovered, or first) show
        const focus = this.ctx.display && this.ctx.display.focusKey;
        const hovered = keys.find((id) => focus === 'tgt:show:' + id);
        const id = playing || hovered || keys[0], card = SHOW[id];
        const rx = split + 37, rw = right - rx;
        cv.text(card.name, rx, top + 34, 28, O.caption, F);
        cv.text(card.desc, rx, top + 68, 22, O.dim, F);
        const cw = Math.min(760, rw), cx = rx + (rw - cw) / 2;
        this.carFront(cv, cx, top + 100, cw, 250, id === playing ? null : card.dots);
        this.dots(cv, rx, top + 386, card.dots, id === playing);
    }

    /* ---------- Settings ---------- */
    settingsPage(cv) {
        const left = 112, top = 126, width = 1070;
        this.drawMenuBack(cv);
        this.title(cv, 'Settings', W - 48);
        let y = this.toggleRow(cv, left, top, width, 54, 'Light shows (master switch)', 'armed');
        y = this.toggleRow(cv, left, y, width, 54, 'Welcome show on engine start', 'welcomeOn');
        // the sweep speed, the Modes-page way: a label row with an option box per choice
        const focus = this.ctx.display && this.ctx.display.focusKey;
        const s = this.item('showSpeed'), opts = (s && s.options) || [], cur = this.get('showSpeed');
        cv.fillRect(left, y, width, 58, O.panel);
        cv.fillRect(left, y + 57, width, 1, O.divider);
        cv.text('Sweep speed', left + 22, y + 38, 27, O.text, F);
        opts.forEach(([value, label], j) => {
            const x = left + 434 + j * 310, w = 284, key = 'speed:' + value, active = value === cur;
            cv.fillRect(x, y, w, 58, active ? O.optSel : O.optBg);
            if (focus === 'tgt:' + key) cv.fillRect(x, y, w, 2, O.focus);
            cv.arc(x + 24, y + 29, 8, 10, 0, 360, O.ring);
            if (active) cv.circle(x + 24, y + 29, 5, O.dot);
            cv.text(label, x + 46, y + 38, 25, O.text, F);
            cv.target(x, y, w, 58, () => this.set('showSpeed', value), key, 0);
        });
        y += 58 + 40;
        cv.text('The shows speak UDS to the body controller, the same writes the', left, y, 22, O.dim, F);
        cv.text('dealer\'s tester uses. A lamp is lit by the car itself for at most', left, y + 30, 22, O.dim, F);
        cv.text('150 ms - nothing can stay on if the app stops mid-show.', left, y + 60, 22, O.dim, F);
    }

    /* ---------- shared drawings ---------- */
    /** The show's preview dots, drawn left to right in the order its lamps flash. */
    dots(cv, x, y, seq, run) {
        seq.slice(0, 10).forEach((fn, i) => {
            const c = fn === 'pause' ? '#ffffff14' : run && this.core.lamps.step === fn ? '#ffffff' : '#e3536490';
            cv.circle(x + i * 22, y, fn === 'pause' ? 3 : 5, c);
        });
    }
    /** The car's front as thin strokes; the lamps glow while a show runs (or by a preset list). */
    carFront(cv, x, y, w, h, preview) {
        const cx = x + w / 2, cy = y + h / 2 - 6, sc = w / 620;
        const playing = this.core.lamps.playing;
        cv.strokeRoundRect(cx - 262 * sc, cy - 40 * sc, 524 * sc, 80 * sc, 34 * sc, 2, '#ffffff22');
        cv.strokeRoundRect(cx - 200 * sc, cy - 70 * sc, 400 * sc, 36 * sc, 18 * sc, 2, '#ffffff1a');
        const lamp = (lx, ly, lw, lh, on, col) => {
            const c = on ? col : '#ffffff12';
            cv.roundRect(cx + lx * sc - lw * sc / 2, cy + ly * sc - lh * sc / 2, lw * sc, lh * sc, lh * sc / 2, c);
            if (on) cv.strokeRoundRect(cx + lx * sc - lw * sc / 2, cy + ly * sc - lh * sc / 2, lw * sc, lh * sc, lh * sc / 2, 2, '#ffffff');
        };
        const on = (names) => preview ? names.indexOf(preview[Math.floor(Date.now() / 300) % preview.length]) >= 0
            : playing && names.indexOf(this.core.lamps.step) >= 0;
        lamp(-216, -6, 72, 24, on(['high', 'parkL', 'cornL', 'fog']), '#5aa2ff');
        lamp(216, -6, 72, 24, on(['high', 'parkR', 'cornR', 'fog']), '#5aa2ff');
        lamp(-146, 24, 30, 11, on(['indL']), '#e0a340');
        lamp(146, 24, 30, 11, on(['indR']), '#e0a340');
        lamp(0, 8, 190, 13, on(['brake']), '#e05555');
        if (playing) cv.text(playing === 'welcome' ? 'WELCOME' : playing.toUpperCase(), cx, y + 34, 15,
            '#ec5968', Object.assign({ align: 'center', spacing: 3 }, F));
    }
}

/** Line icons for the bottom menu, scaled by k (~1.5), centred on (x, y). */
function icon(cv, name, x, y, k, c) {
    const lw = 2.2, L = (x1, y1, x2, y2) => cv.line(x + x1 * k, y + y1 * k, x + x2 * k, y + y2 * k, lw, c);
    if (name === 'star') {
        L(0, -11, 3, -3); L(3, -3, 11, 0); L(11, 0, 3, 3); L(3, 3, 0, 11);
        L(0, 11, -3, 3); L(-3, 3, -11, 0); L(-11, 0, -3, -3); L(-3, -3, 0, -11);
        cv.circle(x + 9 * k, y - 9 * k, 1.4, c); cv.circle(x - 10 * k, y + 7 * k, 1.1, c);
    } else if (name === 'lamps') {
        cv.arc(x - 4 * k, y, 9 * k, 11 * k, 0, 360, c);
        L(8, -8, 15, -12); L(9, 0, 16, 0); L(8, 8, 15, 12);
    } else if (name === 'cog') {
        cv.arc(x, y, 6.5 * k, 9 * k, 0, 360, c);
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            cv.line(x + Math.sin(a) * 9 * k, y - Math.cos(a) * 9 * k,
                x + Math.sin(a) * 13 * k, y - Math.cos(a) * 13 * k, 3, c);
        }
    }
}

module.exports = Page;
