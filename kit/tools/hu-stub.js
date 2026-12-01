'use strict';
/**
 * hu-stub.js - a stubbed head unit for running a built app (dist/<id>) on the PC: the RHMI ui, the
 * real Settings class, ctx and the kit/mgu module the app requires. No SDK, no SOME/IP.
 *
 *   const hu = headUnit('dist/redline', { dataDir, image: (name, cv) => ..., fresh: true, sets });
 *   hu.start();          // loads the app (its mgu.run(impl) gets hu.ctx)
 *
 * preview.js (default): frames on demand. ctx.loop only records each screen's draw function
 * (hu.loopFn draws one frame of the screen shown), every frame goes to the renderer stream, demo data.
 *
 * live: true (emu.js): as on the car. Screens open and close as the HMI's stack would, ctx.loop is
 * mgu.js's (paced by the renderer's ticks on MGU_RENDERD_SOCKET), bar buttons are components the kit
 * presses (ui.rhmi.getByName), the settings sheet is wired as mgu.js wires it, settings persist in
 * dataDir, and the signals stub takes raw values from the emulator (hu.feed). Run as a script it is
 * emu.js's app process:  node kit/tools/hu-stub.js <dist/id> <dataDir>  (IPC messages: runLive below).
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');

function headUnit(stage, o) {
    o = o || {};
    const live = !!o.live, out = o.dataDir;
    const kitDir = path.join(stage, 'source', 'javascript', 'kit');
    const spec = JSON.parse(fs.readFileSync(path.join(kitDir, 'app-spec.json'), 'utf8'));
    const log = o.log || { info: console.log, warn: console.warn, error: console.error, debug: () => {} };
    const src = fs.readFileSync(path.join(kitDir, 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
    const { Settings } = (() => {
        // reuse the real Settings class without loading the SDK
        const m = src.match(/class Settings[\s\S]*?\n}\n/);
        const fn = new Function('fs', 'path', 'DATA_DIR', 'log', m[0] + '\nreturn { Settings };');
        return fn(fs, path, out, live ? log : console);
    })();

    const hu = new EventEmitter();
    const handlers = hu.handlers = {};
    const loops = hu.loops = {};
    const main = (spec.screens && spec.screens[0] && spec.screens[0].name) || 'MAIN';
    let shown = main;
    hu.loopFn = () => loops[shown] && loops[shown]();
    hu.spec = spec; hu.kitDir = kitDir; hu.log = log;
    const fresh = !fs.existsSync(path.join(out, 'settings.json'));
    const settings = hu.settings = new Settings(spec.settings);
    if (o.fresh) {
        try { fs.unlinkSync(settings.file); } catch (e) {}
        settings.values = {};
        for (const s of spec.settings || []) settings.values[s.key] = s.default;
        Object.assign(settings.values, { demo: 'on' }, o.sets);
    } else if (live) {
        if (fresh) settings.values.demo = 'on';          // first run: the demo drive
        Object.assign(settings.values, o.sets);
    }

    let display = null;
    const softImage = (n, cv) => ui._image(n, cv);
    const ui = hu.ui = live ? liveUi(hu, () => display, softImage) : {
        image: (name, cv) => display.present(name, cv, softImage),
        _image: (name, cv) => o.image(name, cv),
        text: async (n, t) => console.log('text', n, JSON.stringify(t)),
        cells: async (n, r, x) => console.log('cells', n, r, JSON.stringify(x)),
        rows: async (n, c) => console.log('rows', n, c),
        visible: async () => {}, enabled: async () => {}, checked: async () => {},
        onClick: (n, fn) => { handlers[n] = fn; },
        open: async (n) => { console.log('open', n); if (loops[n]) shown = n; }, close: async () => {},
        isVisible: (n) => !!process.env.MGU_RENDERD_FILE && n === shown, onVisible: () => {}, comp: () => ({}),
    };
    if (live) ui._image = (name, cv) => o.image(name, cv);
    const themeFn = () => require(path.join(kitDir, 'themes')).theme(settings.get('theme'));
    const { Display } = require(path.join(kitDir, 'display'));
    settings.onChange = settings.onChange || (() => {});
    display = hu.display = new Display(ui, log, spec, settings, themeFn);
    if (live) ui.display = display;
    // Every frame goes to the stream, also unchanged ones: the page's tick that paces
    // the app's loop only follows a received frame, so display.js's 1 s dedupe would
    // stall a native-renderer session at ~1 fps (preview.js: frames=<n> stays in step).
    {
        const send = display._send.bind(display);
        display._send = (n, x, s) => send(n, x, s, true);
    }
    const WIDGETS = hu.WIDGETS = [{ spawnId: 1, big: false, size: 1, visible: true }, { spawnId: 2, big: true, size: 2, visible: true }];
    hu.widgetFn = null;
    hu.settingsRows = [];
    const ctx = hu.ctx = {
        ui, settings, spec, dataDir: out, log, display, preview: !live, simulator: true,
        canvas: (w, h) => display.canvas(w, h),
        onSimulatedBc(fn) { hu.on('simulated-bc', fn); },
        onTab(fn) { display.onTab = fn; },
        // as kit/mgu.js: the kit's own screen (tabs, page buttons, sheets, scrolling) where the renderer has the app
        onTap(fn) { display.onTap = fn; },
        onTouch(fn) { display.onTouch = fn; },
        sheet: (sh) => display.openSheet(sh),
        // as mgu.js: the app's own rows at the bottom of the drawn settings
        settingsRow(row) { if (row && row.label) hu.settingsRows.push(row); },
        hideButton(id) { display.hideButton(id); },
        onScroll(fn) { display.onScroll = fn; },
        onLayout(fn) { display.onLayout(fn); },
        controller: { grab(on) { display.grab(on); }, onInput(fn) { display.onCcu = fn; } },
        signals: live ? liveSignals(hu) : {
            watch: async (iface) => ({ iface, error: 'preview' }),
            proxy: async () => { throw new Error('preview'); },
            hasNative: () => false,
        },
        theme: themeFn,
        loop: live ? liveLoop(hu) : (n, fps, fn) => { loops[n] = fn; return { stop() {}, kick() {} }; },
        // home-screen widget (app.json "startWidget"): preview places one small and one big ("render" draws them);
        // the emulator has no home screen
        widget: live ? { ready: false, active: () => false, instances: () => [], onChange() {}, onTap() {}, set: async () => {}, image() {}, loop() {} }
            : spec.startWidget ? {
                ready: true, active: () => true, instances: () => WIDGETS, onChange() {}, onTap() {}, set: async () => {},
                loop: (fps, fn) => { hu.widgetFn = fn; },
            } : null,
    };

    hu.start = () => {
        const realLoad = Module._load;
        const run = live ? async (impl) => {
            // as mgu.js: the settings screen / sheet, the app, then its entry state opened
            try { await wireSettings(src, kitDir, spec, hu.settingsRows)(ctx); } catch (e) { log.error('settings screen', e); }
            try { await impl.start(ctx); } catch (e) { log.error('app start', e); }
            log.info('initialized');
            if (!o.closed) ui.open(main);           // (closed: started in the background, as after the user left it)
            return ctx;
        } : async (impl) => impl.start(ctx);
        Module._load = function (req) {
            if (/kit[\\/]mgu$/.test(req) || req === './kit/mgu') return { run, log: ctx.log, SPEC: spec, Settings };
            return realLoad.apply(this, arguments);
        };
        require(path.join(stage, 'source', 'javascript', 'app.js'));
    };
    return hu;
}

/** mgu.js's wireSettings (the Settings button: the drawn sheet, else the HMI's screen), taken from the app's kit. */
function wireSettings(src, kitDir, spec, rows) {
    const m = src.match(/function wireSettings[\s\S]*?\n}\n/);
    if (!m) return () => {};
    // (its QR log row: the app's log as mgu.js keeps it, in the data folder, the emulator's working folder)
    return new Function('listSheet', 'SPEC', 'settingsRows', 'qrLogSheet', 'LOG_FILE', m[0] + '\nreturn wireSettings;')(
        require(path.join(kitDir, 'sheet')).listSheet, spec, rows || [], require(path.join(kitDir, 'qrlog')).qrLogSheet, path.join(process.cwd(), spec.id + '.log'));
}

/**
 * The RHMI as the app sees it on the car, minus the HMI's drawing: components are event emitters
 * (the kit and the emulator emit 'action' and 'focus' on them), the screens a stack (open pushes,
 * close / back pops), visibility and focus events as mgu.js's Ui raises them.
 */
// (visibility events: must match Ui._setVisible / onVisible in kit/runtime/mgu.js)
function liveUi(hu, displayOf, softImage) {
    const log = hu.log, comps = Object.create(null), vis = Object.create(null), visH = [], focusH = [];
    const comp = (n) => comps[n] || (comps[n] = Object.assign(new EventEmitter(), { name: n }));
    const stack = hu.stack = [];
    const setVis = (n, on) => {
        if (!!vis[n] === on) return;
        vis[n] = on;
        log.debug('state ' + n + (on ? ' visible' : ' hidden'));
        visH.forEach((fn) => { try { fn(n, on); } catch (e) { log.error(e); } });
    };
    const changed = () => hu.emit('screens', stack.slice());
    const ui = {
        rhmi: { getByName: comp },
        comp,
        image: (name, img) => displayOf().present(name, img, softImage),
        // the slim bar mirrors a bar button's text (as mgu.js Ui.text)
        text: async (n, t, row, cell) => { if (!row && (!cell || cell === 'Text')) displayOf().label(n, t); },
        cells: async () => {}, rows: async () => {}, selected: async () => {},
        visible: async () => {}, enabled: async () => {}, checked: async () => {},
        onClick: (n, fn) => comp(n).on('action', (ev) => {
            log.info('click ' + n);
            Promise.resolve().then(() => fn(ev || {})).catch((e) => log.error('click ' + n, e));
        }),
        // the HMI's own settings screen is not drawn here: the emulator's panel has the settings
        open: async (n) => {
            if (n === 'SETTINGS' || !(hu.spec.screens || []).some((s) => s.name === n)) { log.info('open ' + n + ': an HMI screen the emulator does not draw'); hu.emit('hmiscreen', n); return; }
            const top = stack[stack.length - 1];
            if (top === n) return;
            if (stack.indexOf(n) >= 0) stack.splice(stack.indexOf(n), 1);
            stack.push(n);
            if (top) setVis(top, false);
            setVis(n, true);
            changed();
        },
        close: async (n) => {
            const i = stack.indexOf(n);
            if (i < 0) return;
            const top = i === stack.length - 1;
            stack.splice(i, 1);
            if (top) { setVis(n, false); if (stack.length) setVis(stack[stack.length - 1], true); }
            changed();
        },
        /** HMI MENU / home: every screen of the app goes (the stack too: a tile opens the entry state again) */
        home: () => { const s = stack.splice(0); s.forEach((n) => setVis(n, false)); changed(); },
        isVisible: (n) => !!vis[n],
        onVisible: (fn) => visH.push(fn),
        hasFocus: () => true,
        onFocus: (fn) => focusH.push(fn),
        _invalidate: () => {},
        timing: { png: 0, push: 0 },
    };
    return ui;
}

/** mgu.js ctx.loop: once per renderer tick while the GPU renderer shows the screen, else about fps a second. */
// (a copy: must match ctx.loop in kit/runtime/mgu.js runInner, minus its gc and timing details)
function liveLoop(hu) {
    return (stateName, fps, fn, options) => {
        const { ui, display, log } = hu;
        let timer = null, on = false, running = false, frames = 0, spent = 0;
        const onDemand = options && options.onDemand;
        let dirty = true;
        const gpuOn = () => display.active(stateName);
        const tick = async () => {
            timer = null;
            if (!on || running || (onDemand && !dirty)) return;
            running = true;
            dirty = false;
            const t0 = Date.now();
            try { await fn(); } catch (e) { log.error('loop ' + stateName, e); }
            running = false;
            const dt = Date.now() - t0;
            frames++; spent += dt;
            if (frames % (gpuOn() ? 600 : 100) === 0) {
                log.info('loop ' + stateName + ': ' + (spent / (gpuOn() ? 600 : 100)).toFixed(1) + ' ms per frame in JS' + (gpuOn() ? ' (GPU renderer)' : ' (software, asked for ' + fps + ' fps)'));
                spent = 0;
            }
            schedule(dt);
        };
        const schedule = (dt) => {
            if (!on || timer !== null || running || (onDemand && !dirty)) return;
            // the renderer ticks when it can take the next frame; 250 ms is the safety net if none comes
            if (gpuOn()) timer = setTimeout(tick, display.gpu.waiting ? 250 : 16);
            else timer = setTimeout(tick, Math.max(15, 1000 / fps - (dt || 0)));
        };
        display.onTick(() => {
            if (!on || running || (onDemand && !dirty)) return;
            if (timer !== null) { clearTimeout(timer); timer = null; }
            if (gpuOn()) tick(); else schedule(0);
        });
        const set = (v) => {
            on = v;
            dirty = true;
            if (on && timer === null && !running) timer = setTimeout(tick, 0);
            if (!on && timer !== null) { clearTimeout(timer); timer = null; }
        };
        ui.onVisible((name, v) => { if (name === stateName) set(v); });
        if (ui.isVisible(stateName)) set(true);
        return {
            stop: () => set(false),
            kick: () => {
                dirty = true;
                if (!on || running || (onDemand && timer !== null)) return;
                if (timer !== null) clearTimeout(timer);
                timer = setTimeout(tick, 0);
            },
        };
    };
}

/**
 * ctx.signals: most apps get a read-only signal feed. MoreAmbients also has a small,
 * deterministic BMW lighting model so its OEM controls and BDC LIN commands can be
 * exercised in the emulator without a real SOME/IP provider or car.
 */
function liveSignals(hu) {
    const LIGHT = 'de.bmw.infotainment.misc.ComfortFunctionIuK';
    const FES = 'de.bmw.infotainment.drivingexcitement.FES';
    const TASU = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
    const READ_DIDS = [[0xda, 0x5f], [0xe3, 0xd1]], WRITE_DIDS = [[0xda, 0x5e], [0xe3, 0xd1]];
    const locations = [[0x13, 0x05, 0x01, 0x02], [0x14, 0x06, 0x03, 0x04]];
    const slotColours = [[255, 36, 50], [255, 112, 30], [255, 186, 48], [188, 74, 230],
        [57, 90, 255], [51, 164, 255], [34, 210, 224], [46, 195, 116],
        [224, 220, 52], [235, 240, 255], [255, 91, 150], [131, 71, 245]];
    const ambient = { on: true, slot: 4, brightness: 76, signalBrightness: 194 };
    const modules = locations.map((busLocations) => busLocations.map((location, i) => ({
        nad: i + 1, location, rgb: slotColours[ambient.slot - 1].slice(), brightness: ambient.brightness, holdUntil: 0,
    })));
    const subs = hu.subs = {};
    const eventHandlers = Object.create(null);
    const liveProxies = new Set([LIGHT, FES, TASU]);
    if (process.env.CLUSTER_PREVIEW_DIRECT_SIGNALS === '1') [
        'de.bmw.infotainment.vehicle.CDS',
        'de.bmw.infotainment.vehicle.Vehicle2',
        'de.bmw.infotainment.vehicle.CDS2',
        'de.bmw.infrastructure.VehicleInformation',
        'de.bmw.infotainment.KombiIF',
        'de.bmw.infotainment.vehicle.TPMS',
        'de.bmw.infrastructure.EnvironmentalInformation',
        'de.bmw.infotainment.misc.MDrive',
        'de.bmw.infrastructure.MileageSupreme',
        'de.bmw.infotainment.resetlogic.ResetLogic3',
    ].forEach(iface => liveProxies.add(iface));
    // extra "car answers" providers an emulator run can ask for (MGU_EMU_PROVIDES, comma list). The
    // manual-signal feed only reaches a watch if its interface is in here; opt-in so the plain
    // emulator keeps its demo-driven behaviour.
    (process.env.MGU_EMU_PROVIDES || '').split(',').forEach((i) => { if (i.trim()) liveProxies.add(i.trim()); });
    const no = () => Promise.reject(new Error('emulator: unsupported SOME/IP interface'));
    const removeSub = (list, entry) => { const i = list.indexOf(entry); if (i >= 0) list.splice(i, 1); };
    const byteList = (value) => value && (Buffer.isBuffer(value) || value instanceof Uint8Array || Array.isArray(value))
        ? Array.from(value) : value && value.data ? byteList(value.data) : [];
    const slotRgb = (slot) => slotColours[Math.max(0, Math.min(slotColours.length - 1, Number(slot) - 1))].slice();
    function expireHolds() {
        const now = Date.now();
        modules.forEach((bus) => bus.forEach((m) => {
            if (m.holdUntil && m.holdUntil <= now) {
                m.holdUntil = 0; m.rgb = slotRgb(ambient.slot); m.brightness = ambient.on ? ambient.brightness : 0;
            }
        }));
    }
    function publishAmbient() {
        const flat = modules.reduce((all, bus) => all.concat(bus), []);
        const lowerLocations = new Set([0x01, 0x02, 0x03, 0x04]);
        const zone = (items) => {
            const brightness = items.length ? Math.round(items.reduce((sum, m) => sum + m.brightness, 0) / items.length) : 0;
            const rgb = items.length ? [0, 1, 2].map((i) => Math.round(items.reduce((sum, m) => sum + m.rgb[i], 0) / items.length)) : slotRgb(ambient.slot);
            return { rgb, brightness: ambient.on ? brightness : 0 };
        };
        const preview = {
            on: ambient.on, slot: ambient.slot,
            zones: {
                upper: zone(flat.filter((m) => !lowerLocations.has(m.location))),
                lower: zone(flat.filter((m) => lowerLocations.has(m.location))),
            },
        };
        hu.feed(LIGHT, 'statusAmbientLightInteriorColour', {
            statusMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_' + ambient.slot,
            statusBrightnessValueBrightnessOffsetAmbientePanoramicRoofInteriorLighting: ambient.on ? ambient.signalBrightness : 0,
        });
        if (process.connected) process.send({ t: 'ambientpreview', preview });
    }
    function setSimAmbient(on, slot, force) {
        const nextOn = typeof on === 'boolean' ? on : ambient.on;
        const nextSlot = Number.isInteger(Number(slot)) && Number(slot) >= 1 && Number(slot) <= 12 ? Number(slot) : ambient.slot;
        const changed = ambient.on !== nextOn || ambient.slot !== nextSlot;
        if (!changed && !force) return;
        ambient.on = nextOn; ambient.slot = nextSlot;
        modules.forEach((bus) => bus.forEach((m) => {
            if (!m.holdUntil) { m.rgb = slotRgb(ambient.slot); m.brightness = ambient.on ? ambient.brightness : 0; }
        }));
        publishAmbient();
    }
    hu.simAmbient = setSimAmbient;
    hu.feed = (iface, field, value, avail) => (subs[iface] || []).slice().forEach((s) => {
        if (!s.h[field]) return;
        if (avail !== false) s.res.available = true;
        try { s.h[field](value); } catch (e) { hu.log.warn(iface + '.' + field + ': ' + e); }
    });
    function busForDid(did, table) {
        return table.findIndex((x) => x[0] === did[0] && x[1] === did[1]);
    }
    /* --- the BDC's workshop light functions (TAB_LAMPEN_FUNKTION, write-only DID 0xD542), as VLights
       uses them: the car lights a function for the ticks x 10 ms written, never longer, so a lamp can
       never stay lit when the app dies mid-show. Writes need the extended session (10 03), which drops
       back to default a few seconds after the last request and takes the lit lamps with it. The state
       goes to the emulator's pages as {t:'extlights'} for the car preview under the screen. --- */
    const LAMP_FNS = { 0x05: 'high', 0x06: 'indL', 0x07: 'indR', 0x08: 'fog', 0x09: 'cornL', 0x0a: 'cornR',
        0x0c: 'brake', 0x0d: 'ess', 0x0e: 'rearFog', 0x0f: 'reverse', 0x10: 'parkL', 0x11: 'parkR' };
    const LAMP_SESSION_MS = 5000;                       // the S3 timer: no request for this long drops the session
    const lamps = { session: 1, sessionUntil: 0, lit: {}, houseTimer: null, sentJson: null };
    /** Time passes for the lamps and the session; the state goes out when it changed. One timer for the nearest expiry. */
    function lampHousekeeping() {
        clearTimeout(lamps.houseTimer); lamps.houseTimer = null;
        const now = Date.now();
        if (lamps.session !== 1 && now >= lamps.sessionUntil) lamps.session = 1;
        if (lamps.session !== 3) for (const name in lamps.lit) delete lamps.lit[name];
        const lit = {};
        let next = lamps.session === 3 ? lamps.sessionUntil : 0;
        for (const name in lamps.lit) {
            const exp = lamps.lit[name];
            if (exp > now) { lit[name] = true; next = next ? Math.min(next, exp) : exp; }
            else delete lamps.lit[name];
        }
        if (next) lamps.houseTimer = setTimeout(lampHousekeeping, Math.max(10, next - now + 5));
        const json = JSON.stringify({ lamps: lit, session: lamps.session });
        if (json !== lamps.sentJson) {
            lamps.sentJson = json;
            if (process.connected) process.send({ t: 'extlights', lamps: lit, session: lamps.session });
        }
    }
    function onTasuRequest(args) {
        const sid = Number(args && args.serviceID), data = byteList(args && args.udsData);
        // any request reaches the ECU: the extended session's S3 timer starts over
        if (lamps.session !== 1) { lamps.sessionUntil = Date.now() + LAMP_SESSION_MS; lampHousekeeping(); }
        let uds;
        if (sid === 0x10) {
            const ses = Number(data[0]);
            if (ses === 0x03 || ses === 0x01) {
                lamps.session = ses;
                if (ses === 0x03) lamps.sessionUntil = Date.now() + LAMP_SESSION_MS;
                uds = [0x50, ses, 0x00, 0x32, 0x01, 0xf4];        // positive, with the car's P2 / P2* timing bytes
            } else uds = [0x7f, sid, 0x12];
            lampHousekeeping();
        } else if (sid === 0x2e && data[0] === 0xd5 && data[1] === 0x42) {
            // a workshop light function: [D5 42 00 <fn> <ticks hi> <ticks lo>], ticks x 10 ms lit, 0 = off
            if (data.length < 6) uds = [0x7f, sid, 0x13];
            else if (lamps.session !== 0x03) uds = [0x7f, sid, 0x7e];
            else if (!LAMP_FNS[data[3]]) uds = [0x7f, sid, 0x31];
            else {
                const ticks = ((data[4] & 0xff) << 8) | (data[5] & 0xff);
                if (ticks > 0) lamps.lit[LAMP_FNS[data[3]]] = Date.now() + ticks * 10;
                else delete lamps.lit[LAMP_FNS[data[3]]];
                uds = [0x6e, data[0], data[1]];
            }
            lampHousekeeping();
        } else if (sid === 0x22) {
            const bus = busForDid(data, READ_DIDS);
            expireHolds();
            if (bus < 0) uds = [0x7f, sid, 0x31];
            else {
                const records = [];
                for (let i = 0; i < 26; i++) {
                    const m = modules[bus][i];
                    // BDC record order is location, B, G, R, brightness, then five status bytes.
                    records.push.apply(records, m
                        ? [m.location, m.rgb[2], m.rgb[1], m.rgb[0], m.brightness, 0, 0, 0, 0, 0]
                        : [0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
                }
                uds = [0x62, data[0], data[1]].concat(records);
            }
        } else if (sid === 0x2e) {
            const bus = busForDid(data, WRITE_DIDS);
            if (bus < 0 || data.length < 3) uds = [0x7f, sid, 0x31];
            else {
                const nad = data[2], command = data[3];
                expireHolds();
                if (command === 1 && data.length >= 9) {
                    const brightness = Math.max(0, Math.min(100, Number(data[4]) || 0));
                    const rgb = data.slice(5, 8).map((n) => Math.max(0, Math.min(254, Number(n) || 0)));
                    const seconds = Math.max(1, Number(data[8]) || 1);
                    modules[bus].forEach((m) => {
                        if (!nad || m.nad === nad) { m.rgb = rgb.slice(); m.brightness = brightness; m.holdUntil = Date.now() + seconds * 1000; }
                    });
                    publishAmbient();
                    uds = [0x6e, data[0], data[1]];
                } else if (command === 0) {
                    modules[bus].forEach((m) => {
                        if (!nad || m.nad === nad) { m.rgb = slotRgb(ambient.slot); m.brightness = ambient.on ? ambient.brightness : 0; m.holdUntil = 0; }
                    });
                    publishAmbient();
                    uds = [0x6e, data[0], data[1]];
                } else uds = [0x7f, sid, 0x13];
            }
        } else uds = [0x7f, sid, 0x11];
        const ecu = Number(args && args.targetAddress) || 0x40;
        const response = { errorCode: 'NO_ERROR', udsResponse: [0, 0, 0, 0, 0, 0, ecu, 0, 0].concat(uds) };
        setTimeout(() => (eventHandlers[TASU] && eventHandlers[TASU].sendTasuResponse || []).slice().forEach((fn) => {
            try { fn(response); } catch (e) { hu.log.warn('simulated TASU response: ' + e); }
        }), 2);
        return 'NO_ERROR';
    }
    return {
        watch: async (iface, inst, handlers) => {
            if (!liveProxies.has(iface)) return { iface, error: 'emulator: no SOME/IP provider for ' + iface };
            const res = { iface, available: true, proxy: { iface, instance: inst }, error: null };
            const entry = { h: handlers || {}, res };
            (subs[iface] = subs[iface] || []).push(entry);
            res.shutdown = () => { removeSub(subs[iface] || [], entry); return Promise.resolve(); };
            if (iface === LIGHT) setImmediate(publishAmbient);
            if (iface === FES && hu.simDriveMode) setImmediate(() => hu.feed(FES, 'statusFESVehicleDynamicSwitchHMI', {
                actualValueModeDrivingExperience: hu.simDriveMode,
            }));
            return res;
        },
        proxy: async (iface, instance) => liveProxies.has(iface) ? { iface, instance } : no(),
        call: async (proxy, method, args) => {
            if (!proxy || proxy.iface !== TASU || method !== 'sendTasuRequest') throw new Error('emulator: unsupported SOME/IP method');
            return onTasuRequest(args || {});
        },
        set: async (proxy, field, value) => {
            if (!proxy || proxy.iface !== LIGHT || field !== 'ambientLightInteriorColour') throw new Error('emulator: unsupported SOME/IP setter');
            const slot = /^FARBAUSWAHL_(\d+)$/.exec(String(value && value.controlMenuAmbientePanoramicRoofInteriorLighting || ''));
            if (slot && Number(slot[1]) >= 1 && Number(slot[1]) <= 12) ambient.slot = Number(slot[1]);
            const level = Number(value && value.controlBrightnessValueBrightnessOffsetAmbientePanoramicRoofInteriorLighting);
            if (Number.isFinite(level) && level !== 255) {
                ambient.on = level !== 0;
                ambient.signalBrightness = Math.max(0, Math.min(254, level));
                if (level > 0) ambient.brightness = Math.max(1, Math.min(100, Math.round(level / 2.54)));
            }
            setSimAmbient(ambient.on, ambient.slot, true);
            return 'NO_ERROR';
        },
        on: async (proxy, name, fn) => {
            if (!proxy || proxy.iface !== TASU) throw new Error('emulator: unsupported SOME/IP event');
            const list = eventHandlers[TASU] = eventHandlers[TASU] || Object.create(null);
            (list[name] = list[name] || []).push(fn);
            return Promise.resolve();
        },
        onAvailable: async (proxy, fn) => { fn(!!proxy && liveProxies.has(proxy.iface)); },
        hasNative: () => false,
        loadConfig: () => { throw new Error('emulator: no SOME/IP configs'); },
    };
}

/* ---------------- emu.js's app process ---------------- */

// README section 7; a copy: must match SCALE in kit/runtime/car.js. app.json "config.scaling" overrides, as in car.js
const SCALE = {
    rpm: { factor: 0.25, offset: 0 }, speed: { factor: 0.015625, offset: 0 }, accel: { factor: 0.002, offset: -65 },
    temp: { factor: 1, offset: -48 }, torque: { factor: 0.5, offset: -1023.5 }, boost: { factor: 0.01, offset: 0 },
};
// FrontCCU enum names (a copy: must match PUSH / DEFL in apps/doom/controls.js and TILT in kit/runtime/display.js)
const PUSH = ['KEINE_BETAETIGUNG', 'DREHGEBER_KURZ_GEDRUECKT', 'DREHGEBER_LANG_GEDRUECKT'];
const DEFL = { 0: 'MITTELSTELLUNG', 1: 'NORD_KURZ_GEDRUECKT', 4: 'OST_KURZ_GEDRUECKT', 7: 'SUED_KURZ_GEDRUECKT', 10: 'WEST_KURZ_GEDRUECKT' };

/**
 * IPC with emu.js. To it: {t:'log', l, s}, {t:'spec', spec, values}, {t:'settings', values},
 * {t:'screens', stack}, {t:'focus', id} (the HMI's focus, controller not grabbed), {t:'soft', name, png}
 * (a frame for the HMI's own image: the software path), {t:'loaded'} (the app's modules are read). From it: {t:'tap', x, y}
 * (a tap the HMI got: its bar buttons), {t:'reconnect'} (the renderer's caps changed), {t:'set', k, v}, {t:'sig', mode, v},
 * {t:'ccu', ev, grabbed}, {t:'click', id}, {t:'hmi', a: 'back'|'home'|'open', screen}.
 */
function runLive(stage, dataDir) {
    const send = (m) => { if (process.connected) process.send(m); };
    const fmt = (a) => a.map((x) => (x && x.stack) ? x.stack : (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ');
    fs.mkdirSync(dataDir, { recursive: true });
    const logFile = path.basename(stage) === 'vclusters' ? path.join(dataDir, 'vclusters.log') : null;
    const log = {};
    ['error', 'warn', 'info', 'debug'].forEach((l) => {
        log[l] = (...args) => {
            if (l === 'debug' && !process.env.MGU_DEBUG) return;
            const message = fmt(args);
            send({ t: 'log', l, s: message });
            if (logFile) try {
                if (fs.existsSync(logFile) && fs.statSync(logFile).size > 256 * 1024) fs.renameSync(logFile, logFile + '.1');
                fs.appendFileSync(logFile, new Date().toISOString() + ' ' + l.toUpperCase() + ' ' + message + '\n');
            } catch (e) { /* the live stream still receives the log */ }
        };
    });
    console.log = log.info; console.info = log.info; console.warn = log.warn; console.error = log.error;
    // software path frames (renderer setting "software", or before the renderer is up): a few a second
    let softCv = null, softTimer = null, softT = 0;
    const flushSoft = () => {
        softTimer = null; softT = Date.now();
        const s = softCv; softCv = null;
        try { send({ t: 'soft', name: s.name, png: (Buffer.isBuffer(s.cv) ? s.cv : s.cv.png()).toString('base64') }); } catch (e) { log.warn('soft image: ' + e); }
    };
    const hu = headUnit(stage, {
        live: true, dataDir, log, closed: process.env.MGU_EMU_CLOSED === '1',
        image: (name, cv) => { softCv = { name, cv }; if (!softTimer) softTimer = setTimeout(flushSoft, Math.max(0, softT + 250 - Date.now())); return Promise.resolve(); },
    });
    const { spec, settings, ui } = hu;
    const values = () => Object.assign({}, settings.values);
    settings.onChange(() => send({ t: 'settings', values: values() }));
    hu.on('screens', (stack) => { send({ t: 'screens', stack }); focus(null); });
    hu.on('hmiscreen', (n) => send({ t: 'note', s: n === 'SETTINGS' ? 'The HMI\'s own settings screen opens here on the car: the panel has the settings.' : 'The HMI screen ' + n + ' is not drawn here.' }));
    send({ t: 'spec', spec: { id: spec.id, title: spec.title, version: spec.version, settings: spec.settings || [], screens: spec.screens || [], backBtnX: spec.backBtnX, hideBackBtn: spec.hideBackBtn }, values: values() });

    // the HMI's focus over the shown screen's buttons, for the controller while the app does not hold it
    let focused = null;
    const focusables = () => {
        const sc = (spec.screens || []).find((s) => s.name === hu.stack[hu.stack.length - 1]);
        if (!sc) return [];
        return sc.kind === 'canvas' ? (sc.buttons || []).map((b) => b[0]) : (sc.items || []).filter((i) => i[0] === 'button').map((i) => i[1]);
    };
    const focus = (id) => {
        if (id === focused) return;
        if (focused) ui.comp(focused).emit('focus', { value: false });
        focused = id;
        if (id) ui.comp(id).emit('focus', { value: true });
        send({ t: 'focus', id });
    };
    const ccuLast = { k: 0, pb: 0, df: 0 };
    const hmiCcu = (ev) => {
        const k = ev.frontRotaryEncoderOperation, d = ((k - ccuLast.k + 32768) & 0xffff) - 32768;
        const pressed = ev.pb && !ccuLast.pb, tilt = ev.df && ev.df !== ccuLast.df ? ev.df : 0;
        Object.assign(ccuLast, { k, pb: ev.pb, df: ev.df });
        const f = focusables();
        if (d && f.length) { const i = f.indexOf(focused); focus(f[Math.max(0, Math.min(f.length - 1, i < 0 ? 0 : i + d))]); }
        if (pressed && focused && f.indexOf(focused) >= 0) ui.comp(focused).emit('action', {});
        if (tilt === 10) back();
    };
    const back = () => {
        if (hu.display && hu.display.onBack) {
            try { if (hu.display.onBack()) return; } catch (e) { log.error('onBack', e); }
        }
        const top = hu.stack[hu.stack.length - 1];
        if (top) ui.close(top);
    };
    // a tap the renderer did not route to the app (no touch routing, or outside its claims): the HMI's own bar buttons
    // are under the kit's slim bar (display.js HMI.btn, barOff, barTop), so one under the tap is pressed, as the HMI does
    const { HMI } = require(path.join(hu.kitDir, 'display'));
    const hmiTap = (x, y) => {
        const d = hu.display, sc = d.screen;
        if (!sc || hu.stack[hu.stack.length - 1] !== sc.name || d.hmiBarHidden || y < HMI.barTop + 4) return;
        const b = d.buttons().find((q) => x >= q.x - d.barOff && x < q.x - d.barOff + q.w);
        if (b) { log.info('HMI: ' + b.id + ' tapped'); ui.comp(b.id).emit('action', {}); }
    };
    // the renderer's caps changed (touch routing): connect again now, as after the car's renderer restarted (the app
    // keeps its state; RenderClient's own retry would take 3 s)
    const reconnect = () => {
        const g = hu.display.gpu;
        if (!g || !g.sock) return;
        g.sock.once('close', () => setImmediate(() => {
            if (g.retry) { clearTimeout(g.retry); g.retry = null; }
            if (!g.closed && !g.sock) g.connect();
        }));
        g.sock.destroy();
    };

    // The cluster preview supplies fast samples directly. Other emulators keep their periodic replay.
    const S = Object.assign({}, SCALE, (spec.config && spec.config.scaling) || {});
    const raw = (k, v) => Math.round((v - (S[k].offset || 0)) / S[k].factor);
    let manual = null;
    const direct = process.env.CLUSTER_PREVIEW_DIRECT_SIGNALS === '1';
    function replay(v) {
        if (!v) return;
        const gear = v.gear === 'P' || v.gear === 'N' ? 'N_OR_P' : v.gear === 'R' ? 'R' : 'G' + String(v.gear).replace(/^[DM]/, '');
        hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: raw('rpm', v.rpm) });
        hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: raw('speed', v.speed) });
        hu.feed('de.bmw.infotainment.vehicle.CDS2', 'statusLongitudinalAccelerationMassCenter', { longitudinalAccelerationCentreOfGravity: raw('accel', v.gLong * 9.80665) });
        hu.feed('de.bmw.infotainment.vehicle.CDS2', 'statusLateralAccelerationMassCenter', { lateralAccelerationCentreOfGravity: raw('accel', v.gLat * 9.80665) });
        hu.feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', { temperatureEngineDrive: raw('temp', v.coolant), temperatureEngineOilDrive: raw('temp', v.oil) });
        hu.feed('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', { statusActualGearDrive: gear, statusActualStageDrive: /^[DM]/.test(v.gear) ? 'D' : v.gear });
        const torque = { actualValueTorqueCrankshaft: Math.min(raw('torque', v.torque), (S.torque.invalidFrom || 4095) - 1) };
        // The preview's custom builds can exceed the range of the real FES field.
        if (direct) torque.simulatedCrankTorqueNm = v.torque;
        hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2', torque);
        if (v.boost !== undefined)
            hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusSwitchDriveDynamicSport2', { displayBoostPressure: raw('boost', v.boost) });
        if (v.fuelL !== undefined || v.rangeKm !== undefined)
            hu.feed('de.bmw.infotainment.KombiIF', 'statusRangeTankStatus', { fluidLevelFuelTank: v.fuelL, range: v.rangeKm });
        if (v.ambient !== undefined)
            hu.feed('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: (v.ambient + 40) * 2 });
        // tyre pressures as 0.1 psi raws and temps as (F + 40) raws - psi pressures set psiSeen, so
        // the F scale is what the reader expects with them
        if (v.tyreP) hu.feed('de.bmw.infotainment.vehicle.TPMS', 'statusTyrePressure', {
            actualValuePressureTyreFLH: Math.round(v.tyreP.FL * 10), actualValuePressureTyreFRH: Math.round(v.tyreP.FR * 10),
            actualValuePressureTyreRLH: Math.round(v.tyreP.RL * 10), actualValuePressureTyreRRH: Math.round(v.tyreP.RR * 10),
        });
        if (v.tyreT) hu.feed('de.bmw.infotainment.vehicle.TPMS', 'statusTyreTemperature', {
            actualValueTemperatureTyreFLH: Math.round(v.tyreT.FL * 9 / 5 + 32 + 40), actualValueTemperatureTyreFRH: Math.round(v.tyreT.FR * 9 / 5 + 32 + 40),
            actualValueTemperatureTyreRLH: Math.round(v.tyreT.RL * 9 / 5 + 32 + 40), actualValueTemperatureTyreRRH: Math.round(v.tyreT.RR * 9 / 5 + 32 + 40),
        });
        // M Setup rows per system (1 = Comfort/Efficient, 2 = Sport, 3 = Sport+), enum names as the car sends them
        if (direct) hu.feed('de.bmw.infotainment.misc.MDrive', 'dataDisplayGearbox', {
            displayProgramGearbox: /^M/.test(v.gear) ? 'M_MINUS_PROGRAMM' : 0,
        });
        if (v.setup) {
            const cd = (l) => l === 3 ? 'SPORT_PLUS' : l === 2 ? 'SPORT' : 'KOMFORT';
            const mc = (l) => l === 3 ? 'SPORTPLUS' : l === 2 ? 'SPORT' : 'COMFORT';
            hu.feed('de.bmw.infotainment.misc.MDrive', 'controlDisplayMSystems', {
                controlDisplayEngineMode: cd(v.setup.engine), controlDisplayEPASMode: cd(v.setup.steering),
                controlDisplayElectronicDamperControlMode: cd(v.setup.chassis),
            });
            hu.feed('de.bmw.infotainment.misc.MDrive', 'statusMSystem', {
                qualifierFunctionBrakePedal: 'FUNKTION_VERFUEGBAR_AKTIV',
                statusBrakePedalSetup: 'KENNLINIE_' + Math.min(3, Math.max(1, v.setup.brake || 1)),
            });
            hu.feed('de.bmw.infotainment.misc.MDrive', 'statusMConfigurationMDrive', {
                statusMConfigurationENGMDrive: mc(v.setup.engine), statusMConfigurationEPSMDrive: mc(v.setup.steering),
                statusMConfigurationVDCMDrive: mc(v.setup.chassis),
                statusMConfigurationBRPDMDrive: 'KENNLINIE' + Math.min(3, Math.max(1, v.setup.brake || 1)),
                statusMConfigurationGRBMDrive: v.setup.gearbox || 'D1', statusMConfigurationDSCMDrive: 'DSC_ON',
            });
        }
        // TRIP DATA: an odometer in metres and the INDIVIDUAL counter in tenths.
        if (v.odo !== undefined)
            hu.feed('de.bmw.infrastructure.MileageSupreme', 'mileageSupreme', {
                mileageSupreme: Math.round(v.odo * 1000), qualifierMileageSupreme: 'EVENT_DATA_AVAILABLE',
            });
        if (v.tripDist !== undefined || v.tripAvg !== undefined)
            hu.feed('de.bmw.infotainment.resetlogic.ResetLogic3', 'bcDataAll', {
                activeResetLogic: 1,
                bcUnits: { tachoDigital: 'KILOMETERS' },
                bcData3: [{
                    resetOption: 'INDIVIDUAL',
                    counterDistance: v.tripDist == null ? 0xffffffff : Math.round(v.tripDist * 10),
                    speedAverage: v.tripAvg == null ? 0xffff : Math.round(v.tripAvg * 10),
                }],
            });
    }
    if (!direct) setInterval(() => replay(manual), 50);

    process.on('message', (m) => {
        if (m.t === 'set') settings.set(m.k, m.v);
        else if (m.t === 'bc') hu.emit('simulated-bc');
        else if (m.t === 'sig') {
            manual = m.mode === 'manual' ? m.v : null;
            if (m.v && typeof m.v.drive === 'string' && m.v.drive !== hu.simDriveMode) {
                hu.simDriveMode = m.v.drive;
                hu.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', {
                    actualValueModeDrivingExperience: m.v.drive || 'SIGNAL_UNBEFUELLT',
                });
            }
            if (m.v && typeof m.v.ambientOn === 'boolean' && typeof hu.simAmbient === 'function')
                hu.simAmbient(m.v.ambientOn, m.v.ambientSlot);
            const want = m.mode === 'manual' ? 'auto' : 'on';
            if (settings.get('demo') !== want) settings.set('demo', want);
            if (direct) replay(manual);
        } else if (m.t === 'ccu') {
            const e = m.ev;
            // FrontCCU as the SDK hands it over (enums by name); the HMI acts on it unless the app holds the controller
            hu.feed('de.bmw.infotainment.controlelements.FrontCCU', 'statusRotaryEncoderState', {
                frontSequenceNumberOperatingElement: e.seq, frontRotaryEncoderOperation: e.knob,
                frontRotaryEncoderPushButton: PUSH[e.pb] || 'KEINE_BETAETIGUNG', frontRotaryEncoderDeflection: DEFL[e.df] || 'MITTELSTELLUNG',
            }, false);
            if (!m.grabbed) hmiCcu({ frontRotaryEncoderOperation: e.knob, pb: e.pb, df: e.df });
        } else if (m.t === 'click') ui.comp(m.id).emit('action', {});
        else if (m.t === 'tap') hmiTap(Number(m.x), Number(m.y));
        else if (m.t === 'reconnect') reconnect();
        else if (m.t === 'hmi') {
            if (m.a === 'back') back();
            else if (m.a === 'home') ui.home();
            else if (m.a === 'open') ui.open(m.screen || hu.stack[hu.stack.length - 1] || (spec.screens[0] || {}).name);
        }
    });
    process.on('disconnect', () => process.exit(0));
    hu.start();
    send({ t: 'loaded' });              // the app's modules are read: dist/ may be rebuilt now
}

if (require.main === module) runLive(path.resolve(process.argv[2]), path.resolve(process.argv[3]));

module.exports = { headUnit };
