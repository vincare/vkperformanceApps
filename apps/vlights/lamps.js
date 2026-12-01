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
// the G20 rear-light choreography, transcribed frame by frame from the reference clip:
// an absolute timeline - [ms from the start, function, ticks lit]. Writes go out at their
// exact moments whatever the transport latency, so the show lands the same on the bench and
// in the car. The tail strips alternate left/right (parkL/parkR), the full-width blasts with
// the centre brake light are the brake function, the white winks are the reversing lamps.
// Long blasts ask for more than the usual 15 ticks - the lamp still extinguishes itself, so
// nothing can stay lit past the end of the show.
const G20 = [
    // DETONATION - no intro pause: a full blast snaps open the show, a white snap answers,
    // then the strips split into the chase
    [0, 'brake', 25], [260, 'reverse', 20], [470, 'brake', 18],
    [680, 'parkL', 18], [880, 'parkR', 18], [1080, 'parkL', 18], [1280, 'parkR', 18],
    // TURBO CHASE - ten side-to-side strokes at the transport's own pace, one after another
    [1480, 'parkL', 17], [1680, 'parkR', 17], [1880, 'parkL', 17], [2080, 'parkR', 17],
    [2280, 'parkL', 17], [2480, 'parkR', 17], [2680, 'parkL', 17], [2880, 'parkR', 17],
    // AMBER INVASION - the indicators join: red strip one side, amber burn the other,
    // crossing over twice, then both ambers flash together (the pair writes overlap on purpose)
    [3080, 'indL', 18], [3280, 'parkR', 18], [3480, 'indR', 18], [3680, 'parkL', 18],
    [3880, 'indL', 18], [4080, 'parkR', 18], [4280, 'indR', 18], [4480, 'parkL', 18],
    [4680, 'indL', 30], [4720, 'indR', 30],
    // STROBE - five machine-gun brake pulses, lit 150 ms with darkness between
    [5100, 'brake', 15], [5330, 'brake', 15], [5560, 'brake', 15], [5790, 'brake', 15], [6020, 'brake', 15],
    // AMBER SYNC - both indicators flashing as one, then a reversing-lamp double snap
    [6340, 'indL', 22], [6380, 'indR', 22],
    [6700, 'indL', 22], [6740, 'indR', 22],
    [7060, 'indL', 22], [7100, 'indR', 22],
    [7400, 'reverse', 16], [7620, 'reverse', 16],
    // MEGA FINALE - the chase accelerates into the wall of light: brake, rear fog and the
    // reversing lamps written in one quick burst so everything blazes together
    [7900, 'parkL', 18], [8100, 'parkR', 15], [8290, 'parkL', 13], [8460, 'parkR', 12],
    [8620, 'parkL', 11], [8770, 'parkR', 11],
    [8950, 'brake', 45], [8990, 'rearFog', 45], [9030, 'reverse', 45], [9070, 'indL', 40], [9110, 'indR', 40],
    // ACT TWO - the wall falls away into the chase wave: the strips trade sides ever faster,
    // tightening towards flicker rate
    [9500, 'parkL', 14], [9700, 'parkR', 12], [9880, 'parkL', 11], [10050, 'parkR', 10],
    [10210, 'parkL', 9], [10360, 'parkR', 9],
    // PULSE CANNON - a red blast, a white answer: the heartbeat quickens
    [10550, 'brake', 18], [10800, 'reverse', 14], [11020, 'brake', 18], [11270, 'reverse', 14],
    [11490, 'brake', 22],
    // AMBER STORM - amber and red crossfire, faster and faster
    [11750, 'indL', 16], [11990, 'parkR', 15], [12200, 'indR', 15], [12420, 'parkL', 14],
    [12620, 'indL', 14], [12800, 'indR', 14],
    // ULTIMATE FINALE - everything returns at once: the wall of light held with renewal
    // writes, strobing layers on top, and the final blast burning itself out past 17 s
    [13100, 'brake', 60], [13140, 'rearFog', 60], [13180, 'reverse', 60],
    [13500, 'indL', 25], [13540, 'indR', 25],
    [13900, 'brake', 40], [13940, 'reverse', 40],
    [14300, 'parkL', 15], [14500, 'parkR', 15],
    [14700, 'brake', 35], [14740, 'indL', 30], [14780, 'indR', 30],
    [15200, 'reverse', 30],
    [15500, 'brake', 40], [15540, 'rearFog', 40], [15580, 'reverse', 40],
    [16100, 'indL', 35], [16140, 'indR', 35],
    [16600, 'brake', 55],
];
const SHOWS = {
    welcome: { seq: WELCOME, ms: 9000, label: 'Welcome' },
    party: { seq: PARTY, ms: 15000, label: 'Party' },
    police: { seq: ['high', 'high', 'high', 'high', 'pause', 'pause'], ms: 15000, label: 'Police' },
    alternate: { seq: ['cornL', 'cornR'], ms: 15000, label: 'Alternate' },
    flash: { seq: ['high', 'fog'], ms: 15000, label: 'Flash' },
    g20: { script: G20, ms: 18000, label: 'G20 Show' },
};
const SHOW_NAMES = { welcome: 'Welcome', party: 'Party', police: 'Police', alternate: 'Alternate', flash: 'Flash', g20: 'G20 Show' };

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
            if (show.script) {
                // an absolute timeline: every write goes out at its own moment from the start,
                // however long the transport takes - the BDC itself times the lamps (ticks x 10 ms)
                for (const [at, fn, ticks] of show.script) {
                    while (!this._stop && this.now() - t0 < at) await this.sleep(Math.min(60, at - (this.now() - t0)));
                    if (this._stop) break;
                    const why = this.allowed(name);
                    if (why) { end = [what + ' stopped: ' + why, 'warn']; break; }
                    this.step = fn;
                    const res = await this._fn(fn, ticks);
                    used[fn] = true;
                    if (res !== true) { end = [what + ' stopped: refused (' + res + ')', 'warn']; break; }
                    if (step === 0) this._say(what + ' on', 'ok');
                    step++;
                }
                if (!end && !this._stop) end = [what + ' done (' + Math.round((this.now() - t0) / 1000) + ' s)', 'dim'];
            }
            while (!end && !this._stop && !show.script) {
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
