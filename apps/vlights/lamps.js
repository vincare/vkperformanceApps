'use strict';
/**
 * lamps.js - the outside lamps through the body controller's workshop light functions (the same
 * UDS writes the dealer's tester uses), adapted from p96_lights/strobe.js for VLights.
 *
 *   10 03            extended diagnostic session on the BDC (0x40)
 *   2E D542 00 <fn>  write a light function for ticks x 10 ms (3..15, never past 150 ms lit, so a
 *                    lamp can never stay on if the app dies mid-show - the BDC extinguishes it)
 *   ..same, ticks 0  the function off again, at the end for every function the show used
 *   10 01            back to the default session: the lamps are the car's again
 *
 * One function lights per request and the head unit's transport takes one request at a time
 * (~200 ms each), so a "pair" is two quick writes in a row and a show is a chase of single
 * flashes. While a show runs, allowed() is asked before every step - the car moving, the
 * master switch off, or the 30 s hard cap end it. The session drops by itself a few seconds
 * after the last request, so nothing needs a keep-alive for shows this short.
 *
 *   const lamps = new Lamps({ diag, log, allowed });
 *   lamps.play('welcome')   lamps.stop()   lamps.playing   lamps.note   lamps.on('change', fn)
 */
const EventEmitter = require('events');
const { replyTo } = require('./kit/diag');

const BDC = 0x40;
const FN = [0xD5, 0x42];                                 // TAB_LAMPEN_FUNKTION
const F = {
    high: 0x05, indL: 0x06, indR: 0x07, fog: 0x08, cornL: 0x09, cornR: 0x0A,
    brake: 0x0C, ess: 0x0D, rearFog: 0x0E, reverse: 0x0F, parkL: 0x10, parkR: 0x11,
};
const FLASH = { fast: { on: 8, gap: 0 }, normal: { on: 12, gap: 120 }, slow: { on: 15, gap: 350 } };
const MAX_MS = 30000;                                    // hard cap, whatever the show asked for
// the welcome sweep: the parking lights wake, the indicators chase out and back, the cornering
// lights follow, a high-beam wink, the brake light bows, and the parking lights settle back on.
const WELCOME = ['parkL', 'parkR', 'indL', 'indR', 'indL', 'indR', 'cornL', 'cornR', 'high', 'brake', 'parkL', 'parkR'];
// every function the body controller offers, in turn (the party cycle)
const PARTY = ['high', 'cornL', 'cornR', 'fog', 'indL', 'indR', 'parkL', 'parkR', 'brake', 'reverse', 'rearFog', 'ess'];
const SHOWS = {
    welcome: { seq: WELCOME, ms: 9000, label: 'Welcome' },
    party: { seq: PARTY, ms: 15000, label: 'Party' },
    police: { seq: ['high', 'high', 'high', 'high', 'pause', 'pause'], ms: 15000, label: 'Police' },
    alternate: { seq: ['cornL', 'cornR'], ms: 15000, label: 'Alternate' },
    flash: { seq: ['high', 'fog'], ms: 15000, label: 'Flash' },
};
const SHOW_NAMES = { welcome: 'Welcome', party: 'Party', police: 'Police', alternate: 'Alternate', flash: 'Flash' };

const hex = (b) => (b || []).map((x) => (x < 16 ? '0' : '') + x.toString(16).toUpperCase()).join(' ');

class Lamps extends EventEmitter {
    constructor(o) {
        super();
        this.diag = o.diag; this.log = o.log;
        this.allowed = o.allowed || (() => null);    // allowed(show): null, may run; else why not
        this.now = o.now || Date.now;
        this.sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
        this.playing = null;          // the show's name while it runs
        this.step = null;             // the lamp function lit right now (for the page's preview)
        this.note = null; this.noteType = 'dim';
        this._stop = false;
    }
    _say(note, type) { this.note = note; this.noteType = type || 'dim'; this.emit('change'); }
    stop() { this._stop = true; }

    async _ask(target, sid, data, timeoutMs) {
        return this.diag.physical(target, sid, data, timeoutMs || 2500, replyTo(sid, data));
    }
    /** One light function on for ticks x 10 ms (0: off). */
    async _fn(name, ticks) {
        const r = await this._ask(BDC, 0x2E, FN.concat([0x00, F[name], (ticks >> 8) & 0xFF, ticks & 0xFF]));
        return r && r[0] === 0x6E ? true : r ? 'NRC ' + hex([r[2]]) : 'no answer';
    }

    /**
     * Run the show: open the session, flash its sequence (welcome: once through; the others:
     * round and round until the show's length, a stop, a refusal, or allowed() saying no).
     * Resolves when the lamps are handed back - safe to call again right away.
     */
    async play(name, rate) {
        const show = SHOWS[name];
        if (!show) return;
        if (this.playing) { this._say('A show is already running', 'warn'); return; }
        const stopWhy = this.allowed(name);
        if (stopWhy) { this._say((SHOW_NAMES[name] || 'Show') + ': ' + stopWhy, 'warn'); return; }
        const what = SHOW_NAMES[name] || 'Show';
        const flash = FLASH[rate] || FLASH.normal;
        const ms = Math.min(show.ms, MAX_MS);
        const t0 = this.now(), used = {};
        let step = 0, end = null;
        this._stop = false;
        this.playing = name;
        this._say(what + ': opening', 'dim');
        try {
            const r = await this._ask(BDC, 0x10, [0x03]);
            if (!r || r[0] !== 0x50) { end = [what + ': the body controller refused the diagnostic session', 'warn']; return; }
            while (!this._stop) {
                const why = this.allowed(name);
                if (why) { end = [what + ' stopped: ' + why, 'warn']; break; }
                if (this.now() - t0 > ms || (name === 'welcome' && step >= show.seq.length)) {
                    end = [what + ' done (' + Math.round((this.now() - t0) / 1000) + ' s)', 'dim'];
                    break;
                }
                const at = this.now(), fn = show.seq[step % show.seq.length];
                if (fn === 'pause') { step++; this.step = null; await this.sleep(Math.max(200, flash.gap)); continue; }
                this.step = fn;
                const res = await this._fn(fn, flash.on);
                used[fn] = true;
                if (res !== true) { end = [what + ' stopped: refused (' + res + ')', 'warn']; break; }
                if (step === 0) this._say(what + ' on', 'ok');
                step++;
                const left = flash.gap - (this.now() - at);
                if (left > 0) await this.sleep(left);
            }
            if (!end) end = [what + ' stopped', 'dim'];
        } finally {
            for (const fn of Object.keys(used)) await this._fn(fn, 0).catch(() => {});
            await this._ask(BDC, 0x10, [0x01]).catch(() => {});
            this.playing = null; this.step = null;
            this.log.info('lights: ' + (end ? end[0] : 'ended') + ' after ' + step + ' flashes');
            this._say(end ? end[0] : what + ' stopped', end ? end[1] : 'dim');
        }
    }
}

module.exports = { Lamps, SHOWS, SHOW_NAMES, F };
