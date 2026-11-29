'use strict';
/**
 * VLights - welcome light shows on the car's own lamps, through the body controller's
 * workshop light functions (BDC 0x40). Parked only. Style: the VClusters settings page.
 *
 * The welcome show plays when the engine starts (rpm crosses 500) while armed; the
 * parked check is the car's own speed signal. See lamps.js for the UDS side.
 */
const mgu = require('./kit/mgu');
const { Diag } = require('./kit/diag');
const { Lamps } = require('./lamps');
const Page = require('./page');

const CDS = 'de.bmw.infotainment.vehicle.CDS';
const VEHICLE2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const SPEED_K = 0.015625;            // statusCarSpeed2 raw -> km/h (as performance's scaling)
const PARKED_KMH = 3;
const SPEED_STALE_MS = 4000;
const ENGINE_OFF_RPM = 500;
// after one welcome show, the next needs the engine off for this long first
const REARM_MS = 20000;

function finite(v) { return typeof v === 'number' && isFinite(v); }

mgu.run({
    async start(ctx) {
        const { settings, log } = ctx;
        const watches = [];
        const state = {
            rpm: null, rpmAt: 0,
            speed: null, speedAt: 0,
            engineWas: false, lastWelcome: 0,
            diagReady: false,
        };

        /* ---------- the diagnostic link ---------- */
        const diag = new Diag(ctx.signals, log);
        Promise.resolve(diag.init()).then(() => { state.diagReady = !!(diag.p); })
            .catch((e) => log.warn('diag link: ' + e));

        /* ---------- the lamps ---------- */
        const parked = () => {
            if (!finite(state.speed) || Date.now() - state.speedAt > SPEED_STALE_MS) return true; // unknown: don't block
            return state.speed <= PARKED_KMH;
        };
        const allowed = () => {
            if (settings.get('armed') !== true) return 'the master switch is off';
            if (!parked()) return 'the car is moving';
            return null;
        };
        const lamps = new Lamps({ diag, log, allowed });
        const play = (name) => lamps.play(name, settings.get('showSpeed'));
        const stop = () => lamps.stop();

        /* ---------- the welcome trigger: rpm crosses 500 while armed ---------- */
        function setRpm(payload) {
            const raw = payload && payload.actualValueRPMEngineCrankshaft;
            if (!finite(raw) || raw === 65535) return;
            const rpm = raw * 0.25;
            state.rpm = rpm; state.rpmAt = Date.now();
            const running = rpm >= ENGINE_OFF_RPM;
            if (running && !state.engineWas) {
                state.engineWas = true;
                if (settings.get('armed') === true && settings.get('welcomeOn') === true
                    && Date.now() - state.lastWelcome > REARM_MS && !lamps.playing && !allowed()) {
                    state.lastWelcome = Date.now();
                    log.info('vlights: engine started - welcome show');
                    play('welcome');
                }
            } else if (!running) state.engineWas = false;
        }
        function setSpeed(payload) {
            const raw = payload && payload.speedVehicleCentreOfGravity;
            if (!finite(raw) || raw === 65535) return;
            state.speed = raw * SPEED_K; state.speedAt = Date.now();
            // a show never outlives a moving car
            if (state.speed > PARKED_KMH && lamps.playing) { lamps.stop(); log.info('vlights: car moving - show stopped'); }
        }
        watches.push(await ctx.signals.watch(CDS, '1', { statusEngineSpeed2: setRpm }, log)
            .catch((e) => { log.warn('CDS watch: ' + e); return null; }));
        watches.push(await ctx.signals.watch(VEHICLE2, '1', { statusCarSpeed2: setSpeed }, log)
            .catch((e) => { log.warn('Vehicle2 watch: ' + e); return null; }));

        /* ---------- the page ---------- */
        const demo = () => {
            const d = settings.get('demo');
            return d === 'on' || (d !== 'off' && !state.diagReady);
        };
        const core = {
            get: (k) => settings.get(k),
            set: (k, v) => settings.set(k, v),
            lamps, parked, demo, play, stop,
            engineOn: () => finite(state.rpm) && state.rpm >= ENGINE_OFF_RPM,
        };
        const page = new Page(ctx, core, { tabs: ['welcome', 'shows', 'settings'] });
        page.start();

        if (ctx.app && typeof ctx.app.on === 'function') ctx.app.on('shutdown', () => {
            lamps.stop();
            for (const w of watches) { try { w && w.shutdown && w.shutdown(); } catch (e) { /* leave it */ } }
        });
    },
});
