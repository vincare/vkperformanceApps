'use strict';
/**
 * page.js - the app's own centre-screen page (both apps), in place of BMW's plain settings list.
 * Look: design/settings-mock-v2.png (approved Nov 7 2026): near-black with a soft blue glow, a rail of
 * tabs on the left (icon, name, current value), glass cards, BMW blue for what is on.
 *
 * Drawn on the kit's canvas screen (kit/runtime/display.js): on the Store's renderer it fills the screen at
 * up to 60 fps and every tap or controller press lands on a target (cv.target); without the renderer the
 * same drawing goes to the HMI as a picture. The kit's own Settings sheet (bar button) stays as the fallback.
 *
 *   new Page(ctx, hud, {
 *       title, what: 'cluster' | 'HUD',
 *       look: { name: 'Themes', style: 'hero' | 'cards', tags: { gt3: 'race dash', ... } },
 *       tabs: ['look', 'readouts', 'badge', 'map', 'alerts', 'gmeter', 'settings'],
 *       settings: ['units', 'clock', ...],          // the Settings tab's rows, in order
 *   }).start();
 *
 * Theme pictures: previews.js (shot on the bench by tools/previews.py; the centre screen can't draw our
 * cluster-render themes live). Plain Node 8 (the car's 8.16.2).
 */
const G = require('./kit/gauges');
const themes = require('./kit/themes');
const previews = require('./previews');
const sensors = require('./sensors');
const visible = require('./visible');
const badges = require('./badges');
const tz = require('./tz');
const instrumentArt = require('./instrument_preview');
const menuStyle = require('./menu_style');
const sidebar = require('./sidebar');
const { qrLogSheet } = require('./kit/qrlog');
const { DiagnosticsLog, rows: logRows } = require('./diagnostics_log');

const W = 1600, H = 520;
const INNER_SHIFT = W * 0.02;
const INNER_LEFT = 55 + INNER_SHIFT;
const SETTINGS_SPLIT = 686 + INNER_SHIFT;
const SETTINGS_ROW = 68, SETTINGS_DETAIL_ROW = 82, SETTINGS_OPTION_ROW = 63;
const SETTINGS_LABEL = 31, SETTINGS_SUMMARY = 23;
const MENU_BOTTOM_INSET = 10;
const VIEW_TITLES = {
    configure: 'View in instrument cluster',
    profile: 'Configuration for',
    left: 'Widget Selection Left',
    center: 'Central display area',
};
const MAIN_MENU = [
    ['instrument-cluster', 'Instrument cluster'],
    ['units', 'Units'],
    ['modes', 'Modes'],
    ['settings', 'Settings'],
];
const UNIT_GROUPS = [
    { id: 'driving', title: 'Driving data', keys: ['speedUnits', 'distanceUnits'], preview: null },
    { id: 'engine', title: 'Engine data', keys: ['tempUnits', 'boostUnits', 'powerUnits', 'torqueUnits'], preview: 'engine' },
    { id: 'tyres', title: 'Tyre data', keys: ['tyrePressureUnits'], preview: 'tyre' },
    { id: 'general', title: 'General', keys: ['fuelConsumptionUnits', 'fuelVolumeUnits'], preview: 'general' },
];
const UNIT_ITEMS = {
    speedUnits: { title: 'Speed', options: [['kmh', 'km/h'], ['mph', 'mph']] },
    distanceUnits: { title: 'Distance', options: [['km', 'km'], ['mi', 'mi']] },
    tempUnits: { title: 'Temperature', options: [['speed', 'Match speed'], ['c', '°C'], ['f', '°F']] },
    boostUnits: { title: 'Boost pressure', options: [['speed', 'Match speed'], ['bar', 'bar'], ['psi', 'psi'], ['kpa', 'kPa']] },
    powerUnits: { title: 'Power', options: [['hp', 'hp'], ['kw', 'kW']] },
    torqueUnits: { title: 'Torque', options: [['nm', 'Nm'], ['lbft', 'lb-ft']] },
    tyrePressureUnits: { title: 'Tyre pressure', options: [['speed', 'Match speed'], ['bar', 'bar'], ['psi', 'psi'], ['kpa', 'kPa']] },
    fuelConsumptionUnits: { title: 'Fuel consumption', options: [['l100', 'L/100 km'], ['mpgUS', 'mpg (US)'], ['mpgUK', 'mpg (UK)'], ['kmL', 'km/L']] },
    fuelVolumeUnits: { title: 'Fuel volume', options: [['litres', 'L'], ['gallons', 'US gal'], ['gallonsUK', 'UK gal']] },
};
const A = G.withAlpha;
const C = {
    bg: '#05070a', glow: '#0d1a2e', text: '#eef2f8', dim: '#8a96a8', label: '#6f7b8f', line: '#ffffff12',
    blue: '#2b7fff', blueHi: '#5aa2ff', blueDeep: '#1c69d4', live: '#7fd3a0', off: '#c3cad6',
};
const RAIL = { x: 16, y: 54, w: 252, h: 66, gap: 8 };
const RAIL7 = { x: 16, y: 54, w: 252, h: 58, gap: 6 };     // seven tabs or more: a little shorter, so they fit
const RAIL8 = { x: 16, y: 48, w: 252, h: 50, gap: 5 };     // eight tabs: shorter still, all on one rail
const CX = 300, CR = 1584, CW = CR - CX;
const MODES = [['inComfort', 'Comfort'], ['inSport', 'Sport'], ['inEco', 'Eco Pro']];
const MODE_KEY = { comfort: 'inComfort', sport: 'inSport', eco: 'inEco' };
const TAB = {
    look: { icon: 'screen' },
    left: { name: 'Left side', icon: 'panel' },
    readouts: { name: 'Readouts', icon: 'lines' },
    position: { name: 'Position', icon: 'move' },
    map: { name: 'Map', icon: 'map' },
    badge: { name: 'Badge', icon: 'badge' },
    alerts: { name: 'Alerts', icon: 'alert' },
    gmeter: { name: 'G-meter', icon: 'gmeter' },
    colours: { name: 'Colours', icon: 'colour' },
    settings: { name: 'Settings', icon: 'cog' },
};

// the kit's own chrome (header, bar, Settings sheet) in BMW blue, to match the page
Object.assign(themes.THEMES.m_tricolour, { sel: C.blue, selText: '#ffffff', accent2: C.blueHi, bg: C.bg });

class Page {
    constructor(ctx, hud, cfg) {
        this.ctx = ctx; this.hud = hud; this.cfg = cfg;
        this.tab = cfg.tabs[0];
        this.picker = null;              // { key, title } while a list of choices is open over the page
        this.loop = null;
        this.slotLayout = null;          // Readouts: the layout whose slots are edited (null: the one showing)
        this.slot = null;                // Readouts: the slot picked (its id)
        this.cat = sensors.CATS[0];      // Readouts: the sensor group shown
        this.series = null;              // Badge: the series shown (null: the picked model's)
        this.confirm = null;             // { title, lines, yes, run } while a question is open over the page
        this.instrumentOpen = false;
        this.viewMenu = null;
        this.menuSelection = MAIN_MENU[0][0];
        this.placeholderPage = null;
        this.diagnosticsPage = 0;
        this.diagnosticsFilter = null;
        this.diagnosticsLog = new DiagnosticsLog(ctx.dataDir || '.', ctx.spec.id || 'vclusters');
        this.logRead = null;
        this.logView = null;
        this.logError = null;
        this.unitsCategory = null;
        this.unitsSetting = null;
        this.unitsReturnKey = null;
    }

    start() {
        const ctx = this.ctx;
        if (this.cfg.instrumentMenu && ctx.display) {
            ctx.display.hideBar = true;
            ctx.display.customBackBtn = false;
            ctx.display.hideBackBtn = true;
            ctx.display.onBack = () => {
                if (ctx.display.sheet) ctx.display.closeSheet();
                else this.backFromMenu();
                return true;
            };
            if (this.hud && this.hud.probeVehicleModel) this.hud.probeVehicleModel(() => this.kick());
        }
        const staticMenu = this.cfg.instrumentMenu;
        this.loop = ctx.loop('MAIN', 10, () => this.render(), { onDemand: staticMenu });
        if (staticMenu) {
            if (ctx.display) ctx.display.onPageFocus = () => this.kick();
            const watchLogs = (visible) => {
                clearInterval(this.logTimer);
                this.logTimer = visible ? setInterval(() => this.refreshDiagnostics(), 1000) : null;
                if (this.logTimer && this.logTimer.unref) this.logTimer.unref();
            };
            ctx.ui.onVisible((name, visible) => { if (name === 'MAIN') watchLogs(visible); });
            watchLogs(ctx.ui.isVisible('MAIN'));
        }
        ctx.settings.onChange(() => this.kick());
        ctx.onLayout(() => this.kick());
        if (this.hud) this.hud.onStatus((status) => {
            if (staticMenu && status === this.lastMenuStatus) return;
            this.lastMenuStatus = status;
            this.kick();
        });
        this.render();
    }
    kick() { if (this.loop && this.loop.kick) this.loop.kick(); }

    /* ---------- settings ---------- */
    get(k) { return this.hud.setting(k); }
    set(k, v) { if (this.ctx.settings.get(k) !== v) this.ctx.settings.set(k, v); this.kick(); }
    item(k) { return this.ctx.settings.item(k); }
    optLabel(k, v) {
        const s = this.item(k), o = s && (s.options || []).find((x) => x[0] === v);
        return o ? o[1] : String(v);
    }
    /** a layout's short name: "Off (BMW's own cluster)" -> "BMW's own" */
    layoutName(v) { return v === 'off' ? "BMW's own" : this.optLabel('hudLayout', v); }
    valueText(k) {
        const s = this.item(k), v = this.get(k);
        if (!s) return '';
        if (s.type === 'bool') return v ? 'On' : 'Off';
        if (s.type === 'number' && WARN_KEYS.indexOf(k) >= 0) return warnText(k, v, {
            fahrenheit: this.hud ? this.hud._temperatureF() : this.get('tempUnits') === 'f' || (this.get('tempUnits') !== 'c' && this.get('units') === 'us'),
            pressure: this.hud ? this.hud._pressureUnit('boost') : this.get('boostUnits') === 'psi' || this.get('pressureUnits') === 'psi' ? 'psi' : this.get('boostUnits') === 'kpa' ? 'kpa' : 'bar',
        });
        if (k === 'timeZone') return tzText(v);
        if (k === 'tankLitres') return fmtInt(this.hud.unitValue('fuelVolume', v)) + ' ' + this.hud.unitLabel('fuelVolume');
        if (s.type === 'number') return k === 'shiftBefore' ? (v ? fmtInt(v) + ' rpm before' : 'At the redline') : fmtInt(v) + ' rpm';
        return this.optLabel(k, v);
    }
    /** the layout showing now, else the one meant to (before cluster-render answers) */
    shownName() { return this.hud.activeName || this.hud._layoutName() || 'off'; }
    /** the layouts a theme card can show (not the calibration ones) */
    looks() { return ((this.item('inSport') || {}).options || []).map((o) => o[0]); }
    /**
     * A theme or layout picked on this page (key: hudLayout or a drive mode's). The cluster panel and the HUD
     * share one screen (screen.js): when the other app is drawing, ask first whether to turn it off; yes takes
     * the screen (the other app steps aside), Cancel changes nothing. Any pick here ends our own stepping aside.
     */
    chooseLayout(key, v) {
        const scr = this.hud.screen;
        if (v === 'off' || !scr || !scr.otherOn()) {
            if (scr) scr.release();
            this.set(key, v);
            return;
        }
        const cluster = this.cfg.what === 'cluster';
        this.confirm = {
            title: scr.otherName + ' is on',
            lines: cluster
                ? ['A cluster theme and the HUD can\'t show at the same time.', 'Turn HUD Widgets off so ' + this.layoutName(v) + ' shows?']
                : ['The HUD and a cluster theme can\'t show at the same time.', 'Turn the cluster theme off so ' + this.layoutName(v) + ' shows?'],
            yes: cluster ? 'Turn HUD off' : 'Turn theme off',
            run: () => { scr.claim(); this.set(key, v); },
        };
        this.kick();
    }
    /** what the Look tab says while the other app has the screen, else null */
    yieldNote() {
        const scr = this.hud.screen;
        return scr && scr.yielded ? 'Off · ' + scr.otherName + ' has the screen · pick one to take it back' : null;
    }

    /** the key a tap on a theme sets: the drive mode's own while it changes with the drive mode */
    lookKey() {
        const m = this.hud.driveMode;
        return this.get('byMode') === true && MODE_KEY[m] ? MODE_KEY[m] : 'hudLayout';
    }

    /* ---------- drawing ---------- */
    pageTitle() {
        if (!this.hud) return 'Settings';
        if (this.instrumentOpen) return VIEW_TITLES[this.viewMenu] || MAIN_MENU[0][1];
        if (this.placeholderPage === 'Units') {
            const setting = UNIT_ITEMS[this.unitsSetting];
            const group = UNIT_GROUPS.find((item) => item.id === this.unitsCategory);
            return setting ? setting.title : group ? group.title : this.placeholderPage;
        }
        return this.placeholderPage || 'MViews';
    }

    instrumentHeader(cv) {
        const title = this.pageTitle();
        const display = this.ctx.display;
        if (display) display.drawHeader = (chrome, geometry, sheet) =>
            menuStyle.header(chrome, geometry, sheet && sheet.title || title);
        if (!cv.chrome && this.nativeTitle !== title) {
            this.nativeTitle = title;
            this.ctx.ui.text('MAIN_TITLE', title);
        }
    }

    render() {
        const cv = this.ctx.canvas(W, H);
        if (this.cfg.instrumentMenu) cv.hideTargetMark = true;
        cv.clear(this.cfg.instrumentMenu ? '#000000' : C.bg);
        const bottom = G.pageBottom(cv);
        if (!this.cfg.instrumentMenu) cv.gradientRect(0, 0, W, bottom + 8, [[0, C.glow], [0.55, '#070a10'], [1, C.bg]]);
        if (this.cfg.instrumentMenu) {
            this.instrumentHeader(cv);
            const mainPage = !!this.hud && !this.instrumentOpen && !this.placeholderPage && !this.confirm;
            if (this.ctx.display) {
                this.ctx.display.drawSidebar = mainPage ? sidebar.draw : null;
                this.ctx.display.drawBackIndicator = null;
            }
            if (mainPage && !this.nativeSidebarWidth(cv)) sidebar.draw(cv, sidebar.WIDTH, 0, bottom + 8);
            const target = cv.target;
            if (this.confirm) cv.target = function () { return this; };
            // The navigation screen is separate. Its bottom bar keeps its own bounds.
            const top = cv.chrome ? 38 : 6;
            const panelBottom = bottom + 8 - MENU_BOTTOM_INSET;
            if (!this.hud || this.placeholderPage === 'Settings') this.diagnostics(cv, top, panelBottom);
            else if (this.instrumentOpen) this.instrumentSettings(cv, top, panelBottom);
            else if (this.placeholderPage === 'Units') this.unitsPage(cv, top, panelBottom);
            else if (this.placeholderPage === 'Modes') this.modesPage(cv, top, panelBottom);
            else if (this.placeholderPage) this.emptyMenuPage(cv, top, panelBottom);
            else this.instrumentMenu(cv, bottom);
            cv.target = target;
            if (this.confirm) this.drawConfirm(cv, bottom);
            return this.ctx.ui.image('MAIN_GFX', cv);
        }
        const on = this.hud && this.hud.activeName && this.hud.activeName !== 'off';
        const dd = this.hud && this.hud.car && this.hud.car.data(), demo = dd && dd.demo;
        G.frame(cv, this.theme(), [], -1, [
            demo ? { text: dd.demoShow ? 'DEMO' : 'DEMO DATA', color: '#ffb020' } : null,
            { text: on ? 'ON THE ' + this.cfg.what.toUpperCase() : this.cfg.what.toUpperCase() + ' OFF', color: on ? '#3ddc84' : C.dim },
        ]);
        // the page under an open list takes no taps: the list (and a tap beside it to close) does
        const target = cv.target;
        if (this.picker || this.confirm) cv.target = function () { return this; };
        this.rail(cv, bottom);
        const body = { look: this.lookTab, left: this.leftTab, readouts: this.readoutsTab, position: this.positionTab, map: this.mapTab, colours: this.coloursTab, badge: this.badgeTab, alerts: this.alertsTab, gmeter: this.gmeterTab, settings: this.settingsTab }[this.tab];
        if (body) body.call(this, cv, bottom);
        this.demoButton(cv);
        cv.target = target;
        if (this.picker) this.drawPicker(cv, bottom);
        if (this.confirm) this.drawConfirm(cv, bottom);
        return this.ctx.ui.image('MAIN_GFX', cv);
    }
    theme() { return this.ctx.theme(); }

    nativeSidebarWidth(cv) {
        const display = this.ctx.display;
        return cv.chrome && display && cv.place ? display.sidebarWidth() : 0;
    }

    instrumentMenu(cv, bottom) {
        const rail = this.nativeSidebarWidth(cv);
        const left = rail ? Math.max(0, (rail - cv.place.ox) / cv.place.scale) : sidebar.WIDTH;
        // Full-screen layouts can expose extra room below the page's base 520 px.
        // Extend the nav cells into that room so no black strip remains below them.
        const extra = Math.max(0, cv.extra || 0);
        const h = 110 + extra;
        const w = (W - left) / MAIN_MENU.length, y = bottom + 8 - 110;
        const focus = this.ctx.display && this.ctx.display.focusKey;
        const active = MAIN_MENU.find(([id]) => focus === 'tgt:menu:' + id);
        const selected = active ? active[0] : this.menuSelection;
        this.drawHomeFeature(cv, left, y, selected);
        menuStyle.panel(cv, left, y, W - left, h);
        MAIN_MENU.forEach(([id, title], i) => {
            const x = left + i * w, center = x + w / 2;
            menuStyle.row(cv, x, y, w, h, selected === id);
            const icon = previews.get('nav-' + id, 'small');
            if (icon) cv.image(icon.id, center - 38, y + 17, 76, 42);
            cv.text(title, center, y + 86, 27, menuStyle.text, Object.assign({ align: 'center' }, menuStyle.font));
            cv.target(x, y, w, h, () => {
                this.menuSelection = id;
                if (id === 'instrument-cluster') this.instrumentOpen = true;
                else {
                    this.placeholderPage = title;
                    if (id === 'units') {
                        this.unitsCategory = null; this.unitsSetting = null; this.unitsReturnKey = null;
                        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:cat:driving';
                    }
                }
                this.diagnosticsPage = 0;
                this.logView = null;
                this.nextLogRead = 0;
                this.kick();
            }, 'menu:' + id, 0, true);
        });
        cv.fillRect(left, y, W - left, 1, '#8e929b');
    }

    drawHomeFeature(cv, left, navTop, selected) {
        const size = Math.min(312, navTop - 54);
        if (size <= 2) return;
        const right = W - 56;
        const x = right - size;
        const y = (navTop - size) / 2;
        const car = previews.get('home-car', 'big');
        if (car) {
            // Keep the car and square in one responsive composition. The car is
            // intentionally placed behind the square, matching the OEM menu overlap.
            const width = size * 2.05;
            const height = width * car.h / car.w;
            const visibleRight = x + size * 0.36;
            const carX = visibleRight - width * 0.9166;
            const carY = y + (size - height) / 2 - size * 0.025;

            // The PNG's lowest visible tire pixels sit at ~92% of its height.
            // Align the soft floor to that contact line; draw both ground and
            // shadows first so the original, untouched car is always in front.
            const roadY = carY + height * 0.92;
            const floorX = carX - width * 0.22;
            const floorW = width * 1.28;
            const floorTop = roadY;
            const floorH = size * 0.17;
            const layerTop = Math.floor(floorTop - floorH * 0.05);
            const layerX = Math.floor(floorX);
            const floor = G.layer('vclusters:studio-floor:' + [size, car.w, car.h, floorX - layerX, floorTop - layerTop].join(':'),
                floorW + 2, floorH + floorTop - layerTop + 2, (layer) => {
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
                                floorTop - layerTop + floorH * row / rows, rowW / segments + 0.4, floorH / rows + 0.2,
                                '#667080' + alpha);
                        }
                    }

                    // Soft tire contact shadows sit on the floor, behind the untouched car PNG.
                    const shadow = (cx, cy, rx, ry, peak) => {
                        const sy = 24, sx = 48;
                        for (let iy = 0; iy < sy; iy++) {
                            const v = ((iy + 0.5) / sy) * 2 - 1;
                            const span = Math.sqrt(Math.max(0, 1 - v * v));
                            for (let ix = 0; ix < sx; ix++) {
                                const u = (ix + 0.5) / sx;
                                const side = Math.min(1, u * 4, (1 - u) * 4);
                                const fade = side * side * (3 - 2 * side) * span;
                                const alpha = Math.round(peak * fade * 255).toString(16).padStart(2, '0');
                                if (alpha !== '00') layer.fillRect(cx - layerX - rx * span + rx * span * 2 * ix / sx,
                                    cy - layerTop + ry * v, rx * span * 2 / sx + 0.4, ry * 2 / sy + 0.3,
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
        }

        // The cast shadow ends at the outside of the frame and falls onto the car.
        const shadowW = Math.round(size * 0.20);
        const cast = G.layer('vclusters:preview-shadow:' + size, shadowW, size, (layer) => {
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
        cv.blit(cast, x - shadowW, Math.round(y));

        cv.fillRect(x, y, size, size, '#33343a');
        cv.fillRect(x + 1, y + 1, size - 2, size - 2, '#050507');
        const detail = selected === 'instrument-cluster' ? previews.get('home-cluster-detail', 'big') : null;
        const preview = detail || previews.get('nav-' + selected, 'small');
        if (!preview) return;
        const limit = detail ? size - 2 : size * 0.32;
        const scale = Math.min(limit / preview.w, limit / preview.h);
        const w = preview.w * scale, h = preview.h * scale;
        cv.image(preview.id, x + (size - w) / 2, y + (size - h) / 2, w, h);
    }

    emptyMenuPage(cv, top, panelBottom) {
        const left = INNER_LEFT - 6;
        menuStyle.panel(cv, left, top, 629 + INNER_SHIFT - left, panelBottom - top);
        this.drawMenuBack(cv);
    }

    refreshDiagnostics() {
        if ((this.hud && this.placeholderPage !== 'Settings') || (this.ctx.display && this.ctx.display.sheet)) return;
        if (!this.ctx.ui.isVisible('MAIN') || this.logRead || Date.now() < (this.nextLogRead || 0)) return;
        this.nextLogRead = Date.now() + 900;
        const log = this.diagnosticsLog;
        const generation = log.generation;
        this.logRead = log.refresh().then((changed) => {
            if (log.generation !== generation) return;
            const recovered = this.logError !== null && this.logError !== 'clear';
            if (this.logError !== 'clear') this.logError = null;
            if (recovered || (changed && this.diagnosticsPage === 0)) this.kick();
        }, (err) => {
            if (log.generation === generation && this.logError !== err.code) {
                this.logError = err.code || 'error';
                this.kick();
            }
        }).then(() => { this.logRead = null; });
    }

    confirmClearLogs() {
        this.confirm = {
            title: 'Clear VClusters logs?',
            lines: ['This deletes the current and archived VClusters logs.'],
            yes: 'Clear Logs',
            returnFocus: 'tgt:logs-clear',
            run: () => {
                try {
                    this.diagnosticsLog.clear();
                    this.diagnosticsPage = 0;
                    this.logView = null;
                    this.logError = null;
                } catch (err) {
                    this.logError = 'clear';
                }
                this.nextLogRead = Date.now() + 1000;
            },
        };
        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:confirm:no';
        this.kick();
    }

    diagnostics(cv, top, panelBottom) {
        const x = INNER_LEFT + 24, width = W - x - 64;
        const font = menuStyle.font;
        const filter = this.diagnosticsFilter;
        const buttonY = panelBottom - 64, firstRow = top + 75, rowHeight = 29, size = 22;
        const pageSize = Math.max(1, Math.floor((buttonY - firstRow - 12) / rowHeight) + 1);
        this.refreshDiagnostics();
        menuStyle.panel(cv, x - 16, top, W - x - 32, panelBottom - top);
        cv.text('VClusters ' + this.ctx.spec.version + '  |  ' +
            (this.hud ? this.hud.statusText() : 'Cluster failed to start'), x, top + 30, 22, '#d9dde4', font);
        if (this.hud) this.drawMenuBack(cv);

        const page = this.diagnosticsPage;
        const view = this.logView;
        const entries = page > 0 && view ? view.entries : this.diagnosticsLog.entries;
        if (!view || view.entries !== entries || view.filter !== filter || view.scale !== cv.textScale || view.fontScale !== cv.fontSizeScale) {
            this.logView = {
                entries, filter, scale: cv.textScale, fontScale: cv.fontSizeScale,
                read: logRows(entries, filter, width, (text) => cv.textWidth(text, size, font)),
            };
        }
        const { visible, older } = this.logView.read(page, pageSize);
        visible.forEach((row, i) => {
            cv.text(row.text, x, firstRow + i * rowHeight, size, row.continued ? '#b4becd' : '#f1f3f7', font);
        });
        if (!visible.length || this.logError) {
            const message = this.logError === 'clear' ? 'Could not clear the VClusters logs.'
                : this.logError ? 'Could not read the VClusters logs.'
                : filter === 'bc' ? 'No BC button messages.' : filter === 'model' ? 'No BMW model messages.' : 'No log entries.';
            const y = this.logError && visible.length ? top + 51 : firstRow;
            cv.text(message, x, y, size, this.logError ? '#ffaaaa' : '#b4becd', font);
        }
        cv.text('UTC  |  Page ' + (page + 1) + (page === 0 ? ' | Latest' : ''), W - 64, buttonY + 30, 20, '#c4cbd5',
            Object.assign({ align: 'right' }, font));

        const button = (i, title, id, run) => {
            const left = x + 177 * i;
            menuStyle.row(cv, left, buttonY, 161, 52, this.ctx.display && this.ctx.display.focusKey === 'tgt:' + id);
            cv.text(title, left + 14, buttonY + 34, 23, '#f1f1f2', font);
            cv.target(left, buttonY, 161, 52, run, id, 0, true);
        };
        if (older) button(0, 'Older', 'logs-older', () => { this.diagnosticsPage = page + 1; this.kick(); });
        if (page > 0) button(1, 'Newer', 'logs-newer', () => { this.diagnosticsPage = page - 1; this.kick(); });
        if (this.ctx.display && this.ctx.display.canSheet()) {
            button(2, 'QR log', 'logs-qr', () => {
                const sheet = qrLogSheet({
                    file: this.diagnosticsLog.file, app: 'vclusters', version: this.ctx.spec.version, titleInHeader: true,
                });
                sheet.onClose = () => this.kick();
                this.ctx.display.openSheet(sheet);
            });
        }
        [['model', 'BMW model'], ['bc', 'BC button']].forEach(([id, label], i) => {
            button(3 + i, filter === id ? 'All messages' : label, 'logs-' + id, () => {
                this.diagnosticsFilter = filter === id ? null : id;
                this.diagnosticsPage = 0;
                this.kick();
            });
        });
        button(5, 'Clear Logs', 'logs-clear', () => this.confirmClearLogs());
    }

    modesPage(cv, top, panelBottom) {
        const left = INNER_LEFT, width = 1182 - left;
        this.drawMenuBack(cv);
        menuStyle.panel(cv, left, top, width, panelBottom - top);
        const profile = this.hud.viewProfile;
        [['road', 'ROAD', 'Original instrument cluster'], ['sport', 'SPORT', 'M-TRACK']].forEach(([id, label, design], i) => {
            const y = top + i * 58;
            menuStyle.row(cv, left, y, width, 58, id === profile);
            cv.text(label, left + 22, y + 38, 27, menuStyle.text, menuStyle.font);
            cv.text(design, left + 434, y + 38, 25, menuStyle.secondary, menuStyle.font);
        });
    }

    drawMenuBack(cv) {
        const y = 258 + H * 0.08;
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

        const left = (Math.max(0, screenX - 34) - origin) / scale;
        const right = Math.max(x + 22 / scale, Math.min(INNER_LEFT - 10, x + 58 / scale));
        cv.target(left, y - 48 / scale, right - left, 96 / scale, () => this.backFromMenu(), 'instrument-back', 0, true);
    }

    openViewMenu(menu, row) {
        this.viewMenu = menu;
        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:view:' + row;
        this.kick();
    }

    instrumentSettings(cv, top, panelBottom) {
        const left = INNER_LEFT, split = SETTINGS_SPLIT, right = W - 48;
        const x = left - 10, width = split - x - 27;
        const menu = this.viewMenu;
        const profile = this.get('viewProfile');
        const sport = profile === 'sport';
        const leftKey = sport ? 'viewLeftsport' : 'leftSide';
        const speedKey = 'viewSpeed' + profile;
        const centerKey = 'viewCenter' + profile;
        const selectedLeft = this.ctx.settings.get(leftKey);
        const center = this.get(centerKey);
        const focus = ((this.ctx.display && this.ctx.display.focusKey) || '').replace(/^tgt:view:/, '');
        const names = VIEW_TITLES;
        const row = (id, y, height, label, opts, run) => {
            const highlighted = focus === id || (!menu && id === 'configure');
            menuStyle.row(cv, x, y, width, height, highlighted);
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
                if (this.ctx.display) this.ctx.display.focusKey = 'tgt:view:' + id;
                run();
                this.kick();
            }, 'view:' + id, 0, true);
        };
        const panelHeight = panelBottom - top;
        menuStyle.panel(cv, x, top, width, panelHeight);
        cv.fillRect(split, top, 1, panelHeight, '#30343c');

        if (!menu) {
            row('configure', top, SETTINGS_ROW, 'Configure View', {}, () => this.openViewMenu('configure', 'profile'));
        } else if (menu === 'configure') {
            row('profile', top, SETTINGS_ROW, names.profile, { value: profile.toUpperCase() }, () => this.openViewMenu('profile', 'option:' + profile));
            let y = top + SETTINGS_ROW;
            if (sport) {
                row('speed', y, SETTINGS_ROW, 'Converted speed', { check: this.get(speedKey) }, () => this.set(speedKey, !this.get(speedKey)));
                y += SETTINGS_ROW;
                row('left', y, SETTINGS_DETAIL_ROW, names.left, { sub: this.optLabel(leftKey, selectedLeft), next: true }, () => this.openViewMenu('left', 'option:' + selectedLeft));
                y += SETTINGS_DETAIL_ROW;
            }
            row('center', y, SETTINGS_DETAIL_ROW, names.center,
                { sub: this.optLabel(centerKey, center), next: true }, () => this.openViewMenu('center', 'option:' + center));
        } else {
            const [key, selected] = menu === 'profile' ? ['viewProfile', profile] : menu === 'left' ? [leftKey, selectedLeft] : [centerKey, center];
            const options = this.item(key).options;
            const height = Math.min(SETTINGS_OPTION_ROW, Math.floor(panelHeight / Math.max(1, options.length)));
            options.forEach(([id, label], i) => {
                row('option:' + id, top + i * height, height, label, { radio: id === selected }, () => {
                    this.set(key, id);
                    if (menu === 'profile') this.openViewMenu('configure', 'profile');
                });
            });
        }
        this.drawMenuBack(cv);

        const section = menu === 'configure' ? focus : menu;
        const option = focus.startsWith('option:') ? focus.slice(7) : null;
        const theme = section === 'profile' && option ? option : profile;
        const previewSport = theme === 'sport';
        const side = previewSport ? (section === 'left' && option ? option : this.ctx.settings.get('viewLeftsport')) : null;
        const central = section === 'center' ? option || center : this.get(previewSport ? 'viewCentersport' : 'viewCenterroad');
        const descriptions = {
            profile: (option || profile) === 'sport' ? 'SPORT uses the VClusters M-TRACK design.' : 'ROAD uses the original instrument cluster.',
            speed: 'Show speed in the other unit of measurement.',
            left: 'Choose what appears in the left display area.',
            center: central === 'off' ? 'Turn off the Waze map.'
                : central === 'waze' ? (sport ? 'Show Waze in the center of M-TRACK.' : 'Choose Map view in the original BMW cluster.')
                    : 'BMW visualization is unavailable in VClusters.',
        };
        const description = section === 'left' && side === 'waze' ? 'Show the live Waze map in the left display area.'
            : section === 'left' && side === 'oemNavi' ? 'BMW map feed is unavailable in VClusters.'
                : descriptions[section] || 'Indicators for driving with driver assistance.';
        const previewX = split + 37;
        cv.text(description, previewX, top + 34, 28, menuStyle.secondary, menuStyle.font);
        const previewTop = top + 62;
        const mapPreview = previewSport
            ? section === 'center' && option === 'waze' ? 'center' : side === 'waze' ? 'left' : central === 'waze' ? 'center' : null
            : central === 'waze';
        instrumentArt.draw(cv, this.hud, previewX, previewTop, right - previewX, panelBottom - previewTop - 8,
            previewSport && this.get('viewSpeedsport'), side, previewSport, mapPreview,
            section === 'left' && side === 'fuelConsumption' ? 'fuelConsumption' : undefined);
    }

    backFromMenu() {
        if (this.confirm) {
            if (this.confirm.returnFocus && this.ctx.display) this.ctx.display.focusKey = this.confirm.returnFocus;
            this.confirm = null;
        }
        else if (this.placeholderPage === 'Units' && this.unitsSetting) {
            this.unitsSetting = null;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:item:' + this.unitsCategory + ':' + this.unitsReturnKey;
        }
        else if (this.placeholderPage === 'Units' && this.unitsCategory) {
            const category = this.unitsCategory;
            this.unitsCategory = null;
            this.unitsReturnKey = null;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:cat:' + category;
        }
        else if (this.placeholderPage === 'Units') {
            this.placeholderPage = null;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:menu:units';
        }
        else if (this.placeholderPage) this.placeholderPage = null;
        else if (!this.instrumentOpen) return false;
        else if (this.viewMenu && this.viewMenu !== 'configure') {
            this.openViewMenu('configure', this.viewMenu);
            return true;
        } else if (this.viewMenu) {
            this.openViewMenu(null, 'configure');
            return true;
        }
        else this.instrumentOpen = false;
        this.kick();
        return true;
    }

    unitValue(key) {
        const value = this.get(key);
        if (value !== null && value !== undefined) return value;
        const us = this.get('units') === 'us';
        if (key === 'speedUnits') return us ? 'mph' : 'kmh';
        if (key === 'distanceUnits') return us ? 'mi' : 'km';
        if (key === 'tempUnits') return 'speed';
        if (key === 'boostUnits' || key === 'tyrePressureUnits') {
            const pressure = this.get('pressureUnits');
            return pressure === 'bar' || pressure === 'psi' ? pressure : 'speed';
        }
        if (key === 'powerUnits') return this.hud.unitLabel('power') === 'hp' ? 'hp' : 'kw';
        if (key === 'torqueUnits') return this.hud.unitLabel('torque') === 'lb-ft' ? 'lbft' : 'nm';
        if (key === 'fuelConsumptionUnits') return this.hud.unitLabel('fuelConsumption') === 'mpg (US)' ? 'mpgUS' : 'l100';
        if (key === 'fuelVolumeUnits') return this.hud.unitLabel('fuelVolume') === 'US gal' ? 'gallons' : 'litres';
        return value;
    }

    unitsPage(cv, top, panelBottom) {
        const left = INNER_LEFT - 10, split = SETTINGS_SPLIT, right = W - 48;
        const x = left, width = split - x - 27, panelHeight = panelBottom - top;
        const focus = this.ctx.display && this.ctx.display.focusKey || '';
        const group = UNIT_GROUPS.find((item) => item.id === this.unitsCategory);
        const setting = this.unitsSetting && UNIT_ITEMS[this.unitsSetting];
        menuStyle.panel(cv, x, top, width, panelHeight);
        cv.fillRect(split, top, 1, panelHeight, '#30343c');

        const row = (id, y, h, label, sub, next, checked, run) => {
            const key = 'tgt:units:' + id;
            menuStyle.row(cv, x, y, width, h, focus === key || (!focus && id === 'category:' + (group && group.id)));
            let tx = x + 21;
            const mid = y + h / 2;
            if (checked !== undefined) {
                menuStyle.radio(cv, x + 33, mid, checked);
                tx += 38;
            }
            cv.text(label, tx, mid + (sub ? -5 : 10), SETTINGS_LABEL, menuStyle.text, menuStyle.font);
            if (sub) cv.text(sub, tx, mid + 22, SETTINGS_SUMMARY, menuStyle.secondary, menuStyle.font);
            if (next) {
                const px = x + width - 20, py = y + h - 12;
                cv.quad([[px, py], [px + 7, py - 7], [px + 7, py], [px, py]], menuStyle.secondary);
            }
            cv.target(x, y, width, h, () => {
                if (this.ctx.display) this.ctx.display.focusKey = key;
                run();
                this.kick();
            }, 'units:' + id, 0, true);
        };

        let description = 'Choose a unit category for the M-TRACK display.';
        let previewSide = null, previewSpeed = false;
        if (!group) {
            UNIT_GROUPS.forEach((item, i) => row('cat:' + item.id, top + i * SETTINGS_ROW, SETTINGS_ROW, item.title,
                item.keys.length + (item.keys.length === 1 ? ' setting' : ' settings'), true, undefined, () => {
                    this.unitsCategory = item.id; this.unitsSetting = null;
                    this.unitsReturnKey = null;
                    if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:item:' + item.id + ':' + item.keys[0];
                }));
        } else if (setting) {
            const resolved = this.unitValue(this.unitsSetting);
            setting.options.forEach(([value, label], i) => row('option:' + this.unitsSetting + ':' + value,
                top + i * SETTINGS_OPTION_ROW, SETTINGS_OPTION_ROW, label, null, false, resolved === value, () => {
                    this.set(this.unitsSetting, value);
                    this.unitsReturnKey = this.unitsSetting;
                    this.unitsSetting = null;
                    if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:item:' + this.unitsCategory + ':' + this.unitsReturnKey;
                }));
            description = ({ speedUnits: 'Select the unit for speed displays.', distanceUnits: 'Select the unit for distance displays.',
                tempUnits: 'Select the unit for temperature displays.', boostUnits: 'Select the unit for turbocharger boost pressure.',
                powerUnits: 'Select the unit for engine power.', torqueUnits: 'Select the unit for engine torque.',
                tyrePressureUnits: 'Select the unit for tyre pressure.', fuelConsumptionUnits: 'Select the unit for fuel consumption.',
                fuelVolumeUnits: 'Select the unit for remaining fuel.' })[this.unitsSetting] || 'Select a display unit.';
            previewSide = group.preview;
            previewSpeed = this.unitsSetting === 'speedUnits';
        } else {
            group.keys.forEach((key, i) => {
                const item = UNIT_ITEMS[key], value = this.unitValue(key);
                const selected = item.options.find((option) => option[0] === value);
                const summary = selected ? selected[1] : String(value);
                row('item:' + group.id + ':' + key, top + i * SETTINGS_DETAIL_ROW, SETTINGS_DETAIL_ROW, item.title, summary, true, undefined, () => {
                    this.unitsReturnKey = key;
                    this.unitsSetting = key;
                    const selectedValue = this.unitValue(key);
                    if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:option:' + key + ':' + selectedValue;
                });
            });
            const focused = focus.match(/^tgt:units:item:[^:]+:(.+)$/);
            const activeKey = focused && group.keys.indexOf(focused[1]) >= 0 ? focused[1] : group.keys[0];
            const descriptions = { speedUnits: 'Speed shown in the central display.', distanceUnits: 'Distance values shown in trip data.',
                tempUnits: 'Temperature units used across the vehicle display.', boostUnits: 'Turbocharger boost pressure units.',
                powerUnits: 'Engine power units.', torqueUnits: 'Engine torque units.', tyrePressureUnits: 'Tyre pressure and temperature data.',
                fuelConsumptionUnits: 'Fuel consumption display.', fuelVolumeUnits: 'Remaining fuel volume.' };
            description = descriptions[activeKey] || 'Choose a unit category for the M-TRACK display.';
            previewSide = group.preview;
            previewSpeed = group.id === 'driving';
        }

        this.drawMenuBack(cv);
        const previewX = split + 37, previewTop = top + 62;
        cv.text(description, previewX, top + 34, 28, menuStyle.secondary, menuStyle.font);
        instrumentArt.draw(cv, this.hud, previewX, previewTop, right - previewX,
            panelBottom - previewTop - 8, previewSpeed, previewSide, true, false, group && group.id);
    }

    /**
     * "Play demo", top right on every tab: about a minute of a scripted drive on the real HUD / cluster
     * (hud.playDemo, demo_script.js), only while the car stands; "Stop demo" while it plays.
     */
    demoButton(cv) {
        const hud = this.hud;
        if (!hud.playDemo) return;
        const playing = hud.demoPlaying(), why = playing ? null : hud.demoBlocked();
        const text = playing ? 'Stop demo' : 'Play demo', h = 36, y = 44;
        const w = cv.textWidth(text, 16, { font: 'bold', literal: true }) + 62, x = CR - w;
        cv.roundRect(x, y, w, h, h / 2, playing ? '#ffffff14' : why ? '#ffffff12' : C.blue);
        if (playing) cv.strokeRoundRect(x, y, w, h, h / 2, 1, A(C.blueHi, 0.6));
        const ic = why ? C.dim : '#ffffff', ix = x + 22, iy = y + h / 2;
        if (playing) cv.fillRect(ix - 6, iy - 6, 12, 12, ic);
        else cv.quad([[ix - 5, iy - 8], [ix + 8, iy], [ix + 8, iy], [ix - 5, iy + 8]], ic);
        cv.text(text, x + 36 + (w - 36) / 2 - 10, y + 24, 16, why ? C.dim : '#ffffff', { align: 'center', font: 'bold', literal: true });
        const what = this.cfg.what === 'cluster' ? 'cluster' : 'HUD';
        const info = playing ? 'Playing on the ' + what + ' · ' + Math.ceil(hud.demoLeft() / 1000) + ' s'
            : why === 'moving' ? 'Stop the car to play the demo' : why === 'off' ? 'Pick a ' + (what === 'HUD' ? 'layout' : 'theme') + ' to play the demo'
                : why ? 'The ' + what + ' is not drawing yet' : '';
        if (info) cv.text(info, x - 16, y + 24, 15, playing ? C.blueHi : C.dim, { align: 'right', literal: true });
        if (!why) cv.target(x, y, w, h, () => { if (hud.demoPlaying()) hud.stopDemo(); else hud.playDemo(); this.kick(); }, 'demo:play', h / 2);
    }

    rail(cv, bottom) {
        cv.fillRect(RAIL.x + RAIL.w + 15, 50, 1, bottom - 56, C.line);
        const R = this.cfg.tabs.length > 7 ? RAIL8 : this.cfg.tabs.length > 6 ? RAIL7 : RAIL, dy = (66 - R.h) / 2;
        this.cfg.tabs.forEach((id, i) => {
            const x = R.x, y = R.y + i * (R.h + R.gap), w = R.w, h = R.h, sel = id === this.tab;
            if (sel) {
                cv.card(x, y, w, h, 12, [[0, A(C.blue, 0.30)], [1, A(C.blueDeep, 0.10)]]);
                cv.strokeRoundRect(x, y, w, h, 12, 1, A(C.blueHi, 0.35));
                cv.roundRect(x, y + 12, 4, h - 24, 2, C.blue);
            }
            icon(cv, (TAB[id] || {}).icon, x + 34, y + h / 2, sel ? C.text : C.dim);
            cv.text(this.tabName(id), x + 64, y + 30 - dy, 21, sel ? '#ffffff' : C.text, { font: 'bold', literal: true });
            cv.text(this.tabValue(id), x + 64, y + 53 - dy * 1.5, 15, sel ? A(C.blueHi, 0.95) : C.dim, { literal: true });
            cv.target(x, y, w, h, () => { this.tab = id; this.picker = null; this.kick(); }, 'tab:' + id, 12);
        });
    }
    tabName(id) { return id === 'look' ? this.cfg.look.name : TAB[id].name; }
    tabValue(id) {
        if (id === 'look') return this.layoutName(this.shownName());
        if (id === 'left') return this.optLabel('leftSide', this.get('leftSide'));
        if (id === 'readouts') { const l = this.editLayout(); return l ? this.layoutName(l) + ' · ' + this.hud.slotsOf(l).length + ' slots' : 'none here'; }
        if (id === 'position') {
            const p = this.hud.placeInfo();
            return (p.x || p.y ? 'moved' : 'centred') + ' · ' + Math.round(p.scale * 100) + ' %';
        }
        if (id === 'map') return this.get('mapInTheme') ? 'Waze map · on' : 'Waze map · off';
        if (id === 'badge') return badges.text(this.get('badge'), this.get('badgeBMW') === true) || 'none';
        if (id === 'alerts') { const n = WARN_KEYS.filter((k) => this.get(k) > 0).length; return n ? n + ' warning' + (n > 1 ? 's' : '') + ' on' : 'warnings off'; }
        if (id === 'gmeter') return this.optLabel('gRange', this.get('gRange')) + ' · trail ' + this.optLabel('gTrail', this.get('gTrail')).toLowerCase();
        if (id === 'colours') return this.valueText('hudTheme').replace(/ \(.*\)$/, '');
        if (id === 'settings') return (this.unitValue('speedUnits') === 'kmh' ? 'km/h' : 'mph') + ' · ' + fmtInt(this.get('redline')) + ' rpm';
        return '';
    }

    /* ---------- Themes / Layouts ---------- */
    lookTab(cv, bottom) {
        if (this.cfg.look.style === 'hero') this.lookHero(cv, bottom);
        else this.lookCards(cv, bottom);
    }

    /** Cluster: the theme showing now, the drive modes beside it; every theme below in two rows. */
    lookHero(cv, bottom) {
        const shown = this.shownName();
        label(cv, CX, 70, 'Now showing');
        const pw = 523, ph = 196, px = CX, py = 82;
        this.picture(cv, shown, 'big', px, py, pw, ph);
        // right: name, tag line, the drive modes side by side
        const rx = px + pw + 28, rw = CR - rx;
        cv.text(this.layoutName(shown), rx, py + 32, 34, '#ffffff', { font: 'bold', literal: true });
        cv.text(this.yieldNote() || this.tag(shown), rx, py + 58, 17, this.yieldNote() ? '#e0a340' : C.dim, { literal: true });
        const y = this.toggleRow(cv, rx, py + 72, rw, 'Change with the drive mode', 'byMode', 46);
        if (this.get('byMode') === true) {
            const now = MODE_KEY[this.hud.driveMode], cw = (rw - 24) / 3;
            MODES.forEach((m, i) => this.modeCell(cv, rx + i * (cw + 12), y, cw, m[1] + (m[0] === now ? '  ·  now' : ''), m[0]));
        } else this.pickRow(cv, rx, y, rw, 'Theme', 'hudLayout', (v) => this.layoutName(v), 52);
        // the gallery, two rows: a tap shows that theme (in the drive mode the car is in, when it changes with it)
        const looks = this.looks(), cols = Math.max(5, Math.ceil(looks.length / 2)), gap = 12, gy = py + ph + 16;
        const gw = (CW - gap * (cols - 1)) / cols, gh = (bottom - gy - 4 - gap) / 2;
        looks.forEach((v, i) => {
            const x = CX + (i % cols) * (gw + gap), yy = gy + Math.floor(i / cols) * (gh + gap), sel = v === shown;
            glass(cv, x, yy, gw, gh, sel);
            const ih = Math.min(gh - 34, (gw - 16) * 0.375), iw = ih / 0.375;
            this.picture(cv, v, 'small', x + (gw - iw) / 2, yy + 8, iw, ih);
            cv.text(this.layoutName(v), x + 12, yy + gh - 10, 16, '#ffffff', { font: 'bold', literal: true });
            cv.text(this.tag(v), x + gw - 12, yy + gh - 10, 13, C.dim, { align: 'right', literal: true });
            cv.target(x, yy, gw, gh, () => this.chooseLayout(this.lookKey(), v), 'look:' + v, 16);
        });
    }

    /** A drive mode's theme as a small two-line cell (name over value), a tap opens the list. */
    modeCell(cv, x, y, w, name, key) {
        const h = 52;
        glass(cv, x, y, w, h, false);
        cv.text(name, x + 14, y + 20, 14, C.dim, { literal: true });
        cv.text(this.layoutName(this.get(key)), x + 14, y + 42, 18, C.blueHi, { font: 'bold', literal: true });
        chevron(cv, x + w - 18, y + h / 2, C.dim);
        cv.target(x, y, w, h, () => { this.picker = { key, title: name, fmt: (v) => this.layoutName(v) }; this.kick(); }, 'set:' + key, 14);
    }

    /** HUD: a card per layout with its picture and the drive modes that show it, in two rows. */
    lookCards(cv, bottom) {
        const shown = this.shownName();
        label(cv, CX, 70, this.yieldNote() || this.cfg.look.name + ' · tap a drive mode to give it that layout');
        const looks = this.looks(), cols = Math.max(5, Math.ceil(looks.length / 2)), gap = 12, y0 = 84;
        const cw = (CW - gap * (cols - 1)) / cols, ch = (bottom - y0 - 56 - 12 - gap) / 2;
        looks.forEach((v, i) => {
            const x = CX + (i % cols) * (cw + gap), y = y0 + Math.floor(i / cols) * (ch + gap), sel = v === shown;
            glass(cv, x, y, cw, ch, sel);
            const ih = Math.min(ch - 82, (cw - 20) * 0.624), iw = ih / 0.624;
            this.picture(cv, v, 'big', x + (cw - iw) / 2, y + 10, iw, ih);
            const ty = y + 10 + ih + 22;
            cv.text(v === 'off' ? 'Off' : this.layoutName(v), x + 12, ty, 17, '#ffffff', { font: 'bold', literal: true });
            cv.text(this.tag(v), x + cw - 12, ty, 12, C.dim, { align: 'right', literal: true });
            if (v === 'off') {
                // the off switch: BMW's own HUD in every drive mode
                cv.target(x, y, cw, ch, () => { this.set('byMode', false); this.chooseLayout('hudLayout', 'off'); }, 'look:off', 16);
                cv.text(sel ? 'HUD is off' : 'Tap to turn the HUD off', x + 12, ty + 30, 14, sel ? C.blueHi : C.dim, { literal: true });
                return;
            }
            cv.target(x, y, cw, ih + 20, () => this.chooseLayout(this.lookKey(), v), 'look:' + v, 16);
            let cx = x + 12;
            MODES.forEach((m) => {
                const lit = this.get(m[0]) === v;
                cx += miniChip(cv, cx, ty + 12, m[1], lit, () => this.chooseLayout(m[0], lit ? 'off' : v), 'mode:' + v + ':' + m[0]) + 6;
            });
        });
        // under the cards: switching with the drive mode, and what shows when it doesn't
        const by = y0 + 2 * ch + gap + 12;
        const half = (CW - 20) / 2;
        this.toggleRow(cv, CX, by, half, 'Change with the drive mode', 'byMode', 50);
        this.pickRow(cv, CX + half + 20, by, half, this.get('byMode') ? 'Otherwise' : 'Layout', 'hudLayout', (v) => this.layoutName(v), 50);
    }

    tag(v) { return v === 'off' ? 'stock ' + this.cfg.what : (this.cfg.look.tags || {})[v] || ''; }

    /** A theme's picture (black when there is none: BMW's own, or a build without previews). */
    picture(cv, name, size, x, y, w, h) {
        cv.roundRect(x, y, w, h, 10, '#000000');
        const p = name !== 'off' && previews.get(name, size);
        if (p) cv.image(p.id, x, y, w, h);
        else cv.text(name === 'off' ? "BMW's own " + this.cfg.what : this.layoutName(name), x + w / 2, y + h / 2 + 7, 18, C.dim, { align: 'center', literal: true });
        cv.strokeRoundRect(x, y, w, h, 10, 1, '#ffffff10');
    }

    /* ---------- Left side (the cluster's left widget zone) ---------- */
    /** Radio rows in the iDrive "Widget selection, left" style: what shows left of the rev counter. */
    leftTab(cv, bottom) {
        label(cv, CX, 70, 'Widget selection, left');
        const opts = (this.item('leftSide') || { options: [] }).options || [], cur = this.get('leftSide');
        const DESC = {
            none: 'Leave the left panel empty',
            tyre: 'Pressure and temperature, per tyre',
            engine: 'Coolant temperature and boost pressure',
            gmeter: 'Lateral and longitudinal g-forces',
            bmw: "The car's own left widget, see-through",
        };
        const w = 760, rh = Math.min(72, (bottom - 130) / opts.length - 12);
        opts.forEach((o, i) => {
            const x = CX, y = 118 + i * (rh + 12), sel = o[0] === cur;
            glass(cv, x, y, w, rh, sel);
            cv.arc(x + 34, y + rh / 2, 10, 12, 0, 360, sel ? C.blueHi : C.dim);
            if (sel) cv.circle(x + 34, y + rh / 2, 6, C.blue);
            cv.text(o[1], x + 62, y + rh / 2 - 4, 20, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', literal: true });
            cv.text(DESC[o[0]] || '', x + 62, y + rh / 2 + 18, 14, C.dim, { literal: true });
            cv.target(x, y, w, rh, () => { this.set('leftSide', o[0]); }, 'left:' + o[0], 14);
        });
        note(cv, CX + w + 28, 150, [
            'Shown in the cluster\'s left panel,',
            'next to the rev counter.',
            '',
            '"BMW\'s own" opens a see-through',
            'window: the car\'s original left',
            'widget shows through there.',
        ]);
    }

    /* ---------- Readouts ---------- */
    /** the layouts that have readout slots */
    slotLayouts() { return this.looks().filter((v) => v !== 'off' && this.hud.slotsOf(v).length); }
    /** the layout the Readouts tab edits: the one picked there, else the one showing, else the first with slots */
    editLayout() {
        const ls = this.slotLayouts();
        if (this.slotLayout && ls.indexOf(this.slotLayout) >= 0) return this.slotLayout;
        const shown = this.shownName();
        return ls.indexOf(shown) >= 0 ? shown : ls[0] || null;
    }
    sensorText(sn) {
        if (!sn) return '--';
        const u = this.hud.sensorUnit(sn), v = this.hud.sensorValue(sn);
        return v + (sn.suffix && u.charAt(0) === '°' ? u : u ? ' ' + u.toLowerCase().replace(/^°/, '°') : '');
    }

    /** Numbered slots of a layout with what each shows (live) on the left; the sensors to pick from on the right. */
    readoutsTab(cv, bottom) {
        const lay = this.editLayout();
        if (!lay) { label(cv, CX, 70, 'Readouts'); note(cv, CX, 110, ['None of these ' + this.cfg.look.name.toLowerCase() + ' has readout slots.']); return; }
        const slots = this.hud.slotsOf(lay);
        if (!slots.some((x) => x.id === this.slot)) this.slot = slots[0].id;
        // which layout: chips; Reset on the right
        label(cv, CX, 70, this.layoutName(lay) + ' · readout slots');
        let cx = CX;
        this.slotLayouts().forEach((v) => { cx += chip(cv, cx, 82, this.layoutName(v), v === lay, () => { this.slotLayout = v; this.kick(); }, 'slots:' + v) + 8; });
        const rw = cv.textWidth('Reset slots', 16, { font: 'bold', literal: true }) + 30;
        chip(cv, CX + 700 - rw, 82, 'Reset slots', false, () => { slots.forEach((x) => this.hud.setSlot(lay, x.id, null)); this.kick(); }, 'slots:reset');
        // the slots
        // more than 8 slots (Dyno's 13): two columns of compact rows, the name and value only
        const lw = 700, two = slots.length > 8, per = two ? Math.ceil(slots.length / 2) : slots.length;
        const sw = two ? (lw - 8) / 2 : lw, rh = Math.min(56, Math.floor((bottom - 132) / per) - 6);
        slots.forEach((sl, i) => {
            const x = CX + (two && i >= per ? sw + 8 : 0), y = 130 + (i % per) * (rh + 6);
            const sel = sl.id === this.slot, sn = this.hud.slotSensor(lay, sl.id, slots);
            glass(cv, x, y, sw, rh, sel);
            cv.circle(x + 26, y + rh / 2, 14, sel ? C.blue : A(C.blue, 0.75));
            cv.text(String(i + 1), x + 26, y + rh / 2 + 6, 15, '#ffffff', { align: 'center', font: 'bold', literal: true });
            if (two) {
                cv.text(sn ? sn.head : '--', x + 50, y + rh / 2 - 1, 17, '#ffffff', { font: 'bold', literal: true });
                cv.text(sl.where || '', x + 50, y + rh / 2 + 16, 13, C.dim, { literal: true });
                cv.text(this.sensorText(sn), x + sw - 32, y + rh / 2 + 6, 17, C.live, { align: 'right', font: 'bold', literal: true });
            } else {
                cv.text(sn ? sn.name : '--', x + 60, y + rh / 2 - 1, 19, '#ffffff', { font: 'bold', literal: true });
                cv.text(sl.where || '', x + 60, y + rh / 2 + 18, 14, C.dim, { literal: true });
                cv.text(this.sensorText(sn), x + sw - 40, y + rh / 2 + 7, 20, C.live, { align: 'right', font: 'bold', literal: true });
            }
            chevron(cv, x + sw - 18, y + rh / 2, C.dim);
            cv.target(x, y, sw, rh, () => { this.slot = sl.id; if (sn) this.cat = sn.cat; this.kick(); }, 'slot:' + sl.id, 14);
        });
        // the sensors for the picked slot
        const px = CX + lw + 24, pw = CR - px, py = 82, ph = bottom - py - 4;
        cv.card(px, py, pw, ph, 16, [[0, '#ffffff0b'], [1, '#ffffff03']]);
        cv.strokeRoundRect(px, py, pw, ph, 16, 1, C.line);
        const n = slots.findIndex((x) => x.id === this.slot) + 1, cur = this.hud.slotSensor(lay, this.slot, slots);
        label(cv, px + 20, py + 32, 'Slot ' + n + ' · pick a sensor');
        let kx = px + 20;
        sensors.CATS.forEach((c) => { kx += chip(cv, kx, py + 46, c, c === this.cat, () => { this.cat = c; this.kick(); }, 'cat:' + c) + 6; });
        const list = sensors.LIST.filter((x) => x.cat === this.cat), lh = Math.min(48, Math.floor((ph - 100) / list.length));
        list.forEach((sn, i) => {
            const y = py + 94 + i * lh, sel = cur && cur.id === sn.id;
            if (sel) cv.roundRect(px + 10, y, pw - 20, lh - 4, 10, A(C.blue, 0.35));
            else if (i) cv.fillRect(px + 20, y - 2, pw - 40, 1, C.line);
            cv.text(sn.name, px + 24, y + lh / 2 + 4, 18, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', literal: true });
            cv.text(this.sensorText(sn), px + pw - 24, y + lh / 2 + 4, 17, sel ? '#ffffff' : C.dim, { align: 'right', literal: true });
            cv.target(px + 10, y, pw - 20, lh - 4, () => { this.hud.setSlot(lay, this.slot, sn.id); this.kick(); }, 'sensor:' + sn.id, 10);
        });
    }

    /* ---------- Position (HUD) ---------- */
    /** The whole HUD on black, the part seen through the windshield dashed, the layout where it sits now; move pad and size. */
    positionTab(cv, bottom) {
        const shown = this.shownName(), p = this.hud.placeInfo();
        label(cv, CX, 70, (shown === 'off' ? 'HUD' : this.layoutName(shown)) + ' · where it sits on the glass');
        const k = Math.min(0.9, (bottom - 96) / 480), bw = 800 * k, bh = 480 * k, bx = CX, by = 84;
        cv.card(bx - 10, by - 10, bw + 20, bh + 20, 18, [[0, '#ffffff0b'], [1, '#ffffff03']]);
        cv.roundRect(bx, by, bw, bh, 10, '#000000');
        const pic = shown !== 'off' && previews.get(shown, 'full');
        if (pic) {
            // the picture is the whole 800x480 HUD with the layout unmoved: move it, and scale it about the layout's centre
            const b = p.box, cx = b.w ? b.x + b.w / 2 : 400, cy = b.h ? b.y + b.h / 2 : 240, s = p.scale;
            cv.clip(bx, by, bw, bh);
            cv.image(pic.id, bx + (cx * (1 - s) + p.x) * k, by + (cy * (1 - s) + p.y) * k, 800 * k * s, 480 * k * s);
            cv.noclip();
        } else cv.text(shown === 'off' ? "BMW's own HUD" : 'no picture', bx + bw / 2, by + bh / 2 + 7, 18, C.dim, { align: 'center', literal: true });
        const v = visible.HUD_WINDOW;
        dashed(cv, bx + v.x * k, by + v.y * k, v.w * k, v.h * k, A(C.blueHi, 0.9));
        cv.strokeRoundRect(bx, by, bw, bh, 10, 1, '#ffffff14');
        // the pad
        const rx = bx + bw + 60, pad = 84, gap = 10, mx = rx + pad + gap, my = by + 40;
        label(cv, rx, my - 14, 'Move');
        const step = (dx, dy) => () => {
            if (dx) this.set('hudX', clampStep(this.item('hudX'), (this.get('hudX') || 0) + dx));
            if (dy) this.set('hudY', clampStep(this.item('hudY'), (this.get('hudY') || 0) + dy));
        };
        padBtn(cv, mx, my, pad, 'up', step(0, -10), 'move:up');
        padBtn(cv, rx, my + pad + gap, pad, 'left', step(-10, 0), 'move:left');
        padBtn(cv, mx, my + pad + gap, pad, 'centre', () => { this.set('hudX', 0); this.set('hudY', 0); }, 'move:centre');
        padBtn(cv, mx + pad + gap, my + pad + gap, pad, 'right', step(10, 0), 'move:right');
        padBtn(cv, mx, my + 2 * (pad + gap), pad, 'down', step(0, 10), 'move:down');
        const sy = my + 3 * (pad + gap) + 16, w = CR - rx;
        this.stepRow(cv, rx, sy, w, 'Size', 'hudScale', (val) => val + ' %');
        cv.text('x ' + p.x + '  y ' + p.y, rx, sy + 92, 16, C.dim, { literal: true });
        note(cv, rx, sy + 122, ['The dashed frame is the part of the HUD you can see.', 'Every tap moves the real HUD right away.']);
    }

    /* ---------- Map (cluster) ---------- */
    mapTab(cv) {
        label(cv, CX, 70, 'Navigation map on the cluster');
        let y = 84;
        const w = CW * 0.6;
        y = this.toggleRow(cv, CX, y, w, 'Show Waze map inside the theme', 'mapInTheme');
        // live state from waze.js: the map showing, waiting, the Waze app busy, Waze on Cluster missing
        const info = this.hud.waze ? this.hud.waze.info() : { text: 'Not available in this app', up: false, ok: false };
        let text = info.text;
        if (this.get('mapInTheme') && !this.hud.mapLayout && this.hud.activeName !== 'off') text = 'This theme has no map version (GT3, Sport and M do)';
        glass(cv, CX, y, w, 46, false);
        cv.circle(CX + 26, y + 23, 7, info.up ? C.live : info.ok ? C.dim : '#e0a340');
        cv.text(text, CX + 46, y + 30, 18, info.up ? C.live : C.text, { literal: true });
        y += 54;
        note(cv, CX, y + 26, [
            'On: GT3, Sport and M open a window in the middle and Waze on Cluster draws its map in it, above',
            'BMW\'s own map view, so nothing shows twice. When the map goes away the theme fills back in.',
            'While on, Waze\'s map on the HUD is off (the cluster and the HUD share one picture).',
            'Needs robertnisipeanu\'s Waze on Cluster. Turning this off gives Waze its usual place back.',
        ]);
    }

    /* ---------- Badge (cluster) ---------- */
    /** The series as chips, that series' models to tap, BMW lettering, and what the cluster shows. */
    badgeTab(cv, bottom) {
        const model = this.get('badge'), lw = 760;
        const series = this.series || badges.seriesOf(model) || 'X';
        label(cv, CX, 70, 'Series');
        let cx = CX;
        badges.SERIES.forEach((s) => { cx += chip(cv, cx, 82, s[0], s[0] === series, () => { this.series = s[0]; this.kick(); }, 'series:' + s[0]) + 6; });
        label(cv, CX, 150, 'Model');
        const list = (badges.SERIES.find((s) => s[0] === series) || [null, []])[1];
        const cw = (lw - 12) / 2, rh = Math.min(52, Math.floor((bottom - 162) / Math.ceil(list.length / 2)) - 6);
        list.forEach((m, i) => {
            const x = CX + (i % 2) * (cw + 12), y = 162 + Math.floor(i / 2) * (rh + 6), sel = m === model;
            glass(cv, x, y, cw, rh, sel);
            cv.text(m, x + 18, y + rh / 2 + 7, 19, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', literal: true });
            if (sel) check(cv, x + cw - 30, y + rh / 2, '#ffffff');
            cv.target(x, y, cw, rh, () => this.set('badge', m), 'badge:' + m, 14);
        });
        // right: what shows, the lettering, none
        const rx = CX + lw + 30, rw = CR - rx, shown = badges.text(model, this.get('badgeBMW') === true);
        label(cv, rx, 70, 'On the cluster');
        cv.card(rx, 82, rw, 110, 16, [[0, '#000000'], [1, '#05070a']]);
        cv.strokeRoundRect(rx, 82, rw, 110, 16, 1, C.line);
        cv.text(shown || 'No badge', rx + rw / 2, 148, shown ? 34 : 22, shown ? '#ffffff' : C.dim, { align: 'center', font: 'bold', literal: true });
        let y = 204;
        y = this.toggleRow(cv, rx, y, rw, 'BMW lettering', 'badgeBMW');
        glass(cv, rx, y, rw, 56, model === 'none');
        cv.text('No badge', rx + 18, y + 35, 19, C.text, { literal: true });
        cv.target(rx, y, rw, 56, () => this.set('badge', 'none'), 'badge:none', 14);
        note(cv, rx, y + 92, ['Drawn as text in the theme\'s own font.', 'GT3: top left. Sport and M: bottom centre.']);
    }

    /* ---------- Alerts (both) ---------- */
    /** Warning limits (the readout flashes red over one) and the shift-light test. */
    alertsTab(cv) {
        label(cv, CX, 70, 'Warnings · the readout flashes red over its limit');
        let y = 84;
        const w = CW * 0.62;
        WARN_KEYS.forEach((k) => { if (this.item(k)) y = this.stepRow(cv, CX, y, w, this.item(k).label.replace(/ warning$/, ''), k); });
        y += 24;
        label(cv, CX, y, 'Shift lights');
        y += 14;
        const testing = this.hud.shiftTesting && this.hud.shiftTesting();
        const d = this.hud.car && this.hud.car.data(), moving = d && !d.demo && d.speed > 3;
        this.rowBox(cv, CX, y, w, 'Test the shift lights', 56);
        const bt = testing ? 'Running' : moving ? 'Stop the car first' : 'Run test', bw = cv.textWidth(bt, 16, { font: 'bold', literal: true }) + 40;
        cv.roundRect(CX + w - bw - 14, y + 10, bw, 36, 18, testing || moving ? '#ffffff12' : C.blue);
        cv.text(bt, CX + w - 14 - bw / 2, y + 34, 16, testing || moving ? C.dim : '#ffffff', { align: 'center', font: 'bold', literal: true });
        if (!testing && !moving) {
            cv.target(CX, y, w, 56, () => {
                if (this.hud.testShift()) { this.kick(); setTimeout(() => this.kick(), 4000); }
            }, 'test:shift', 14);
        }
        note(cv, CX, y + 92, [
            'Runs the rpm up to the shift point for about 4 seconds: the lights fill, go red and flash.',
            'Only while the car stands. Set a limit to 0 (Off) to turn that warning off.',
        ]);
        this.cueColumn(cv, CX + w + 24, CW - w - 24);
    }
    /** Alerts, right column: how the shift lights work (shift_cue.js), temperatures only when they matter (smart_temps.js)
     *  and, in HUD Widgets, the turn-by-turn directions ("navDirections"; the nav widget, hud.js). */
    cueColumn(cv, x, w) {
        let y = 84;
        if (this.item('shiftCue')) {
            label(cv, x, 70, 'Shift lights');
            y = this.pickRow(cv, x, y, w, 'Shift lights', 'shiftCue', (v) => (v === 'rpm' ? 'Rpm band' : 'Count-in'));
            note(cv, x, y + 22, this.get('shiftCue') === 'rpm' ? ['From a fixed rpm up to the shift point.'] : ['Fill over the last second, flash early', 'by your reaction time.']);
            y += 84;
        }
        if (this.item('smartTemps')) {
            label(cv, x, y, 'Temperatures');
            y = this.toggleRow(cv, x, y + 14, w, 'Only when they matter', 'smartTemps');
            note(cv, x, y + 22, ['Oil and coolant show only while cold,', 'warming up or hot. Outside: blue at ' + (this.hud._temperatureF() ? '37 °F.' : '3 °C.')]);
            y += 84;
        }
        if (this.item('navDirections')) {
            label(cv, x, y, 'Directions');
            y = this.pickRow(cv, x, y + 14, w, this.item('navDirections').label, 'navDirections');
            note(cv, x, y + 22, ['The next turn, its distance and the lanes.', 'CarPlay with Apple Maps. Waze sends no turns.']);
        }
    }

    /* ---------- G-meter (both) ---------- */
    /** The range, the trail, which way it draws, the bests with a reset, and a live copy of the meter. */
    gmeterTab(cv, bottom) {
        const lw = 840, g = this.hud.gState ? this.hud.gState() : null;
        label(cv, CX, 70, 'G-meter');
        let y = 84;
        y = this.chipRow(cv, CX, y, lw, 'Range', 'gRange');
        y = this.chipRow(cv, CX, y, lw, 'Trail', 'gTrail');
        const hw = (lw - 12) / 2;
        this.toggleRow(cv, CX, y, hw, 'Swap left / right', 'gFlipLat');
        y = this.toggleRow(cv, CX + hw + 12, y, hw, 'Brake on top', 'gFlipLong');
        // the bests this drive (the car's left / right: gFlipLat turns its sign round)
        glass(cv, CX, y, lw, 104, false);
        cv.text('BEST THIS DRIVE, IN G', CX + 18, y + 26, 13, C.label, { font: 'bold', spacing: 2, literal: true });
        const b = g ? g.best : null, sw = this.get('gFlipLat') === true;
        const cols = [['Left', b && (sw ? b.right : b.left)], ['Right', b && (sw ? b.left : b.right)], ['Accel', b && b.accel], ['Brake', b && b.brake], ['Peak', b && b.total]];
        cols.forEach((c, i) => {
            const x = CX + 18 + i * 118;
            cv.text(c[1] > 0 ? c[1].toFixed(2) : '--', x, y + 66, 28, i === 4 ? '#ffffff' : C.text, { font: 'bold', literal: true });
            cv.text(c[0], x, y + 90, 15, C.dim, { literal: true });
        });
        const bw = 150, bx = CX + lw - bw - 18, by = y + 34;
        cv.roundRect(bx, by, bw, 40, 20, '#ffffff14');
        cv.text('Reset', bx + bw / 2, by + 26, 17, C.text, { align: 'center', font: 'bold', literal: true });
        cv.target(bx, by, bw, 40, () => { if (this.hud.resetG) this.hud.resetG(); this.kick(); }, 'g:reset', 20);
        y += 112;
        note(cv, CX, y + 22, [
            'From the car\'s own acceleration sensor. Parked on level ground it reads 0.00; hills add a little.',
            'The outline is the most g this drive in every direction; Reset clears it with the bests.',
        ]);
        // right: the meter as the layout draws it, live
        const rx = CX + lw + 30, rw = CR - rx, r = Math.min(rw / 2 - 30, (bottom - 120) / 2), cx = rx + rw / 2, cy = 84 + 18 + r;
        label(cv, rx, 70, 'Live');
        if (g) this.gPreview(cv, cx, cy, r, g);
        const now = g && g.live ? (Math.sqrt(g.x * g.x + g.y * g.y)).toFixed(2) + ' g' : 'no g reading';
        cv.text(now, cx, cy + r + 34, 20, g && g.live ? C.text : C.dim, { align: 'center', font: 'bold', literal: true });
    }
    /** The page's copy of the G-meter shader (shaders.js gmeter): bezel, rings, envelope, trail, dot. */
    gPreview(cv, cx, cy, r, g) {
        const max = g.max, step = max > 1.2 ? 0.5 : 0.25, k = (r - 6) / max;
        const ring = (rr, w, c) => cv.arc(cx, cy, Math.max(0, rr - w / 2), rr + w / 2, 0, 360, c);
        ring(r - 1, 2.5, '#c3cad6');
        for (let v = step; v < max - 0.01; v += step) ring(v * k, 1, Math.abs(v / 0.5 - Math.round(v / 0.5)) < 0.01 ? '#ffffff55' : '#ffffff26');
        cv.line(cx - r + 8, cy, cx + r - 8, cy, 1, '#ffffff30');
        cv.line(cx, cy - r + 8, cx, cy + r - 8, 1, '#ffffff30');
        cv.text(max.toFixed(1) + ' g', cx + r * 0.72 + 4, cy - r * 0.72 - 2, 14, C.dim, { literal: true });
        const flipL = this.get('gFlipLong') === true;
        cv.text(flipL ? 'BRAKE' : 'ACCEL', cx, cy - r + 26, 13, C.label, { align: 'center', font: 'bold', spacing: 1.5, literal: true });
        cv.text(flipL ? 'ACCEL' : 'BRAKE', cx, cy + r - 14, 13, C.label, { align: 'center', font: 'bold', spacing: 1.5, literal: true });
        cv.text('L', cx - r + 16, cy - 6, 13, C.label, { align: 'center', font: 'bold', literal: true });
        cv.text('R', cx + r - 16, cy - 6, 13, C.label, { align: 'center', font: 'bold', literal: true });
        const P = (x, y) => { const m = Math.sqrt(x * x + y * y), s = m > max ? max / m : 1; return [cx + x * s * k, cy + y * s * k]; };
        // the envelope: drawn sector m at m * 7.5 degrees, + y up
        const n = g.env.length;
        for (let m = 0; m < n; m++) {
            const a = g.env[m], b = g.env[(m + 1) % n];
            if (!(a > 0.04 || b > 0.04)) continue;
            const t0 = m * 2 * Math.PI / n, t1 = (m + 1) * 2 * Math.PI / n;
            const p0 = P(Math.cos(t0) * a, -Math.sin(t0) * a), p1 = P(Math.cos(t1) * b, -Math.sin(t1) * b);
            cv.line(p0[0], p0[1], p1[0], p1[1], 2, '#eef2f8cc');
        }
        if (!g.live) return;
        const heat = (v) => (v >= 0.8 ? '#ff4b3e' : v >= 0.5 ? '#ffb028' : '#ffffff');
        const pts = [[g.x, g.y]].concat(g.trail);
        for (let i = 0; i + 1 < pts.length; i++) {
            const a = P(pts[i][0], pts[i][1]), b = P(pts[i + 1][0], pts[i + 1][1]), f = i / 15;
            cv.line(a[0], a[1], b[0], b[1], 4 - 3 * f, A(heat(Math.sqrt(g.x * g.x + g.y * g.y)), 0.85 - 0.75 * f));
        }
        const d = P(g.x, g.y), c = heat(Math.sqrt(g.x * g.x + g.y * g.y));
        cv.circle(d[0], d[1], 18, A(c, 0.25));
        cv.circle(d[0], d[1], 10, c);
    }

    /* ---------- Colours (HUD) ---------- */
    coloursTab(cv) {
        label(cv, CX, 70, 'Colours on the glass');
        let y = 84;
        y = this.chipRow(cv, CX, y, CW, 'Theme', 'hudTheme');
        if (this.get('hudTheme') === 'auto') y = this.chipRow(cv, CX, y, CW, 'In daylight', 'dayTheme');
        note(cv, CX, y + 26, ['Auto switches to Night after sunset. The HUD is a projector: bright, solid colours read best.']);
    }

    /* ---------- Settings ---------- */
    settingsTab(cv, bottom) {
        label(cv, CX, 70, 'Settings');
        const keys = this.cfg.settings.filter((k) => this.item(k));
        const colW = (CW - 24) / 2, per = Math.ceil(keys.length / 2);
        // issue #8: the drive mode check (raw signal values, only the signals this app listens to: cfg.modeCheck)
        // under the right column while "Change with the drive mode" is on
        const diag = this.hud.modeDiagLines ? this.hud.modeDiagLines(this.cfg.modeCheck || []) : [];
        // the page's room depends on the screen (bottom 512 without extra room below it): compact rows (46 high,
        // 52 apart) when the full ones, the drive mode check and the status line don't all fit
        const fits = (h, pitch) => 84 + (per - 1) * pitch + h <= bottom - 24 &&
            84 + (keys.length - per) * pitch + 10 + 20 * diag.length <= bottom - 24;
        const h = fits(56, 64) ? 56 : 46, pitch = h === 56 ? 64 : 52;
        keys.forEach((k, i) => {
            const x = CX + (i < per ? 0 : colW + 24), y = 84 + (i % per) * pitch;
            if (y + h > bottom) return;
            const s = this.item(k);
            if (s.type === 'bool') this.toggleRow(cv, x, y, colW, s.label, k, h);
            else if (s.type === 'number') this.stepRow(cv, x, y, colW, s.label, k, null, h);
            else this.pickRow(cv, x, y, colW, s.label, k, null, h);
        });
        // what the engine says it is doing (layers, pixel memory, why nothing shows): for checking on the car
        cv.text(this.hud.lastStatus || '', CX, bottom - 6, 15, C.label, { literal: true });
        const dy = 84 + (keys.length - per) * pitch + 10;
        diag.forEach((t, i) => {
            if (dy + 20 * i > bottom - 24) return;
            // cut to the column (a long value would run off the screen)
            while (t.length > 8 && cv.textWidth(t, 15, { literal: true }) > colW) t = t.slice(0, -1);
            cv.text(t, CX + colW + 24, dy + 20 * i, 15, C.label, { literal: true });
        });
    }

    /* ---------- rows ---------- */
    /** A row's card (h: 56, or 46 for the compact ones); returns its text baseline. */
    rowBox(cv, x, y, w, name, h) {
        glass(cv, x, y, w, h, false);
        const base = y + h / 2 + 7;
        cv.text(name, x + 18, base, 19, C.text, { literal: true });
        return base;
    }
    toggleRow(cv, x, y, w, name, key, h) {
        h = h || 56;
        this.rowBox(cv, x, y, w, name, h);
        const on = this.get(key) === true, tx = x + w - 84, ty = y + h / 2 - 16;
        cv.roundRect(tx, ty, 66, 32, 16, on ? C.blue : '#ffffff1f');
        cv.circle(on ? tx + 50 : tx + 16, ty + 16, 12, on ? '#ffffff' : '#c9d1dc');
        cv.target(x, y, w, h, () => this.set(key, !on), 'set:' + key, 14);
        return y + h + (h < 56 ? 6 : 8);
    }
    pickRow(cv, x, y, w, name, key, fmt, h) {
        h = h || 56;
        const base = this.rowBox(cv, x, y, w, name, h);
        const v = this.get(key), text = fmt ? fmt(v) : this.valueText(key);
        cv.text(text, x + w - 40, base, 19, C.blueHi, { align: 'right', font: 'bold', literal: true });
        chevron(cv, x + w - 24, y + h / 2, C.dim);
        cv.target(x, y, w, h, () => { this.picker = { key, title: name, fmt }; this.kick(); }, 'set:' + key, 14);
        return y + h + (h < 56 ? 6 : 8);
    }
    stepRow(cv, x, y, w, name, key, fmt, h) {
        h = h || 56;
        const base = this.rowBox(cv, x, y, w, name, h);
        const s = this.item(key), steps = s.steps || [], i = steps.indexOf(this.get(key));
        const bx = x + w - 66, ax = bx - 236, by = y + (h - 38) / 2;
        stepBtn(cv, ax, by, '-', i > 0, () => this.set(key, steps[i - 1]), 'dn:' + key);
        cv.text(fmt ? fmt(this.get(key)) : this.valueText(key), ax + 140, base, 19, C.blueHi, { align: 'center', font: 'bold', literal: true });
        stepBtn(cv, bx, by, '+', i < steps.length - 1, () => this.set(key, steps[i + 1]), 'up:' + key);
        return y + h + (h < 56 ? 6 : 8);
    }
    chipRow(cv, x, y, w, name, key) {
        glass(cv, x, y, w, 64, false);
        cv.text(name, x + 18, y + 39, 19, C.text, { literal: true });
        const s = this.item(key), v = this.get(key);
        let cx = x + 220;
        (s.options || []).forEach((o) => { cx += chip(cv, cx, y + 14, o[1], o[0] === v, () => this.set(key, o[0]), 'opt:' + key + ':' + o[0]) + 10; });
        return y + 72;
    }

    /** A list of a setting's choices over the page; a tap on one sets it, a tap beside it closes. */
    drawPicker(cv, bottom) {
        const p = this.picker, s = this.item(p.key), opts = s.type === 'number' ? (s.steps || []).map((v) => [v, null]) : s.options || [];
        cv.fillRect(0, 36, W, bottom + 20, '#000000b0');
        const w = 620, rh = 58, h = 76 + opts.length * rh, x = (W - w) / 2, y = Math.max(52, (bottom + 44 - h) / 2);
        cv.card(x, y, w, h, 18, [[0, '#18233a'], [1, '#0c111b']]);
        cv.strokeRoundRect(x, y, w, h, 18, 1, A(C.blueHi, 0.3));
        cv.text(p.title.toUpperCase(), x + 26, y + 42, 15, C.label, { font: 'bold', spacing: 2.4, literal: true });
        const v = this.get(p.key);
        opts.forEach((o, i) => {
            const ry = y + 60 + i * rh, sel = o[0] === v;
            if (sel) cv.roundRect(x + 12, ry, w - 24, rh - 6, 12, A(C.blue, 0.35));
            const text = p.fmt ? p.fmt(o[0]) : o[1] !== null ? o[1] : fmtInt(o[0]) + ' rpm';
            cv.text(text, x + 30, ry + 34, 20, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', literal: true });
            if (sel) check(cv, x + w - 50, ry + 26, '#ffffff');
            cv.target(x + 12, ry, w - 24, rh - 6, () => {
                this.picker = null;
                if (LOOK_KEYS.indexOf(p.key) >= 0) this.chooseLayout(p.key, o[0]); else this.set(p.key, o[0]);
            }, 'pick:' + p.key + ':' + o[0], 12);
        });
        cv.target(0, 36, W, bottom, () => { this.picker = null; this.kick(); }, 'pick:close');
    }

    /** The question chooseLayout asks, over the page: the answer button, Cancel, a tap beside it cancels. */
    drawConfirm(cv, bottom) {
        const q = this.confirm;
        const close = () => {
            if (q.returnFocus && this.ctx.display) this.ctx.display.focusKey = q.returnFocus;
            this.confirm = null;
            this.kick();
        };
        cv.fillRect(0, 36, W, bottom + 20, '#000000b0');
        const w = 720, h = 96 + q.lines.length * 30 + 84, x = (W - w) / 2, y = Math.max(52, (bottom + 44 - h) / 2);
        const themed = this.cfg.instrumentMenu;
        if (themed) menuStyle.panel(cv, x, y, w, h);
        else {
            cv.card(x, y, w, h, 18, [[0, '#18233a'], [1, '#0c111b']]);
            cv.strokeRoundRect(x, y, w, h, 18, 1, A(C.blueHi, 0.3));
        }
        const face = themed ? menuStyle.font : { font: 'bold', literal: true };
        const ink = themed ? menuStyle.text : C.text;
        cv.text(q.title, x + 32, y + 56, 28, ink, face);
        q.lines.forEach((s, i) => cv.text(s, x + 32, y + 98 + i * 30, 19, ink, themed ? face : { literal: true }));
        const bh = 52, by = y + h - bh - 24;
        const yw = cv.textWidth(q.yes, 18, face) + 56, yx = x + w - 32 - yw;
        const focus = this.ctx.display && this.ctx.display.focusKey;
        if (themed) menuStyle.row(cv, yx, by, yw, bh, focus !== 'tgt:confirm:no');
        else cv.roundRect(yx, by, yw, bh, bh / 2, C.blue);
        cv.text(q.yes, yx + yw / 2, by + 33, 18, '#ffffff', Object.assign({ align: 'center' }, face));
        cv.target(yx, by, yw, bh, () => { close(); q.run(); }, 'confirm:yes', themed ? 0 : bh / 2, themed);
        const nw = 150, nx = yx - 16 - nw;
        if (themed) menuStyle.row(cv, nx, by, nw, bh, focus === 'tgt:confirm:no');
        else cv.roundRect(nx, by, nw, bh, bh / 2, '#ffffff14');
        cv.text('Cancel', nx + nw / 2, by + 33, 18, C.text, Object.assign({ align: 'center' }, face));
        cv.target(nx, by, nw, bh, close, 'confirm:no', themed ? 0 : bh / 2, themed);
        cv.target(0, 36, W, bottom, close, 'confirm:close');
    }
}

/* ---------- small pieces ---------- */
const LOOK_KEYS = ['hudLayout', 'inComfort', 'inSport', 'inEco'];
const WARN_KEYS = ['warnOil', 'warnCoolant', 'warnBoost'];
/** A warning limit as the page shows it, in the display units: "266 °F", "1.2 bar", "Off". */
function warnText(k, v, units) {
    if (!(v > 0)) return 'Off';
    if (k === 'warnBoost') {
        const u = units.pressure;
        return u === 'psi' ? Math.round(v * 14.5038) + ' psi' : u === 'kpa' ? Math.round(v * 100) + ' kPa' : v.toFixed(1) + ' bar';
    }
    return units.fahrenheit ? Math.round(v * 9 / 5 + 32) + ' °F' : v + ' °C';
}
/** a "timeZone" setting value as the row shows it (shared/tz.js) */
function tzText(v) { return tz.name(v); }
function fmtInt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function label(cv, x, y, s) { cv.text(s.toUpperCase(), x, y, 14, C.label, { font: 'bold', spacing: 2.4, literal: true }); }
function note(cv, x, y, lines) { lines.forEach((s, i) => cv.text(s, x, y + i * 26, 17, C.dim, { literal: true })); }
function glass(cv, x, y, w, h, sel) {
    if (sel) {
        cv.card(x, y, w, h, 16, [[0, A(C.blue, 0.16)], [1, A(C.blueDeep, 0.05)]]);
        cv.strokeRoundRect(x, y, w, h, 16, 2, C.blue);
    } else {
        cv.card(x, y, w, h, 16, [[0, '#ffffff0b'], [1, '#ffffff04']]);
        cv.strokeRoundRect(x, y, w, h, 16, 1, C.line);
    }
}
function chip(cv, x, y, text, on, run, key) {
    const w = cv.textWidth(text, 16, { font: 'bold', literal: true }) + 30, h = 36;
    cv.roundRect(x, y, w, h, h / 2, on ? C.blue : '#ffffff12');
    cv.text(text, x + w / 2, y + 24, 16, on ? '#ffffff' : C.off, { align: 'center', font: 'bold', literal: true });
    cv.target(x, y, w, h, run, key, h / 2);
    return w;
}
/** A small chip (the HUD cards' drive modes). */
function miniChip(cv, x, y, text, on, run, key) {
    const w = cv.textWidth(text, 13, { font: 'bold', literal: true }) + 18, h = 28;
    cv.roundRect(x, y, w, h, h / 2, on ? C.blue : '#ffffff12');
    cv.text(text, x + w / 2, y + 19, 13, on ? '#ffffff' : C.off, { align: 'center', font: 'bold', literal: true });
    cv.target(x, y, w, h, run, key, h / 2);
    return w;
}
function stepBtn(cv, x, y, sign, live, run, key) {
    cv.roundRect(x, y, 48, 38, 10, live ? '#ffffff14' : '#ffffff07');
    const c = live ? C.text : '#ffffff30';
    cv.fillRect(x + 15, y + 18, 18, 2.5, c);
    if (sign === '+') cv.fillRect(x + 22.75, y + 10, 2.5, 18, c);
    if (live) cv.target(x, y, 48, 38, run, key, 10);
}
function clampStep(s, v) {
    const st = (s && s.steps) || [v];
    return st.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), st[0]);
}
function dashed(cv, x, y, w, h, c) {
    const d = 10, g = 7;
    for (let t = 0; t < w; t += d + g) { const l = Math.min(d, w - t); cv.fillRect(x + t, y, l, 2, c); cv.fillRect(x + t, y + h - 2, l, 2, c); }
    for (let t = 0; t < h; t += d + g) { const l = Math.min(d, h - t); cv.fillRect(x, y + t, 2, l, c); cv.fillRect(x + w - 2, y + t, 2, l, c); }
}
function padBtn(cv, x, y, s, what, run, key) {
    cv.card(x, y, s, s, 16, [[0, '#ffffff12'], [1, '#ffffff06']]);
    cv.strokeRoundRect(x, y, s, s, 16, 1, C.line);
    const cx = x + s / 2, cy = y + s / 2, a = 13, c = '#ffffff';
    if (what === 'up') cv.quad([[cx, cy - a], [cx + a, cy + a * 0.7], [cx, cy + a * 0.7], [cx - a, cy + a * 0.7]], c);
    else if (what === 'down') cv.quad([[cx, cy + a], [cx - a, cy - a * 0.7], [cx, cy - a * 0.7], [cx + a, cy - a * 0.7]], c);
    else if (what === 'left') cv.quad([[cx - a, cy], [cx + a * 0.7, cy - a], [cx + a * 0.7, cy], [cx + a * 0.7, cy + a]], c);
    else if (what === 'right') cv.quad([[cx + a, cy], [cx - a * 0.7, cy + a], [cx - a * 0.7, cy], [cx - a * 0.7, cy - a]], c);
    else cv.text('Centre', cx, cy + 6, 17, C.blueHi, { align: 'center', font: 'bold', literal: true });
    cv.target(x, y, s, s, run, key, 16);
}
function chevron(cv, x, y, c) { cv.line(x - 4, y - 7, x + 3, y, 2.5, c); cv.line(x + 3, y, x - 4, y + 7, 2.5, c); }
function check(cv, x, y, c) { cv.line(x - 9, y, x - 3, y + 6, 3, c); cv.line(x - 3, y + 6, x + 9, y - 7, 3, c); }

/** Line icons for the rail, about 26 px, centred on (x, y). */
function icon(cv, name, x, y, c) {
    const lw = 2.2;
    if (name === 'screen') {
        cv.strokeRoundRect(x - 13, y - 10, 26, 17, 3, lw, c);
        cv.line(x - 6, y + 12, x + 6, y + 12, lw, c);
    } else if (name === 'panel') {
        cv.strokeRoundRect(x - 14, y - 10, 28, 20, 4, lw, c);
        cv.arc(x - 7, y + 1, 3, 5, 0, 360, c);
        cv.arc(x + 7, y + 1, 3, 5, 0, 360, c);
        cv.line(x - 7, y + 1, x - 4, y - 3, 1.4, c);
        cv.line(x + 7, y + 1, x + 10, y - 3, 1.4, c);
    } else if (name === 'map') {
        cv.polyline([[x - 13, y - 8], [x - 5, y - 11], [x + 5, y - 7], [x + 13, y - 10], [x + 13, y + 9], [x + 5, y + 12], [x - 5, y + 8], [x - 13, y + 11], [x - 13, y - 8]], lw, c);
        cv.line(x - 5, y - 11, x - 5, y + 8, lw, c); cv.line(x + 5, y - 7, x + 5, y + 12, lw, c);
    } else if (name === 'colour') {
        cv.arc(x, y, 9.5, 12, 0, 360, c);
        cv.arc(x, y, 0, 10, 180, 360, c);
    } else if (name === 'lines') {
        [-8, 0, 8].forEach((d) => { cv.circle(x - 10, y + d, 2.2, c); cv.line(x - 4, y + d, x + 13, y + d, lw, c); });
    } else if (name === 'move') {
        cv.line(x - 13, y, x + 13, y, lw, c); cv.line(x, y - 13, x, y + 13, lw, c);
        [[0, -13, -4, -9, 4, -9], [0, 13, -4, 9, 4, 9], [-13, 0, -9, -4, -9, 4], [13, 0, 9, -4, 9, 4]].forEach((t) => {
            cv.line(x + t[0], y + t[1], x + t[2], y + t[3], lw, c); cv.line(x + t[0], y + t[1], x + t[4], y + t[5], lw, c);
        });
    } else if (name === 'badge') {
        cv.strokeRoundRect(x - 14, y - 9, 28, 18, 5, lw, c);
        cv.line(x - 7, y, x + 7, y, lw, c);
    } else if (name === 'alert') {
        cv.polyline([[x, y - 12], [x + 13, y + 10], [x - 13, y + 10], [x, y - 12]], lw, c);
        cv.line(x, y - 4, x, y + 3, lw, c);
        cv.circle(x, y + 6.5, 1.4, c);
    } else if (name === 'gmeter') {
        cv.arc(x, y, 11, 13.2, 0, 360, c);
        cv.line(x - 8, y, x + 8, y, 1.4, c); cv.line(x, y - 8, x, y + 8, 1.4, c);
        cv.circle(x + 4.5, y - 4, 3.2, c);
    } else if (name === 'cog') {
        cv.arc(x, y, 6.5, 9, 0, 360, c);
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            cv.line(x + Math.sin(a) * 9, y - Math.cos(a) * 9, x + Math.sin(a) * 13, y - Math.cos(a) * 13, 3, c);
        }
    }
}

module.exports = Page;
