'use strict';
/**
 * page.js - VLights' own centre-screen page in the VClusters menu_style look
 * (release-111): near-black panels, the baked Roboto menu font, and the red
 * glow-wave marking on the selected row (menu_style.js). The tabs and what
 * they do stay VLights' own.
 *
 *   new Page(ctx, core, { tabs: ['welcome', 'shows', 'settings'] }).start()
 *   core: { get(k), set(k, v), lamps, parked(), demo(), play(name), stop(), engineOn() }
 */
const G = require('./kit/gauges');
const themes = require('./kit/themes');
const menuStyle = require('./menu_style');

const W = 1600, H = 520;
const TAB = {
    welcome: { name: 'Welcome', icon: 'star' },
    shows: { name: 'Shows', icon: 'lamps' },
    settings: { name: 'Settings', icon: 'cog' },
};
// a show's preview dots, drawn left to right in the order its lamps flash
const SHOW_CARD = {
    party: { name: 'Party', desc: 'Every lamp the body controller offers, in turn', dots: ['high', 'cornL', 'cornR', 'fog', 'indL', 'indR', 'parkL', 'parkR'] },
    police: { name: 'Police', desc: 'High-beam bursts, like the warning strobe', dots: ['high', 'high', 'high', 'high', 'pause', 'pause'] },
    alternate: { name: 'Alternate', desc: 'The cornering lights, side to side', dots: ['cornL', 'cornR'] },
    flash: { name: 'Flash', desc: 'High beam and fog light, over and over', dots: ['high', 'fog'] },
};
const RAIL = { x: 106, y: 119, w: 300, h: 58 };
const CX = 452, CR = 1552, CW = CR - CX;

// the kit's own chrome (header, bar, Settings sheet) in BMW M red, to match the menus
Object.assign(themes.THEMES.m_tricolour, { sel: '#d31c34', selText: '#ffffff', accent2: '#ec5968', bg: '#0b0b0e' });

class Page {
    constructor(ctx, core, cfg) {
        this.ctx = ctx; this.core = core; this.cfg = cfg;
        this.tab = cfg.tabs[0];
        this.loop = null;
    }
    start() {
        this.loop = this.ctx.loop('MAIN', 10, () => this.render());
        this.ctx.settings.onChange(() => this.kick());
        this.ctx.onLayout(() => this.kick());
        if (this.core.lamps) this.core.lamps.on('change', () => this.kick());
        this.render();
    }
    kick() { if (this.loop && this.loop.kick) this.loop.kick(); }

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
        cv.clear('#000000');
        const bottom = G.pageBottom(cv);
        const playing = this.core.lamps.playing;
        G.frame(cv, this.ctx.theme(), [], -1, [
            this.core.demo() ? { text: 'DEMO', color: '#ffb020' } : null,
            { text: playing ? (playing + ' RUNNING').toUpperCase() : this.get('armed') ? 'ARMED' : 'OFF',
                color: playing ? '#ec5968' : this.get('armed') ? '#3ddc84' : '#8a8f9a' },
        ]);
        this.rail(cv, bottom);
        const body = { welcome: this.welcomeTab, shows: this.showsTab, settings: this.settingsTab }[this.tab];
        if (body) body.call(this, cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }

    /** The left tab rail: a dark panel column, the red marking on the open tab. */
    rail(cv, bottom) {
        menuStyle.panel(cv, RAIL.x - 6, RAIL.y, RAIL.w + 12, bottom + 8 - RAIL.y);
        this.cfg.tabs.forEach((id, i) => {
            const x = RAIL.x, y = RAIL.y + i * RAIL.h, w = RAIL.w, h = RAIL.h, sel = id === this.tab;
            menuStyle.row(cv, x, y, w, h, sel);
            icon(cv, TAB[id].icon, x + 30, y + h / 2, sel ? '#ffffff' : menuStyle.secondary);
            cv.text(TAB[id].name, x + 62, y + 37, 25, menuStyle.text, menuStyle.font);
            cv.text(this.tabValue(id), x + 62, y + h - 8, 15, menuStyle.secondary, menuStyle.font);
            cv.target(x, y, w, h, () => { this.tab = id; this.kick(); }, 'tab:' + id, 0, true);
        });
    }
    tabValue(id) {
        if (id === 'welcome') return this.get('welcomeOn') ? 'on engine start' : 'manual only';
        if (id === 'shows') return this.core.lamps.playing || 'parked only';
        if (id === 'settings') return this.optLabel('showSpeed', this.get('showSpeed')).toLowerCase() + (this.get('armed') ? ' · armed' : ' · off');
        return '';
    }

    /* ---------- Welcome ---------- */
    welcomeTab(cv, bottom) {
        const top = RAIL.y;
        cv.text('Welcome show', CX, top - 30, 36, menuStyle.text, menuStyle.font);
        menuStyle.titleRule(cv, CX, top - 8, CW);
        menuStyle.panel(cv, CX, top, CW, bottom + 8 - top);
        // the car's front: its lamps glow while a show runs
        const cw = 620, ch = 250;
        menuStyle.row(cv, CX + 20, top + 22, cw, ch, this.core.lamps.playing === 'welcome');
        this.carFront(cv, CX + 20, top + 22, cw, ch);
        // right column: what it is + the play button + its status
        const rx = CX + 20 + cw + 28, rw = CX + CW - rx - 20;
        cv.text('The BMW greeting,', rx, top + 62, 26, menuStyle.text, menuStyle.font);
        cv.text('the workshop way', rx, top + 92, 26, menuStyle.text, menuStyle.font);
        this.playButton(cv, rx, top + 124, rw, 52, 'welcome');
        cv.text(this.core.lamps.note || 'A sweep of the lamps when the engine starts', rx, top + 196, 18,
            this.core.lamps.noteType === 'warn' ? '#e0a340' : this.core.lamps.playing ? '#ec5968' : menuStyle.secondary,
            Object.assign({}, menuStyle.font, { literal: true }));
        // settings rows: the engine-start switch and the sweep speed
        let y = top + ch + 40;
        y = this.checkRow(cv, CX + 20, y, cw, 'Play when the engine starts', 'welcomeOn');
        this.pickRow(cv, CX + 20, y + 8, cw, 'Sweep speed', 'showSpeed');
        note(cv, rx, top + ch + 52, [
            'Plays through the body controller\'s',
            'workshop light functions - each lamp',
            'is lit by the car itself for at most',
            '150 ms at a time. Parked only.',
        ]);
    }

    /* ---------- Shows ---------- */
    showsTab(cv, bottom) {
        const top = RAIL.y;
        cv.text('Parked shows', CX, top - 30, 36, menuStyle.text, menuStyle.font);
        menuStyle.titleRule(cv, CX, top - 8, CW);
        menuStyle.panel(cv, CX, top, CW, bottom + 8 - top);
        cv.text(this.core.parked() ? 'Tap one to play it' : 'Stop the car to play', CX + 20, top + 38, 20, menuStyle.secondary, menuStyle.font);
        const keys = Object.keys(SHOW_CARD), rh = 66;
        keys.forEach((id, i) => {
            const x = CX + 20, y = top + 56 + i * rh, w = CW - 40, run = this.core.lamps.playing === id;
            menuStyle.row(cv, x, y, w, rh, run);
            cv.text(SHOW_CARD[id].name, x + 22, y + 30, 26, menuStyle.text, menuStyle.font);
            cv.text(SHOW_CARD[id].desc, x + 22, y + 54, 17, menuStyle.secondary, menuStyle.font);
            this.dots(cv, x + w - 230, y + rh / 2, SHOW_CARD[id].dots, run);
            const btxt = run ? 'STOP' : 'PLAY';
            menuStyle.profileValue(cv, x + w - 118, y + rh / 2 - 17, 100, btxt);
            cv.target(x, y, w, rh, () => { run ? this.core.stop() : this.core.play(id); }, 'show:' + id, 0, true);
        });
    }
    dots(cv, x, y, seq, run) {
        seq.slice(0, 10).forEach((fn, i) => {
            const c = fn === 'pause' ? '#ffffff14' : run && this.core.lamps.step === fn ? '#ffffff' : '#e3536490';
            cv.circle(x + i * 22, y, fn === 'pause' ? 3 : 5, c);
        });
    }

    /* ---------- Settings ---------- */
    settingsTab(cv, bottom) {
        const top = RAIL.y;
        cv.text('Settings', CX, top - 30, 36, menuStyle.text, menuStyle.font);
        menuStyle.titleRule(cv, CX, top - 8, CW);
        menuStyle.panel(cv, CX, top, CW, bottom + 8 - top);
        const w = 620;
        let y = top + 22;
        y = this.checkRow(cv, CX + 20, y, w, 'Light shows (master switch)', 'armed');
        y = this.checkRow(cv, CX + 20, y + 8, w, 'Welcome show on engine start', 'welcomeOn');
        this.pickRow(cv, CX + 20, y + 8, w, 'Sweep speed', 'showSpeed');
        note(cv, CX + 20 + w + 34, top + 34, [
            'The shows speak UDS to the body',
            'controller, the same writes the',
            'dealer\'s tester uses.',
            '',
            'A lamp is always lit by the car',
            'itself, for at most 150 ms -',
            'nothing can stay on if the app',
            'stops mid-show.',
            '',
            'Shows run only while the car',
            'is parked.',
        ]);
    }

    /* ---------- shared rows ---------- */
    /** A settings row with the menu_style checkbox (red when on). */
    checkRow(cv, x, y, w, title, key) {
        const h = 52, on = this.get(key) === true;
        menuStyle.row(cv, x, y, w, h, false);
        menuStyle.checkbox(cv, x + 20, y + h / 2 - 11, on);
        cv.text(title, x + 62, y + h / 2 + 9, 24, menuStyle.text, menuStyle.font);
        cv.target(x, y, w, h, () => this.set(key, !on), 'set:' + key, 0, true);
        return y + h;
    }
    /** A settings row with radio options (the menu_style red dot on the choice). */
    pickRow(cv, x, y, w, title, key) {
        const h = 52, s = this.item(key), opts = (s && s.options) || [], cur = this.get(key);
        menuStyle.row(cv, x, y, w, h, false);
        cv.text(title, x + 20, y + h / 2 + 9, 24, menuStyle.text, menuStyle.font);
        let rx = x + w - 22;
        for (let i = opts.length - 1; i >= 0; i--) {
            const txt = this.optLabel(key, opts[i][0]);
            const tw = 34 + txt.length * 11 + 30;
            rx -= tw;
            menuStyle.radio(cv, rx + 10, y + h / 2, opts[i][0] === cur);
            cv.text(txt, rx + 30, y + h / 2 + 9, 22,
                opts[i][0] === cur ? menuStyle.text : menuStyle.secondary, menuStyle.font);
            cv.target(rx, y, tw, h, () => this.set(key, opts[i][0]), 'set:' + key + ':' + opts[i][0], 0, true);
            rx -= 10;
        }
        return y + h;
    }
    /** The big red play/stop control, drawn like a profileValue. */
    playButton(cv, x, y, w, h, name) {
        const run = this.core.lamps.playing === name, ok = this.core.parked();
        const t = run ? 'STOP' : 'PLAY NOW';
        menuStyle.row(cv, x, y, w, h, run);
        cv.fillRect(x, y, w, h, run ? '#a4253920' : ok ? '#a02d4055' : '#ffffff08');
        cv.fillRect(x, y + h - 2, w, 2, run || ok ? '#e1374b' : '#75202e55');
        cv.text(t, x + w / 2, y + h / 2 + 9, 24,
            ok || run ? menuStyle.text : menuStyle.secondary,
            Object.assign({ align: 'center' }, menuStyle.font));
        cv.target(x, y, w, h, () => { run ? this.core.stop() : this.core.play(name); }, 'play:' + name, 0, true);
        if (!ok) cv.text('park the car', x + w / 2, y + h + 24, 17, menuStyle.secondary,
            Object.assign({ align: 'center' }, menuStyle.font));
    }

    /** The car's front as thin strokes; the lamps glow while its show runs. */
    carFront(cv, x, y, w, h) {
        const cx = x + w / 2, cy = y + h / 2 - 6, sc = w / 620;
        const playing = this.core.lamps.playing;
        cv.strokeRoundRect(cx - 262 * sc, cy - 40 * sc, 524 * sc, 80 * sc, 34 * sc, 2, '#ffffff22');
        cv.strokeRoundRect(cx - 200 * sc, cy - 70 * sc, 400 * sc, 36 * sc, 18 * sc, 2, '#ffffff1a');
        const lamp = (lx, ly, lw, lh, on, col) => {
            const c = on ? col : '#ffffff12';
            cv.roundRect(cx + lx * sc - lw * sc / 2, cy + ly * sc - lh * sc / 2, lw * sc, lh * sc, lh * sc / 2, c);
            if (on) cv.strokeRoundRect(cx + lx * sc - lw * sc / 2, cy + ly * sc - lh * sc / 2, lw * sc, lh * sc, lh * sc / 2, 2, '#ffffff');
        };
        const on = (names) => playing && names.indexOf(this.core.lamps.step) >= 0;
        lamp(-216, -6, 72, 24, on(['high', 'parkL', 'cornL', 'fog']), '#5aa2ff');
        lamp(216, -6, 72, 24, on(['high', 'parkR', 'cornR', 'fog']), '#5aa2ff');
        lamp(-146, 24, 30, 11, on(['indL']), '#e0a340');
        lamp(146, 24, 30, 11, on(['indR']), '#e0a340');
        lamp(0, 8, 190, 13, on(['brake']), '#e05555');
        if (playing) cv.text(playing === 'welcome' ? 'WELCOME' : playing.toUpperCase(), cx, y + 34, 15,
            '#ec5968', Object.assign({ align: 'center', spacing: 3 }, menuStyle.font));
    }
}

function note(cv, x, y, lines) { lines.forEach((s, i) => cv.text(s, x, y + i * 24, 17, menuStyle.secondary, menuStyle.font)); }

/** Line icons for the rail, about 26 px, centred on (x, y). */
function icon(cv, name, x, y, c) {
    const lw = 2.2;
    if (name === 'star') {
        cv.line(x, y - 11, x + 3, y - 3, lw, c); cv.line(x + 3, y - 3, x + 11, y, lw, c);
        cv.line(x + 11, y, x + 3, y + 3, lw, c); cv.line(x + 3, y + 3, x, y + 11, lw, c);
        cv.line(x, y + 11, x - 3, y + 3, lw, c); cv.line(x - 3, y + 3, x - 11, y, lw, c);
        cv.line(x - 11, y, x - 3, y - 3, lw, c); cv.line(x - 3, y - 3, x, y - 11, lw, c);
        cv.circle(x + 9, y - 9, 1.4, c); cv.circle(x - 10, y + 7, 1.1, c);
    } else if (name === 'lamps') {
        cv.arc(x - 4, y, 9, 11, 0, 360, c);
        cv.line(x + 8, y - 8, x + 15, y - 12, lw, c);
        cv.line(x + 9, y, x + 16, y, lw, c);
        cv.line(x + 8, y + 8, x + 15, y + 12, lw, c);
    } else if (name === 'cog') {
        cv.arc(x, y, 6.5, 9, 0, 360, c);
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            cv.line(x + Math.sin(a) * 9, y - Math.cos(a) * 9, x + Math.sin(a) * 13, y - Math.cos(a) * 13, 3, c);
        }
    }
}

module.exports = Page;
