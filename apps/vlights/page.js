'use strict';
/**
 * page.js - VLights' own centre-screen page, in the VClusters look (design/settings-mock-v2):
 * near-black with a soft blue glow, a rail of tabs on the left (icon, name, current value),
 * glass cards, BMW blue for what is on. Lights-shaped tabs, not the cluster's.
 *
 *   new Page(ctx, core, { tabs: ['welcome', 'shows', 'settings'] }).start()
 *   core: { get(k), set(k, v), lamps, parked(), engineOn(), play(name), stop() }
 *
 * Drawn on the kit's canvas screen: taps land on cv.target. Plain Node 8.
 */
const G = require('./kit/gauges');
const themes = require('./kit/themes');

const W = 1600, H = 520;
const A = G.withAlpha;
const C = {
    bg: '#05070a', glow: '#0d1a2e', text: '#eef2f8', dim: '#8a96a8', label: '#6f7b8f', line: '#ffffff12',
    blue: '#2b7fff', blueHi: '#5aa2ff', blueDeep: '#1c69d4', live: '#7fd3a0', off: '#c3cad6',
    amber: '#e0a340', red: '#e05555',
};
const RAIL = { x: 16, y: 54, w: 252, h: 66, gap: 8 };
const CX = 300, CR = 1584, CW = CR - CX;
const TAB = {
    welcome: { name: 'Welcome', icon: 'star' },
    shows: { name: 'Shows', icon: 'lamps' },
    settings: { name: 'Settings', icon: 'cog' },
};
// a show card's preview dots, drawn left to right in the order they flash
const SHOW_CARD = {
    party: { name: 'Party', desc: 'Every lamp the body controller offers, in turn', dots: ['high', 'cornL', 'cornR', 'fog', 'indL', 'indR', 'parkL', 'parkR'] },
    police: { name: 'Police', desc: 'High-beam bursts, like the warning strobe', dots: ['high', 'high', 'high', 'high', 'pause', 'pause'] },
    alternate: { name: 'Alternate', desc: 'The cornering lights, side to side', dots: ['cornL', 'cornR'] },
    flash: { name: 'Flash', desc: 'High beam and fog light, over and over', dots: ['high', 'fog'] },
};

// the kit's own chrome (header, bar, Settings sheet) in BMW blue, to match the page
Object.assign(themes.THEMES.m_tricolour, { sel: C.blue, selText: '#ffffff', accent2: C.blueHi, bg: C.bg });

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
        cv.clear(C.bg);
        const bottom = G.pageBottom(cv);
        cv.gradientRect(0, 0, W, bottom + 8, [[0, C.glow], [0.55, '#070a10'], [1, C.bg]]);
        const playing = this.core.lamps.playing;
        G.frame(cv, this.ctx.theme(), [], -1, [
            this.core.demo() ? { text: 'DEMO', color: '#ffb020' } : null,
            { text: playing ? (playing + ' RUNNING').toUpperCase() : this.get('armed') ? 'ARMED' : 'OFF', color: playing ? C.blueHi : this.get('armed') ? '#3ddc84' : C.dim },
        ]);
        this.rail(cv, bottom);
        const body = { welcome: this.welcomeTab, shows: this.showsTab, settings: this.settingsTab }[this.tab];
        if (body) body.call(this, cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }

    rail(cv, bottom) {
        cv.fillRect(RAIL.x + RAIL.w + 15, 50, 1, bottom - 56, C.line);
        this.cfg.tabs.forEach((id, i) => {
            const x = RAIL.x, y = RAIL.y + i * (RAIL.h + RAIL.gap), w = RAIL.w, h = RAIL.h, sel = id === this.tab;
            if (sel) {
                cv.card(x, y, w, h, 12, [[0, A(C.blue, 0.30)], [1, A(C.blueDeep, 0.10)]]);
                cv.strokeRoundRect(x, y, w, h, 12, 1, A(C.blueHi, 0.35));
                cv.roundRect(x, y + 12, 4, h - 24, 2, C.blue);
            }
            icon(cv, TAB[id].icon, x + 34, y + h / 2, sel ? C.text : C.dim);
            cv.text(TAB[id].name, x + 64, y + 30, 21, sel ? '#ffffff' : C.text, { font: 'bold', literal: true });
            cv.text(this.tabValue(id), x + 64, y + 53, 15, sel ? A(C.blueHi, 0.95) : C.dim, { literal: true });
            cv.target(x, y, w, h, () => { this.tab = id; this.kick(); }, 'tab:' + id, 12);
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
        label(cv, CX, 70, 'Welcome light show');
        // hero card: the car's front, its lamps lighting as the show runs
        const hw = 780, hh = 214, hx = CX, hy = 84;
        glass(cv, hx, hy, hw, hh, this.core.lamps.playing === 'welcome');
        this.carFront(cv, hx, hy, hw, hh);
        cv.text(this.core.lamps.note || 'A sweep of the lamps when the engine starts', hx + 24, hy + hh - 22, 16,
            this.core.lamps.noteType === 'warn' ? C.amber : this.core.lamps.playing ? C.blueHi : C.dim, { literal: true });
        // right: what it is, and the big play button
        const rx = hx + hw + 28, rw = CR - rx;
        cv.text('Welcome show', rx, hy + 34, 34, '#ffffff', { font: 'bold', literal: true });
        cv.text('The BMW greeting, the', rx, hy + 62, 17, C.dim, { literal: true });
        cv.text('workshop way', rx, hy + 84, 17, C.dim, { literal: true });
        this.playButton(cv, rx, hy + 106, rw, 64, 'welcome');
        // under the hero: the engine-start switch, and how fast the sweep is
        const by = hy + hh + 18;
        const half = (CW - 20) / 2;
        this.toggleRow(cv, CX, by, half, 'Play when the engine starts', 'welcomeOn', 50);
        this.pickRow(cv, CX + half + 20, by, half, 'Sweep speed', 'showSpeed', (v) => this.optLabel('showSpeed', v), 50);
        note(cv, CX, by + 66, [
            'Plays through the body controller\'s workshop light functions -',
            'each lamp is lit by the car itself for at most 150 ms at a time.',
            'Runs only while the car is parked.',
        ]);
    }

    /** The car's front as thin strokes; the lamps glow while its show runs. */
    carFront(cv, x, y, w, h) {
        const cx = x + w / 2, cy = y + h / 2 - 6, sc = w / 780;
        const playing = this.core.lamps.playing;
        // silhouette: a low front with a windshield, all in thin dim lines
        cv.strokeRoundRect(cx - 330 * sc, cy - 44 * sc, 660 * sc, 88 * sc, 40 * sc, 2, '#ffffff22');
        cv.strokeRoundRect(cx - 250 * sc, cy - 78 * sc, 500 * sc, 40 * sc, 20 * sc, 2, '#ffffff1a');
        // the lamps: two headlight clusters, indicator slivers, a light bar
        const lamp = (lx, ly, lw, lh, on, col) => {
            const c = on ? col : '#ffffff12';
            cv.roundRect(cx + lx * sc - lw * sc / 2, cy + ly * sc - lh * sc / 2, lw * sc, lh * sc, lh * sc / 2, c);
            if (on) cv.strokeRoundRect(cx + lx * sc - lw * sc / 2, cy + ly * sc - lh * sc / 2, lw * sc, lh * sc, lh * sc / 2, 2, '#ffffff');
        };
        const on = (names) => playing && names.indexOf(this.core.lamps.step) >= 0;
        lamp(-270, -6, 90, 26, on(['high', 'parkL', 'cornL', 'fog']), C.blueHi);   // left headlight
        lamp(270, -6, 90, 26, on(['high', 'parkR', 'cornR', 'fog']), C.blueHi);    // right headlight
        lamp(-180, 26, 34, 12, on(['indL']), C.amber);                             // left indicator
        lamp(180, 26, 34, 12, on(['indR']), C.amber);                              // right indicator
        lamp(0, 8, 240, 14, on(['brake']), C.red);                                 // the light bar
        if (playing) cv.text(playing === 'welcome' ? 'WELCOME' : playing.toUpperCase(), cx, cy - 92 * sc, 15,
            A(C.blueHi, 0.9), { align: 'center', spacing: 3, literal: true });
    }

    /* ---------- Shows ---------- */
    showsTab(cv, bottom) {
        label(cv, CX, 70, this.core.parked() ? 'Parked shows - tap one to play it' : 'Parked shows - stop the car to play');
        const keys = Object.keys(SHOW_CARD), cols = 2, gap = 16;
        const cw = (CW - gap * (cols - 1)) / cols, ch = Math.min(168, (bottom - 92 - gap) / 2);
        keys.forEach((id, i) => {
            const x = CX + (i % cols) * (cw + gap), y = 92 + Math.floor(i / cols) * (ch + gap);
            const run = this.core.lamps.playing === id;
            glass(cv, x, y, cw, ch, run);
            cv.text(SHOW_CARD[id].name, x + 22, y + 34, 24, '#ffffff', { font: 'bold', literal: true });
            cv.text(SHOW_CARD[id].desc, x + 22, y + 60, 15, C.dim, { literal: true });
            this.dots(cv, x + 22, y + ch - 46, SHOW_CARD[id].dots, run);
            const btxt = run ? 'STOP' : 'PLAY';
            const bw = cv.textWidth(btxt, 16, { font: 'bold', literal: true }) + 44, bx = x + cw - bw - 18, by = y + ch - 52;
            cv.roundRect(bx, by, bw, 38, 19, run ? '#ffffff14' : this.core.parked() ? C.blue : '#ffffff10');
            cv.text(btxt, bx + bw / 2, by + 25, 16, run || this.core.parked() ? '#ffffff' : C.dim, { align: 'center', font: 'bold', literal: true });
            cv.target(bx, by, bw, 38, () => { run ? this.core.stop() : this.core.play(id); }, 'show:' + id, 19);
        });
    }
    dots(cv, x, y, seq, run) {
        seq.slice(0, 14).forEach((fn, i) => {
            const c = fn === 'pause' ? '#ffffff10' : run && this.core.lamps.step === fn ? '#ffffff' : A(C.blueHi, 0.75);
            cv.circle(x + i * 22, y, fn === 'pause' ? 3 : 5, c);
        });
    }

    /* ---------- Settings ---------- */
    settingsTab(cv, bottom) {
        label(cv, CX, 70, 'Settings');
        const w = 660, y0 = 94, rh = 58;
        this.toggleRow(cv, CX, y0, w, 'Light shows (master switch)', 'armed', rh);
        this.toggleRow(cv, CX, y0 + rh + 12, w, 'Welcome show on engine start', 'welcomeOn', rh);
        this.pickRow(cv, CX, y0 + 2 * (rh + 12), w, 'Sweep speed', 'showSpeed', (v) => this.optLabel('showSpeed', v), rh);
        note(cv, CX + w + 34, y0 + 8, [
            'The shows speak UDS to the body controller,',
            'the same writes the dealer\'s tester uses.',
            '',
            'A lamp is always lit by the car itself, for at',
            'most 150 ms - nothing can stay on if the app',
            'stops mid-show. The session is handed back',
            'after every run.',
            '',
            'Shows run only while the car is parked.',
        ]);
    }

    /* ---------- shared rows ---------- */
    toggleRow(cv, x, y, w, title, key, h) {
        const on = this.get(key) === true;
        glass(cv, x, y, w, h, false);
        cv.text(title, x + 20, y + h / 2 + 7, 19, on ? '#ffffff' : C.text, { font: on ? 'bold' : 'label', literal: true });
        const tw = 58, th = 30, tx = x + w - tw - 16, ty = y + (h - th) / 2;
        cv.roundRect(tx, ty, tw, th, th / 2, on ? C.blue : '#ffffff14');
        cv.circle(tx + (on ? tw - th / 2 : th / 2), ty + th / 2, th / 2 - 4, '#ffffff');
        cv.target(x, y, w, h, () => this.set(key, !on), 'set:' + key, 14);
        return y + h + 12;
    }
    pickRow(cv, x, y, w, title, key, fmt, h) {
        const s = this.item(key), opts = (s && s.options) || [], cur = this.get(key);
        glass(cv, x, y, w, h, false);
        cv.text(title, x + 20, y + h / 2 + 7, 19, C.text, { literal: true });
        let cx = x + w - 16;
        for (let i = opts.length - 1; i >= 0; i--) {
            const txt = fmt(opts[i][0]);
            const cw = cv.textWidth(txt, 13, { font: 'bold', literal: true }) + 18;
            cx -= cw;
            cv.roundRect(cx, y + (h - 28) / 2, cw, 28, 14, opts[i][0] === cur ? C.blue : '#ffffff12');
            cv.text(txt, cx + cw / 2, y + h / 2 + 5, 13, opts[i][0] === cur ? '#ffffff' : C.off, { align: 'center', font: 'bold', literal: true });
            cv.target(cx, y + (h - 28) / 2, cw, 28, () => this.set(key, opts[i][0]), 'set:' + key + ':' + opts[i][0], 14);
            cx -= 6;
        }
        return y + h + 12;
    }
    playButton(cv, x, y, w, h, name) {
        const run = this.core.lamps.playing === name, ok = this.core.parked();
        const t = run ? 'STOP' : 'PLAY NOW';
        cv.card(x, y, w, h, 14, run ? [[0, '#ffffff14'], [1, '#ffffff08']] : ok ? [[0, C.blue], [1, C.blueDeep]] : [[0, '#ffffff10'], [1, '#ffffff06']]);
        if (!run) cv.strokeRoundRect(x, y, w, h, 14, 1, ok ? A(C.blueHi, 0.6) : C.line);
        cv.text(t, x + w / 2, y + h / 2 + 7, 21, ok || run ? '#ffffff' : C.dim, { align: 'center', font: 'bold', spacing: 2, literal: true });
        cv.target(x, y, w, h, () => { run ? this.core.stop() : this.core.play(name); }, 'play:' + name, 14);
        if (!ok) cv.text('park the car', x + w / 2, y + h + 20, 13, C.dim, { align: 'center', literal: true });
    }
}

function label(cv, x, y, s) { cv.text(s.toUpperCase(), x, y, 14, C.label, { font: 'bold', spacing: 2.4, literal: true }); }
function note(cv, x, y, lines) { lines.forEach((s, i) => cv.text(s, x, y + i * 24, 16, C.dim, { literal: true })); }
function glass(cv, x, y, w, h, sel) {
    if (sel) {
        cv.card(x, y, w, h, 16, [[0, A(C.blue, 0.16)], [1, A(C.blueDeep, 0.05)]]);
        cv.strokeRoundRect(x, y, w, h, 16, 2, C.blue);
    } else {
        cv.card(x, y, w, h, 16, [[0, '#ffffff0b'], [1, '#ffffff04']]);
        cv.strokeRoundRect(x, y, w, h, 16, 1, C.line);
    }
}

/** Line icons for the rail, about 26 px, centred on (x, y). */
function icon(cv, name, x, y, c) {
    const lw = 2.2;
    if (name === 'star') {
        // a sparkle: a four-point star with small flares
        cv.line(x, y - 11, x + 3, y - 3, lw, c); cv.line(x + 3, y - 3, x + 11, y, lw, c);
        cv.line(x + 11, y, x + 3, y + 3, lw, c); cv.line(x + 3, y + 3, x, y + 11, lw, c);
        cv.line(x, y + 11, x - 3, y + 3, lw, c); cv.line(x - 3, y + 3, x - 11, y, lw, c);
        cv.line(x - 11, y, x - 3, y - 3, lw, c); cv.line(x - 3, y - 3, x, y - 11, lw, c);
        cv.circle(x + 9, y - 9, 1.4, c); cv.circle(x - 10, y + 7, 1.1, c);
    } else if (name === 'lamps') {
        // a headlight: an ellipse with three light rays to the right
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
