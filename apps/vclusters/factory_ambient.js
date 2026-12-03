'use strict';

const fs = require('fs');
const path = require('path');

const IFACE = 'de.bmw.infotainment.misc.ComfortFunctionIuK';
const STATUS = 'statusAmbientLightInteriorColour';
const CONTROL = 'ambientLightInteriorColour';
const MENU = 'statusMenuAmbientePanoramicRoofInteriorLighting';
const CONFIRM_DELAYS = [0, 180, 400, 800];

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

class FactoryAmbient {
    constructor(ctx, delay = ms => new Promise(resolve => setTimeout(resolve, ms))) {
        this.ctx = ctx;
        this.delay = delay;
        this.file = path.join(ctx.dataDir || '.', 'sport-ambient-restore.json');
        this.session = null;
        if (ctx.simulator) return;
        try {
            const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            if (!saved || !isSlot(saved.previous) || !isSlot(saved.target) || saved.previous === saved.target) {
                throw new Error('Invalid saved BMW ambient colours');
            }
            this.session = saved;
        } catch (e) {
            if (e.code !== 'ENOENT') {
                this.storageFailed = true;
                ctx.log.warn('SPORT ambient recovery: ' + e.message);
            }
        }
    }

    save(session) {
        const temporary = this.file + '.' + process.pid + '.tmp';
        fs.writeFileSync(temporary, JSON.stringify(session), { mode: 0o600 });
        fs.renameSync(temporary, this.file);
        this.session = session;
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

    async apply(target, stillSport) {
        if (this.storageFailed) return 'BMW colour recovery file unavailable';
        const before = await this.read();
        if (!stillSport()) return '';
        if (this.session) {
            if (before === target) return 'BMW colour #' + target + ' confirmed';
            if (before !== null) this.clear();
            return before === null ? 'SPORT colour awaiting BMW status' : 'Current BMW colour kept';
        }
        if (!isSlot(before)) return 'Select a regular BMW colour before SPORT';
        if (before === target) return 'BMW colour #' + target + ' already active';
        // Save before sending to recover the previous colour on the next app start.
        this.save({ previous: before, target });
        await this.write(target);
        const observed = await this.confirm(target, before);
        if (observed === target) {
            this.ctx.log.info('SPORT ambient: BMW colour #' + target + ' confirmed; previous #' + before);
            return 'BMW colour #' + target + ' confirmed';
        }
        if (observed !== null && observed !== before) this.clear();
        return 'BMW SPORT colour not confirmed';
    }

    async restore(stillLeaving) {
        const { target, previous } = this.session;
        const current = await this.read();
        if (!stillLeaving()) return '';
        if (current === null) return 'Waiting to restore BMW colour';
        if (current !== target) {
            // Preserve a colour selected in iDrive while SPORT was active.
            this.clear();
            return 'Current BMW colour kept';
        }
        await this.write(previous);
        const observed = await this.confirm(previous, target);
        if (observed === null || observed === target) return 'Waiting to restore BMW colour';
        this.clear();
        if (observed !== previous) return 'Current BMW colour kept';
        this.ctx.log.info('SPORT ambient: BMW colour #' + previous + ' restored');
        return 'BMW colour #' + previous + ' restored';
    }
}

module.exports = { FactoryAmbient, isSlot };
