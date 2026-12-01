'use strict';
/**
 * page.js - VLights' centre-screen menu, drawn exactly the way the VClusters
 * instrument menu is (apps/vclusters/page.js): the chrome header strip with the
 * angled silver rule and the page title, the left rail and its notch on the
 * landing, the bottom main menu with icons over labels, the hero title with
 * italic detail lines and the framed preview square on the right, and the
 * sub-pages' full-height graphite panel of wave-glow rows with the split line
 * and the right-hand preview column. The content stays VLights' own.
 *
 *   new Page(ctx, core, cfg).start()
 *   core: { get(k), set(k, v), lamps, parked(), demo(), play(name), stop() }
 */
const path = require('path');
const zlib = require('zlib');
const G = require('./kit/gauges');
const themes = require('./kit/themes');
const rec = require('./kit/record');
const menuStyle = require('./menu_style');

// the painted car artwork for the preview squares, baked by hand into artwork/*.json
// ({ w, h, z: base64 deflated RGBA } - the same shape vclusters' previews.js inflates)
const artPack = require('./kit/pack').open(path.join(__dirname, 'artwork'));
const ART = {};
function artwork(name) {
    if (ART[name] !== undefined) return ART[name];
    let out = null;
    try {
        const p = artPack.json(name + '.json');
        if (p && p.z) {
            const px = zlib.inflateSync(Buffer.from(p.z, 'base64'));
            if (px.length === p.w * p.h * 4) {
                const id = { front: 0x49560010, rear: 0x49560011, homecar: 0x49560012 }[name] || 0x49560013;
                rec.setImage(id, p.w, p.h, px);
                out = { id, w: p.w, h: p.h };
            }
        }
    } catch (e) { out = null; }
    ART[name] = out;
    return out;
}

const W = 1600, H = 520;
const INNER_SHIFT = W * 0.02;                    // 32
const INNER_LEFT = 55 + INNER_SHIFT;             // 87
const SETTINGS_SPLIT = 686 + INNER_SHIFT;        // 718
const SETTINGS_ROW = 68, SETTINGS_DETAIL_ROW = 82;
const SETTINGS_LABEL = 31, SETTINGS_SUMMARY = 23;
const MENU_BOTTOM_INSET = 10;

const MAIN_MENU = [
    ['welcome', 'Welcome', ['The lamp sweep when the engine starts']],
    ['shows', 'Shows', ['G20 Show · Party']],
    ['settings', 'Settings', ['The master switch · Sweep speed · Demo data']],
];
const SHOW = {
    g20: { name: 'G20 Show', desc: 'Seventeen seconds of rear-light warfare: turbo chase, amber invasion, the strobe', dots: ['parkL', 'parkR', 'indL', 'indR', 'brake', 'reverse', 'brake'] },
    party: { name: 'Party', desc: 'Every lamp the body controller offers, in turn', dots: ['high', 'cornL', 'cornR', 'fog', 'indL', 'indR', 'parkL', 'parkR'] },
};

// the kit's own chrome in BMW M red, to match the menus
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
        if (this.viewMenu) { const p = this.viewMenu; this.viewMenu = null; this.focus(p); this.kick(); return true; }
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

    /* ---------- the page title, in the chrome header strip ---------- */
    pageTitle() {
        if (!this.page) return 'VLights';
        if (this.page === 'welcome') return this.viewMenu === 'speed' ? 'Sweep speed' : 'Welcome show';
        if (this.page === 'shows') return 'Parked shows';
        return { speed: 'Sweep speed', demo: 'Demo data' }[this.viewMenu] || 'Settings';
    }

    /* ---------- drawing ---------- */
    render() {
        const cv = this.ctx.canvas(W, H);
        cv.hideTargetMark = true;
        cv.clear('#000000');
        const bottom = G.pageBottom(cv);
        G.frame(cv, this.ctx.theme(), [], -1);
        const panelBottom = bottom + 8 - MENU_BOTTOM_INSET;
        const title = this.pageTitle();
        if (this.ctx.display) {
            this.ctx.display.drawHeader = (chrome, geometry, sheet) =>
                menuStyle.header(chrome, geometry, sheet && sheet.title || title);
        } else if (this.ctx.ui && this.ctx.ui.text) {
            this.ctx.ui.text('MAIN_TITLE', title);
        }
        if (this.ctx.display && this.page && cv.chrome && cv.place) {
            this.ctx.display.drawSidebar = (chrome, width, ctop, cbottom) => {
                chrome.fillRect(0, ctop, width, cbottom - ctop, '#000000');
            };
        }
        if (this.page === 'welcome') this.welcomePage(cv, panelBottom);
        else if (this.page === 'shows') this.showsPage(cv, panelBottom);
        else if (this.page === 'settings') this.settingsPage(cv, panelBottom);
        else this.landing(cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }

    /* ---------- the landing: hero + preview square above the bottom main menu ---------- */
    landing(cv, bottom) {
        const extra = Math.max(0, cv.extra || 0);
        const navGrowth = 12;
        const navHeight = 120 + navGrowth;               // 132
        const h = navHeight + extra;
        const left = 0;
        const w = (W - left) / MAIN_MENU.length, y = bottom + 8 - navHeight;
        const navTop = y;
        const focus = this.ctx.display && this.ctx.display.focusKey;
        const active = MAIN_MENU.find(([id]) => focus === 'tgt:menu:' + id);
        const selected = active ? active[0] : this.menuSelection;
        const entry = MAIN_MENU.find(([id]) => id === selected) || MAIN_MENU[0];

        // the hero: the big title and its italic detail lines
        const summaryX = left + 88;
        const titleY = Math.max(120, navTop * 0.40);
        cv.text('VLights', summaryX, titleY, 72, menuStyle.text, { font: 'bold', literal: true });
        entry[2].forEach((line, i) => cv.text(line, summaryX, titleY + 47 + i * 36, 28,
            menuStyle.secondary, menuStyle.italic));

        // the framed preview square on the right with the big G20 reaching out from behind
        // it, the studio floor and the cast shadow - the vclusters home composition
        const size = Math.min(312, navTop - 54);
        const right = W - 56;
        const sx = right - size, sy = Math.max(16, (navTop - size) / 2);
        const car = artwork('homecar');
        if (car && size > 2) {
            const width = size * 2.05;
            const height = width * car.h / car.w;
            const visibleRight = sx + size * 0.36;
            const carX = visibleRight - width * 0.9166;
            const carY = sy + (size - height) / 2 - size * 0.025;
            // the PNG's lowest tire pixels sit at ~92% of its height: the floor's contact line
            const roadY = carY + height * 0.92;
            const floorX = carX - width * 0.22;
            const floorW = width * 1.28;
            const floorH = size * 0.17;
            const layerTop = Math.floor(roadY - floorH * 0.05);
            const layerX = Math.floor(floorX);
            const floor = G.layer('vlights:studio-floor:' + [size, car.w, car.h, floorX - layerX, roadY - layerTop].join(':'),
                floorW + 2, floorH + roadY - layerTop + 2, (layer) => {
                    const rows = 64, segments = 64;
                    for (let row = 0; row < rows; row++) {
                        const t = (row + 0.5) / rows;
                        const vertical = Math.sin(Math.PI * t);
                        const spread = 0.72 + 0.28 * t;
                        const rowW = floorW * spread;
                        const rowX = floorX + (floorW - rowW) / 2;
                        for (let seg = 0; seg < segments; seg++) {
                            const u = (seg + 0.5) / segments;
                            const edge = Math.min(1, u * 5, (1 - u) * 5);
                            const feather = edge * edge * (3 - 2 * edge);
                            const alpha = Math.round(24 * vertical * feather).toString(16).padStart(2, '0');
                            if (alpha !== '00') layer.fillRect(rowX - layerX + rowW * seg / segments,
                                roadY - layerTop + floorH * row / rows, rowW / segments + 0.4, floorH / rows + 0.2,
                                '#667080' + alpha);
                        }
                    }
                    const shadow = (cx, cy, rx, ry, peak) => {
                        const sy2 = 24, sx2 = 48;
                        for (let iy = 0; iy < sy2; iy++) {
                            const v = ((iy + 0.5) / sy2) * 2 - 1;
                            const span = Math.sqrt(Math.max(0, 1 - v * v));
                            for (let ix = 0; ix < sx2; ix++) {
                                const u = (ix + 0.5) / sx2;
                                const side = Math.min(1, u * 4, (1 - u) * 4);
                                const fade = side * side * (3 - 2 * side) * span;
                                const alpha = Math.round(peak * fade * 255).toString(16).padStart(2, '0');
                                if (alpha !== '00') layer.fillRect(cx - layerX - rx * span + rx * span * 2 * ix / sx2,
                                    cy - layerTop + ry * v, rx * span * 2 / sx2 + 0.4, ry * 2 / sy2 + 0.3,
                                    '#030405' + alpha);
                            }
                        }
                    };
                    shadow(carX + width * 0.53, roadY + size * 0.010, width * 0.095, size * 0.010, 0.34);
                    shadow(carX + width * 0.77, roadY + size * 0.009, width * 0.075, size * 0.009, 0.28);
                    shadow(carX + width * 0.64, roadY + size * 0.022, width * 0.30, size * 0.022, 0.16);
                });
            cv.blit(floor, layerX, layerTop);
            cv.image(car.id, carX, carY, width, height);
            // the cast shadow ends at the outside of the frame and falls onto the car
            const shadowW = Math.round(size * 0.20);
            const cast = G.layer('vlights:preview-shadow:' + size, shadowW, size, (layer) => {
                const shadowRows = 32;
                for (let row = 0; row < shadowRows; row++) {
                    const top = Math.round(size * row / shadowRows);
                    const bottom = Math.round(size * (row + 1) / shadowRows);
                    const v = (row + 0.5) / shadowRows;
                    const edge = Math.min(1, v * 8, (1 - v) * 8);
                    const taper = edge * edge * (3 - 2 * edge);
                    for (let col = 0; col < shadowW; col++) {
                        const towardFrame = (col + 0.5) / shadowW;
                        const alpha = Math.round(170 * towardFrame * towardFrame * taper);
                        if (alpha) layer.fillRect(col, top, 1, bottom - top,
                            '#000000' + alpha.toString(16).padStart(2, '0'));
                    }
                }
            });
            cv.blit(cast, sx - shadowW, Math.round(sy));
        }
        cv.fillRect(sx, sy, size, size, '#33343a');
        cv.fillRect(sx + 1, sy + 1, size - 2, size - 2, '#0d1017');
        this.artIn(cv, 'front', sx, sy, size);

        // the bottom main menu reaches into the left margin column: the strip is already
        // drawn full-width on the canvas, the chrome just stops blacking the column out
        // the bottom main menu reaches into the left margin column, panel and silver line
        // continuous to the screen's edge; the column above the strip stays black
        const firstSel = selected === MAIN_MENU[0][0];
        const x0l = cv.place ? -cv.place.ox / cv.place.scale - 2 : 0;
        if (this.ctx.display && cv.chrome && cv.place) {
            const stripY = Math.round(y * cv.place.scale + cv.place.oy);
            const stripH = Math.round(h * cv.place.scale);
            const waveW = Math.round((w - x0l) * cv.place.scale);
            this.ctx.display.drawSidebar = (chrome, width, ctop, cbottom) => {
                chrome.fillRect(0, ctop, width, Math.max(0, stripY - ctop), '#000000');
                chrome.gradientRect(0, stripY, width, stripH, [[0, '#151619'], [0.57, '#121317'], [1, '#101014']]);
                if (firstSel) {
                    chrome.image(0x48520001, 0, stripY, waveW, stripH);
                    chrome.fillRect(0, stripY + stripH - 5, width, 3, '#e0283b25');
                    chrome.fillRect(0, stripY + stripH - 2, width, 2, '#e1374b');
                }
                chrome.fillRect(0, stripY, width, 1, '#8e929b');
                if (stripY + stripH < cbottom) chrome.fillRect(0, stripY + stripH, width, cbottom - stripY - stripH, '#000000');
            };
        }
        menuStyle.panel(cv, left, y, W - left, h);
        MAIN_MENU.forEach(([id, label], i) => {
            const x = left + i * w;
            menuStyle.row(cv, x, y, w, h, selected === id);
            cv.target(x, y, w, h, () => {
                this.menuSelection = id;
                this.page = id;
                this.viewMenu = null;
                this.focus(id === 'welcome' ? 'play' : id === 'shows' ? 'show:g20' : 'armed');
                this.kick();
            }, 'menu:' + id, 0, true);
        });
        if (firstSel) cv.image(0x48520001, x0l, y, w - x0l, h);
        MAIN_MENU.forEach(([id, label], i) => {
            const x = left + i * w, center = x + w / 2;
            const contentY = y + navGrowth / 2;
            icon(cv, id, center, contentY + 40, 1.5, menuStyle.text);
            cv.text(label, center, contentY + 94, 30, menuStyle.text,
                Object.assign({ align: 'center' }, menuStyle.font));
        });
        cv.fillRect(left, y, W - left, 1, '#8e929b');
    }

    /* ---------- shared OEM page chrome ---------- */
    /** The small back chevron in the left margin, chrome-aware like VClusters'. */
    drawMenuBack(cv) {
        const y = 258 + H * 0.08;                       // 299.6 logical
        const place = cv.chrome && cv.place;
        const width = place ? place.w : W;
        const screenX = (place ? 24 : 14) + width * 0.04;
        const scale = place ? place.scale : 1;
        const origin = place ? place.ox : 0;
        const x = (screenX - origin) / scale;
        const chevron = (canvas, tip, center) => {
            canvas.line(tip + 18, center - 17, tip, center, 4, '#d5d8df');
            canvas.line(tip, center, tip + 18, center + 17, 4, '#d5d8df');
        };
        if (place && this.ctx.display) {
            this.ctx.display.drawBackIndicator = (chrome, current) =>
                chevron(chrome, screenX, y * current.scale + current.oy);
        } else chevron(cv, x, y);

        const right = INNER_LEFT - 6;
        cv.target(0, y - 65, right, 130, () => this.backFromMenu(), 'instrument-back', 0, true);
    }
    /** A sub-page's frame: the full-height left panel, the split line, the back chevron. */
    pageFrame(cv, panelBottom) {
        const left = INNER_LEFT, split = SETTINGS_SPLIT, right = W - 48;
        const x = left - 10, width = split - x - 27;
        const top = cv.chrome ? 38 : 6;
        menuStyle.panel(cv, x, top, width, panelBottom - top);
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
            menuStyle.checkbox(cv, x + 21, mid - 13, opts.check);
            tx += 38;
        }
        if (opts.radio !== undefined) {
            menuStyle.radio(cv, x + 33, mid, opts.radio);
            tx += 38;
        }
        cv.text(label, tx, mid + (opts.sub ? -5 : 10), SETTINGS_LABEL, menuStyle.text, menuStyle.font);
        if (opts.sub) cv.text(opts.sub, tx, mid + 22, SETTINGS_SUMMARY, menuStyle.secondary, menuStyle.font);
        if (opts.value) menuStyle.profileValue(cv, x + width - 165, mid - 20, 142, opts.value);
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
            this.row(cv, x, top + i * 63, width, 63, 'option:' + id, label, { radio: id === cur }, () => {
                this.set(key, id);
                this.openViewMenu(null, parentId);
            });
        });
    }
    /** The artwork centred in its square, as wide as the frame allows. */
    artIn(cv, name, sx, sy, size) {
        const art = artwork(name);
        if (!art) return;
        const aw = size - 16, ah = art.h * aw / art.w;
        cv.image(art.id, sx + 8, sy + (size - ah) / 2, aw, ah);
    }
    /** The right column: a description line plus the framed artwork preview. */
    preview(cv, split, top, right, panelBottom, description, dots, runId, art) {
        const previewX = split + 37;
        cv.text(description, previewX, top + 34, 28, menuStyle.secondary, menuStyle.font);
        const size = Math.min(312, panelBottom - (top + 62) - 8 - 40, right - previewX);
        const sx = (previewX + right - size) / 2;
        const sy = top + 62 + (panelBottom - 8 - (top + 62) - size - 34) / 2;
        cv.fillRect(sx, sy, size, size, '#33343a');
        cv.fillRect(sx + 1, sy + 1, size - 2, size - 2, '#0d1017');
        this.artIn(cv, art || 'front', sx, sy, size);
        if (runId) cv.text(runId.toUpperCase(), sx + size / 2, sy + size - 24, 15,
            '#ec5968', Object.assign({ align: 'center', spacing: 3 }, menuStyle.font));
        if (dots) this.dots(cv, previewX, panelBottom - 18, dots, runId != null);
    }

    /* ---------- Welcome ---------- */
    welcomePage(cv, panelBottom) {
        const f = this.pageFrame(cv, panelBottom);
        const playing = this.core.lamps.playing;
        if (this.viewMenu === 'speed') {
            this.optionRows(cv, f.x, f.top, f.width, 'showSpeed', 'speed');
        } else {
            const running = playing === 'welcome';
            this.row(cv, f.x, f.top, f.width, SETTINGS_ROW, 'play', playing ? (running ? 'Stop the show' : 'Stop ' + playing) : 'Play now',
                { value: playing ? 'STOP' : 'PLAY' }, () => { playing ? this.core.stop() : this.core.play('welcome'); });
            this.row(cv, f.x, f.top + SETTINGS_ROW, f.width, SETTINGS_ROW, 'engine', 'Play when the engine starts',
                { check: this.get('welcomeOn') === true }, () => this.set('welcomeOn', !this.get('welcomeOn')));
            this.row(cv, f.x, f.top + SETTINGS_ROW * 2, f.width, SETTINGS_DETAIL_ROW, 'speed', 'Sweep speed',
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
        const f = this.pageFrame(cv, panelBottom);
        const playing = this.core.lamps.playing;
        const keys = Object.keys(SHOW);
        keys.forEach((id, i) => {
            this.row(cv, f.x, f.top + i * SETTINGS_DETAIL_ROW, f.width, SETTINGS_DETAIL_ROW, 'show:' + id, SHOW[id].name,
                { sub: SHOW[id].desc, radio: playing === id }, () => {
                    playing === id ? this.core.stop() : this.core.play(id);
                });
        });
        const focus = ((this.ctx.display && this.ctx.display.focusKey) || '').replace(/^tgt:view:show:/, '');
        const id = playing === 'welcome' ? keys[0] : playing || (SHOW[focus] ? focus : keys[0]), card = SHOW[id];
        this.preview(cv, f.split, f.top, f.right, panelBottom,
            playing === id ? card.name + ' is running.' : card.desc, card.dots, playing === id ? id : null, 'rear');
    }

    /* ---------- Settings ---------- */
    settingsPage(cv, panelBottom) {
        const f = this.pageFrame(cv, panelBottom);
        if (this.viewMenu === 'speed' || this.viewMenu === 'demo') {
            this.optionRows(cv, f.x, f.top, f.width, this.viewMenu === 'speed' ? 'showSpeed' : 'demo', this.viewMenu);
        } else {
            this.row(cv, f.x, f.top, f.width, SETTINGS_ROW, 'armed', 'Light shows (master switch)',
                { check: this.get('armed') === true }, () => this.set('armed', !this.get('armed')));
            this.row(cv, f.x, f.top + SETTINGS_ROW, f.width, SETTINGS_ROW, 'engine', 'Welcome show on engine start',
                { check: this.get('welcomeOn') === true }, () => this.set('welcomeOn', !this.get('welcomeOn')));
            this.row(cv, f.x, f.top + SETTINGS_ROW * 2, f.width, SETTINGS_DETAIL_ROW, 'speed', 'Sweep speed',
                { sub: this.optLabel('showSpeed', this.get('showSpeed')), next: true }, () => this.openViewMenu('speed', 'option:' + this.get('showSpeed')));
            this.row(cv, f.x, f.top + SETTINGS_ROW * 2 + SETTINGS_DETAIL_ROW, f.width, SETTINGS_DETAIL_ROW, 'demo', 'Demo data',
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
        cv.text('Every lamp is timed by the car itself and extinguishes itself,', f.split + 37, panelBottom - 70, 22, menuStyle.secondary, menuStyle.font);
        cv.text('so nothing can stay on if the app stops mid-show.', f.split + 37, panelBottom - 40, 22, menuStyle.secondary, menuStyle.font);
    }

    /* ---------- shared drawings ---------- */
    /** The show's preview dots, drawn left to right in the order its lamps flash. */
    dots(cv, x, y, seq, run) {
        seq.slice(0, 10).forEach((fn, i) => {
            const c = fn === 'pause' ? '#ffffff14' : run && this.core.lamps.step === fn ? '#ffffff' : '#e3536490';
            cv.circle(x + i * 22, y, fn === 'pause' ? 3 : 5, c);
        });
    }
}

/** Line icons for the bottom menu, scaled by k (~1.5), centred on (x, y). */
/* The tab icons, ported from apps/vlights/Icons/*.svg (96x64 viewBox, strokes). */
function icon(cv, name, x, y, k, c) {
    const s = k * 0.32;
    const P = (pts, w) => cv.stroke(pts.map((p) => [x + p[0] * s, y + p[1] * s]), w || 1.9, c);
    const Z = (pts, w) => { pts.push(pts[0]); P(pts, w); };
    if (name === 'welcome') {
        Z([[-31, 5], [-26, -2], [-19, -15], [0, -17.5], [19, -15], [26, -2], [31, 5], [31, 17], [25, 20], [-25, 20], [-31, 17]], 2.1);
        P([[-23, -3], [0, -5], [23, -3]]);
        P([[-26, 20], [-26, 23], [-18, 23], [-18, 20]]); P([[18, 20], [18, 23], [26, 23], [26, 20]]);
        Z([[-25, 2], [-12, 5], [-14, 11], [-25, 8]]); Z([[25, 2], [12, 5], [14, 11], [25, 8]]);
        Z([[-8, 2], [-4, 1], [-1, 3], [-1, 12], [-5, 13], [-9, 10]]);
        Z([[8, 2], [4, 1], [1, 3], [1, 12], [5, 13], [9, 10]]);
        P([[-19, 16], [19, 16]]);
        P([[-24, 5], [-20, 8], [-15, 7]], 2.3); P([[24, 5], [20, 8], [15, 7]], 2.3);
        P([[-36, -1], [-43, -6]], 2.3); P([[-37, 6], [-45, 6]], 2.3);
        P([[36, -1], [43, -6]], 2.3); P([[37, 6], [45, 6]], 2.3);
        P([[-12, -23], [-16, -28]], 2.3); P([[0, -24], [0, -30]], 2.3); P([[12, -23], [16, -28]], 2.3);
    } else if (name === 'shows') {
        Z([[-40, -8], [-23, -14], [0, -14], [12, -8], [0, 11], [-22, 13], [-38, 7]], 2.2);
        P([[-34, -6], [-28, 4], [-19, 5], [-13, -7]], 2.2); P([[-15, -7], [-8, 3], [0, 2], [5, -8]], 2.2);
        P([[-35, 10], [-18, 14], [0, 13], [13, -3]], 1.4);
        P([[17, -8], [38, -19]], 2.1); P([[16, 0], [44, 0]], 2.1); P([[13, 8], [35, 20]], 2.1);
        P([[24, -28], [24, -18]]); P([[19, -23], [29, -23]]);
        P([[42, 11], [42, 21]]); P([[37, 16], [47, 16]]);
    } else if (name === 'settings') {
        Z([[-5, -27], [5, -27], [7, -20], [12, -18], [18, -22], [25, -15], [21, -9], [23, -5], [30, -3],
            [30, 3], [23, 5], [21, 9], [25, 15], [18, 22], [12, 18], [7, 20], [5, 27], [-5, 27],
            [-7, 20], [-12, 18], [-18, 22], [-25, 15], [-21, 9], [-23, 5], [-30, 3], [-30, -3],
            [-23, -5], [-21, -9], [-25, -15], [-18, -22], [-12, -18], [-7, -20]], 2.1);
        cv.arc(x, y, 6 * s, 8 * s, 0, 360, c);
        cv.arc(x, y, 14 * s, 16 * s, 0, 360, c);
        P([[0, -15], [0, -8]], 2.4); P([[13, 7], [7, 4]], 2.4); P([[-13, 7], [-7, 4]], 2.4);
    }
}

module.exports = Page;
