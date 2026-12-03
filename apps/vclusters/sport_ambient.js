'use strict';

const { Diag } = require('./kit/diag');
const { FactoryAmbient, isSlot } = require('./factory_ambient');

const BDC = 0x40;
const BUSES = [
    { read: [0xda, 0x5f], write: [0xda, 0x5e] },
    { read: [0xe3, 0xd1], write: [0xe3, 0xd1] },
];
const LEASE_S = 30;
const RENEW_MS = 12000;
const DISCOVERY_MS = 8000;
const WRITE_MS = 2500;
const APPLY_RETRY_MS = 1500;
const CACHE_MS = 15000;
const RELEASE_RETRY_MS = 750;
const FACTORY_RESTORE_RETRY_MS = 2500;

function foundLights(bus, response) {
    const modules = [];
    for (let i = 0; i < 26; i++) {
        const record = response.slice(3 + i * 10, 13 + i * 10);
        if (record.length !== 10 || !record[0] || record[0] === 0xff ||
            record[4] < 1 || record[4] > 100 || record.slice(6).some(Boolean)) continue;
        modules.push({ bus, nad: i + 1, brightness: record[4] });
    }
    return modules;
}

class SportAmbient {
    constructor(ctx, changed) {
        this.ctx = ctx;
        this.changed = changed || (() => {});
        this.buses = new Map();
        this.applied = new Map();
        this.factory = new FactoryAmbient(ctx);
        this.status = 'Off';
        this.applyRetry = RENEW_MS;
    }

    drive(mode) {
        if (this.mode === mode) return;
        this.mode = mode;
        this.sync();
    }

    want() {
        return this.enabled() && this.mode === 'sport';
    }

    factorySlot() {
        const slot = this.ctx.settings.get('sportAmbientFactorySlot');
        return isSlot(slot) ? slot : 0;
    }

    factoryTarget() { return this.want() ? this.factorySlot() : 0; }

    wantsModuleColour() { return this.want() && !this.factorySlot() && !this.factory.session; }

    async captureFactoryColour() {
        if (this.captureBusy) return;
        if (this.ctx.simulator) { this.setStatus('Read the BMW colour in the car'); return; }
        if (this.mode !== 'comfort' || this.applied.size || this.factory.session) {
            this.setStatus('Use COMFORT with BMW lighting restored to save a colour');
            return;
        }
        this.captureBusy = true;
        try {
            const slot = await this.factory.read();
            if (this.stopped || this.mode !== 'comfort' || this.applied.size || this.factory.session) return;
            if (!isSlot(slot)) { this.setStatus('Select a regular colour in BMW iDrive'); return; }
            this.ctx.settings.set('sportAmbientFactorySlot', slot);
            this.setStatus('BMW colour #' + slot + ' saved for SPORT');
        } catch (e) {
            this.ctx.log.warn('SPORT ambient BMW colour capture: ' + e.message);
            this.setStatus('BMW colour could not be read');
        } finally {
            this.captureBusy = false;
        }
    }

    enabled() { return !this.stopped && this.ctx.settings.get('sportAmbient'); }

    setStatus(status) {
        if (this.status === status) return;
        this.status = status;
        this.changed();
    }

    sync() {
        if (this.ctx.simulator) {
            const slot = this.factoryTarget();
            this.setStatus(this.want() ? (slot ? 'Simulator · BMW colour #' + slot : 'Simulator · red requested') : '');
            return;
        }
        clearTimeout(this.timer);
        this.pending = true;
        if (this.busy) return;
        this.busy = true;
        this.run().catch(e => {
            this.ctx.log.warn('SPORT ambient: ' + e);
            this.applyRetry = APPLY_RETRY_MS;
            this.setStatus(this.factory.session || this.factorySlot() ? 'BMW ambient colour status unavailable'
                : 'Ambient modules did not respond');
        }).then(() => {
            this.busy = false;
            if (this.pending) this.sync();
            else {
                const session = this.factory.session;
                let retry = 0;
                if (session && this.mode && this.factoryTarget() !== session.target) retry = FACTORY_RESTORE_RETRY_MS;
                else if (this.wantsModuleColour()) retry = this.applyRetry;
                else if (this.applied.size) retry = RELEASE_RETRY_MS;
                if (!retry) return;
                this.timer = setTimeout(() => this.sync(), retry);
                if (this.timer.unref) this.timer.unref();
            }
        });
    }

    request(service, did, payload, timeout) {
        return this.diag.physical(BDC, service, did.concat(payload), timeout,
            r => r[0] === service + 0x40 && r[1] === did[0] && r[2] === did[1] ||
                r[0] === 0x7f && r[1] === service, { maxRetries: 1, pendingTimeoutMs: timeout });
    }

    async discover(bus) {
        const cached = this.buses.get(bus);
        // Keep the OEM brightness snapshot while our override may be active.
        if (cached && (Date.now() - cached.at < CACHE_MS ||
            Array.from(this.applied.values()).some(light => light.bus === bus))) return cached.modules;
        try {
            const reply = await this.request(0x22, bus.read, [], DISCOVERY_MS);
            if (reply && reply[0] === 0x62) {
                const modules = foundLights(bus, reply);
                if (modules.length) this.buses.set(bus, { at: Date.now(), modules });
                else this.buses.delete(bus);
                return modules;
            }
            if (reply && reply[2] === 0x31) {
                this.buses.set(bus, { at: Date.now(), modules: [] });
                return [];
            }
        } catch (e) { this.ctx.log.warn('SPORT ambient discovery: ' + e); }
        return cached ? cached.modules : [];
    }

    async apply(light) {
        const key = BUSES.indexOf(light.bus) + '/' + light.nad;
        const previous = this.applied.get(key);
        // A missing reply does not rule out an applied override.
        this.applied.set(key, Object.assign({ expires: Date.now() + LEASE_S * 1000 + 5000 }, light));
        try {
            const reply = await this.request(0x2e, light.bus.write, [light.nad, 1, light.brightness, 254, 0, 0, LEASE_S], WRITE_MS);
            if (reply && reply[0] === 0x6e) return true;
            if (reply) {
                if (previous) this.applied.set(key, previous);
                else this.applied.delete(key);
            }
        } catch (e) { this.ctx.log.warn('SPORT ambient colour: ' + e); }
        return false;
    }

    async release() {
        for (const [key, light] of this.applied) {
            if (this.wantsModuleColour()) return;
            if (Date.now() >= light.expires) { this.applied.delete(key); continue; }
            try {
                const reply = await this.request(0x2e, light.bus.write, [light.nad, 0, 0, 0, 0, 0, 0], WRITE_MS);
                if (reply && reply[0] === 0x6e) this.applied.delete(key);
            } catch (e) { this.ctx.log.warn('SPORT ambient release: ' + e); }
        }
    }

    async run() {
        this.pending = false;
        if (!this.mode && !this.stopped) return;
        const slot = this.factorySlot();
        const session = this.factory.session;
        let restored;
        if (session && this.factoryTarget() !== session.target) {
            restored = await this.factory.restore(() => this.factoryTarget() !== session.target);
            if (restored) this.setStatus(restored);
            if (this.factory.session || this.pending) return;
        }
        if (slot) {
            if (this.applied.size) await this.release();
            if (this.applied.size) { this.setStatus('Restoring BMW lighting'); return; }
            if (this.pending) return;
            if (this.factoryTarget() === slot) {
                const status = await this.factory.apply(slot, () => this.factoryTarget() === slot);
                if (status && this.factoryTarget() === slot) this.setStatus(status);
            } else if (!restored) {
                this.setStatus((this.enabled() ? 'Ready' : 'Off') + ' · BMW colour #' + slot + ' saved');
            }
            return;
        }
        await this.runModules();
    }

    async runModules() {
        const sport = this.wantsModuleColour();
        if (!sport) {
            if (this.applied.size) await this.release();
            if (this.wantsModuleColour()) return;
            this.setStatus(this.applied.size ? 'Restoring BMW lighting'
                : this.enabled() ? 'Ready · BMW lighting' : 'Off · BMW lighting');
            if (!this.enabled() || this.applied.size || this.factorySlot()) return;
        }

        if (!this.diag || !this.diag.p) {
            this.diag = await new Diag(this.ctx.signals, this.ctx.log).init();
            if (!this.diag.p) throw new Error('Diagnostic link unavailable');
        }
        let confirmed = 0, total = 0;
        for (const bus of BUSES) {
            if (!this.enabled() || this.factorySlot() || this.wantsModuleColour() !== sport) return;
            const modules = await this.discover(bus);
            if (!sport) continue;
            total += modules.length;
            // A group write may be acknowledged without changing the LEDs.
            for (const light of modules) {
                if (!this.wantsModuleColour()) return;
                if (await this.apply(light)) confirmed++;
            }
        }
        if (!sport) return;
        this.applyRetry = confirmed ? RENEW_MS : APPLY_RETRY_MS;
        if (!this.wantsModuleColour()) return;
        this.setStatus(confirmed ? 'Red requested · ' + confirmed + ' / ' + total + ' lights acknowledged'
            : 'No active RGB lights confirmed');
    }

    stop() {
        this.stopped = true;
        this.sync();
    }
}

module.exports = SportAmbient;
