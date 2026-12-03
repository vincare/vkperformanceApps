'use strict';

const fs = require('fs');
const path = require('path');

const IFACE = 'de.bmw.infotainment.misc.ComfortFunctionIuK';
const STATUS = 'statusAmbientLightInteriorColour';
const CONTROL = 'ambientLightInteriorColour';
const MENU = 'statusMenuAmbientePanoramicRoofInteriorLighting';
const CONFIRM_DELAYS = [0, 180, 400, 800];
const RECOVERY_RETRY_MS = 5000;
const MAX_ATTEMPTS = 4;

function isSlot(value) { return Number.isInteger(value) && value >= 1 && value <= 12; }

function colourOf(status) {
    const value = status && status[MENU];
    if (Number.isInteger(value) && value >= 0 && value <= 14) return value;
    const match = /^FARBAUSWAHL_(\d+)$/.exec(String(value));
    if (match && isSlot(Number(match[1]))) return Number(match[1]);
    if (value === 'AMBIENTEBELEUCHTUNG_AUS') return 0;
    if (value === 'INDIVIDUALMODUS') return 13;
    if (value === 'KOPPLUNG_AN_FES') return 14;
    return null;
}

function request(slot) {
    return {
        controlMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_' + slot,
        controlModeAmbientePanoramicRoofInteriorLighting: 'SIGNAL_UNBEFUELLT',
        controlDynamicInteriorLighting: 'SIGNAL_UNBEFUELLT',
        controlDynamicAmbienteInteriorLighting: 'SIGNAL_UNBEFUELLT',
        controlHueInteriorLighting: 4095,
        controlHueValueLayer1IndividualGroup: 255,
        controlHueValueLayer2IndividualGroup: 255,
        controlHueValueLayer3IndividualGroup: 255,
        controlBrightnessValueBrightnessOffsetAmbientePanoramicRoofInteriorLighting: 255,
    };
}

class FactoryAmbientRecovery {
    constructor(ctx, delay = ms => new Promise(resolve => setTimeout(resolve, ms))) {
        this.ctx = ctx;
        this.delay = delay;
        this.file = path.join(ctx.dataDir || '.', 'sport-ambient-restore.json');
        this.session = null;
        this.attempts = 0;
        this.nextAttempt = 0;
        if (ctx.simulator) return;
        try {
            const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            if (!saved || !isSlot(saved.previous) || !isSlot(saved.target) || saved.previous === saved.target) {
                throw new Error('Invalid saved BMW ambient colours');
            }
            this.session = saved;
        } catch (e) {
            if (e.code !== 'ENOENT') {
                ctx.log.warn('SPORT ambient recovery: ' + e.message);
            }
        }
    }

    clear() {
        try { fs.unlinkSync(this.file); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
        this.session = null;
    }

    async read() {
        if (!this.proxy) {
            this.proxy = this.ctx.signals.proxy(IFACE, '1').catch(e => {
                this.proxy = null;
                throw e;
            });
        }
        const proxy = await this.proxy;
        return colourOf(await proxy.getValue(STATUS, 2200));
    }

    async confirm(target, previous) {
        let current;
        for (const ms of CONFIRM_DELAYS) {
            if (ms) await this.delay(ms);
            current = await this.read();
            if (current !== null && (current === target || current !== previous)) break;
        }
        return current;
    }

    async write(slot) {
        try {
            await this.ctx.signals.set(await this.proxy, CONTROL, request(slot), 3000);
        } catch (e) {
            // A timed-out setter can still take effect. Verify with a fresh getter.
            this.ctx.log.warn('SPORT ambient BMW colour request: ' + e.message);
        }
    }

    canRetry() { return !!this.session && this.attempts < MAX_ATTEMPTS; }

    async restore() {
        if (!this.canRetry() || Date.now() < this.nextAttempt) return;
        this.attempts++;
        this.nextAttempt = Date.now() + RECOVERY_RETRY_MS;
        try {
            const { target, previous } = this.session;
            const current = await this.read();
            if (current === null) throw new Error('BMW colour status unavailable');
            if (current !== target) {
                // Preserve a colour selected manually after the 1.1.98 override.
                this.clear();
                return;
            }
            await this.write(previous);
            const observed = await this.confirm(previous, target);
            if (observed === null || observed === target) throw new Error('previous BMW colour not confirmed');
            this.clear();
            if (observed === previous) this.ctx.log.info('SPORT ambient: BMW colour #' + previous + ' restored after update');
        } catch (e) {
            this.ctx.log.warn('SPORT ambient 1.1.98 recovery: ' + e.message);
        }
    }
}

module.exports = { FactoryAmbientRecovery, RECOVERY_RETRY_MS };
