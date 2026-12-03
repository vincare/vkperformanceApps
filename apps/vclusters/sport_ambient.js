'use strict';

const { Diag } = require('./kit/diag');
const { FactoryAmbientRecovery, RECOVERY_RETRY_MS } = require('./factory_ambient');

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
const CACHE_MS = 45000;
const WARM_REFRESH_MS = 30000;
const RELEASE_RETRY_MS = 750;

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
        this.factoryRecovery = new FactoryAmbientRecovery(ctx);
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

    enabled() { return !this.stopped && this.ctx.settings.get('sportAmbient'); }

    setStatus(status) {
        if (this.status === status) return;
        this.status = status;
        this.changed();
    }

    sync() {
        if (this.ctx.simulator) {
            this.setStatus(this.want() ? 'Simulator · red requested' : '');
            return;
        }
        clearTimeout(this.timer);
        if (this.want()) {
            if (!this.requestedAt) this.requestedAt = Date.now();
        } else {
            this.requestedAt = null;
            this.acknowledgements = null;
        }
        this.pending = true;
        if (this.busy) return;
        this.busy = true;
        this.run().catch(e => {
            this.ctx.log.warn('SPORT ambient: ' + e);
            this.applyRetry = APPLY_RETRY_MS;
            this.setStatus('Ambient modules did not respond');
        }).then(() => {
            this.busy = false;
            if (this.pending) this.sync();
            else if (this.want() || this.applied.size) {
                this.timer = setTimeout(() => this.sync(), this.want() ? this.applyRetry : RELEASE_RETRY_MS);
                if (this.timer.unref) this.timer.unref();
            } else if (this.factoryRecovery.canRetry() || (this.enabled() && this.mode)) {
                const delay = this.factoryRecovery.canRetry() ? RECOVERY_RETRY_MS : WARM_REFRESH_MS;
                this.timer = setTimeout(() => this.sync(), delay);
                if (this.timer.unref) this.timer.unref();
            }
        });
    }

    request(service, did, payload, timeout) {
        return this.diag.physical(BDC, service, did.concat(payload), timeout,
            r => r[0] === service + 0x40 && r[1] === did[0] && r[2] === did[1] ||
                r[0] === 0x7f && r[1] === service, { maxRetries: 1, pendingTimeoutMs: timeout });
    }

    cached(bus, maxAge = CACHE_MS) {
        const cached = this.buses.get(bus);
        // Keep the OEM brightness snapshot while our override may be active.
        return cached && (Date.now() - cached.at < maxAge ||
            Array.from(this.applied.values()).some(light => light.bus === bus)) ? cached : null;
    }

    async discover(bus, maxAge) {
        const cached = this.cached(bus, maxAge);
        if (cached) return cached.modules;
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
        const recent = this.cached(bus);
        return recent ? recent.modules : [];
    }

    async apply(light) {
        const key = BUSES.indexOf(light.bus) + '/' + light.nad;
        const previous = this.applied.get(key);
        if (previous && previous.brightness === light.brightness && previous.confirmedAt != null &&
            Date.now() - previous.confirmedAt < RENEW_MS) return true;
        // A missing reply does not rule out an applied override.
        const attempt = Object.assign({ expires: Date.now() + LEASE_S * 1000 + 5000 }, light);
        this.applied.set(key, attempt);
        try {
            const reply = await this.request(0x2e, light.bus.write, [light.nad, 1, light.brightness, 254, 0, 0, LEASE_S], WRITE_MS);
            if (reply && reply[0] === 0x6e) {
                attempt.confirmedAt = Date.now();
                return true;
            }
            if (reply) {
                if (previous) this.applied.set(key, previous);
                else this.applied.delete(key);
            }
        } catch (e) { this.ctx.log.warn('SPORT ambient colour: ' + e); }
        return false;
    }

    async release() {
        for (const [key, light] of this.applied) {
            if (this.want()) return;
            if (Date.now() >= light.expires) { this.applied.delete(key); continue; }
            // A release may take effect even if its acknowledgement is lost.
            // Reapply this light if SPORT returns while the release is underway.
            light.confirmedAt = null;
            try {
                const reply = await this.request(0x2e, light.bus.write, [light.nad, 0, 0, 0, 0, 0, 0], WRITE_MS);
                if (reply && reply[0] === 0x6e) this.applied.delete(key);
            } catch (e) { this.ctx.log.warn('SPORT ambient release: ' + e); }
        }
    }

    async run() {
        this.pending = false;
        // A 1.1.98 factory override may have survived an update in SPORT.
        // Recover it before issuing custom colour commands to the modules.
        if (!this.applied.size && this.factoryRecovery.canRetry()) await this.factoryRecovery.restore();
        const sport = this.want();
        if (!sport) {
            if (this.applied.size) await this.release();
            if (this.want()) return;
            this.setStatus(this.applied.size ? 'Restoring BMW lighting'
                : this.enabled() ? 'Ready · BMW lighting' : 'Off · BMW lighting');
            if (!this.enabled() || !this.mode || this.applied.size) return;
        }

        if (!this.diag || !this.diag.p) {
            this.diag = await new Diag(this.ctx.signals, this.ctx.log).init();
            this.diag.quiet = true;
            if (!this.diag.p) throw new Error('Diagnostic link unavailable');
        }
        let confirmed = 0, total = 0, firstAck = null;
        const batchAt = Date.now();
        const requestedAt = this.requestedAt || batchAt;
        const buses = sport ? BUSES.slice().sort((a, b) => Number(!!this.cached(b)) - Number(!!this.cached(a))) : BUSES;
        for (const bus of buses) {
            if (!this.enabled() || this.want() !== sport) return;
            const modules = await this.discover(bus, sport ? CACHE_MS : WARM_REFRESH_MS);
            if (!sport) continue;
            total += modules.length;
            // A group write may be acknowledged without changing the LEDs.
            for (const light of modules) {
                if (!this.want()) return;
                if (await this.apply(light)) {
                    if (firstAck === null) firstAck = Date.now() - requestedAt;
                    confirmed++;
                }
            }
        }
        if (!sport) return;
        this.applyRetry = confirmed && confirmed === total ? RENEW_MS : APPLY_RETRY_MS;
        if (!this.want()) return;
        const acknowledgements = confirmed + '/' + total;
        if (acknowledgements !== this.acknowledgements) {
            this.acknowledgements = acknowledgements;
            this.ctx.log.info('SPORT ambient: ' + acknowledgements + ' lights acknowledged' +
                (firstAck === null ? '' : ', first after ' + firstAck + ' ms, batch ' + (Date.now() - batchAt) + ' ms'));
        }
        this.setStatus(confirmed ? 'Red requested · ' + confirmed + ' / ' + total + ' lights acknowledged'
            : 'No active RGB lights confirmed');
    }

    stop() {
        this.stopped = true;
        this.sync();
    }
}

module.exports = SportAmbient;
