'use strict';

const { Diag } = require('./kit/diag');

const BDC = 0x40;
const BUSES = [
    { read: [0xda, 0x5f], write: [0xda, 0x5e] },
    { read: [0xe3, 0xd1], write: [0xe3, 0xd1] },
];
const LEASE_S = 30;
const RENEW_MS = 12000;
const DISCOVERY_MS = 800;
const WRITE_MS = 450;
const CACHE_MS = 15000;
const RELEASE_RETRY_MS = 750;

function foundLights(bus, response) {
    const modules = [];
    let canGroup = response.length >= 263;
    for (let i = 0; i < 26; i++) {
        const record = response.slice(3 + i * 10, 13 + i * 10);
        if (record.length !== 10 || record[0] === 0xff || !record.some(Boolean)) continue;
        if (!record[0] || record[4] < 1 || record[4] > 100 || record.slice(6).some(Boolean)) {
            canGroup = false;
            continue;
        }
        modules.push({ bus, nad: i + 1, brightness: record[4] });
    }
    if (canGroup && modules.length > 1 && modules.every(light => light.brightness === modules[0].brightness)) {
        return { modules, group: { bus, nad: 0, brightness: modules[0].brightness, size: modules.length } };
    }
    return { modules };
}

class SportAmbient {
    constructor(ctx, changed) {
        this.ctx = ctx;
        this.changed = changed || (() => {});
        this.buses = new Map();
        this.individualOnly = new Set();
        this.applied = new Map();
        this.status = 'Off';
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
        this.pending = true;
        if (this.busy) return;
        this.busy = true;
        this.run().catch(e => {
            this.ctx.log.warn('SPORT ambient: ' + e);
            this.setStatus('Ambient modules did not respond');
        }).then(() => {
            this.busy = false;
            if (this.pending) this.sync();
            else if (this.want() || this.applied.size) {
                this.timer = setTimeout(() => this.sync(), this.want() ? RENEW_MS : RELEASE_RETRY_MS);
                if (this.timer.unref) this.timer.unref();
            }
        });
    }

    async request(service, did, payload, timeout) {
        return this.diag.physical(BDC, service, did.concat(payload), timeout,
            r => r[0] === service + 0x40 && r[1] === did[0] && r[2] === did[1] ||
                r[0] === 0x7f && r[1] === service, {
                maxRetries: 1, retryBaseMs: 40, callTimeoutMs: timeout,
                pendingTimeoutMs: timeout, hardTimeoutMs: timeout * 2,
            });
    }

    async discover(sport) {
        for (const bus of BUSES) {
            if (!this.enabled() || this.want() !== sport) return;
            const cached = this.buses.get(bus);
            // While an override may be active, its brightness is no longer an OEM reading.
            if (cached && (Date.now() - cached.at < CACHE_MS ||
                Array.from(this.applied.values()).some(light => light.bus === bus))) continue;
            try {
                const reply = await this.request(0x22, bus.read, [], DISCOVERY_MS);
                if (reply && reply[0] === 0x62) {
                    this.buses.set(bus, Object.assign({ at: Date.now() }, foundLights(bus, reply)));
                } else if (reply && reply[2] === 0x31) {
                    this.buses.set(bus, { at: Date.now(), modules: [] });
                }
            } catch (e) { this.ctx.log.warn('SPORT ambient discovery: ' + e); }
        }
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
                if (light.nad === 0 && (reply[2] === 0x12 || reply[2] === 0x31)) this.individualOnly.add(light.bus);
            }
        } catch (e) { this.ctx.log.warn('SPORT ambient colour: ' + e); }
        return false;
    }

    async release() {
        for (const [key, light] of this.applied) {
            if (this.want()) return;
            if (Date.now() >= light.expires) { this.applied.delete(key); continue; }
            try {
                const reply = await this.request(0x2e, light.bus.write, [light.nad, 0, 0, 0, 0, 0, 0], WRITE_MS);
                if (reply && reply[0] === 0x6e) {
                    this.applied.delete(key);
                } else if (light.nad === 0 && reply && (reply[2] === 0x12 || reply[2] === 0x31)) {
                    const found = this.buses.get(light.bus);
                    const busIndex = BUSES.indexOf(light.bus);
                    for (const module of found.modules) {
                        const moduleKey = busIndex + '/' + module.nad;
                        if (!this.applied.has(moduleKey)) {
                            this.applied.set(moduleKey, Object.assign({ expires: light.expires }, module));
                        }
                    }
                    this.applied.delete(key);
                    this.individualOnly.add(light.bus);
                }
            } catch (e) { this.ctx.log.warn('SPORT ambient release: ' + e); }
        }
    }

    async run() {
        this.pending = false;
        const sport = this.want();
        if (!sport) {
            if (this.applied.size) await this.release();
            if (this.want()) return;
            this.setStatus(this.applied.size ? 'Restoring BMW lighting'
                : this.enabled() ? 'Ready · BMW lighting' : 'Off · BMW lighting');
            if (!this.enabled() || this.applied.size) return;
        }

        if (!this.diag || !this.diag.p) {
            this.diag = await new Diag(this.ctx.signals, this.ctx.log).init();
            if (!this.diag.p) throw new Error('Diagnostic link unavailable');
        }
        await this.discover(sport);
        if (!sport) return;

        let confirmed = 0, total = 0;
        for (const bus of BUSES) {
            if (!this.want()) return;
            const found = this.buses.get(bus);
            if (!found) continue;
            total += found.modules.length;
            if (found.group && !this.individualOnly.has(bus)) {
                if (await this.apply(found.group)) confirmed += found.group.size;
                if (!this.individualOnly.has(bus)) continue;
            }
            for (const light of found.modules) {
                if (!this.want()) return;
                if (await this.apply(light)) confirmed++;
            }
        }
        if (!this.want()) return;
        this.setStatus(confirmed ? 'Red requested · ' + confirmed + ' / ' + total + ' lights acknowledged'
            : 'No active RGB lights confirmed');
    }

    stop() {
        this.stopped = true;
        this.sync();
    }
}

module.exports = SportAmbient;
