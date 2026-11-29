'use strict';
/**
 * page.js - VLights' own centre-screen page, built on the same OEM menu
 * components the VClusters "Cluster Themes" app uses (menu_style.js): the
 * bottom main menu with the red wave-glow marking, full-height graphite
 * panels, title + angled title rule, checkbox/radio/profileValue rows and
 * the small chevron back. The tabs and what they do stay VLights' own.
 *
 *   new Page(ctx, core, { tabs: [...] }).start()
 *   core: { get(k), set(k, v), lamps, parked(), demo(), play(name), stop() }
 */
const G = require('./kit/gauges');
const themes = require('./kit/themes');
const menuStyle = require('./menu_style');

const W = 1600, H = 520;
const MENU_BOTTOM_INSET = 10;
const SIDEBAR_W = 76;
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

// the kit's own chrome (header, bar) in BMW M red, to match the menus
Object.assign(themes.THEMES.m_tricolour, { sel: '#d31c34', selText: '#ffffff', accent2: '#ec5968', bg: '#050507' });

class Page {
    constructor(ctx, core, cfg) {
        this.ctx = ctx; this.core = core; this.cfg = cfg;
        this.page = null;                 // null: the landing menu; else 'welcome' | 'shows' | 'settings'
        this.viewMenu = null;             // an open option list on the page ('speed', 'demo')
        this.menuSelection = MAIN_MENU[0][0];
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
    focus(key) { if (this.ctx.display) this.ctx.display.focusKey = 'tgt:view:' + key; }
    openViewMenu(menu, row) {
        this.viewMenu = menu;
        if (row) this.focus(row);
        this.kick();
    }
    backFromMenu() {
        if (this.viewMenu) { this.openViewMenu(null, null); return true; }
        if (this.page) { this.page = null; this.kick(); return true; }
        return false;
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
                color: playing ? '#ec5968' : this.get('armed') ? '#3ddc84' : '#8a8f9a' },
        ]);
        sidebar(cv, SIDEBAR_W, 0, bottom + 8);
        const panelBottom = bottom + 8 - MENU_BOTTOM_INSET;
        if (this.page === 'welcome') this.welcomePage(cv, panelBottom);
        else if (this.page === 'shows') this.showsPage(cv, panelBottom);
        else if (this.page === 'settings') this.settingsPage(cv, panelBottom);
        else this.landing(cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }

    /* ---------- the landing: hero above the bottom main menu ---------- */
    landing(cv, bottom) {
        const left = SIDEBAR_W;
        const h = 110, w = (W - left) / MAIN_MENU.length, y = bottom + 8 - h;
        const focus = this.ctx.display && this.ctx.display.focusKey;
        const active = MAIN_MENU.find(([id]) => focus === 'tgt:menu:' + id);
        const selected = active ? active[0] : this.menuSelection;
        this.carFront(cv, W - 880, Math.round((y - 300) / 2), 760, 280);
        menuStyle.panel(cv, left, y, W - left, h);
        MAIN_MENU.forEach(([id, title], i) => {
            const x = left + i * w, center = x + w / 2;
            menuStyle.row(cv, x, y, w, h, selected === id);
            icon(cv, id === 'welcome' ? 'star' : id === 'shows' ? 'lamps' : 'cog', center, y + 38, 1.5, menuStyle.text);
            cv.text(title, center, y + 86, 27, menuStyle.text, Object.assign({ align: 'center' }, menuStyle.font));
            cv.target(x, y, w, h, () => {
                this.menuSelection = id;
                this.page = id;
                this.viewMenu = null;
                this.focus(id === 'welcome' ? 'play' : id === 'shows' ? 'show:party' : 'armed');
                this.kick();
            }, 'menu:' + id, 0, true);
        });
        cv.fillRect(left, y, W - left, 1, '#8e929b');
    }

    /* ---------- shared OEM page chrome ---------- */
    drawMenuBack(cv) {
        const x = SIDEBAR_W + 3, y = 258 + H * 0.08;
        cv.line(x + 12, y - 12, x, y, 3, '#d5d8df');
        cv.line(x, y, x + 12, y + 12, 3, '#d5d8df');
        cv.target(x - 13, y - 29, 35, 58, () => this.backFromMenu(), 'menu-back', 0);
    }
    /** A page: title + angled rule, the full-height left panel and its split line. */
    pageFrame(cv, panelBottom, title) {
        const left = 106, top = 119, split = 656, right = W - 48;
        const x = left - 10, width = split - x - 27;
        menuStyle.panel(cv, x, top, width, panelBottom - top);
        cv.text(title, left, 73, 36, menuStyle.text, menuStyle.font);
        menuStyle.titleRule(cv, left, 94, right - left);
        cv.fillRect(split, top, 1, panelBottom - top, '#30343c');
        this.drawMenuBack(cv);
        return { left, top, split, right, x, width };
    }
    /**
     * One list row, the VClusters way: the wave-glow marking on the highlighted row,
     * optional checkbox/radio/profileValue/sub/next-arrow inside.
     */
    row(cv, x, y, width, height, id, label, opts, run) {
        const focus = ((this.ctx.display && this.ctx.display.focusKey) || '').replace(/^tgt:view:/, '');
        menuStyle.row(cv, x, y, width, height, focus === id);
        let tx = x + 21;
        const mid = y + height / 2;
        if (opts.check !== undefined) {
            menuStyle.checkbox(cv, x + 21, mid - 11, opts.check);
            tx += 32;
        }
        if (opts.radio !== undefined) {
            menuStyle.radio(cv, x + 31, mid, opts.radio);
            tx += 32;
        }
        cv.text(label, tx, opts.sub ? y + 28 : mid + 9, 27, menuStyle.text, menuStyle.font);
        if (opts.sub) cv.text(opts.sub, tx, y + 51, 20, menuStyle.secondary, menuStyle.font);
        if (opts.value) menuStyle.profileValue(cv, x + width - 146, mid - 17, 123, opts.value);
        if (opts.next) {
            const px = x + width - 20, py = opts.sub ? y + height - 12 : mid + 4;
            const tip = opts.sub ? [px + 7, py - 7] : [px + 7, py - 4];
            const tail = opts.sub ? [px + 7, py] : [px, py - 8];
            cv.quad([[px, py], tip, tail, [px, py]], menuStyle.secondary);
        }
        cv.target(x, y, width, height, () => {
            this.focus(id);
            run();
            this.kick();
        }, 'view:' + id, 0, true);
    }
    /** Radio option rows for an open viewMenu; a tap sets the value and returns to the page. */
    optionRows(cv, x, top, width, key, parentId) {
        const s = this.item(key), cur = this.get(key);
        ((s && s.options) || []).forEach(([id, label], i) => {
            this.row(cv, x, top + i * 53, width, 53, 'option:' + id, label, { radio: id === cur }, () => {
                this.set(key, id);
                this.openViewMenu(null, parentId);
            });
        });
    }
    /** The right column: a section description plus the live car-front preview. */
    preview(cv, split, top, right, panelBottom, description, dots, runId) {
        const previewX = split + 37;
        cv.text(description, previewX, top + 34, 28, menuStyle.secondary, menuStyle.font);
        const cw = Math.min(760, right - previewX), cx = previewX + (right - previewX - cw) / 2;
        this.carFront(cv, cx, top + 62, cw, Math.max(120, panelBottom - top - 62 - 40), runId ? null : dots);
        if (dots) this.dots(cv, previewX, panelBottom - 18, dots, runId != null);
    }

    /* ---------- Welcome ---------- */
    welcomePage(cv, panelBottom) {
        const f = this.pageFrame(cv, panelBottom, this.viewMenu === 'speed' ? 'Sweep speed' : 'Welcome show');
        const playing = this.core.lamps.playing;
        if (this.viewMenu === 'speed') {
            this.optionRows(cv, f.x, f.top, f.width, 'showSpeed', 'speed');
        } else {
            const running = playing === 'welcome';
            this.row(cv, f.x, f.top, f.width, 57, 'play', playing ? (running ? 'Stop the show' : 'Stop ' + playing) : 'Play now',
                { value: playing ? 'STOP' : 'PLAY' }, () => { playing ? this.core.stop() : this.core.play('welcome'); });
            this.row(cv, f.x, f.top + 57, f.width, 57, 'engine', 'Play when the engine starts',
                { check: this.get('welcomeOn') === true }, () => this.set('welcomeOn', !this.get('welcomeOn')));
            this.row(cv, f.x, f.top + 114, f.width, 72, 'speed', 'Sweep speed',
                { sub: this.optLabel('showSpeed', this.get('showSpeed')), next: true }, () => this.openViewMenu('speed', 'option:' + this.get('showSpeed')));
        }
        const focus = ((this.ctx.display && this.ctx.display.focusKey) || '').replace(/^tgt:view:/, '');
        const descriptions = {
            play: 'Run the welcome sweep on the spot.',
            engine: 'Starts the sweep when the engine fires.',
            speed: 'How quickly the lamps chase each other.',
        };
        const desc = this.viewMenu === 'speed' ? descriptions.speed
            : descriptions[focus] || 'A sweep of the lamps when the engine starts.';
        this.preview(cv, f.split, f.top, f.right, panelBottom, desc, null);
        const note = this.core.lamps.note || (this.core.parked() ? '' : 'Shows run only while the car is parked.');
        if (note) cv.text(note, f.split + 37, panelBottom - 18, 22,
            this.core.lamps.noteType === 'warn' ? '#e0a340' : menuStyle.secondary, menuStyle.font);
    }

    /* ---------- Shows ---------- */
    showsPage(cv, panelBottom) {
        const f = this.pageFrame(cv, panelBottom, 'Parked shows');
        const playing = this.core.lamps.playing;
        const keys = Object.keys(SHOW);
        keys.forEach((id, i) => {
            this.row(cv, f.x, f.top + i * 72, f.width, 72, 'show:' + id, SHOW[id].name,
                { sub: SHOW[id].desc, radio: playing === id }, () => {
                    playing === id ? this.core.stop() : this.core.play(id);
                });
        });
        const focus = ((this.ctx.display && this.ctx.display.focusKey) || '').replace(/^tgt:view:show:/, '');
        const id = playing || (SHOW[focus] ? focus : keys[0]), card = SHOW[id];
        this.preview(cv, f.split, f.top, f.right, panelBottom,
            playing === id ? card.name + ' is running.' : card.desc, card.dots, playing === id ? id : null);
    }

    /* ---------- Settings ---------- */
    settingsPage(cv, panelBottom) {
        const titles = { speed: 'Sweep speed', demo: 'Demo data' };
        const f = this.pageFrame(cv, panelBottom, titles[this.viewMenu] || 'Settings');
        if (this.viewMenu === 'speed' || this.viewMenu === 'demo') {
            this.optionRows(cv, f.x, f.top, f.width, this.viewMenu === 'speed' ? 'showSpeed' : 'demo', this.viewMenu);
        } else {
            this.row(cv, f.x, f.top, f.width, 57, 'armed', 'Light shows (master switch)',
                { check: this.get('armed') === true }, () => this.set('armed', !this.get('armed')));
            this.row(cv, f.x, f.top + 57, f.width, 57, 'engine', 'Welcome show on engine start',
                { check: this.get('welcomeOn') === true }, () => this.set('welcomeOn', !this.get('welcomeOn')));
            this.row(cv, f.x, f.top + 114, f.width, 72, 'speed', 'Sweep speed',
                { sub: this.optLabel('showSpeed', this.get('showSpeed')), next: true }, () => this.openViewMenu('speed', 'option:' + this.get('showSpeed')));
            this.row(cv, f.x, f.top + 186, f.width, 72, 'demo', 'Demo data',
                { sub: this.optLabel('demo', this.get('demo')), next: true }, () => this.openViewMenu('demo', 'option:' + this.get('demo')));
        }
        const focus = ((this.ctx.display && this.ctx.display.focusKey) || '').replace(/^tgt:view:/, '');
        const descriptions = {
            armed: 'The master switch for every light show.',
            engine: 'Starts the sweep when the engine fires.',
            speed: 'How quickly the lamps chase each other.',
            demo: 'Demo data for the app, away from the car.',
        };
        const desc = descriptions[this.viewMenu] || descriptions[focus]
            || 'The shows speak UDS to the body controller.';
        this.preview(cv, f.split, f.top, f.right, panelBottom, desc, null);
        cv.text('A lamp is always lit by the car itself, for at most', f.split + 37, panelBottom - 70, 22, menuStyle.secondary, menuStyle.font);
        cv.text('150 ms - nothing can stay on if the app stops mid-show.', f.split + 37, panelBottom - 40, 22, menuStyle.secondary, menuStyle.font);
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
            '#ec5968', Object.assign({ align: 'center', spacing: 3 }, menuStyle.font));
    }
}

/** The left sidebar strip, the same one the VClusters instrument menus draw. */
function sidebar(cv, width, top, bottom) {
    const height = bottom - top;
    if (width <= 0 || height <= 0) return;
    cv.gradientRect(0, top, width, height, [[0, '#16171b'], [0.55, '#121317'], [1, '#101115']]);
    cv.quad([[1, top + 4], [7, top], [width - 2, top], [width - 8, top + 4]], '#a2a7af');
    cv.fillRect(8, top + 1, width - 19, 1, '#d2d6dc');
    const mid = top + height / 2;
    // a little car glyph where VClusters bakes its sidebar picture
    const cx = width / 2, cy = mid;
    cv.strokeRoundRect(cx - 17, cy - 7, 34, 14, 5, 1.5, '#d8dce3');
    cv.roundRect(cx - 12, cy - 2, 9, 3, 1.5, '#5aa2ff');
    cv.roundRect(cx + 3, cy - 2, 9, 3, 1.5, '#5aa2ff');
    const edge = width - 2;
    cv.quad([[edge - 8, mid - 54], [edge, mid - 47], [edge, mid + 47], [edge - 8, mid + 54]], '#848b96');
    cv.quad([[edge - 7, mid - 51], [edge - 2, mid - 46], [edge - 2, mid + 46], [edge - 7, mid + 51]], '#c7ccd3');
    cv.fillRect(edge - 6, mid - 46, 2, 92, '#e7e9ed');
    cv.fillRect(edge - 5, mid - 10, 2, 20, '#30343b');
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
