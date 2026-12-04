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
const bmwBadges = require('./bmw_badges');
const tz = require('./tz');
const instrumentArt = require('./instrument_preview');
const shiftLights = require('./mtrack_shift_lights');
const menuStyle = require('./menu_style');
const sidebar = require('./sidebar');
const HardwareBack = require('./hardware_back');
const intro = require('./startup_intro');
const { qrLogSheet } = require('./kit/qrlog');
const { DiagnosticsLog, rows: logRows } = require('./diagnostics_log');
const { CODE_LENGTH } = require('./diagnostics_upload');
const SEND_LOGS_LABEL = 'Send Logs to Admin';

const W = 1600, H = 520;
const INNER_SHIFT = W * 0.02;
const INNER_LEFT = 55 + INNER_SHIFT;
const SETTINGS_SPLIT = 686 + INNER_SHIFT;
const SETTINGS_ROW = 68, SETTINGS_DETAIL_ROW = 82, SETTINGS_OPTION_ROW = 63;
const SETTINGS_LABEL = 31, SETTINGS_SUMMARY = 23;
const unavailableMap = (key, value) => value === 'oemNavi' || (key === 'viewCentersport' && value === 'map');
const MENU_BOTTOM_INSET = 10;
const VISIBLE_MENU_ROWS = 6;
const HOME_PREVIEW_FADE_MS = 225;
const VIEW_TITLES = {
    badges: 'BMW Badges',
    configure: 'View in instrument cluster',
    profile: 'Configuration for',
    left: 'Widget Selection Left',
    center: 'Central display area',
    shiftLights: 'Shift Lights View',
    mTrackShiftStart: 'Start RPM',
    mTrackShiftEnd: 'Flash at RPM',
};
const MODES_PAGES = {
    cluster: 'M-View Cluster',
    driving: 'Selected driving modes',
    ambient: 'Sport Mode Ambient',
    red: 'Ambient lighting guide',
};
const LOG_TITLES = { all: 'Factory Info', model: 'BMW model', bc: 'BC button' };
const FACTORY_PIN = '3340';
const LOG_UPLOAD_PIN = '6663';
const MAIN_MENU = [
    ['instrument-cluster', 'Instrument cluster', ['Configure View · ' + VIEW_TITLES.shiftLights]],
    ['units', 'Units', ['General Units · Increase Power']],
    ['modes', 'Modes', [MODES_PAGES.cluster + ' · ' + MODES_PAGES.ambient]],
    ['settings', 'Settings', [LOG_TITLES.all]],
];
const UNIT_GROUPS = [
    { id: 'driving', title: 'Driving data', keys: ['speedUnits', 'distanceUnits'], preview: null },
    { id: 'engine', title: 'Engine data', keys: ['tempUnits', 'boostUnits', 'powerUnits', 'torqueUnits'], preview: 'engine' },
    { id: 'tyres', title: 'Tyre data', keys: ['tyrePressureUnits'], preview: 'tyre' },
    { id: 'general', title: 'General', keys: ['fuelConsumptionUnits', 'fuelVolumeUnits'], preview: 'general' },
];
const POWER_SCALES = { powerScaleHp: ['Horse Power (hp)', 'hp'], torqueScaleNm: ['Torque (Nm)', 'Nm'] };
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
        this.shiftLightsTestAt = null;
        this.menuSelection = MAIN_MENU[0][0];
        this.placeholderPage = null;
        this.diagnosticsPage = 0;
        this.diagnosticsFilter = null;
        this.settingsLogOpen = false;
        this.diagnosticsPin = null;
        this.diagnosticsPinError = false;
        this.pinFeedback = null;
        this.pinTransition = null;
        this.diagnosticsLog = new DiagnosticsLog(ctx.dataDir || '.', ctx.spec.id || 'vclusters');
        this.diagnosticsUpload = cfg.diagnosticsUpload;
        this.uploadCode = null;
        this.uploadStatus = null;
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
            const back = () => {
                if (!ctx.display.sheet) return this.backFromMenu();
                ctx.display.closeSheet();
                return true;
            };
            ctx.display.onBack = back;
            this.hardwareBack = new HardwareBack(ctx, back, () => {
                this.closeDiagnostics();
                if (ctx.display.sheet && ctx.display.sheet.title === 'QR log') ctx.display.closeSheet();
            }, () => this.kick(), () => {
                if (ctx.display.active('MAIN')) return this.render();
                this.kick();
            }, () => !!ctx.display.sheet || this.canGoBack());
            ctx.display.keepFrameOnBack = () => this.hardwareBack.keepsFrame();
            ctx.display.mayKeepFrameOnBack = () => this.hardwareBack.mayKeepFrame();
            ctx.display.onHiddenSheet = () => this.hardwareBack.noteClosedSheet();
            this.hardwareBack.start();
            if (this.hud && this.hud.probeVehicleModel) this.hud.probeVehicleModel(() => this.kick());
        }
        const staticMenu = this.cfg.instrumentMenu;
        if (staticMenu) {
            this.homePreviewImages = {};
            if (ctx.display) {
                ctx.ui.onVisible((name, visible) => { if (name === 'MAIN') this.introVisibility(visible); });
                if (ctx.ui.isVisible('MAIN')) this.introVisibility(true);
            }
        }
        // The on-demand GPU path is paced by the renderer. Limit the HMI software fallback
        // so animated previews leave time for the instrument cluster.
        this.loop = ctx.loop('MAIN', staticMenu ? 5 : 10, () => this.render(), { onDemand: staticMenu });
        if (staticMenu) {
            if (ctx.display) {
                ctx.display.onPageFocus = () => this.kick();
                ctx.display.controllerTarget = key => key !== 'instrument-back' && key !== 'confirm:close';
                ctx.display.refreshControllerTargets = () => this.render();
                ctx.display.touchFocusTarget = key => key.indexOf('menu:') === 0;
                ctx.display.onListMove = (delta) => this.moveMenuList(delta);
                ctx.display.onScroll = (dy) => this.swipeMenuList(dy);
                // Writing a frame report here would change the log we just drew.
                ctx.display.suppressFrameStats = () => !this.hud || this.placeholderPage === 'Settings';
            }
            const watchLogs = (visible) => {
                clearInterval(this.logTimer);
                this.logTimer = visible ? setInterval(() => this.refreshDiagnostics(), 1000) : null;
                if (this.logTimer && this.logTimer.unref) this.logTimer.unref();
                if (!visible && !this.hardwareBack) {
                    this.closeDiagnostics();
                    if (ctx.display && ctx.display.sheet && ctx.display.sheet.title === 'QR log') ctx.display.closeSheet();
                }
            };
            ctx.ui.onVisible((name, visible) => { if (name === 'MAIN') watchLogs(visible); });
            watchLogs(ctx.ui.isVisible('MAIN'));
        }
        ctx.settings.onChange(() => this.kick());
        ctx.onLayout(() => this.kick());
        if (this.hud && this.hud.sportAmbient) this.hud.sportAmbient.changed = () => this.kick();
        if (this.hud) this.hud.onStatus((status) => {
            if (staticMenu && status === this.lastMenuStatus) return;
            this.lastMenuStatus = status;
            this.kick();
        });
        if (!staticMenu || ctx.ui.isVisible('MAIN')) this.render();
        if (staticMenu) {
            const cards = MAIN_MENU.slice();
            const warmNext = () => {
                const [id] = cards.shift();
                if (!this.homePreviewImages[id]) {
                    const image = previews.get(id === 'instrument-cluster' ? 'home-cluster-detail' : 'home-' + id, 'big');
                    if (image) this.homePreviewImages[id] = image;
                }
                if (cards.length) setTimeout(warmNext, 50);
                else this.kick();
            };
            if (cards.length) setTimeout(warmNext, 650);
        }
    }
    kick() { if (this.loop && this.loop.kick) this.loop.kick(); }

    introVisibility(visible) {
        if (!visible) {
            clearTimeout(this.introTimer);
            this.introAt = null;
        } else if (!this.introSeen) {
            this.introSeen = true;
            this.introAt = process.uptime() * 1000;
        }
    }

    /* ---------- settings ---------- */
    get(k) { return this.hud.setting(k); }
    set(k, v) {
        if (unavailableMap(k, v)) return;
        if (this.ctx.settings.get(k) !== v) this.ctx.settings.set(k, v);
        this.kick();
    }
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
        if (this.uploadCode !== null) return 'Log upload code';
        if (this.diagnosticsPin !== null) return 'Factory PIN';
        if (this.settingsLogOpen) return LOG_TITLES.all;
        if (!this.hud) return 'Settings';
        if (this.instrumentOpen) return VIEW_TITLES[this.viewMenu] || MAIN_MENU[0][1];
        if (this.placeholderPage === 'Units') {
            const setting = UNIT_ITEMS[this.unitsSetting];
            const group = UNIT_GROUPS.find((item) => item.id === this.unitsCategory);
            if (this.unitsSection === 'power') return this.powerScale ? POWER_SCALES[this.powerScale][0] : 'Increase Power';
            return setting ? setting.title : group ? group.title : this.unitsSection === 'general' ? 'General Units' : 'Units';
        }
        if (this.placeholderPage === 'Modes' && this.modesSection) return MODES_PAGES[this.modesSection];
        return this.placeholderPage || this.ctx.spec.title;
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
        if (this.introAt != null) {
            const elapsed = process.uptime() * 1000 - this.introAt;
            clearTimeout(this.introTimer);
            if (elapsed < intro.DURATION) {
                this.ctx.display.presentIntro('MAIN_GFX', canvas => intro.draw(canvas, elapsed));
                this.introTimer = setTimeout(() => this.kick(), Math.ceil(intro.nextFrame(elapsed) - elapsed));
                return Promise.resolve();
            }
            this.introAt = null;
        }
        const cv = this.ctx.canvas(W, H);
        this.activeMenuList = null;
        if (this.cfg.instrumentMenu) cv.hideTargetMark = true;
        cv.clear(this.cfg.instrumentMenu ? '#000000' : C.bg);
        const bottom = G.pageBottom(cv);
        if (!this.cfg.instrumentMenu) cv.gradientRect(0, 0, W, bottom + 8, [[0, C.glow], [0.55, '#070a10'], [1, C.bg]]);
        if (this.cfg.instrumentMenu) {
            this.instrumentHeader(cv);
            const mainPage = !!this.hud && !this.instrumentOpen && !this.placeholderPage && !this.confirm;
            if (!mainPage) this.homePreviewFade = null;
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
            if (!this.hud || this.placeholderPage === 'Settings') this.settingsPage(cv, top, panelBottom);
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
        const navGrowth = 12;
        const navHeight = 120 + navGrowth;
        const h = navHeight + extra;
        const w = (W - left) / MAIN_MENU.length, y = bottom + 8 - navHeight;
        const display = this.ctx.display;
        const [selected, title, details] = MAIN_MENU.find(([id]) => display && display.focusKey === 'tgt:menu:' + id) ||
            MAIN_MENU.find(([id]) => id === this.menuSelection) || MAIN_MENU[0];
        if (display) display.focusKey = 'tgt:menu:' + selected;
        const featureBottom = y + navGrowth;
        this.drawHomeFeature(cv, left, featureBottom, selected);
        const summaryX = left + 88;
        const titleY = featureBottom * 0.55 - (details.length - 1) * 18 - (bottom + 8) * 0.01;
        cv.text(title, summaryX, titleY, 72, menuStyle.text, { font: 'bold', literal: true });
        details.forEach((line, i) => cv.text(line, summaryX, titleY + 47 + i * 36, 28,
            menuStyle.secondary, menuStyle.italic));
        menuStyle.panel(cv, left, y, W - left, h);
        MAIN_MENU.forEach(([id, title], i) => {
            const x = left + i * w, center = x + w / 2;
            menuStyle.row(cv, x, y, w, h, selected === id);
            const icon = previews.get('nav-' + id, 'small');
            const contentY = y + navGrowth / 2;
            if (icon) cv.image(icon.id, center - 42, contentY + 19, 84, 46.4);
            cv.text(title, center, contentY + 94, 30, menuStyle.text, Object.assign({ align: 'center' }, menuStyle.font));
            cv.target(x, y, w, h, () => {
                this.menuSelection = id;
                if (id === 'instrument-cluster') {
                    this.instrumentOpen = true;
                    this.openViewMenu(null, 'configure');
                }
                else {
                    this.placeholderPage = title;
                    if (id === 'modes') this.openModesSection(null, 'cluster');
                    if (id === 'settings') {
                        this.closeDiagnostics();
                        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:settings:all';
                    }
                    if (id === 'units') {
                        this.unitsSection = null; this.powerScale = null;
                        this.unitsCategory = null; this.unitsSetting = null; this.unitsReturnKey = null;
                        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:section:general';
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
        cv.fillRect(x + 1, y + 1, size - 2, size - 2, '#0d1017');
        this.drawHomePreview(cv, x, y, size, selected);
    }

    drawHomePreview(cv, x, y, size, selected, now = process.uptime() * 1000) {
        const images = this.homePreviewImages;
        if (!images) return;
        if (!images[selected]) {
            const asset = selected === 'instrument-cluster' ? 'home-cluster-detail' : 'home-' + selected;
            const image = previews.get(asset, 'big');
            if (image) images[selected] = image;
        }
        const ids = Object.keys(images);
        const target = images[selected] ? selected : 'instrument-cluster';
        if (!images[target]) return;
        // Include every card in the frame's resources, so the renderer uploads them before drawing.
        if (cv.images) ids.forEach(id => cv.images.add(images[id].id));
        let fade = this.homePreviewFade;
        if (!fade) {
            fade = this.homePreviewFade = { target, from: { [target]: 1 }, start: now };
        }
        const progress = Math.max(0, Math.min(1, (now - fade.start) / HOME_PREVIEW_FADE_MS));
        const eased = progress * progress * (3 - 2 * progress);
        const weights = {};
        ids.forEach(id => { weights[id] = (fade.from[id] || 0) * (1 - eased) + (id === fade.target ? eased : 0); });
        if (fade.target !== target) this.homePreviewFade = { target, from: weights, start: now };
        // Blend over an opaque base. A new selection starts at the current mix, even mid-transition.
        let coverage = 0;
        ids.forEach(id => {
            const weight = weights[id];
            if (weight <= 0) return;
            coverage += weight;
            if (weight < coverage) cv.alpha(weight / coverage);
            cv.image(images[id].id, x + 1, y + 1, size - 2, size - 2);
            if (weight < coverage) cv.alpha(1);
        });
        if (weights[target] < 1) this.kick();
    }

    emptyMenuPage(cv, top, panelBottom) {
        const left = INNER_LEFT - 6;
        menuStyle.panel(cv, left, top, 629 + INNER_SHIFT - left, panelBottom - top);
        this.drawMenuBack(cv);
    }

    refreshDiagnostics() {
        if (!this.settingsLogOpen || (this.ctx.display && this.ctx.display.sheet)) return;
        if (!this.ctx.ui.isVisible('MAIN') || this.logRead || Date.now() < (this.nextLogRead || 0)) return;
        this.nextLogRead = Date.now() + 900;
        const log = this.diagnosticsLog;
        const generation = log.generation;
        this.logRead = log.refresh().then((changed) => {
            if (log.generation !== generation) return;
            const recovered = this.logError !== null && this.logError !== 'clear';
            if (this.logError !== 'clear') this.logError = null;
            if (changed && log.entries.length) this.logsCleared = false;
            if (recovered || (changed && this.diagnosticsPage === 0)) this.kick();
        }, (err) => {
            if (log.generation === generation && this.logError !== err.code) {
                this.logError = err.code || 'error';
                this.kick();
            }
        }).then(() => { this.logRead = null; });
    }

    clearLogs() {
        if (!this.settingsLogOpen) return;
        if (this.diagnosticsUpload && this.diagnosticsUpload.inFlight) return;
        try {
            if (this.diagnosticsUpload) this.diagnosticsUpload.discardPending();
            this.diagnosticsLog.clear();
            this.diagnosticsPage = 0;
            this.logView = null;
            this.logError = null;
            this.logsCleared = true;
        } catch (err) {
            this.logError = 'clear';
            this.logsCleared = false;
        }
        this.nextLogRead = 0;
        this.kick();
    }

    closeDiagnostics() {
        clearTimeout(this.pinTransition);
        this.pinTransition = null;
        this.pinFeedback = null;
        const wasActive = this.settingsLogOpen || this.diagnosticsPin !== null;
        this.settingsLogOpen = false;
        this.diagnosticsPin = null;
        this.diagnosticsPinError = false;
        this.uploadCode = null;
        this.logView = null;
        if (wasActive && this.ctx.display) this.ctx.display.focusKey = 'tgt:settings:all';
    }

    beginDiagnosticsPin() {
        clearTimeout(this.pinTransition);
        this.pinFeedback = null;
        this.diagnosticsPin = '';
        this.diagnosticsPinError = false;
        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:pin:1';
    }

    submitDiagnosticsPin() {
        if (this.diagnosticsPin === null || this.diagnosticsPin.length !== FACTORY_PIN.length) return;
        if (this.diagnosticsPin !== FACTORY_PIN) {
            this.diagnosticsPin = '';
            this.pinFeedback = { text: 'Incorrect PIN. Please try again.', color: '#ff5967' };
            return;
        }
        this.pinFeedback = { text: 'PIN verified. Opening Factory Info…', color: '#62d68e' };
        this.pinTransition = setTimeout(() => {
            this.pinTransition = null;
            if (this.diagnosticsPin !== FACTORY_PIN) return;
            this.diagnosticsPin = null;
            this.pinFeedback = null;
            this.settingsLogOpen = true;
            this.setDiagnosticsFilter(null);
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:logs-model';
            this.kick();
        }, 2000);
    }

    setDiagnosticsFilter(filter) {
        if (!this.settingsLogOpen) return;
        this.diagnosticsFilter = filter;
        this.diagnosticsPage = 0;
        this.logView = null;
        this.nextLogRead = 0;
    }

    openLogQr() {
        if (!this.settingsLogOpen) return;
        const sheet = qrLogSheet({
            file: this.diagnosticsLog.file, app: 'vclusters', version: this.ctx.spec.version, titleInHeader: true,
            menu: { style: menuStyle, left: INNER_LEFT - 10, split: SETTINGS_SPLIT, rowHeight: SETTINGS_ROW },
        });
        sheet.onClose = () => this.kick();
        this.ctx.display.openSheet(sheet);
    }

    startUploadSetup() {
        clearTimeout(this.pinTransition);
        this.pinTransition = null;
        this.uploadCode = '';
        this.uploadStatus = null;
        this.pinFeedback = null;
        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:pin:1';
    }

    closeUploadSetup() {
        clearTimeout(this.pinTransition);
        this.pinTransition = null;
        this.pinFeedback = null;
        this.uploadCode = null;
        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:logs-upload';
    }

    async sendDiagnosticLogs() {
        if (!this.settingsLogOpen || this.uploadStatus === 'sending') return;
        this.uploadStatus = 'sending';
        this.kick();
        try {
            this.uploadStatus = await this.diagnosticsUpload.send();
            if (this.uploadCode !== null && this.uploadStatus === 'sent') {
                this.pinFeedback = { text: 'Diagnostic logs delivered successfully.', color: '#62d68e' };
                this.pinTransition = setTimeout(() => {
                    this.pinTransition = null;
                    if (this.uploadCode === null) return;
                    this.closeUploadSetup();
                    this.kick();
                }, 3000);
            } else if (this.uploadCode !== null && this.uploadStatus === 'unauthorized') {
                this.rejectUploadPin();
            } else if (this.uploadCode !== null && this.uploadStatus !== 'sent') {
                this.pinFeedback = { text: 'Could not send logs. Try again.', color: '#ff5967' };
            }
        } catch (e) {
            this.uploadStatus = 'unavailable';
            if (this.uploadCode !== null) this.pinFeedback = { text: 'Could not send logs. Try again.', color: '#ff5967' };
        }
        this.kick();
    }

    rejectUploadPin() {
        this.uploadCode = '';
        this.pinFeedback = { text: 'Incorrect PIN. Returning to Factory Info…', color: '#ff5967' };
        clearTimeout(this.pinTransition);
        this.pinTransition = setTimeout(() => {
            this.pinTransition = null;
            if (this.uploadCode === null) return;
            this.closeUploadSetup();
            this.kick();
        }, 3000);
    }

    factoryPinPage(cv, top, panelBottom) {
        const left = INNER_LEFT - 10, split = SETTINGS_SPLIT, width = split - left - 27;
        const display = this.ctx.display;
        const panelHeight = panelBottom - top;
        menuStyle.panel(cv, left, top, width, panelHeight);
        this.drawMenuBack(cv);
        cv.fillRect(split, top, 1, panelHeight, '#30343c');
        const isUpload = this.uploadCode !== null;
        const field = isUpload ? 'uploadCode' : 'diagnosticsPin';
        const max = isUpload ? CODE_LENGTH : FACTORY_PIN.length;
        cv.text(isUpload ? 'Enter the 4-digit log upload code.' : 'Enter the 4-digit Factory PIN.',
            left + 24, top + 52, 28, menuStyle.text, menuStyle.font);
        const columns = isUpload ? 8 : max;
        const pitch = isUpload ? 60 : 78, box = isUpload ? 46 : 62;
        for (let i = 0; i < max; i++) {
            const x = left + 24 + (i % columns) * pitch, y = top + 86 + Math.floor(i / columns) * 70;
            const edge = i === this[field].length ? '#ac3544' : '#424550';
            cv.fillRect(x, y, box, 60, edge);
            cv.fillRect(x + 1, y + 1, box - 2, 58, '#101114');
            if (i < this[field].length) cv.circle(x + box / 2, y + 30, 7, menuStyle.text);
        }
        if (this.pinFeedback) cv.text(this.pinFeedback.text, left + 24, top + 248, 24,
            this.pinFeedback.color, menuStyle.font);

        const labels = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Delete', '0', 'OK'];
        const gap = 12, w = 158, h = Math.min(72, (panelHeight - 4 * gap) / 4);
        const x0 = (split + W - 48 - (3 * w + 2 * gap)) / 2;
        const y0 = top + (panelHeight - (4 * h + 3 * gap)) / 2;
        labels.forEach((label, i) => {
            const id = 'pin:' + label;
            const x = x0 + (i % 3) * (w + gap), y = y0 + Math.floor(i / 3) * (h + gap);
            menuStyle.panel(cv, x, y, w, h);
            menuStyle.row(cv, x, y, w, h, display && display.focusKey === 'tgt:' + id);
            cv.text(label, x + w / 2, y + h / 2 + 10, label.length === 1 ? 34 : 26,
                menuStyle.text, Object.assign({ align: 'center' }, menuStyle.font));
            cv.target(x, y, w, h, () => {
                if (this[field] === null || this.pinTransition || (isUpload && this.uploadStatus === 'sending')) return;
                if (display) display.focusKey = 'tgt:' + id;
                if (label === 'OK') {
                    if (!isUpload) this.submitDiagnosticsPin();
                    else if (this.uploadCode.length === max) {
                        if (this.uploadCode !== LOG_UPLOAD_PIN) {
                            this.rejectUploadPin();
                        } else try {
                            this.diagnosticsUpload.configure(this.uploadCode);
                            this.sendDiagnosticLogs();
                        } catch (e) {
                            this.uploadStatus = 'setup-failed';
                            this.pinFeedback = { text: 'Could not save the code.', color: '#ff5967' };
                        }
                    }
                } else {
                    this.pinFeedback = null;
                    if (label === 'Delete') this[field] = this[field].slice(0, -1);
                    else if (this[field].length < max) {
                        this[field] += label;
                    }
                }
                this.kick();
            }, id, 0, true);
        });
    }

    settingsPage(cv, top, panelBottom) {
        if (this.diagnosticsPin !== null || this.uploadCode !== null) {
            this.factoryPinPage(cv, top, panelBottom);
            return;
        }
        const x = INNER_LEFT - 10, split = SETTINGS_SPLIT, width = split - x - 27;
        const display = this.ctx.display;
        const panelHeight = panelBottom - top;
        menuStyle.panel(cv, x, top, width, panelHeight);
        this.drawMenuBack(cv);
        cv.fillRect(split, top, 1, panelHeight, '#30343c');

        let y = top;
        const drawRow = (id, title, run, y, height) => {
            const key = 'tgt:' + id;
            menuStyle.row(cv, x, y, width, height, display && display.focusKey === key, true);
            cv.text(title, x + 21, y + height / 2 + 10, SETTINGS_LABEL, menuStyle.text, menuStyle.font);
            cv.target(x, y, width, height, () => {
                if (display) display.focusKey = key;
                run();
                this.kick();
            }, id, 0, true);
        };
        if (this.settingsLogOpen) {
            const rows = this.diagnostics(cv, top, panelBottom);
            if (display && !rows.some(([id]) => display.focusKey === 'tgt:' + id) &&
                display.focusKey !== 'tgt:instrument-back') display.focusKey = 'tgt:' + rows[0][0];
            this.menuRows(cv, 'diagnostics', rows.map(([id]) => 'tgt:' + id), x, top, width, panelHeight,
                (i, rowY, height) => drawRow(...rows[i], rowY, height));
            return;
        }

        const row = (id, title, run) => {
            drawRow(id, title, run, y, SETTINGS_ROW);
            y += SETTINGS_ROW;
        };
        row('settings:all', LOG_TITLES.all, () => this.beginDiagnosticsPin());
        if (this.hardwareBack) row('settings:physical-back', 'Set up physical BACK', () => this.hardwareBack.configure());
        const previewLeft = split + 37, previewRight = W - 48;
        const backFocused = this.hardwareBack && display && display.focusKey === 'tgt:settings:physical-back';
        const backHint = this.hardwareBack && this.hardwareBack.hint;
        const hint = backFocused ? backHint || (this.ctx.settings.get('hardwareBackButton') ? 'Physical BACK is configured.' : 'Select to identify the physical BACK button.')
            : 'Diagnostic tools require the Factory PIN.';
        cv.text(hint, previewLeft, top + 34, 28, menuStyle.secondary, menuStyle.font);
        const preview = this.homePreviewImages && this.homePreviewImages.settings;
        const previewTop = top + 62;
        const size = Math.min(312, panelBottom - previewTop - 8, previewRight - previewLeft);
        if (preview && size > 2) {
            const px = (previewLeft + previewRight - size) / 2;
            const py = (previewTop + panelBottom - size) / 2;
            cv.fillRect(px, py, size, size, '#33343a');
            cv.image(preview.id, px + 1, py + 1, size - 2, size - 2);
        }
    }

    diagnostics(cv, top, panelBottom) {
        const x = SETTINGS_SPLIT + 37, width = W - x - 48;
        const font = menuStyle.font;
        const filter = this.diagnosticsFilter;
        const buttonY = panelBottom - 46, firstRow = top + 100, rowHeight = 29, size = 22;
        const pageSize = Math.max(1, Math.floor((buttonY - firstRow - 12) / rowHeight) + 1);
        this.refreshDiagnostics();
        const version = 'MView ' + this.ctx.spec.version;
        cv.text(version, x, top + 30, 24, menuStyle.text, font);
        cv.text(this.hud ? this.hud.statusText() : 'Cluster failed to start', x, top + 57, size, menuStyle.secondary, font);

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
            const message = this.logError === 'clear' ? 'Could not clear the MView logs.'
                : this.logError ? 'Could not read the MView logs.'
                : this.logsCleared ? 'Logs cleared.'
                    : filter === 'bc' ? 'No BC button messages.' : filter === 'model' ? 'No BMW model messages.' : 'No log entries.';
            const y = this.logError && visible.length ? top + 51 : firstRow;
            cv.text(message, x, y, size, this.logError ? '#ffaaaa' : '#b4becd', font);
        }
        cv.text((filter ? LOG_TITLES[filter] + '  |  ' : '') + 'UTC  |  Page ' + (page + 1) + (page === 0 ? ' | Latest' : ''),
            W - 64, buttonY + 30, 20, '#c4cbd5',
            Object.assign({ align: 'right' }, font));

        const display = this.ctx.display;
        const canQr = display && display.canSheet();
        const canUpload = Boolean(this.diagnosticsUpload && this.diagnosticsUpload.endpoint);
        const actions = [];
        const row = (...args) => actions.push(args);
        if (older) row('logs-older', 'Older', () => { this.diagnosticsPage = page + 1; });
        if (page > 0) row('logs-newer', 'Newer', () => { this.diagnosticsPage = page - 1; });
        if (canQr) row('logs-qr', 'QR log', () => this.openLogQr());
        ['model', 'bc'].forEach(id => row('logs-' + id, filter === id ? 'All messages' : LOG_TITLES[id],
            () => this.setDiagnosticsFilter(filter === id ? null : id)));
        if (canUpload) {
            row('logs-upload', this.uploadStatus === 'sending' ? 'Sending logs…' : SEND_LOGS_LABEL,
                () => this.startUploadSetup());
            const status = {
                sent: 'Diagnostic logs delivered successfully.',
                configured: 'Code saved. Select Send Logs to Admin.',
                'setup-failed': 'Could not save the upload code.',
                current: 'Logs are already up to date.',
                empty: 'No logs to send.',
                'too-large': 'Log file is too large to send.',
                unauthorized: 'Upload code rejected.',
                unavailable: 'Upload failed. Send again to retry.',
            }[this.uploadStatus];
            if (status) cv.text(status, x, top + 82, 20, menuStyle.secondary, font);
        }
        row('logs-clear', 'Clear Logs', () => this.clearLogs());
        return actions;
    }

    menuRows(cv, key, ids, x, top, width, height, draw, groupAt) {
        const visible = VISIBLE_MENU_ROWS;
        const headerHeight = 34;
        const rowHeight = groupAt ? Math.floor((height - headerHeight * 2) / visible)
            : ids.length > visible ? height / visible
                : Math.min(SETTINGS_OPTION_ROW + 11, Math.floor(height / Math.max(1, ids.length)));
        const groupHeader = groupAt ? (i, start) =>
            (i === start || groupAt(i - 1) !== groupAt(i)) && groupAt(i) : () => null;
        const endAt = groupAt ? (start) => {
            let used = 0, end = start;
            while (end < ids.length && end - start < visible) {
                used += rowHeight + (groupHeader(end, start) ? headerHeight : 0);
                if (used > height) break;
                end++;
            }
            return end;
        } : (start) => Math.min(start + visible, ids.length);
        let max = Math.max(0, ids.length - visible);
        while (endAt(max) < ids.length) max++;
        let start = 0;
        if (max) {
            const display = this.ctx.display;
            if (!this.menuList || this.menuList.key !== key) {
                const focus = groupAt && display ? ids.indexOf(display.focusKey) : 0;
                while (endAt(start) <= focus) start++;
                this.menuList = { key, start, drag: 0 };
            }
            const list = this.activeMenuList = this.menuList;
            start = list.start = Math.min(list.start, max);
            Object.assign(list, { ids, max, rowHeight, endAt });
            if (display && !ids.slice(start, endAt(start)).includes(display.focusKey)) display.focusKey = ids[start];
            cv.scroll = { y: top, managed: true };
        } else this.menuList = null;
        const end = endAt(start);
        let y = top;
        for (let i = start; i < end; i++) {
            const group = groupHeader(i, start);
            if (group) {
                menuStyle.section(cv, x, y, width, headerHeight, group);
                y += headerHeight;
            }
            const bottom = !groupAt && max && i === end - 1 ? top + height : y + rowHeight;
            draw(i, y, bottom - y);
            y = bottom;
        }
        if (max) {
            const trackHeight = height;
            const thumbHeight = trackHeight * (ids.length - max) / ids.length;
            cv.fillRect(x + width + 5, top, 5, trackHeight, '#2c2226');
            cv.fillRect(x + width + 5, top + (trackHeight - thumbHeight) * start / max, 5, thumbHeight, '#db1738');
        }
    }

    moveMenuList(delta) {
        const list = this.activeMenuList, display = this.ctx.display;
        if (!list || !display) return false;
        const current = list.ids.indexOf(display.focusKey);
        const next = Math.max(0, Math.min(list.ids.length - 1, current < 0 ? list.start : current + delta));
        if (next === current) return true;
        let start = Math.min(list.start, next);
        while (list.endAt(start) <= next) start++;
        list.start = Math.min(start, list.max);
        list.drag = 0;
        display.focusKey = list.ids[next];
        this.kick();
        return true;
    }

    swipeMenuList(dy) {
        const list = this.activeMenuList;
        if (!list) return false;
        list.drag += dy;
        const step = Math.trunc(list.drag / (list.rowHeight / 2));
        if (!step) return false;
        list.drag -= step * list.rowHeight / 2;
        const start = Math.max(0, Math.min(list.max, list.start + step));
        if (start === list.start) return false;
        list.start = start;
        this.kick();
        return true;
    }

    openModesSection(section, first) {
        this.modesSection = section;
        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:modes:' + first;
        this.kick();
    }

    modesPage(cv, top, panelBottom) {
        const x = INNER_LEFT - 10, split = SETTINGS_SPLIT, width = split - x - 27;
        const section = this.modesSection;
        const all = this.get('clusterModePolicy') === 'all';
        const ambient = this.hud.sportAmbient;
        const follow = this.get('sportAmbient');
        const row = (key, label, y, h, { action, checked, note }) => {
            const id = 'modes:' + key;
            const focused = this.ctx.display && this.ctx.display.focusKey === 'tgt:' + id;
            menuStyle.row(cv, x, y, width, h, !!focused, !!action);
            const mid = y + h / 2;
            const tx = x + (checked === undefined ? 21 : 59);
            if (checked !== undefined) menuStyle.checkbox(cv, x + 21, mid - 13, checked);
            cv.text(label, tx, mid + (note ? -5 : 10), SETTINGS_LABEL, menuStyle.text, menuStyle.font);
            if (note) cv.text(note, tx, mid + 22, SETTINGS_SUMMARY, menuStyle.secondary, menuStyle.font);
            if (action) cv.target(x, y, width, h, () => {
                if (this.ctx.display) this.ctx.display.focusKey = 'tgt:' + id;
                action();
                this.kick();
            }, id, 0, true);
        };

        menuStyle.panel(cv, x, top, width, panelBottom - top);
        this.drawMenuBack(cv);
        let rows, description;
        if (!section) {
            rows = [
                ['cluster', MODES_PAGES.cluster, { note: all ? 'All driving modes' : 'Selected driving modes',
                    action: () => this.openModesSection('cluster', all ? 'all' : 'selected') }],
                ['ambient', MODES_PAGES.ambient, { note: follow ? 'On' : 'Off',
                    action: () => this.openModesSection('ambient', 'toggle-ambient') }],
            ];
            description = 'Configure the cluster and cabin lighting by driving mode.';
        } else if (section === 'cluster') {
            rows = [
                ['all', 'All driving modes', { checked: all, action: () => this.set('clusterModePolicy', 'all') }],
                ['selected', 'Selected driving modes', { checked: !all, action: () => this.set('clusterModePolicy', 'selected') }],
            ];
            if (!all) rows.push(['driving', 'Choose driving modes', { action: () => this.openModesSection('driving', 'Eco') }]);
            description = all ? 'M-TRACK is enabled in every driving mode.' : 'M-TRACK is enabled in the checked driving modes.';
        } else if (section === 'driving') {
            rows = [['Eco', 'ECO'], ['Comfort', 'COMFORT'], ['Sport', 'SPORT'],
                ['SportPlus', 'SPORT PLUS'], ['SportIndividual', 'SPORT INDIVIDUAL']].map(([key, label]) => {
                const setting = 'clusterMode' + key;
                return [key, label, { checked: this.get(setting), action: () => this.set(setting, !this.get(setting)) }];
            });
            description = 'These choices apply when Selected driving modes is active.';
        } else if (section === 'ambient') {
            rows = [
                ['toggle-ambient', follow ? 'Disable Sport Ambient Lighting' : 'Enable Sport Ambient Lighting', {
                    note: follow ? 'Sport Ambient is Enabled' : 'Sport Ambient is Disabled',
                    action: () => this.set('sportAmbient', !follow),
                }],
                ['red', MODES_PAGES.red, { action: () => this.openModesSection('red', 'guide') }],
            ];
            description = 'Temporary red cabin lighting in SPORT.';
        } else {
            rows = [['guide', MODES_PAGES.red, { note: 'Operation and test steps' }]];
            description = 'How to test Sport mode ambient';
        }

        rows.forEach(([key, label, opts], i) => row(key, label, top + i * SETTINGS_ROW, SETTINGS_ROW, opts));
        const previewX = split + 37, previewTop = top + 62;
        cv.text(description, previewX, top + 34, 28, menuStyle.secondary, menuStyle.font);
        if (section === 'ambient' || section === 'red') {
            const details = section === 'ambient' ? [
                'SPORT, SPORT PLUS and SPORT INDIVIDUAL use red.',
                'COMFORT, ECO or turning this option off returns',
                'control to the original BMW cabin lighting.',
                'The BMW palette and saved colour are kept.',
                '',
                ambient.status,
            ] : [
                '1. Park and turn on BMW ambient lighting.',
                '2. Leave your usual BMW colour selected.',
                '3. Choose Enable Sport Ambient Lighting, then SPORT.',
                '4. Switch to COMFORT or ECO and check the colour.',
                '5. Try switching the option off while in SPORT.',
                '',
                'Use one ambient lighting app at a time.',
                'If the link drops, the temporary red expires.',
            ];
            details.forEach((line, i) => {
                if (line) cv.text(line, previewX, previewTop + 12 + i * 35, 24, menuStyle.secondary, menuStyle.font);
            });
        } else {
            instrumentArt.draw(cv, this.hud, previewX, previewTop, W - 48 - previewX,
                panelBottom - previewTop - 8, false, null, true, false, null);
        }
        cv.fillRect(split, top, 1, panelBottom - top, '#30343c');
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
        this.menuList = null;
        this.viewMenu = menu;
        this.shiftLightsTestAt = null;
        this.shiftLightsNotice = null;
        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:view:' + row;
        this.kick();
    }

    badgeSettings(cv, x, top, width, height, split, right) {
        const selected = bmwBadges.entry(this.get(bmwBadges.KEY));
        const entries = bmwBadges.entries;
        const ids = entries.map(({ rowKey }) => 'tgt:view:badge:' + rowKey);
        const display = this.ctx.display;
        menuStyle.panel(cv, x, top, width, height);
        this.menuRows(cv, 'view:badges', ids, x, top, width, height, (i, y, h) => {
            const badge = entries[i], checked = badge.id === selected.id;
            const focused = display && display.focusKey === ids[i];
            menuStyle.row(cv, x, y, width, h, display ? focused : checked);
            const mid = y + h / 2;
            menuStyle.radio(cv, x + 33, mid, checked);
            cv.text(badge.label, x + 59, mid + 9, 27, menuStyle.text, menuStyle.font);
            bmwBadges.drawThumbnail(cv, badge.id, x + width - 260, mid);
            cv.target(x, y, width, h, () => {
                if (display) display.focusKey = ids[i];
                this.set(bmwBadges.KEY, bmwBadges.entry(badge.id).id);
            }, 'view:badge:' + badge.rowKey, 0, true);
        }, i => entries[i].group);
        const focus = display ? ids.indexOf(display.focusKey) : -1;
        const badge = focus >= 0 ? bmwBadges.entry(entries[focus].id) : selected;
        const previewX = split + 37;
        cv.text('PREVIEW', previewX, top + 32, 24, menuStyle.secondary, menuStyle.font);
        cv.text(badge.label, previewX, top + 67, 29, menuStyle.text, menuStyle.font);
        const previewTop = top + 77;
        const fixed = this.get('viewProfile') === 'mtrack';
        const side = fixed ? 'engine' : this.get('viewLeftsport');
        const map = side === 'waze' ? 'left' : this.get('viewCentersport') === 'waze' && !fixed ? 'center' : null;
        instrumentArt.draw(cv, this.hud, previewX, previewTop, right - previewX, top + height - previewTop,
            this.get(fixed ? 'viewSpeedmtrack' : 'viewSpeedsport'), side, true, map, undefined,
            { badge: badge.id, rightSide: fixed ? 'powerTorque' : this.get('rightSide') });
        cv.fillRect(split, top, 1, height, '#30343c');
        this.drawMenuBack(cv);
    }

    instrumentSettings(cv, top, panelBottom) {
        const left = INNER_LEFT, split = SETTINGS_SPLIT, right = W - 48;
        const x = left - 10, width = split - x - 27;
        const menu = this.viewMenu;
        if (menu === 'badges') {
            this.badgeSettings(cv, x, top, width, panelBottom - top, split, right);
            return;
        }
        const shiftPage = menu === 'shiftLights' || menu === 'mTrackShiftStart' || menu === 'mTrackShiftEnd';
        const lights = shiftPage ? this.hud.mTrackLights : null;
        const profile = this.get('viewProfile');
        const sport = profile === 'sport';
        const fixedTrack = profile === 'mtrack';
        const leftKey = sport ? 'viewLeftsport' : 'leftSide';
        const speedKey = 'viewSpeed' + profile;
        const centerKey = 'viewCenter' + profile;
        const selectedLeft = this.ctx.settings.get(leftKey);
        const center = this.get(centerKey);
        const focus = ((this.ctx.display && this.ctx.display.focusKey) || '').replace(/^tgt:view:/, '');
        const names = VIEW_TITLES;
        const row = (id, y, height, label, opts, run) => {
            const selected = this.ctx.display && this.ctx.display.focusKey === 'tgt:view:' + id;
            const highlighted = selected || (!menu && id === 'configure' && !['shiftLights', 'badges'].includes(focus));
            menuStyle.row(cv, x, y, width, height, highlighted && !opts.disabled, !opts.disabled);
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
            if (opts.sub) cv.text(opts.sub, tx, mid + 22, SETTINGS_SUMMARY,
                opts.subColor || menuStyle.secondary, menuStyle.font);
            if (opts.value) menuStyle.profileValue(cv, x + width - 165, mid - 20, 142, opts.value);
            if (opts.disabled) return;
            cv.target(x, y, width, height, () => {
                if (this.ctx.display) this.ctx.display.focusKey = 'tgt:view:' + id;
                run();
                this.kick();
            }, 'view:' + id, 0, true);
        };
        const panelHeight = panelBottom - top;
        menuStyle.panel(cv, x, top, width, panelHeight);

        if (!menu) {
            row('configure', top, SETTINGS_ROW, 'Configure View', {}, () => this.openViewMenu('configure', 'profile'));
            if (!fixedTrack) row('shiftLights', top + SETTINGS_ROW, SETTINGS_ROW, names.shiftLights, {},
                () => this.openViewMenu('shiftLights', 'shift-enabled'));
            row('badges', top + SETTINGS_ROW * (fixedTrack ? 1 : 2), SETTINGS_ROW, names.badges, {}, () => {
                    bmwBadges.warm();
                    this.openViewMenu('badges', 'badge:' + bmwBadges.entry(this.get(bmwBadges.KEY)).rowKey);
                });
        } else if (menu === 'shiftLights') {
            row('shift-enabled', top, SETTINGS_ROW, 'Shift Lights', { check: lights.enabled }, () => {
                this.shiftLightsTestAt = null;
                this.shiftLightsNotice = null;
                this.set('mTrackShiftEnabled', !lights.enabled);
            });
            row('mTrackShiftStart', top + SETTINGS_ROW, SETTINGS_DETAIL_ROW, names.mTrackShiftStart,
                { sub: lights.yellowStart + ' RPM' }, () => this.openViewMenu('mTrackShiftStart', 'rpm:' + lights.yellowStart));
            row('mTrackShiftEnd', top + SETTINGS_ROW + SETTINGS_DETAIL_ROW, SETTINGS_DETAIL_ROW, names.mTrackShiftEnd,
                { sub: lights.redFull + ' RPM' }, () => this.openViewMenu('mTrackShiftEnd', 'rpm:' + lights.redFull));
            if (lights.enabled) row('shift-test', top + SETTINGS_ROW + SETTINGS_DETAIL_ROW * 2, SETTINGS_ROW,
                'Test Shift Lights', {}, () => {
                    this.shiftLightsNotice = null;
                    this.shiftLightsTestAt = Date.now();
                });
        } else if (shiftPage) {
            const start = menu === 'mTrackShiftStart';
            const active = start ? lights.yellowStart : lights.redFull;
            const options = this.item(menu).steps;
            this.menuRows(cv, 'view:' + menu, options.map(v => 'tgt:view:rpm:' + v),
                x, top, width, panelHeight, (i, y, height) => {
                    const rpm = options[i];
                    row('rpm:' + rpm, y, height, rpm + ' RPM', { radio: rpm === active }, () => {
                        const changes = shiftLights.thresholdChanges(lights, menu, rpm);
                        changes.forEach(([key, value]) => this.set(key, value));
                        this.openViewMenu('shiftLights', menu);
                        if (changes.length > 1) {
                            const [key, value] = changes[0];
                            this.shiftLightsNotice = names[key] + ' adjusted to ' + value + ' RPM';
                        }
                    });
                });
        } else if (menu === 'configure') {
            row('profile', top, SETTINGS_ROW, names.profile, { value: profile.toUpperCase() }, () => this.openViewMenu('profile', 'option:' + profile));
            let y = top + SETTINGS_ROW;
            if (sport || fixedTrack) {
                row('speed', y, SETTINGS_ROW, 'Converted speed', { check: this.get(speedKey) }, () => this.set(speedKey, !this.get(speedKey)));
                y += SETTINGS_ROW;
                if (sport) {
                    row('left', y, SETTINGS_DETAIL_ROW, names.left, { sub: this.optLabel(leftKey, selectedLeft) }, () => this.openViewMenu('left', 'option:' + selectedLeft));
                    y += SETTINGS_DETAIL_ROW;
                }
            }
            if (!fixedTrack) row('center', y, SETTINGS_DETAIL_ROW, names.center,
                { sub: this.optLabel(centerKey, center) }, () => this.openViewMenu('center', 'option:' + center));
        } else {
            const [key, selected] = menu === 'profile' ? ['viewProfile', profile] : menu === 'left' ? [leftKey, selectedLeft] : [centerKey, center];
            const options = this.item(key).options;
            this.menuRows(cv, 'view:' + key, options.map(([id]) => 'tgt:view:option:' + id),
                x, top, width, panelHeight, (i, y, height) => {
                const [id, label] = options[i];
                const unavailable = unavailableMap(key, id);
                row('option:' + id, y, height, label,
                    { radio: !unavailable && id === selected, disabled: unavailable,
                        sub: unavailable ? 'Currently unavailable' : null, subColor: '#e44858' }, () => {
                    this.set(key, id);
                    if (menu === 'profile') this.openViewMenu('configure', 'profile');
                });
            });
        }
        this.drawMenuBack(cv);

        const section = menu === 'configure' ? focus : menu;
        const option = focus.startsWith('option:') ? focus.slice(7) : null;
        const theme = section === 'profile' && option ? option : profile;
        const previewFixed = theme === 'mtrack';
        const previewSport = shiftPage || theme === 'sport' || previewFixed;
        const side = menu && previewSport ? previewFixed ? 'engine'
            : section === 'left' && option ? option : this.ctx.settings.get('viewLeftsport') : null;
        const centralChoice = previewFixed ? 'off' : section === 'center' ? option || center
            : this.get(previewSport ? 'viewCentersport' : 'viewCenterroad');
        const central = unavailableMap('viewCentersport', centralChoice) ? 'off' : centralChoice;
        const descriptions = {
            profile: (option || profile) === 'mtrack' ? 'M-TRACK has a fixed sports layout with no custom widgets.'
                : (option || profile) === 'sport' ? 'SPORT uses the OEM M-TRACK design.'
                    : 'DEFAULT OEM uses the original instrument cluster.',
            speed: 'Show speed in the other unit of measurement.',
            left: 'Choose what appears in the left display area.',
            center: central === 'off' ? 'Turn off the Waze map.'
                : central === 'waze' ? (sport ? 'Show Waze in the center of M-TRACK.' : 'Choose Map view in the original BMW cluster.')
                    : 'BMW visualization is unavailable in MView.',
        };
        const description = section === 'left' && side === 'waze' ? 'Show the live Waze map in the left display area.'
            : section === 'left' && side === 'oemNavi' ? 'Show BMW\'s own navigation map in the left display area (experimental: depends on what the car draws there).'
                : descriptions[section] || 'Indicators for driving with driver assistance.';
        const previewX = split + 37;
        let lightPreview, testingLights = false;
        let previewLabel = description;
        if (previewFixed && menu) {
            const factoryLights = shiftLights.M_TRACK_SHIFT_LIGHTS;
            const [yellow, red] = shiftLights.levels(6800, 0, 0, factoryLights);
            lightPreview = { yellow, red, critical: false, segments: factoryLights.segmentsPerSide };
        }
        if (shiftPage) {
            previewLabel = lights.enabled ? 'Shift Lights preview' : 'Shift Lights off';
            if (lights.enabled) {
                const elapsed = this.shiftLightsTestAt === null ? Infinity : Date.now() - this.shiftLightsTestAt;
                testingLights = elapsed >= 0 && elapsed < 2600;
                const rpm = testingLights
                    ? Math.round(lights.yellowStart - 350 + (lights.redFull - lights.yellowStart + 350) * Math.min(1, elapsed / 1600))
                    : lights.redFull - 100;
                const critical = rpm >= lights.redFull;
                const flashOn = !critical || Math.floor(Math.max(0, elapsed - 1600) / lights.flashHalfPeriodMs) % 2 === 0;
                const [yellow, red] = flashOn ? shiftLights.levels(rpm, 0, 0, lights) : [0, 0];
                lightPreview = { yellow, red, critical, segments: lights.segmentsPerSide };
                previewLabel += ' · ' + rpm + ' RPM';
                if (!testingLights) this.shiftLightsTestAt = null;
            }
        }
        const profileDescription = section === 'profile' && !this.shiftLightsNotice && !shiftPage;
        cv.text(this.shiftLightsNotice || previewLabel, previewX, top + 34, 28, menuStyle.secondary, menuStyle.font);
        if (profileDescription && (theme === 'mtrack' || theme === 'sport')) {
            cv.text(theme === 'mtrack'
                ? 'Only Converted speed can change. Use SPORT to customise.'
                : 'Customise its widgets, central display and Shift Lights.',
            previewX, top + 69, 26, menuStyle.secondary, menuStyle.font);
        }
        const previewTop = top + (profileDescription && (theme === 'mtrack' || theme === 'sport') ? 97 : 62);
        let mapPreview = null;
        if (menu && !shiftPage) {
            mapPreview = previewSport
                ? section === 'center' && option === 'waze' ? 'center'
                    : side === 'waze' ? 'left' : side === 'oemNavi' ? 'oemLeft'
                        : central === 'waze' ? 'center' : null
                : central === 'waze';
        }
        const drivingSample = !!menu && previewSport;
        const rightSide = drivingSample ? previewFixed ? 'powerTorque' : this.get('rightSide') : null;
        instrumentArt.draw(cv, this.hud, previewX, previewTop, right - previewX, panelBottom - previewTop - 8,
            drivingSample && this.get(previewFixed ? 'viewSpeedmtrack' : 'viewSpeedsport'), side, previewSport, mapPreview,
            section === 'left' && side === 'fuelConsumption' ? 'fuelConsumption' : undefined,
            { rightSide, drivingSample, lightPreview, livePanels: shiftPage });
        if ((rightSide || testingLights) && this.loop && !this.bcPreviewTimer) {
            this.bcPreviewTimer = setTimeout(() => {
                this.bcPreviewTimer = null;
                if (this.instrumentOpen && this.viewMenu && this.ctx.ui.isVisible('MAIN')) this.kick();
            }, testingLights ? 75 : 250);
        }
        cv.fillRect(split, top, 1, panelHeight, '#30343c');
    }

    canGoBack() {
        return !!(this.confirm || this.placeholderPage || this.instrumentOpen ||
            this.uploadCode != null || this.settingsLogOpen || this.diagnosticsPin != null);
    }

    backFromMenu() {
        this.menuList = null;
        if (this.confirm) this.confirm = null;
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
        else if (this.placeholderPage === 'Units' && this.powerScale) {
            const key = this.powerScale;
            this.powerScale = null;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:scale:' + key;
        }
        else if (this.placeholderPage === 'Units' && this.unitsSection) {
            const section = this.unitsSection;
            this.unitsSection = null;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:section:' + section;
        }
        else if (this.placeholderPage === 'Units') {
            this.placeholderPage = null;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:menu:units';
        }
        else if (this.placeholderPage === 'Modes') {
            if (this.modesSection === 'driving') this.openModesSection('cluster', 'driving');
            else if (this.modesSection === 'red') this.openModesSection('ambient', 'red');
            else if (this.modesSection) this.openModesSection(null, this.modesSection);
            else {
                this.placeholderPage = null;
                if (this.ctx.display) this.ctx.display.focusKey = 'tgt:menu:modes';
            }
        }
        else if (this.uploadCode !== null) this.closeUploadSetup();
        else if (this.settingsLogOpen || this.diagnosticsPin !== null) {
            this.closeDiagnostics();
        }
        else if (this.placeholderPage === 'Settings') {
            this.placeholderPage = null;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:menu:settings';
        }
        else if (this.placeholderPage) this.placeholderPage = null;
        else if (!this.instrumentOpen) return false;
        else if (this.viewMenu === 'mTrackShiftStart' || this.viewMenu === 'mTrackShiftEnd') {
            this.openViewMenu('shiftLights', this.viewMenu);
            return true;
        } else if (this.viewMenu === 'shiftLights' || this.viewMenu === 'badges') {
            this.openViewMenu(null, this.viewMenu);
            return true;
        }
        else if (this.viewMenu && this.viewMenu !== 'configure') {
            this.openViewMenu('configure', this.viewMenu);
            return true;
        } else if (this.viewMenu) {
            this.openViewMenu(null, 'configure');
            return true;
        }
        else {
            this.instrumentOpen = false;
            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:menu:instrument-cluster';
        }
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

        const row = (id, y, h, label, sub, checked, run) => {
            const key = 'tgt:units:' + id;
            menuStyle.row(cv, x, y, width, h, (this.ctx.display && this.ctx.display.focusKey === key) || (!focus && id === 'category:' + (group && group.id)), true);
            let tx = x + 21;
            const mid = y + h / 2;
            if (checked !== undefined) {
                menuStyle.radio(cv, x + 33, mid, checked);
                tx += 38;
            }
            cv.text(label, tx, mid + (sub ? -5 : 10), SETTINGS_LABEL, menuStyle.text, menuStyle.font);
            if (sub) cv.text(sub, tx, mid + 22, SETTINGS_SUMMARY, menuStyle.secondary, menuStyle.font);
            cv.target(x, y, width, h, () => {
                if (this.ctx.display) this.ctx.display.focusKey = key;
                run();
                this.kick();
            }, 'units:' + id, 0, true);
        };

        let description = 'Choose a unit category for the M-TRACK display.';
        let previewSide = null, previewSpeed = false;
        if (!this.unitsSection) {
            description = 'Choose a settings page.';
            row('section:general', top, SETTINGS_ROW, 'General Units', null, undefined, () => {
                this.unitsSection = 'general';
                if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:cat:driving';
            });
            row('section:power', top + SETTINGS_ROW, SETTINGS_ROW, 'Increase Power', null, undefined, () => {
                this.unitsSection = 'power';
                if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:scale:powerScaleHp';
            });
        } else if (this.unitsSection === 'power') {
            description = 'Set the gauge range for live engine data.';
            previewSide = 'engine';
            if (this.powerScale) {
                const key = this.powerScale, unit = POWER_SCALES[key][1];
                const steps = this.item(key).steps;
                this.menuRows(cv, key, steps.map(value => 'tgt:units:range:' + key + ':' + value),
                    x, top, width, panelHeight, (i, y, height) => {
                    const value = steps[i];
                    row('range:' + key + ':' + value, y, height, value + ' ' + unit, null, value === this.get(key), () => {
                        this.menuList = null;
                        this.set(key, value);
                        this.powerScale = null;
                        if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:scale:' + key;
                    });
                });
            } else {
                Object.keys(POWER_SCALES).forEach((key, i) => {
                    const [label, unit] = POWER_SCALES[key];
                    row('scale:' + key, top + i * SETTINGS_DETAIL_ROW, SETTINGS_DETAIL_ROW, label,
                        this.get(key) + ' ' + unit, undefined, () => {
                            this.powerScale = key;
                            if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:range:' + key + ':' + this.get(key);
                        });
                });
            }
        } else if (!group) {
            UNIT_GROUPS.forEach((item, i) => row('cat:' + item.id, top + i * SETTINGS_ROW, SETTINGS_ROW, item.title,
                item.keys.length + (item.keys.length === 1 ? ' setting' : ' settings'), undefined, () => {
                    this.unitsCategory = item.id; this.unitsSetting = null;
                    this.unitsReturnKey = null;
                    if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:item:' + item.id + ':' + item.keys[0];
                }));
        } else if (setting) {
            const resolved = this.unitValue(this.unitsSetting);
            this.menuRows(cv, 'units:' + this.unitsSetting,
                setting.options.map(([value]) => 'tgt:units:option:' + this.unitsSetting + ':' + value),
                x, top, width, panelHeight, (i, y, height) => {
                const [value, label] = setting.options[i];
                row('option:' + this.unitsSetting + ':' + value, y, height, label, null, resolved === value, () => {
                    this.menuList = null;
                    this.set(this.unitsSetting, value);
                    this.unitsReturnKey = this.unitsSetting;
                    this.unitsSetting = null;
                    if (this.ctx.display) this.ctx.display.focusKey = 'tgt:units:item:' + this.unitsCategory + ':' + this.unitsReturnKey;
                });
            });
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
                row('item:' + group.id + ':' + key, top + i * SETTINGS_DETAIL_ROW, SETTINGS_DETAIL_ROW, item.title, summary, undefined, () => {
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
            panelBottom - previewTop - 8, previewSpeed, previewSide, true, false, this.unitsSection === 'power' ? 'engine' : group && group.id);
        cv.fillRect(split, top, 1, panelHeight, '#30343c');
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
            const unavailable = o[0] === 'oemNavi';
            cv.text(unavailable ? 'Currently unavailable' : DESC[o[0]] || '',
                x + 62, y + rh / 2 + 18, 14, unavailable ? '#e44858' : C.dim, { literal: true });
            if (!unavailable) cv.target(x, y, w, rh, () => { this.set('leftSide', o[0]); }, 'left:' + o[0], 14);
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
        const q = this.confirm, close = () => { this.confirm = null; this.kick(); };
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
        const display = this.ctx.display;
        if (themed && display && !['tgt:confirm:yes', 'tgt:confirm:no'].includes(display.focusKey)) display.focusKey = 'tgt:confirm:no';
        const focus = display && display.focusKey;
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
