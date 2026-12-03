'use strict';
/**
 * display.js - where an app's drawn screen goes.
 *
 * Apps draw each frame on ctx.canvas(W, H) (a record.js Recorder) and hand it to
 * ui.image(name, canvas). Then:
 *
 *   GPU path (mgu-renderd running): the recording goes to the renderer, which draws it on
 *   its own surface right over the app's area of the HMI screen, at display rate. ctx.loop
 *   is then paced by the renderer (one frame per screen refresh, up to 60 fps). The
 *   HMI's own image component only gets a plain background once.
 *
 *   Software path (no renderer): the recording is played into a canvas.js Canvas and handed
 *   to the HMI as a PNG, as before (a few frames per second).
 *
 * Layout (setting "layout"):
 *   full      (default) the renderer's surface covers the whole screen right of the HMI's back
 *             arrow. Up top, in the HMI's title strip, a compact header with the app's name and
 *             its page tabs (G.frame); right of it the strip is see-through, so the HMI's own
 *             status (radio station, phone signal, clock, mic, profile) shows. At the bottom a slim 48 px button bar drawn by the kit in
 *             place of the HMI's 120 px one: each label sits over the HMI button under it, so
 *             taps and controller presses land on the right one, and the HMI's focus events
 *             (Focusable=3 bar buttons) light up the button the iDrive controller is on. The
 *             page content is scaled up into everything in between.
 *   standard  the HMI's own title and bar; the renderer covers only the app's image area.
 *
 * Tabs: on a renderer that routes touch (mgu-render), the app's header and page are claimed and
 * a tap on a tab calls the app's ctx.onTab(i); the back column and the HMI's status icons still
 * go to the HMI.
 *
 * mgu-render/1 (the Store's renderer), full-screen layout: the kit runs the screen itself. The
 * header, page and slim bar are claimed (a tap on a bar button presses it here, so the HMI never
 * takes the screen away), and the iDrive controller is held while the screen shows: turning moves
 * along the page tabs and then the bar buttons, press opens the tab or presses the button.
 * Sheets (sheet.js: the settings, cards) are drawn over the page and take the controller and
 * touch while open (a finger drags their lists); push left goes back. Doom ("chrome": false)
 * keeps the upstream dialect. Should the renderer's foreground gate not have the app in front
 * while its screen shows, the app draws in the HMI's own image meanwhile (blocked).
 */
const { Recorder, play, setImage } = require('./record');
const fonts = require('./fonts');
const { Canvas } = require('./canvas');
const { RenderClient } = require('./renderd');
const G = require('./gauges');
const { drawCredit } = require('./credits');

// FrontCCU deflection: short / long push per direction (DREHGEBER enums as numbers)
const TILT = { 1: 'N', 2: 'N', 4: 'E', 5: 'E', 7: 'S', 8: 'S', 10: 'W', 11: 'W' };
const PAGE = { w: 1600, h: 520 };
// bar buttons that only turn pages (Next page, Previous page)
const PAGER = ['BTN_PAGE', 'BTN_PREV'];
// px between the header (and the screen's bottom) and a page with no bar under it
const PAGE_GAP = 6;
const BACK_PRESS_GRACE_MS = 60;
const BACK_FRAME_HOLD_MS = 550;

/* HMI geometry on the 1920 x 720 centre display (measured on the unit's HMI) */
const HMI7 = {
    screen: { w: 1920, h: 720 },
    img: { x: 124, y: 82, w: 1600, h: 520 },   // canvas screen's image component
    // bar buttons: from x 132, each as wide as its label + 180 px. The label's width in the HMI
    // font = our 'label' font at 40 px x 1.465 (measured: "Next page" 412, "Previous page" 507,
    // "Settings" 370 px wide)
    btn: { x: 132, pad: 180, size: 40, k: 1.465 },
    left: 84,                                   // the HMI's back arrow column (x 0..84): kept see-through
    barTop: 596,                                // top of the HMI's own button bar (its 2 px edge line; body from 600)
    colEnd: 530,                                // the back arrow column shows the HMI down to here (home, back arrow)
    headBg: '#000000',                          // the HMI's title / status strip
    status: { x: 1340, h: 76 },                 // status icons top right (notifications .. clock)
};
/* iDrive 8 (Hmi8, 2880 x 960; mgu-render tells apps that size there): the app goes in the area under the HMI's
 * status bar the renderer reports (X_READY; its default 0,76 2880x764 here), no back arrow column, no HMI status
 * icons in it to keep clear. Not measured on a car yet. */
const HMI8 = Object.assign({}, HMI7, {
    screen: { w: 2880, h: 960 },
    area: { x: 0, y: 76, w: 2880, h: 764 },
    img: { x: 0, y: 76, w: 2880, h: 764 },
    left: 0,
    colEnd: 0,
    status: { x: 2880, h: 0 },
});
/* the geometry for the screen the renderer reports; the current one in HMI (set by Display._place) */
const geometryFor = (scr) => (scr && scr.w === HMI8.screen.w && scr.h === HMI8.screen.h ? HMI8 : HMI7);
let HMI = HMI7;
/* full-screen layout, in the surface's pixels (it covers the whole screen) */
const FULL = {
    headH: 80,                                  // header in the HMI's title strip
    barH: 58,                                   // slim button bar (raised ~2%: taller footer, bigger buttons)
    // part of the app's 1600 x 520 drawing shown: the tab bar (y < 38) moves to the header and
    // the side margins are trimmed a little, so the content can be scaled up further
    src: { x: 12, y: 38, w: 1576, h: 482 },
};
const LAYOUTS = ['full', 'standard'];
const CTL_RETRIES = 3, CTL_RETRY_MS = 30000;   // connecting again for the controller (_ctlRetry)

// the HMI's page animation when a screen opens (the picture shows after it)
const SHOW_DELAY_MS = 350;

class Display {
    constructor(ui, log, spec, settings, themeFn) {
        this.ui = ui; this.log = log; this.spec = spec; this.settings = settings; this.theme = themeFn;
        this.gpu = null;
        this.state = null;                 // canvas screen shown by the renderer (first canvas screen)
        this.recorders = new Map();
        this.lastWords = null; this.lastSent = 0;
        this.pressed = null; this.pressedT = 0;   // last pressed bar button (flash)
        this.focused = null;                         // bar button the iDrive controller is on
        this.labels = {};                            // bar labels the app changed (ui.text)
        this.barOff = 0;                             // how far the HMI has scrolled its bar left
        this.tickHandlers = [];
        this.layoutHandlers = [];                    // ctx.onLayout: where the frame goes changed
        this.bgShown = null;
        this.place = null;
        this.frames = 0; this.jsMs = 0; this.statT = Date.now();
        this.sheet = null;                           // sheet.js page drawn over the app's (openSheet)
        this.ccuLast = null;                         // last controller state (knob counter, press, push)
        this.ownHidden = new Set();                  // more bar buttons left out where the kit runs the screen (hideButton)
        this.hideBar = false;                      // the app sets this: no slim bar strip at all (empty space)
        G.onConfirm(() => { this.lastWords = null; this.tickHandlers.forEach((fn) => fn()); });   // a reset asks / runs out
        const canvasScreens = (spec.screens || []).filter((s) => s.kind === 'canvas');
        this.screen = canvasScreens[0] || null;
        if (!this.screen) return;
        this.atomicFirstFrame = this.screen.atomicFirstFrame === true;
        this.ui.onVisible((name, v) => {
            if (name === 'SETTINGS') { this._syncVisible(); if (!v) this._lost(); return; }
            if (name !== this.screen.name) return;
            const retained = v && this.place && this._keepFrameOnBack();
            if (this.screen.nativeFallbackButtons && !retained) {
                this.fallbackFrameReady = false;
                this._hmiBar();
            }
            if (retained) {
                // A matched BACK reopens the same RHMI state and uses the existing surface.
                this.lastWords = null;
            } else if (v) {
                this.barOff = 0;                       // the HMI builds the screen afresh
                if (this.gpu && this.gpu.ready) {
                    // Re-entry can follow a screen-size/placement change while this renderer stayed alive.
                    // Refresh the viewport and force the app's first frame through the HMI's image cache.
                    const oldLayoutKey = this.layoutKey;
                    this._place();
                    this.lastWords = null; this.bgShown = null;
                    this.ui._invalidate && this.ui._invalidate();
                    if (this.layoutKey === oldLayoutKey) this._layoutChanged();
                    this.log.info('display: screen reopened; placement and first frame refreshed');
                }
            }
            if (!v) {
                if (this.sheet && this.onHiddenSheet) this.onHiddenSheet();
                this.closeSheet();
            }
            this._syncVisible();
        });
        if (this.ui.onFocus) this.ui.onFocus((name) => {
            if (name === this.screen.name) {
                this._syncVisible();
                this._lost(this.atomicFirstFrame && this.ownable() && !this.blocked);
            }
        });
        settings.onChange((k) => {
            if (k === 'layout' || k === 'renderer') this.closeSheet();
            if (k === 'layout') { this._place(); this.lastWords = null; }
            if (k === 'theme') this.bgShown = null;
            if (k === 'renderer') this._mode();
        });
        this._mode();
        // slim bar: light the button the controller is on (HMI focus events) and flash on press
        (this.screen.buttons || []).forEach((b) => {
            const c = ui.rhmi && ui.rhmi.getByName(b[0]);
            if (!c || !c.on) return;
            // the bar is redrawn here at once: apps that draw only when their data changes
            // (Fault Scanner) would otherwise leave the highlight behind
            // the controller is on this screen's buttons, so no popup covers it: if the HMI never said
            // "focus back" after a popup (seen after an update + HMI restart: only the bar showed until
            // Settings and back), take this as the screen having focus again
            const inFront = () => { if (this.ui._setFocus) this.ui._setFocus(this.screen.name, true); };
            c.on('action', () => {
                inFront();
                this._syncVisible();            // a tap on the bar went to the HMI: the renderer hid us
                this.pressed = b[0]; this.pressedT = Date.now(); this._repaint();
                setTimeout(() => this._repaint(), 320);              // end of the press flash
            });
            c.on('focus', (ev) => {
                if (!ev || typeof ev.value !== 'boolean') return;          // (row-only events)
                if (ev.value) { inFront(); this.focused = b[0]; this.focusTab = null; this.focusKey = 'bar:' + b[0]; this._scroll(); } else if (this.focused === b[0]) this.focused = null;
                this._repaint();
            });
        });
    }

    /** Start / stop the GPU path for the 'renderer' setting; wait for the socket if it isn't there yet. */
    _mode() {
        const want = (process.env.MGU_RENDERER || this.settings.get('renderer') || 'auto') !== 'software';
        if (this.poll) { clearInterval(this.poll); this.poll = null; }
        if (!want) {
            if (this.gpu) { this.gpu.show(false); this.gpu.close(); this.gpu = null; this.place = null; this._lost(); }
            this.log.info('display: software rendering (setting)');
            return;
        }
        if (this.gpu) return;
        const file = process.env.MGU_RENDERD_FILE;       // testing: write the stream for mgu-renderd --replay
        if (file || RenderClient.available()) { this._startGpu(file); return; }
        this.log.info('display: no mgu-renderd socket - software rendering until it appears');
        this.poll = setInterval(() => {
            if (RenderClient.available()) { clearInterval(this.poll); this.poll = null; this._startGpu(); }
        }, 5000);
    }

    _startGpu(file) {
        // mgu-render/1 for every app that draws no pixel images (Doom: "chrome": false)
        const native = this.screen.chrome !== false && process.env.MGU_RENDERD_PROTO !== 'upstream';
        const gpu = this.gpu = new RenderClient(this.spec.id, this.log, Object.assign({ native }, file ? { file } : {}));
        gpu.on('ready', () => { if (this.gpu !== gpu) return; this._place(); this._syncVisible(); this._grab(); });
        gpu.on('tick', () => { if (this.gpu === gpu) { this.tickT = Date.now(); this.tickHandlers.forEach((fn) => fn()); } });
        gpu.on('close', () => {
            if (this.gpu !== gpu) return;
            clearTimeout(this.frontTimer);
            clearTimeout(this.backFrameTimer); this.backFrameTimer = null;
            this.blocked = false;
            if (this.atomicFirstFrame) gpu.show(false);
            this._lost();
        });
        gpu.on('stats', (s) => { this.gpuStats = s; });
        // mgu-render/1: the renderer shows the app only while its foreground gate has it in front. A screen
        // that stays shown here while the gate says otherwise (seen: a leftover install claiming the same
        // RHMI uuid, which the gate then ignores) is drawn in the HMI's own image until the gate agrees.
        gpu.on('state', (st) => {
            if (this.gpu !== gpu) return;
            clearTimeout(this.frontTimer);
            if (st.front) {
                this._ctlRetry(gpu);
                if (this.blocked) { this.blocked = false; this.log.info('display: renderer has the app in front again'); this.lastWords = null; this._syncVisible(); this._grab(); this._hmiBar(); }
                return;
            }
            this.frontTimer = setTimeout(() => {
                if (this.gpu !== gpu || gpu.onScreen || this.blocked || !this._shown()) return;
                this.blocked = true;
                this.log.warn('display: the renderer does not have this app in front while its screen shows - drawing in the HMI (journalctl -u mgu-render says why)');
                this.closeSheet();
                this._grab();
                this._lost();                       // (shows the HMI's bar again)
            }, 1500);
        });
        gpu.on('ccu', (v) => { if (this.gpu !== gpu) return; if (this.onCcu && !this.own()) this.onCcu(v); else this._ccu(v); });
        gpu.on('touch', (phase, x, y) => { if (this.gpu === gpu) this._touch(phase, x, y); });
        // the HMI was touched outside the tabs: shown again unless that left the screen
        gpu.on('closed', () => setTimeout(() => { if (this.gpu === gpu) this._syncVisible(); }, 700));
        G.onLayerDrop((id) => { if (this.gpu) this.gpu.dropLayer(id); });
        gpu.connect();
        if (this.grabbing) gpu.grab(true);
    }

    /**
     * In front without the controller: the renderer offers it only if no other renderer held it when this app
     * connected (the Store's open while this app restarts after its update: seen on the car, the controller then
     * never reached the app). Connected again, at most CTL_RETRIES times, CTL_RETRY_MS apart, so it asks again;
     * a head unit whose HMI has no controller gate stays without after those. Never on iDrive 8: the Store's
     * renderer there has no controller to offer (the gate is iDrive 7's HMI only), so every connection would go
     * again, the picture gone for a moment and every resource uploaded again each time.
     */
    _ctlRetry(gpu) {
        const now = Date.now();
        if (geometryFor(gpu.screen) !== HMI7) return;
        if (!gpu.native || !gpu.info || gpu.info.controller || !this.ownable() || (this.ctlTries || 0) >= CTL_RETRIES || now - (this.ctlTryT || 0) < CTL_RETRY_MS) return;
        this.ctlTries = (this.ctlTries || 0) + 1; this.ctlTryT = now;
        if (gpu.reconnect()) this.log.info('display: in front without the controller, connecting to the renderer again (' + this.ctlTries + '/' + CTL_RETRIES + ')');
    }

    /** the iDrive controller to this app alone while on (GPU renderer + mgu-inputgate.so needed) */
    grab(on) {
        this.grabbing = !!on;
        this._grab();
    }
    /** held: the app asked (grab), or the kit runs the screen (own) and the HMI has the controller gate */
    _grab() {
        if (!this.gpu) return;
        const gate = !this.gpu.native || !this.gpu.info || this.gpu.info.controller;
        this.gpu.grab(this.grabbing || (this.own() && gate && !process.env.MGU_NO_GRAB));
    }

    /** The kit runs the screen: mgu-render/1 with touch, full-screen layout. */
    own() { return !!(this.gpu && this.gpu.ready && !this.blocked && this.gpu.native && this.gpu.touch && this.place && this.place.full); }
    /** own() but for the placement, which depends on it (the bar's height): the renderer and layout allow it. */
    ownable() {
        const g = this.gpu;
        const h = geometryFor(g && g.screen);
        return !!(g && g.ready && g.native && g.touch && this.layout() === 'full' && g.screen.w === h.screen.w && g.screen.h === h.screen.h);
    }
    /** Settings is the header's last tab where the kit runs the screen (the app has a Settings button). */
    hasSettings() { return !!(this.screen && (this.screen.buttons || []).some((b) => b[0] === 'BTN_SETTINGS')); }
    /** The header's tabs: the app's own (Settings is a gear centred in the bottom bar instead). */
    _tabList() {
        const base = this.tabInfo || { tabs: [], sel: -1, badges: [] };
        const tabs = (base.tabs || []).slice();
        const sel = this.sheet ? -1 : base.sel;
        return { tabs, sel, badges: base.badges || [], settings: -1 };
    }
    /** Open header tab i: the app's page, or the settings (Settings tab). */
    _openTab(i) {
        const tl = this._tabList();
        if (i === tl.settings) { if (!(this.sheet && this.sheet.settings)) this._click('BTN_SETTINGS'); return; }
        const closed = !!this.sheet;
        this.closeSheet();
        if (this.onTab) try { Promise.resolve(this.onTab(i, closed)).catch((e) => this.log.error('tab', e)); } catch (e) { this.log.error('tab', e); }
    }
    /**
     * What the controller's knob goes through, in order: the header's tabs, the page's targets, the bar. A
     * scrolling page is one more place, before its targets; with cv.scroll = { y, bar } (a list on the page that
     * scrolls, from y down) after the targets that end over y (the page's buttons over the list).
     */
    _ring() {
        const tl = this._tabList();
        const tabs = tl.tabs.length > 1 || tl.settings >= 0 ? tl.tabs.map((x, i) => ({ k: 'tab:' + i, tab: i })) : [];
        const scroll = this.pageScroll && !this.pageScroll.managed && this.onScroll ? [{ k: 'scroll', scroll: true }] : [];
        const tgts = (this.pageTargets || []).filter(target => !this.controllerTarget || this.controllerTarget(target.key))
            .map((q) => ({ k: 'tgt:' + q.key, tgt: q }));
        const top = this.pageScroll && this.pageScroll.y != null ? this.pageScroll.y : -Infinity;
        const over = tgts.filter((p) => p.tgt.y + p.tgt.h <= top);
        return tabs.concat(over, scroll, tgts.filter((p) => over.indexOf(p) < 0), this.buttons().map((b) => ({ k: 'bar:' + b.id, bar: b.id })));
    }
    /** HMI back (the controller pushed left): if the app handles in-page back (onBack() returns true), stay in the app; else close. */
    _back() {
        if (this.onBack) {
            try { if (this.onBack()) return; } catch (e) { this.log.error('onBack', e); }
        }
        this.log.info('display: back (controller pushed left)');
        Promise.resolve(this.ui.close(this.screen.name)).catch((e) => this.log.warn('back: ' + e));
    }
    /** A sheet can be shown now (else the app falls back to the HMI's own screens). */
    canSheet() { return this.own() && this.active(); }

    /** Draw sheet over the page until it closes (sheet.js). false: not possible now. */
    openSheet(sheet) {
        if (!this.canSheet()) return false;
        if (!this.sheet) this.saved = this.app;          // the app's last frame, back when the sheet closes
        this.sheetHead = false;
        this.sheet = sheet; this.sheetDown = -1;
        if (sheet.animate === false) {
            if (this.sheetTimer) { clearInterval(this.sheetTimer); this.sheetTimer = null; }
        } else if (!this.sheetTimer) this.sheetTimer = setInterval(() => this._paintSheet(), 33); // scrolling glides
        this._paintSheet();
        return true;
    }
    closeSheet() {
        if (!this.sheet) return;
        const sh = this.sheet;
        this.sheet = null; this.sheetTargets = null; this.sheetHead = false;
        if (this.sheetTimer) { clearInterval(this.sheetTimer); this.sheetTimer = null; }
        if (this.saved) { this.app = this.saved; this.saved = null; }
        this.lastWords = null;
        this._repaint();
        this.tickHandlers.forEach((fn) => fn());         // the app draws its next frame
        if (sh.onClose) try { sh.onClose(); } catch (e) { this.log.error(e); }
    }
    /** Run fn (the sheet's press, back or a target's act; from the socket's data handler) and act on what it returns. */
    _sheetResult(fn) {
        let res;
        try { res = fn(); } catch (e) { res = Promise.reject(e); }
        Promise.resolve(res).then((v) => { if (v === 'close') this.closeSheet(); else this._paintSheet(); })
            .catch((e) => { this.log.error('sheet', e); this._paintSheet(); });
    }
    _paintSheet() {
        if (!this.sheet) return;
        if (!this.active() || !this.place.full) return;
        const L = this.last, sc = this.place.scale;
        if (!L) return;
        const r = this.sheetRec && this.sheetRec.textScale === sc ? this.sheetRec : (this.sheetRec = new Recorder(PAGE.w, PAGE.h, { textScale: sc }));
        r.reset();
        r.extra = this.place.extra || 0;
        let targets = [];
        try { targets = this.sheet.draw(r, this.theme()) || []; } catch (e) { this.log.error('sheet draw', e); }
        this.sheetTargets = targets;
        // the header keeps the app's tabs (Settings lit for the settings): a tab leaves the sheet for that page
        this.app = {
            name: L.name, softImage: L.softImage, w: r.w, h: r.h, textScale: sc, words: new Uint32Array(r.words()),
            atlases: new Set(r.atlases), ramps: new Set(r.ramps), layersUsed: new Set(r.layersUsed || []), images: new Set(r.images || []),
            tabs: this.tabInfo || { tabs: [], sel: -1, badges: [] }, reaches: r.extraUsed,
        };
        this._send(L.name, this._compose(), L.softImage, false);
        this._claimTabs(this.chromeRec.tabRects, null);
    }

    /** Press bar button id, as the HMI does for a tap or the controller's press. */
    _click(id) {
        const c = this.ui.rhmi && this.ui.rhmi.getByName(id);
        if (!c || !c.emit) return;
        if (this.sheet && !this.sheet.keepOnBar) this.closeSheet();
        c.emit('action', {});
    }

    /** The controller (held by the kit): knob, press and push, from the renderer. */
    _ccu(v) {
        const k = Number(v.frontRotaryEncoderOperation), pb = Number(v.frontRotaryEncoderPushButton), df = Number(v.frontRotaryEncoderDeflection);
        const L = this.ccuLast;
        if (pb === 15 && df === 15) return;              // no controller behind it
        const validPosition = Number.isInteger(k) && k >= 0 && k < 0xffff;
        this.ccuLast = { k: validPosition ? k : L && L.k, pb, df };
        let d = validPosition && L && Number.isInteger(L.k) ? ((k - L.k + 32768) & 0xffff) - 32768 : 0;
        if (Math.abs(d) > 64) d = 0;                     // a counter reset
        const down = (x) => x === 1 || x === 2;
        const press = down(pb) && !(L && down(L.pb));
        const tilt = TILT[df] && !(L && TILT[L.df] === TILT[df]) ? TILT[df] : null;
        const tl = this._tabList(), here = Math.max(0, tl.sel >= 0 ? tl.sel : tl.settings);
        if (this.sheet) {
            // pushed up: the header's tabs (the knob along them, press opens one); pushed down: back to the sheet
            if (tilt === 'N' && !this.sheetHead && tl.tabs.length && (!this.sheet.top || this.sheet.top())) { this.sheetHead = true; this._focus({ k: 'tab:' + here, tab: here }); this._paintSheet(); return; }
            if (!this.sheetHead && (tilt === 'N' || tilt === 'S')) { this.sheet.move(tilt === 'N' ? -1 : 1); this._paintSheet(); return; }
            if (this.sheetHead) {
                if (tilt === 'S') { this.sheetHead = false; this._focus(null); this._paintSheet(); return; }
                if (tilt === 'E' || tilt === 'W') d = tilt === 'E' ? 1 : -1;
                if (d) { const i = Math.max(0, Math.min(tl.tabs.length - 1, (this.focusTab != null ? this.focusTab : here) + d)); this._focus({ k: 'tab:' + i, tab: i }); this._paintSheet(); }
                if (press && this.focusTab != null) { this.sheetHead = false; this._openTab(this.focusTab); }
                return;
            }
            if (d) { this.sheet.move(d); this._paintSheet(); }
            if (press) this._sheetResult(() => this.sheet.press());
            if (tilt === 'W') this._sheetResult(() => this.sheet.back());
            return;
        }
        const listStep = tilt === 'N' ? -1 : tilt === 'S' ? 1 : tilt ? 0 : d;
        const listMoved = listStep && this.pageScroll && this.pageScroll.managed && this.onListMove && this.onListMove(listStep);
        if (listMoved) {
            if (!press) return;
            d = 0;
        }
        // pushed up / down / left / right: the nearest place that way; left with nothing there goes back (leaves the app)
        if (tilt && !listMoved) {
            const to = this._toward(tilt, here);
            if (to) { this._focus(to); this._repaint(); } else if (tilt === 'W') this._back();
            return;
        }
        // one row of places for the knob: the header's tabs, the page's buttons and rows, the bar
        let ring = this._ring();
        let i = ring.findIndex((p) => p.k === this.focusKey);
        if ((press || d) && i < 0 && this.refreshControllerTargets) {
            // A fast turn and press can arrive before an on-demand frame publishes the new rows.
            try {
                Promise.resolve(this.refreshControllerTargets()).catch(e => this.log.error('controller targets', e));
            } catch (e) { this.log.error('controller targets', e); }
            ring = this._ring();
            i = ring.findIndex((p) => p.k === this.focusKey);
            if (i < 0 && press && !d) {
                i = ring.findIndex(p => p.tgt);
                if (i >= 0) this._focus(ring[i]);
            }
        }
        if (d && i >= 0 && ring[i].scroll && this._scrollBy(d * 70)) return;
        if (d && ring.length) {
            // the first turn lands on the page shown (or the first place there is)
            const sel = this._tabList().sel;
            i = i < 0 ? Math.max(0, ring.findIndex((p) => p.tab === sel)) : Math.max(0, Math.min(ring.length - 1, i + d));
            this._focus(ring[i]);
            this._repaint();
        }
        if (press && i >= 0) {
            const p = ring[i];
            if (p.tab != null) this._openTab(p.tab);
            else if (p.tgt) {
                try { Promise.resolve(p.tgt.run()).catch((e) => this.log.error('target', e)); } catch (e) { this.log.error('target', e); }
                this.pressed = p.k; this.pressedT = Date.now(); this._repaint();
                setTimeout(() => this._repaint(), 320);
            }
            else if (p.bar) this._click(p.bar);
        }
    }
    /** A scrolling page (ctx.onScroll) moved by dy logical px; false when it was at its end already. */
    _scrollBy(dy) {
        let moved = false;
        try { moved = !!this.onScroll(dy); } catch (e) { this.log.error('scroll', e); }
        if (moved) this.tickHandlers.forEach((fn) => fn());
        return moved;
    }
    /** Where place p of the ring is on screen (the surface's px): { x, y, w, h }. */
    _rectOf(p) {
        const pl = this.place, k = pl.scale;
        if (p.tab != null) return ((this.chromeRec && this.chromeRec.tabRects) || []).find((q) => q.i === p.tab) || null;
        if (p.tgt) return { x: p.tgt.x * k + pl.ox, y: p.tgt.y * k + pl.oy, w: p.tgt.w * k, h: p.tgt.h * k };
        if (p.bar) { const b = this.buttons().find((q) => q.id === p.bar); return b ? { x: b.x - this.barOff - pl.x, y: pl.h - this.barH(), w: b.w, h: this.barH() } : null; }
        if (p.scroll) { const hx = HMI.left - pl.x; return { x: hx, y: this.headH(), w: pl.w - hx, h: pl.h - this.barH() - this.headH() }; }
        return null;
    }
    /**
     * The place nearest the controller's one in direction dir (N, S, E, W), by the places' centres: the
     * distance that way, the sideways one counting double. Nothing focused yet: the page's tab (left: none).
     */
    _toward(dir, here) {
        const ring = this._ring().filter((p) => !p.scroll || this.focusKey === 'scroll');
        const cur = ring.find((p) => p.k === this.focusKey), cr = cur && this._rectOf(cur);
        if (!cr) return dir === 'W' ? null : ring.find((p) => p.tab === here) || ring[0] || null;
        const cx = cr.x + cr.w / 2, cy = cr.y + cr.h / 2;
        const horiz = dir === 'E' || dir === 'W';
        // A place whose own row (sideways) or column (up/down) overlaps the current one's is the real
        // neighbour that way - without this a header tab above the page stole sideways tilts off cards.
        let best = null, ahead0 = Infinity;
        ring.forEach((p) => {
            if (p === cur || p.scroll) return;
            const r = this._rectOf(p);
            if (!r) return;
            const dx = r.x + r.w / 2 - cx, dy = r.y + r.h / 2 - cy;
            const fwd = dir === 'E' ? dx : dir === 'W' ? -dx : dir === 'S' ? dy : -dy;
            if (fwd <= 4) return;
            const overlap = horiz ? r.y < cr.y + cr.h && r.y + r.h > cr.y : r.x < cr.x + cr.w && r.x + r.w > cr.x;
            if (overlap && fwd < ahead0) { ahead0 = fwd; best = p; }
        });
        if (best) return best;
        let score = Infinity;
        ring.forEach((p) => {
            if (p === cur || p.scroll) return;
            const r = this._rectOf(p);
            if (!r) return;
            const dx = r.x + r.w / 2 - cx, dy = r.y + r.h / 2 - cy;
            const ahead = dir === 'E' ? dx : dir === 'W' ? -dx : dir === 'S' ? dy : -dy, side = dir === 'E' || dir === 'W' ? Math.abs(dy) : Math.abs(dx);
            // a sideways push must not land on something that is more above/below than beside
            // (a header tab over the card, the bar below): those belong to the up/down tilts
            if (ahead <= 4 || (horiz && side > ahead)) return;
            const sc = ahead + 2 * side;
            if (sc < score) { score = sc; best = p; }
        });
        return best;
    }
    /** The controller is on place p of the ring (null: nowhere). */
    _focus(p) {
        const previous = this.focusKey;
        this.focusKey = p ? p.k : null;
        this.focusTab = p && p.tab != null ? p.tab : null;
        this.focused = p && p.bar ? p.bar : null;
        if (this.focused) this._scroll();
        if (!this.sheet && this.onPageFocus && previous !== this.focusKey) this.onPageFocus();
    }

    /**
     * Touch (logical px): a tap (down and up on the same thing) on a tab opens its page; with the kit
     * running the screen also on a bar button (pressed), a sheet's targets, or the page (ctx.onTap).
     */
    _touch(phase, x, y) {
        const inside = (r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
        // the app takes a whole gesture (ctx.onTouch: a dial or a slider under the finger): every move goes to it, and no
        // tap, scroll or target follows from it
        if (this.own() && this.onTouch && !this.sheet && (phase === 1 || this.touchTaken)) {
            if (phase === 1) {
                let took = false;
                try { took = !!this.onTouch(1, x, y); } catch (e) { this.log.error('touch', e); }
                this.touchTaken = took;
                if (took) { this.ownDown = null; this.downAt = null; return; }
            } else {
                try { this.onTouch(phase, x, y); } catch (e) { this.log.error('touch', e); }
                if (phase === 3) this.touchTaken = false;
                return;
            }
        }
        if (this.own()) {
            const pl = this.place, sx = x * pl.scale + pl.ox, sy = y * pl.scale + pl.oy;
            const bar = sy >= pl.h - this.barH() ? this.buttons().find((b) => sx >= b.x - this.barOff - pl.x && sx < b.x - this.barOff - pl.x + b.w) : null;
            const pageBack = this.hideBackBtn && !this.sheet && (this.pageTargets || []).some((target) => target.key === 'instrument-back' && inside(target));
            const railWidth = this.sidebarWidth();
            const railDown = phase === 1 && this.hideBackBtn && !this.customBackBtn && !bar && !pageBack &&
                railWidth > 0 && sx < railWidth && sy >= this.headH() - 1;
            if (railDown || (phase !== 1 && this.ownDown === 'side-rail')) {
                this.ownDown = phase === 3 ? null : 'side-rail';
                this.downAt = null;
                this.dragging = false;
                return;
            }
            const backBtn = !bar && !pageBack && this.customBackBtn && sx >= 0 && sx < 140 && sy >= this.headH() && sy < HMI.colEnd - pl.y;
            if (backBtn) {
                if (phase === 1) this.ownDown = 'backBtn';
                else if (phase === 3 && this.ownDown === 'backBtn') { this.ownDown = null; if (this.customBackBtn) this._back(); }
                return;
            }
            // the header's tabs (Settings among them) work over a sheet too
            const tab = !bar && (this.tabs || []).find(inside);
            const tgt = !bar && !tab && !this.sheet ? (this.pageTargets || []).find(inside) : null;
            const key = bar ? 'bar:' + bar.id : tab ? 'tab:' + tab.i : tgt ? 'tgt:' + tgt.key : this.sheet ? 'sheet:' + (this.sheetTargets || []).findIndex(inside) : null;
            if (phase === 3 && this.dragging && !this.sheet) { this.dragging = false; this.ownDown = null; return; }
            if (phase === 3 && !this.dragging && key && key === this.ownDown && (tab || tgt)) {
                this.ownDown = null;
                if (tab) this._openTab(tab.i);
                else {
                    this.pressed = key; this.pressedT = Date.now(); this._repaint();
                    setTimeout(() => this._repaint(), 320);
                    try { Promise.resolve(tgt.run()).catch((e) => this.log.error('target', e)); } catch (e) { this.log.error('target', e); }
                }
                return;
            }
            // a finger moved on a sheet: its list follows (no tap then)
            if (phase === 1) {
                this.ownDown = key; this.downAt = { x, y }; this.lastY = y; this.dragging = false;
                if (tgt && this.touchFocusTarget && this.touchFocusTarget(tgt.key)) this._focus({ k: key });
            } else if (phase === 2) {
                if (!this.sheet && this.pageScroll && this.onScroll && !bar && !tab && this.downAt) {
                    if (!this.dragging && Math.abs(y - this.downAt.y) > 14) this.dragging = true;
                    if (this.dragging) this._scrollBy(this.lastY - y);
                }
                if (this.sheet && this.sheet.scroll && !bar && this.downAt) {
                    if (!this.dragging && Math.abs(y - this.downAt.y) > 14) this.dragging = true;
                    if (this.dragging) { this.sheet.scroll(this.lastY - y); this._paintSheet(); }
                }
                this.lastY = y;
            } else if (phase === 3) {
                const was = this.ownDown;
                this.ownDown = null;
                if (this.dragging) { this.dragging = false; if (this.sheet && this.sheet.release) this.sheet.release(); return; }
                // a tap whose down was never claimed (claim swap or a transient gate) still counts:
                // fire whatever the finger lifted on instead of dropping the gesture. A recorded
                // down elsewhere keeps the usual slide-off cancel.
                if (!was && tab) { this._openTab(tab.i); return; }
                if (!was && tgt) {
                    this.pressed = key; this.pressedT = Date.now(); this._repaint();
                    setTimeout(() => this._repaint(), 320);
                    try { Promise.resolve(tgt.run()).catch((e) => this.log.error('target', e)); } catch (e) { this.log.error('target', e); }
                    return;
                }
                if (bar && (was === key || !was)) { this._click(bar.id); return; }
                if (this.sheet) {
                    const i = (this.sheetTargets || []).findIndex(inside);
                    if (i >= 0 && (was === key || !was)) this._sheetResult(() => this.sheetTargets[i].act());
                    return;
                }
                if (was && was.indexOf('bar:') === 0) return;
            }
            if (bar || this.sheet || tab || tgt) return;
        }
        const at = (this.tabs || []).find(inside);
        if (!at && this.onTap && this.own() && phase === 3 && this.downAt && Math.abs(x - this.downAt.x) < 30 && Math.abs(y - this.downAt.y) < 30) {
            Promise.resolve().then(() => this.onTap(x, y)).catch((e) => this.log.error('tap', e));
        }
        if (phase === 1) this.tabDown = at ? at.i : -1;
        else if (phase === 3) {
            const i = this.tabDown;
            this.tabDown = -1;
            // i < 0: the down was never seen — the lift still counts as a tap on the tab under it
            if (at && (at.i === i || i < 0) && this.onTab) Promise.resolve().then(() => this.onTab(at.i)).catch((e) => this.log.error('tab', e));
        }
    }

    /** The tabs of the frame just sent (rects in logical px, or in the surface's for the header). */
    _claimTabs(rects, r) {
        const pl = this.place;
        const logical = (q) => (r ? q : { i: q.i, x: (q.x - pl.ox) / pl.scale, y: (q.y - pl.oy) / pl.scale, w: q.w / pl.scale, h: q.h / pl.scale });
        this.tabs = (rects || []).map(logical);
        const W = pl.w, hx = HMI.left - pl.x, by = pl.h - this.barH();
        // the header as far as the HMI's status corner shows through it (iDrive 7); iDrive 8 has none in the
        // app's area: the whole row is the app's, as a tap there must not count as the HMI's (mgu-render closes)
        const he = HMI.status.h ? this.headEnd : W;
        if (this.own()) {
            const hideRail = this.hideBackBtn && hx > 0;
            // Pad the outside edge and overlap the header seam by one screen pixel.
            // The renderer converts claims to float32 logical coordinates before mapping them back.
            const left = hideRail ? -1 : hx, bodyTop = this.headH() - (hideRail ? 1 : 0);
            const rects = [{ x: hx, y: 0, w: he - hx, h: this.headH() },
                { x: left, y: bodyTop, w: W - left, h: pl.h - bodyTop }];
            if (this.customBackBtn && !hideRail && hx > 0) {
                const top = this.headH(), bottom = HMI.colEnd - pl.y;
                if (bottom > top) rects.push({ x: 0, y: top, w: Math.max(hx, Math.min(140, W)), h: bottom - top });
            }
            this.gpu.claim(rects.map(logical));
            return;
        }
        if (!this.onTab || this.tabs.length < 2) { this.gpu.claim([]); return; }
        this.gpu.claim(r ? [{ x: 0, y: 0, w: r.w, h: r.h }]
            : [{ x: hx, y: 0, w: he - hx, h: this.headH() }, { x: hx, y: this.headH(), w: W - hx, h: by - this.headH() }].map(logical));
    }

    /** GPU path gone (or off): the HMI's own image shows again - push a frame now. */
    _lost(keepBackground = false) {
        this.lastWords = null;
        if (!keepBackground) {
            this.bgShown = null;
            this.ui._invalidate && this.ui._invalidate();
        }
        // the HMI's image still shows the plain background: draw the last frame there at once
        // (apps that draw only on changes would otherwise leave it blank)
        // Where the kit runs the screen and only an HMI popup (Option, a call) covers it, the HMI's image
        // stays plain: the renderer's picture comes back when the popup goes.
        const L = this.last;
        if (L && !this.active() && !this._waitForFirstFrame() && this.ui.isVisible(this.screen.name)) {
            const plain = this.ownable() && !this.blocked;
            const bg = plain ? this.theme().bg : null;
            if (!plain || !keepBackground || this.bgShown !== bg) {
                const cv = new Canvas(L.w, L.h);
                if (plain) cv.clear(bg); else play(L.frame.words(), cv);
                if (plain && keepBackground) this.bgShown = bg;
                Promise.resolve(L.softImage(L.name, cv)).catch(() => {});
            }
        }
        this._hmiBar();
        this.tickHandlers.forEach((fn) => fn());
        this.layoutKey = null;
        this._layoutChanged();
    }

    /** The HMI's own bar buttons: hidden where the kit runs the screen (its bar, tabs and page buttons
     *  take their place), so none shows around an HMI popup; shown for every other path. */
    _hmiBar() {
        const hide = (this.screen.nativeFallbackButtons && !this.fallbackFrameReady) ||
            (this.ownable() && !this.blocked);
        if (this.hmiBarHidden === hide) return;
        this.hmiBarHidden = hide;
        (this.screen.buttons || []).forEach((b) => { if (this.ui.visible) this.ui.visible(b[0], !hide); });
    }

    layout() {
        const v = this.settings.get('layout') || 'full';
        return LAYOUTS.indexOf(v) >= 0 ? v : 'full';
    }

    /** The app's area on a screen with one (iDrive 8): the renderer's (X_READY), when it is a sane one, else h.area. */
    _area(h) {
        const a = this.gpu && this.gpu.area;
        return a && a.w >= 1000 && a.h >= 400 && a.x >= 0 && a.y >= 0 && a.x + a.w <= h.screen.w && a.y + a.h <= h.screen.h ? a : h.area;
    }

    /** Renderer placement for the current layout. */
    _place() {
        if (!this.gpu || !this.gpu.ready) return;
        const scr = this.gpu.screen, v = this.layout();
        HMI = geometryFor(scr);
        let pl;
        // iDrive 8 has only the full layout (no HMI page box of iDrive 7's size to sit in)
        if ((v === 'standard' && HMI === HMI7) || scr.w !== HMI.screen.w || scr.h !== HMI.screen.h) {
            pl = { x: HMI7.img.x, y: HMI7.img.y, w: HMI7.img.w, h: HMI7.img.h, scale: 1, ox: 0, oy: 0, full: false };
        } else {
            // iDrive 7: the surface covers the whole screen, so the HMI's own bar can't show under the back
            // arrow column; the page content goes right of that column. iDrive 8: the area under its status bar
            const a = HMI.area ? this._area(HMI) : { x: 0, y: 0, w: scr.w, h: scr.h };
            const w = a.w - HMI.left, h = a.h, src = FULL.src;
            const ah = h - this.headH() - this.barH();
            const s = Math.floor(Math.min(w / src.w, ah / src.h) * 1000) / 1000;
            pl = {
                x: a.x, y: a.y, w: a.w, h, full: true,
                scale: s,
                ox: HMI.left + Math.round((w - src.w * s) / 2 - src.x * s),
                oy: Math.round(this.headH() + (ah - src.h * s) / 2 - src.y * s),
            };
            // no bar under the page (the kit's, emptied): a page that reaches down (its panels, a sheet: it reads
            // extra, logical px below the app's 520, G.panel) starts where it does over the slim bar, and its
            // panels go on down to the screen's bottom; any other stays centred (_reach picks one for each frame)
            const spare = ah - 2 * PAGE_GAP - src.h * s;
            if (!this.barH() && spare > 0) {
                const top = Math.round(this.headH() + PAGE_GAP - src.y * s);
                if (this.screen && this.screen.chrome === false) {
                    // a screen the app draws whole (a game, in screen pixels): its page right at the top
                    pl.oy = top;
                    pl.extra = Math.floor(spare / s);
                } else {
                    pl.oyMid = pl.oy;
                    pl.oyTop = Math.max(top, Math.round(this.headH() + (ah - FULL.barH - src.h * s) / 2 - src.y * s));
                    pl.extra = Math.floor((h - PAGE_GAP - pl.oyTop) / s - PAGE.h);
                    if (this.reaches) pl.oy = pl.oyTop;     // as the last frame was (it may draw in screen pixels, r.place)
                }
            }
        }
        this.place = pl;
        this.gpu.place(pl);
        this._grab();
        this._hmiBar();
        this.recorders.clear();             // text sizes depend on the scale
        this.app = null; this.outRec = null;
        this.lastWords = null;              // a new placement (or its dropped resources) needs a frame, the same or not
        this.log.info('display: renderer placement ' + JSON.stringify(pl) + ' (layout ' + v + ')');
        // (only a real change: hideButton places again for every button it hides)
        const key = JSON.stringify([pl, this.own(), this.screen ? this.buttons().map((b) => b.id) : []]);
        if (key !== this.layoutKey) { this.layoutKey = key; this._layoutChanged(); }
    }
    /** Apps that draw only on changes draw again: the last frame has the old layout (bar, header, place). */
    _layoutChanged() { this.layoutHandlers.forEach((fn) => { try { fn(); } catch (e) { this.log.error('layout', e); } }); }

    /** No bar under the page: one that reaches down (it read the recorder's extra) starts as over the slim bar, any other is centred. */
    _reach(reaches) {
        const pl = this.place;
        if (!pl || pl.oyTop == null) return;
        const oy = reaches ? pl.oyTop : pl.oyMid;
        if (pl.oy === oy) return;
        pl.oy = oy;
        this.gpu.place(pl);                 // (the same scale: the renderer keeps our resources)
        this.lastWords = null;              // the renderer draws the page at the new oy with the next frame
    }

    /** the screen is up and not covered by an HMI popup */
    _shown() {
        // the HMI's settings screen over ours (no drawn settings: another renderer, software): it shows, not our picture
        return this.ui.isVisible(this.screen.name) && !this.ui.isVisible('SETTINGS') && (!this.ui.hasFocus || this.ui.hasFocus(this.screen.name));
    }

    _keepFrameOnBack(allowGrace = false) {
        const gpu = this.gpu;
        return !!(this.atomicFirstFrame && this.keepFrameOnBack && gpu && gpu.ready && gpu.visible &&
            gpu.native && gpu.info && gpu.info.frontGate && !this.blocked &&
            !this.ui.isVisible('SETTINGS') &&
            (this.keepFrameOnBack() || (allowGrace && this.mayKeepFrameOnBack && this.mayKeepFrameOnBack())));
    }

    _syncVisible() {
        if (!this.gpu) return;
        const on = this._shown();
        if (!on && this.showTimer) { clearTimeout(this.showTimer); this.showTimer = null; }
        if (this.atomicFirstFrame) {
            if (!on && this._keepFrameOnBack(true)) {
                // The native foreground gate still decides whether the surface is visible.
                // Allow the button event to follow the HMI event, but retain the
                // frame for the full reopen window only after a matched BACK.
                if (!this.backFrameTimer) {
                    const gpu = this.gpu;
                    const hide = () => {
                        this.backFrameTimer = null;
                        if (this.gpu === gpu && !this._shown()) gpu.show(false);
                    };
                    this.backFrameTimer = this._keepFrameOnBack()
                        ? setTimeout(hide, BACK_FRAME_HOLD_MS)
                        : setTimeout(() => {
                            if (this.gpu === gpu && !this._shown() && this._keepFrameOnBack()) {
                                this.backFrameTimer = setTimeout(hide, BACK_FRAME_HOLD_MS - BACK_PRESS_GRACE_MS);
                            } else hide();
                        }, BACK_PRESS_GRACE_MS);
                }
                return;
            }
            clearTimeout(this.backFrameTimer); this.backFrameTimer = null;
            if (!on) this.gpu.show(false);
            return; // The first frame, with its resources and placement, is queued before SHOW.
        }
        if (on && !this.gpu.visible) {
            // the HMI zooms / slides its page in when the screen opens: the picture shows once the page
            // stands where it ends, not shifted and too big for a moment on top of the animation
            if (!this.showTimer) {
                this.showTimer = setTimeout(() => {
                    this.showTimer = null;
                    if (!this.gpu || this.gpu.visible || !this._shown()) return;
                    this.shownT = Date.now(); this.softDone = false;
                    this.gpu.show(true);
                    this.lastWords = null;
                }, SHOW_DELAY_MS);
            }
            return;
        }
        this.gpu.show(on);
        if (on) this.lastWords = null;
    }

    _waitForFirstFrame() {
        return this.atomicFirstFrame && this.gpu && !this.blocked && (!this.gpu.ready || !this._shown());
    }

    /** A cold-start frame occupies the surface without page chrome or interactive targets. */
    presentIntro(name, draw) {
        if (!this._shown()) return;
        const softImage = (id, canvas) => this.ui._image(id, canvas);
        const gpu = this.active();
        if (gpu) {
            const full = this.place.full;
            const { w, h } = full ? this.place : PAGE;
            const cv = this.introRec && this.introRec.w === w && this.introRec.h === h
                ? this.introRec : (this.introRec = new Recorder(w, h));
            cv.reset();
            if (full) cv.xf(1, 0, 0).noclip();
            draw(cv);
            this.app = null;
            this.pageTargets = [];
            this.pageScroll = false;
            this._send(name, cv, softImage, false);
        }
        // A slow native renderer can leave the HMI's placeholder exposed. Put
        // a real frame underneath, with fewer updates on the software path.
        const now = Date.now();
        if ((!gpu && now - (this.introImageAt || 0) >= 100) || (gpu && !this.gpu.onScreen && !this.introImageAt)) {
            this.introImageAt = now;
            const canvas = new Canvas(PAGE.w, PAGE.h);
            draw(canvas);
            Promise.resolve(softImage(name, canvas)).catch(e => this.log.warn('intro: ' + e));
        }
    }

    /** GPU path usable for this screen right now? */
    active(stateName) {
        return !!(this.gpu && this.gpu.ready && this.place && !this.blocked && (!stateName || stateName === this.screen.name) && this._shown());
    }

    /** The surface to draw a frame on (reused). */
    sidebarWidth() { return this.place ? Math.max(0, HMI.left - this.place.x) : 0; }

    canvas(w, h) {
        const scale = this.active() ? this.place.scale : 1;
        const key = w + 'x' + h + '@' + scale;
        let r = this.recorders.get(key);
        if (!r) { r = new Recorder(w, h, { textScale: scale }); this.recorders.set(key, r); }
        r.reset();
        r.tabRects = null;
        // full-screen layout: G.frame hands its tabs to the header instead of drawing them
        r.chrome = this.active() && this.place.full && this.screen.chrome !== false ? { tabs: null } : null;
        // where the frame lands on screen (apps that draw some parts in screen pixels, r.xf)
        r.place = this.active() ? this.place : null;
        // the kit runs the screen: buttons drawn on the page (G.button) take the place of the bar's
        r.own = this.own() && this.active();
        r.extra = r.own && this.place.extra ? this.place.extra : 0;
        return r;
    }

    /**
     * Show a frame. r: Recorder (or a canvas.js Canvas / PNG buffer from old code).
     * Returns a promise like ui.image.
     */
    present(name, r, softImage) {
        if (this._waitForFirstFrame()) return Promise.resolve();
        this.introRec = null;
        if (!(r instanceof Recorder)) return softImage(name, r);
        if (r.chrome && r.chrome.tabs) this.tabInfo = r.chrome.tabs;
        else if (r.tabInfo) this.tabInfo = r.tabInfo;
        if (!this.sheet) { this.pageTargets = r.targets || []; this.pageScroll = r.scroll && typeof r.scroll === 'object' ? r.scroll : !!r.scroll; this.hideTargetMark = !!r.hideTargetMark; }
        // a sheet is over the page: the app's frames wait (the last one comes back when it closes)
        if (this.sheet && this.active() && this.place.full) {
            if (r.chrome) this.saved = Object.assign({}, this.saved || {}, {
                name, softImage, w: r.w, h: r.h, textScale: r.textScale, words: new Uint32Array(r.words()),
                atlases: new Set(r.atlases), ramps: new Set(r.ramps), layersUsed: new Set(r.layersUsed || []), images: new Set(r.images || []), tabs: r.chrome.tabs,
                reaches: r.extraUsed,
            });
            return Promise.resolve();
        }
        // Standard/software layout: keep the rightmost 96 px free for the DEMO badge.
        // Full-screen GPU layout draws it below the native status strip in _drawChrome.
        if (!(r.chrome && this.active() && this.place.full) && !r._cnStamped) {
            r.xf().noclip();
            drawCredit(r, r.w - 96, 25);
            r._cnStamped = true;
        }
        // the app's page reaches down or not (never a sheet's frame): _place starts from it
        this.reaches = !!r.extraUsed;
        if (this.active()) {
            let out = r;
            if (this.place.full && r.chrome) {
                // keep the app's own part: the display redraws the header and bar over it by itself
                this.app = {
                    name, softImage, w: r.w, h: r.h, textScale: r.textScale, words: new Uint32Array(r.words()),
                    atlases: new Set(r.atlases), ramps: new Set(r.ramps), layersUsed: new Set(r.layersUsed || []), images: new Set(r.images || []), tabs: r.chrome.tabs,
                    reaches: r.extraUsed,
                };
                out = this._compose();
            } else { this.app = null; this._reach(r.extraUsed); }
            if (this.place.full && r.chrome) this._claimTabs(this.chromeRec.tabRects, null);
            else if (this.own()) this._claimTabs(null, null);
            else this._claimTabs(r.tabRects, r);
            this._send(name, out, softImage, false);
            if (this.screen.nativeFallbackButtons && !this.fallbackFrameReady) {
                this.fallbackFrameReady = true;
                this._hmiBar();
            }
            // the HMI's own image under the renderer's surface: a plain background, once
            const t = this.theme();
            if (this.bgShown !== t.bg) {
                this.bgShown = t.bg;
                return softImage(name, new Canvas(r.w, r.h).clear(t.bg));
            }
            return Promise.resolve();
        }
        this.app = null;
        this._keep(name, r, softImage);
        // an HMI popup covers the screen the kit runs: the HMI's image stays plain (_lost) meanwhile
        if (this.ownable() && !this.blocked && this.gpu.visible === false && this.ui.isVisible(this.screen.name)) return Promise.resolve();
        const cv = new Canvas(r.w, r.h);
        play(r.words(), cv);
        const frame = softImage(name, cv);
        if (!this.screen.nativeFallbackButtons || this.fallbackFrameReady) return frame;
        return Promise.resolve(frame).then(() => {
            if (!this._shown() || this.active()) return;
            this.fallbackFrameReady = true;
            this._hmiBar();
        });
    }

    /** Send a frame to the renderer (skipped when identical to the last one, within a second). */
    _send(name, out, softImage, force) {
        const w = out.words();
        // unchanged frame (parked car, steady values): nothing to send - but at least one a
        // second, the renderer hides an app that goes quiet for 3 s (hung app over the HMI)
        const now = Date.now();
        const reveal = this.atomicFirstFrame && !this.gpu.visible && this._shown();
        if (!reveal && !force && this.lastWords && now - this.lastSent < 1000 && this.lastWords.length === w.byteLength && Buffer.from(w.buffer, w.byteOffset, w.byteLength).equals(this.lastWords)) return;
        this.lastSent = now;
        this.gpu.frame(out);
        if (reveal) {
            this.shownT = now;
            this.softDone = false;
            this.gpu.show(true);
        }
        this.lastWords = Buffer.from(Buffer.from(w.buffer, w.byteOffset, w.byteLength));
        this._keep(name, out, softImage);
        this._stats();
    }

    /** The app's last frame with the current header and bar. */
    _compose() {
        const a = this.app;
        const o = this.outRec && this.outRec.w === a.w && this.outRec.h === a.h ? this.outRec : (this.outRec = new Recorder(a.w, a.h, { textScale: a.textScale }));
        o.reset();
        o._grow(a.words.length); o.u.set(a.words, 0); o.n = a.words.length;
        a.atlases.forEach((x) => o.atlases.add(x)); a.ramps.forEach((x) => o.ramps.add(x));
        if (a.images) a.images.forEach((x) => o.images.add(x));
        if (a.layersUsed.size) { o.layersUsed = o.layersUsed || new Set(); a.layersUsed.forEach((x) => o.layersUsed.add(x)); }
        o.chrome = { tabs: a.tabs };
        this._reach(a.reaches);             // (before _drawChrome: its focus marks follow the page)
        this._drawChrome(o);
        return o;
    }

    /** Header / bar changed (focus, press): show it now, without waiting for the app's next frame. */
    _repaint() {
        this.lastWords = null;
        if (!this.app || !this.active() || !this.place.full) return;
        const oy = this.place.oy;
        try { this._send(this.app.name, this._compose(), this.app.softImage, true); } catch (e) { this.log.warn('display: repaint ' + e); }
        // the page moved (a sheet closed over a centred page): its claims and tabs follow it
        if (this.place.oy !== oy && this.chromeRec) this._claimTabs(this.chromeRec.tabRects, null);
    }

    /** Remember the last frame: resent as keepalive, or drawn in software when the GPU goes. */
    _keep(name, r, softImage) {
        const words = new Uint32Array(r.words());
        this.last = {
            name, softImage, w: r.w, h: r.h,
            frame: { words: () => words, atlases: new Set(r.atlases), ramps: new Set(r.ramps), layersUsed: new Set(r.layersUsed || []), images: new Set(r.images || []) },
        };
        if (!this.keepTimer) {
            this.keepTimer = setInterval(() => {
                // apps that draw only on changes still send a frame every second (renderer watchdog)
                if (this.last && this.active() && (!this.atomicFirstFrame || this.gpu.visible) && Date.now() - this.lastSent >= 1000) { this.lastSent = Date.now(); this.gpu.frame(this.last.frame); }
                this._softIfNoTick();
            }, 500);
            if (this.keepTimer.unref) this.keepTimer.unref();
        }
    }

    /**
     * Shown for 2 s and the renderer has not taken a frame (no tick): it may not be on screen yet (the
     * first app opened after the head unit started showed only the HMI's empty page). The last frame
     * goes into the HMI's own image too, once; the renderer's surface covers it when it comes.
     */
    _softIfNoTick() {
        const L = this.last;
        if ((this.atomicFirstFrame && this.ownable()) || !L || this.softDone || !this.active() || !this.shownT || Date.now() - this.shownT < 2000 || (this.tickT || 0) > this.shownT) return;
        this.softDone = true;
        this.log.info('display: no frame taken by the renderer 2 s after showing - the last frame drawn in the HMI too');
        const cv = new Canvas(L.w, L.h);
        play(L.frame.words(), cv);
        Promise.resolve(L.softImage(L.name, cv)).catch(() => {});
    }

    _stats() {
        const now = Date.now();
        if (this.suppressFrameStats && this.suppressFrameStats()) {
            this.frames = 0;
            this.statT = null;
            return;
        }
        if (this.statT === null) this.statT = now;
        this.frames++;
        if (now - this.statT >= 10000) {
            const g = this.gpuStats;
            this.log.info('display: ' + Math.round(this.frames * 1000 / (now - this.statT)) + ' UI fps sent (excluding keepalive)' +
                (g ? ', renderer ' + g.fps + ' fps, ' + (g.avgUs / 1000).toFixed(2) + ' ms per frame (max ' + (g.maxUs / 1000).toFixed(1) + ')' : ''));
            this.frames = 0; this.statT = now;
        }
    }

    /**
     * Full-screen layout: header, slim bar and the see-through status corner, appended to the
     * frame in the surface's own pixels (xf). Software playback skips this part.
     */
    _drawChrome(r) {
        const pl = this.place, t = this.theme(), W = pl.w, H = pl.h;
        const c = this.chromeRec || (this.chromeRec = new Recorder(W, H));
        c.reset();
        const tb = this.own() ? this._tabList() : r.chrome.tabs || { tabs: [], sel: -1, badges: [] };
        // compact header in the HMI strip's own black, only as wide as its name, tabs and badges:
        // right of it the HMI's strip shows through (radio station, phone signal, status icons)
        const hx = HMI.left - pl.x;
        const radioReserve = HMI.status.h > 0 ? 70 : 0;
        const headerWidth = Math.max(0, HMI.status.x - pl.x - hx - radioReserve);
        const customHeader = typeof this.drawHeader === 'function';
        const end = customHeader ? hx : G.header(c, Object.assign({}, t, { bg: HMI.headBg }), hx, 0, headerWidth, FULL.headH,
            this.screen.title !== undefined && this.screen.title !== null ? this.screen.title : this.spec.title,
            tb.tabs, tb.sel, tb.badges, true, true);
        // the HMI's own title is in the strip under the header: a narrower header (a sheet: no tabs) stays
        // as wide as the app's widest, so none of that title shows beside it
        if (!this.sheet) this.headMax = Math.max(this.headMax || 0, end);
        const sx = this.headEnd = customHeader ? hx : Math.min(HMI.status.x - pl.x, Math.ceil(Math.max(end, this.headMax || 0)));
        if (sx > end) c.fillRect(end, 0, sx - end, FULL.headH - 2, HMI.headBg);
        // the tab the controller is on (the kit holds it: Display._ccu); on the selected tab the
        // underline already marks it, so the box only shows while the knob hovers another one
        const ft = this.focusTab != null && this.focusTab !== tb.sel && (!this.sheet || this.sheetHead) &&
            (c.tabRects || []).find((q) => q.i === this.focusTab);
        if (ft) c.strokeRoundRect(ft.x + 4, ft.y + 10, ft.w - 8, ft.h - 20, 10, 2, t.sel || t.accent);
        // the page button (or row) the controller is on, and one just pressed
        const k = pl.scale, onPage = (key) => !this.sheet && key && (this.pageTargets || []).find((q) => 'tgt:' + q.key === key);
        const pt = onPage(this.focusKey), pp = Date.now() - this.pressedT < 300 && onPage(this.pressed);
        if (pp && !pp.q) c.roundRect(pp.x * k + pl.ox, pp.y * k + pl.oy, pp.w * k, pp.h * k, (pp.r != null ? pp.r : pp.h / 2) * k, G.withAlpha(t.sel || t.accent, 0.35));
        // the controller on a page that scrolls: a frame round the page; on a list (cv.scroll = { y, bar }) its
        // scroll bar in the colour of the selection (bar: where the page drew it, so it moves with the list)
        const sb = this.focusKey === 'scroll' && !this.sheet && this.pageScroll;
        if (sb === true) c.strokeRoundRect(hx + 6, FULL.headH + 6, W - hx - 12, H - this.barH() - FULL.headH - 12, 14, 3, G.withAlpha(t.sel || t.accent, 0.8));
        else if (sb && sb.bar) c.roundRect((sb.bar.x - 2) * k + pl.ox, sb.bar.y * k + pl.oy, (sb.bar.w + 4) * k, sb.bar.h * k, (sb.bar.w / 2 + 2) * k, t.sel || t.accent);
        // the controller's place is marked by an underline under the target, not a frame round it
        if (pt && !this.hideTargetMark) {
            const uw = Math.min(pt.w * k, 96), ux = pt.x * k + pl.ox + (pt.w * k - uw) / 2;
            const uy = pt.y * k + pl.oy + pt.h * k + 7;
            c.fillRect(ux, uy, uw, 4, t.sel || t.accent);
        }
        // the strip's bottom edge continues under the see-through part
        c.fillRect(sx, 0, W - sx, FULL.headH, HMI.headBg);
        // slim bar: each label over its HMI button (hideBar: the app shows no strip at all)
        const by = H - this.barH();
        const btns = this.buttons().map((b) => ({ id: b.id, label: b.label, x: b.x - this.barOff - pl.x, w: b.w }));
        const flash = this.pressed && Date.now() - this.pressedT < 300 ? btns.findIndex((b) => b.id === this.pressed) : -1;
        const focus = btns.findIndex((b) => b.id === ((this.sheet && this.sheet.settings) ? 'BTN_SETTINGS' : this.focused));
        if (!this.hideBar && btns.length && this.barH()) {
            G.menuBar(c, t, 0, by, W, FULL.barH, btns, focus, 'slim', flash);
            c.text('Created By VKDigitals.org', W - 16, by + FULL.barH / 2 + 6, 15,
                G.withAlpha('#ffffff', 0.33), { align: 'right', font: 'bold', spacing: 1, literal: true });
        }
        // the HMI's status icons and its back arrow column (home button, back arrow) show through;
        // the column under them is covered, so the HMI's own bar doesn't show at the bottom left, nor the
        // mark the HMI draws above it when its bar is wider than the screen (eDrive's "Reset drive totals")
        c.clip(sx, 0, W - sx, HMI.status.h).clear(0).noclip();
        if (hx > 0) {
            if (this.customBackBtn) {
                // Keep only the top-left home cell see-through; draw a bold framed back button in the back column
                c.clip(0, 0, hx, FULL.headH).clear(0).noclip();
                c.fillRect(0, FULL.headH, hx, HMI.colEnd - pl.y - FULL.headH, '#000000');
                const bx = (this.spec && this.spec.backBtnX) || 40, by0 = 372 - pl.y, bw = 56, bh = 66;
                c.roundRect(bx - 2, by0 - 2, bw + 4, bh + 4, 12, G.withAlpha('#ffffff', 0.14));
                c.roundRect(bx, by0, bw, bh, 10, '#232730');
                c.strokeRoundRect(bx, by0, bw, bh, 10, 2, G.withAlpha('#d8e2f4', 0.65));
                const cx = bx + bw / 2 + 3, cy = by0 + bh / 2;
                c.line(cx + 6, cy - 14, cx - 8, cy, 4.2, '#ffffff');
                c.line(cx - 8, cy, cx + 6, cy + 14, 4.2, '#ffffff');
            } else if (this.hideBackBtn) {
                // no back button at all: keep the home cell see-through, black out the column below it;
                // the app's name runs down it sideways (a rasterised, turned image: the canvas can't rotate)
                c.clip(0, 0, hx, FULL.headH).clear(0).noclip();
                if (this.drawSidebar && !(customHeader && this.sheet)) this.drawSidebar(c, hx, FULL.headH, H);
                else c.fillRect(0, FULL.headH, hx, HMI.colEnd - pl.y - FULL.headH, '#000000');
                const img = !this.drawSidebar && this.tabInfo && this.tabInfo.sel === 0 && !(this.spec && this.spec.sideTitle === false)
                    ? this._vname(String(this.spec && this.spec.title || '').toUpperCase()) : null;
                if (img) {
                    const colTop = FULL.headH, colBot = HMI.colEnd - pl.y;
                    const ih = Math.min(colBot - colTop - 8, img.h * (hx - 14) / img.w);
                    const iw = img.w * ih / img.h;
                    c.image(img.id, hx / 2 - iw / 2, colBot - 4 - ih + Math.round(pl.h * 0.11), iw, ih);
                }
            } else {
                c.clip(0, 0, hx, HMI.colEnd - pl.y).clear(0).noclip();
            }
        }
        if (this.drawBackIndicator && !this.sheet) this.drawBackIndicator(c, pl);
        if (customHeader) {
            c.tabRects = [];
            this.headEnd = this.drawHeader(c, {
                left: hx, width: W, height: FULL.headH, titleLimit: hx + headerWidth,
            }, this.sheet);
        }
        drawCredit(c, W - 18, FULL.headH + 17);
        r.xf(1, 0, 0).append(c).xf();
    }

    /** A bar button's text changed (ui.text): its width, and so the bar's layout, follow. */
    label(id, text) {
        if (!(this.screen && (this.screen.buttons || []).some((b) => b[0] === id))) return;
        if (this.labels[id] === String(text)) return;
        this.labels[id] = String(text);
        this._btns = null;
        this._scroll();
        this._repaint();
    }

    /**
     * Wider than the screen, the HMI scrolls its bar as little as needed to show the focused
     * button whole between x 132 and the screen's right edge (measured), and keeps that offset
     * until focus leaves the visible part again. The slim bar copies it, so each label stays over
     * the HMI button a tap lands on.
     */
    _scroll() {
        const f = this.buttons().find((b) => b.id === this.focused);
        if (!f) return;
        const right = HMI.screen.w;
        if (f.x + f.w - this.barOff > right) this.barOff = f.x + f.w - right;
        if (f.x - this.barOff < HMI.btn.x) this.barOff = f.x - HMI.btn.x;
        if (this.barOff < 0) this.barOff = 0;
    }

    /**
     * Height of the kit's slim bar: 0 for a screen with "bar": false in app.json (a game: its
     * bar buttons still exist in the HMI under the surface, for focus and taps, but aren't drawn).
     */
    barH() {
        if (this.screen && (this.screen.bar === false || this.screen.chrome === false)) return 0;
        // the kit's bar with nothing left on it (its buttons on the page, Settings a tab): no bar
        return this.ownable() && !this.buttons().length ? 0 : FULL.barH;
    }
    /** Leave bar button id out where the kit runs the screen (the app draws it on the page there). */
    hideButton(id) {
        this.ownHidden.add(id); this._btns = null;
        if (this.place) this._place();
    }
    /** Header height: 0 for "chrome": false (the app draws the whole screen itself, e.g. a game). */
    headH() { return this.screen && this.screen.chrome === false ? 0 : FULL.headH; }

    /**
     * The HMI's bar buttons in screen pixels, unscrolled: [{ id, label, x, w }]. Where the kit runs
     * the screen, the bar is its own: the page buttons are left out (the tabs, touched or pushed to
     * with the controller, turn the pages); they stay in the HMI's bar for the other paths.
     */
    buttons() {
        const own = this.ownable(), real = this.own();
        if (this._btns && this._btnsOwn === own && this._btnsReal === real && this._btnsHideBar === this.hideBar) return this._btns;
        this._btnsOwn = own; this._btnsReal = real; this._btnsHideBar = this.hideBar;
        const m = new Recorder(1, 1);
        let x = HMI.btn.x;
        this._btns = (this.screen.buttons || []).filter((b) => !own || (PAGER.indexOf(b[0]) < 0 && b[0] !== 'BTN_SETTINGS' && !this.ownHidden.has(b[0]))).map((b) => {
            const label = this.labels[b[0]] != null ? this.labels[b[0]] : String(b[1] || b[0]);
            const w = Math.round(m.textWidth(label, HMI.btn.size, { font: 'label' }) * HMI.btn.k) + HMI.btn.pad;
            const r = { id: b[0], label, x, w };
            x += w;
            return r;
        });
        // the Settings gear the header used to show sits centred in the bar while the kit owns the screen
        if (real && !this.hideBar && this.hasSettings() && !this.ownHidden.has('BTN_SETTINGS')) {
            const gw = 96;
            this._btns.push({ id: 'BTN_SETTINGS', label: '', x: this.barOff + this.place.x + Math.round(this.place.w / 2 - gw / 2), w: gw });
        }
        return this._btns;
    }

    /**
     * The app's name as a turned pixel image for the covered back column: rasterised once from the
     * 'bold' atlas (each glyph's alpha tinted red), then turned 90° counter-clockwise so it reads
     * bottom to top. { id, w, h } or null while the font isn't baked.
     */
    _vname(str) {
        if (this._vnameImg && this._vnameImg.str === str) return this._vnameImg;
        const size = 30, f = fonts.get('bold', size, str), sp = size * 0.30;
        if (!f) return null;
        const scale = size / f.size;
        const w = Math.ceil(fonts.measure(f, str) * scale + sp * Math.max(0, str.length - 1)), h = Math.ceil((f.ascent + f.descent) * scale);
        const src = Buffer.alloc(w * h * 4);
        let pen = 0;
        for (const ch of str) {
            const g = f.glyphs[ch.codePointAt(0)] || f.glyphs[63];
            if (!g) { pen += 8; continue; }
            const [gx, gy, gw, gh, ox, oy, adv] = g;
            const dw = Math.round(gw * scale), dh = Math.round(gh * scale);
            const dx = Math.round(pen + ox * scale), dy = Math.round(f.ascent * scale + oy * scale);
            for (let py = 0; py < dh; py++) {
                const ry = Math.min(gh - 1, Math.max(0, Math.round(py / scale - 0.5)));
                for (let px = 0; px < dw; px++) {
                    const rx = Math.min(gw - 1, Math.max(0, Math.round(px / scale - 0.5)));
                    const v = f.alpha[(gy + ry) * f.atlasW + gx + rx];
                    const X = dx + px, Y = dy + py;
                    if (v && X >= 0 && X < w && Y >= 0 && Y < h) {
                        const o = (Y * w + X) * 4;
                        const a = Math.round(v * 0.25);
                        if (a > src[o + 3]) { src[o] = 246; src[o + 1] = 38; src[o + 2] = 53; src[o + 3] = a; }
                    }
                }
            }
            pen += adv * scale + sp;
        }
        // turn 90° counter-clockwise (reads bottom to top): dst(x', y') = src(w - 1 - y', x')
        const rw = h, rh = w, dst = Buffer.alloc(w * h * 4);
        for (let y = 0; y < rh; y++) {
            for (let x = 0; x < rw; x++) {
                const sx = w - 1 - y, sy = x;
                const so = (sy * w + sx) * 4, d = (y * rw + x) * 4;
                dst[d] = src[so]; dst[d + 1] = src[so + 1]; dst[d + 2] = src[so + 2]; dst[d + 3] = src[so + 3];
            }
        }
        setImage(0x5650, rw, rh, dst);
        this._vnameImg = { str, id: 0x5650, w: rw, h: rh };
        return this._vnameImg;
    }

    /**
     * The bar's credit as a leaned pixel image: rasterised once from the 'light' atlas, each row
     * shifted right a touch more toward the top — a real italic-style shear (the canvas can't
     * skew), so it stays sharp instead of clipped strips.
     */
    _credit(str) {
        if (this._creditImg && this._creditImg.str === str) return this._creditImg;
        const size = 20, f = fonts.get('light', size, str);
        if (!f) return null;
        const scale = size / f.size;
        const w = Math.ceil(fonts.measure(f, str) * scale), h = Math.ceil((f.ascent + f.descent) * scale);
        const lean = Math.round(h * 0.24), rw = w + lean;
        const src = Buffer.alloc(rw * h * 4);
        let pen = 0;
        for (const ch of str) {
            const g = f.glyphs[ch.codePointAt(0)] || f.glyphs[63];
            if (!g) { pen += 8; continue; }
            const [gx, gy, gw, gh, ox, oy, adv] = g;
            const dw = Math.round(gw * scale), dh = Math.round(gh * scale);
            const dx = Math.round(pen + ox * scale), dy = Math.round(f.ascent * scale + oy * scale);
            for (let py = 0; py < dh; py++) {
                const ry = Math.min(gh - 1, Math.max(0, Math.round(py / scale - 0.5)));
                const shear = Math.round(lean * (1 - (dy + py) / h));
                for (let px = 0; px < dw; px++) {
                    const rx = Math.min(gw - 1, Math.max(0, Math.round(px / scale - 0.5)));
                    const v = f.alpha[(gy + ry) * f.atlasW + gx + rx];
                    const X = dx + px + shear, Y = dy + py;
                    if (v && X >= 0 && X < rw && Y >= 0 && Y < h) {
                        const o = (Y * rw + X) * 4;
                        if (v > src[o + 3]) { src[o] = 246; src[o + 1] = 38; src[o + 2] = 53; src[o + 3] = v; }
                    }
                }
            }
            pen += adv * scale;
        }
        setImage(0x5651, rw, h, src);
        this._creditImg = { str, id: 0x5651, w: rw, h };
        return this._creditImg;
    }

    onTick(fn) { this.tickHandlers.push(fn); }
    onLayout(fn) { this.layoutHandlers.push(fn); }
}

module.exports = { Display, HMI: HMI7, HMI7, HMI8, FULL };
