'use strict';

const { Diag } = require('./kit/diag');

const BDC = 0x40;
const BUSES = [
    { read: [0xda, 0x5f], write: [0xda, 0x5e] },
    { read: [0xe3, 0xd1], write: [0xe3, 0xd1] },
];
const LEASE_S = 30;
const RENEW_MS = 12000;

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
        this.modules = [];
        this.applied = new Map();
        this.status = 'Off';
    }

    drive(mode) {
        if (this.mode === mode) return;
        this.mode = mode;
        this.sync();
    }

    want() {
        return !this.stopped && this.ctx.settings.get('sportAmbient') && this.mode === 'sport';
    }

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
            else if (!this.stopped && (this.want() || this.applied.size)) {
                this.timer = setTimeout(() => this.sync(), RENEW_MS);
                if (this.timer.unref) this.timer.unref();
            }
        });
    }

    async request(service, did, payload, timeout) {
        const reply = await this.diag.physical(BDC, service, did.concat(payload), timeout,
            r => r[0] === service + 0x40 && r[1] === did[0] && r[2] === did[1] ||
                r[0] === 0x7f && r[1] === service, { maxRetries: 1, pendingTimeoutMs: timeout });
        return reply && reply[0] === service + 0x40 ? reply : null;
    }

    async run() {
        this.pending = false;
        if (!this.want()) {
            this.modules = [];
            for (const [key, light] of this.applied) {
                if (Date.now() >= light.expires) { this.applied.delete(key); continue; }
                try {
                    if (!await this.request(0x2e, light.bus.write, [light.nad, 0, 0, 0, 0, 0, 0], 2500)) continue;
                    this.applied.delete(key);
                } catch (e) { this.ctx.log.warn('SPORT ambient release: ' + e); }
            }
            this.setStatus(this.applied.size ? 'BMW lighting returns as the temporary colour expires'
                : this.ctx.settings.get('sportAmbient') ? 'Ready · BMW lighting' : 'Off · BMW lighting');
            return;
        }

        if (!this.diag || !this.diag.p) {
            this.diag = await new Diag(this.ctx.signals, this.ctx.log).init();
            if (!this.diag.p) throw new Error('Diagnostic link unavailable');
        }
        if (!this.modules.length) {
            this.setStatus('Checking active cabin lights');
            for (const bus of BUSES) {
                if (!this.want()) return;
                try {
                    const reply = await this.request(0x22, bus.read, [], 8000);
                    if (reply) this.modules.push(...foundLights(bus, reply));
                } catch (e) { this.ctx.log.warn('SPORT ambient discovery: ' + e); }
            }
        }
        let confirmed = 0;
        for (const light of this.modules) {
            if (!this.want()) return;
            // Include timed-out writes in release: the ECU might have applied one before the reply was lost.
            const key = BUSES.indexOf(light.bus) + '/' + light.nad;
            this.applied.set(key, Object.assign({ expires: Date.now() + LEASE_S * 1000 + 5000 }, light));
            try {
                if (await this.request(0x2e, light.bus.write, [light.nad, 1, light.brightness, 254, 0, 0, LEASE_S], 2500)) confirmed++;
            } catch (e) { this.ctx.log.warn('SPORT ambient colour: ' + e); }
        }
        this.setStatus(confirmed ? 'Red requested · ' + confirmed + ' / ' + this.modules.length + ' lights confirmed'
            : 'No active RGB lights confirmed');
    }

    stop() {
        this.stopped = true;
        this.sync();
    }
}

module.exports = SportAmbient;
