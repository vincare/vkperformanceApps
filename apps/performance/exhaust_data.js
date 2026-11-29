'use strict';
/**
 * exhaust_data.js - particulate filter (OPF) health for the EXHAUST DATA sheet.
 *
 *   Regen:  the filter regenerating, seen from the outside - filter hot and the
 *           soot mass falling (no status signal found, same approach as the
 *           Paget96 exhaust app).
 *   drives: the drive lengths of a week - many short trips never let the filter
 *           get hot enough to clean itself.
 *   lightOff: how long the catalyst took to warm up after a cold start.
 *
 * state persisted by the caller: { regens: [...], drives: [{ start, mins }] }
 */
const MIN = 60000, DAY = 86400000, WEEK = 7 * DAY;

/* ---------- regeneration ---------- */

// Filter temperature above which a falling soot mass counts as burning (BMW's
// tables describe regenerations at 550-650 C) and the temperature it ends below.
const REGEN_HOT = 550, REGEN_COOL = 480;
// Soot that must have gone from the run's highest point before it counts, g.
const REGEN_DROP = 0.15;
// A gap in the samples this long: the engine was off or the page not shown.
const REGEN_GAP = 2 * MIN;

class Regen {
    constructor(history) {
        this.history = history || [];
        this.cur = null;
        this.recent = [];           // [t, soot, load] of the last 5 minutes
        this.last = 0;
        this.loadNow = null;
        this.changed = false;       // history was written since the last save
    }
    feed(t, v) {
        if (this.cur && t - this.last > REGEN_GAP) this._end(this.last, true);
        this.last = t;
        if (v.load != null) this.loadNow = v.load;
        if (v.soot == null || v.pfTemp == null) return this.cur;
        this.recent.push([t, v.soot, v.load]);
        while (this.recent.length && t - this.recent[0][0] > 5 * MIN) this.recent.shift();
        const hi = this.recent.reduce((m, s) => (s[1] >= m[1] ? s : m), this.recent[0]);
        if (!this.cur) {
            if (v.pfTemp >= REGEN_HOT && hi[1] - v.soot >= REGEN_DROP) {
                this.cur = { start: hi[0], sootBefore: hi[1], loadBefore: hi[2] != null ? hi[2] : v.load,
                    peak: v.pfTemp, low: v.soot, lowAt: t };
            }
            return this.cur;
        }
        const c = this.cur;
        c.peak = Math.max(c.peak, v.pfTemp);
        c.now = v.soot; c.load = v.load; c.temp = v.pfTemp;
        if (v.soot < c.low - 0.02) { c.low = v.soot; c.lowAt = t; }
        if (v.pfTemp < REGEN_COOL || t - c.lowAt > 3 * MIN) this._end(t, false);
        return this.cur;
    }
    _end(t, gap) {
        const c = this.cur;
        this.cur = null;
        if (!c) return;
        const mins = Math.max(1, Math.round((Math.min(t, c.lowAt + MIN) - c.start) / MIN));
        const after = c.load != null ? c.load : this.loadNow;
        this.history.unshift({ start: c.start, end: t, mins, sootBefore: c.sootBefore,
            sootAfter: c.low, peak: Math.round(c.peak), cut: !!gap });
        this.history = this.history.slice(0, 20);
        this.changed = true;
    }
    /** The one under way: { mins, burnt, temp } or null. */
    now(t) {
        const c = this.cur;
        if (!c) return null;
        return { mins: Math.max(0, Math.round((t - c.start) / MIN)),
            burnt: Math.max(0, c.sootBefore - (c.now != null ? c.now : c.low)),
            temp: c.temp != null ? c.temp : c.peak };
    }
}

/* ---------- drives ---------- */

/** The drives of the last 7 days: { total, short, warn } - warn when most were
 * under 10 minutes, too short for the filter to heat up (at least 4 drives). */
function drives(list, now) {
    const week = (list || []).filter((d) => now - d.start <= WEEK && d.mins > 0.5);
    const short = week.filter((d) => d.mins < 10).length;
    const share = week.length ? short / week.length : 0;
    return { total: week.length, short, share,
        warn: week.length >= 4 && share >= 0.6 };
}

/* ---------- catalyst light-off ---------- */

// The catalyst works from about this exhaust temperature (250-350 C for petrol).
const LIGHT_OFF = 300;
// A cold start: the engine started with the coolant below this.
const COLD_COOLANT = 40;

class LightOff {
    constructor() { this.reset(); }
    reset() { this.startAt = 0; this.cold = false; this.doneAt = null; }
    /** The engine just started; coolant is the temperature at that moment. */
    started(t, coolant) {
        this.startAt = t;
        this.cold = coolant != null && coolant < COLD_COOLANT;
        this.doneAt = null;
    }
    /** Feed the after-catalyst exhaust temperature. Returns seconds to light-off. */
    feed(t, egtCat) {
        if (!this.startAt || this.doneAt || egtCat == null) return this.secs();
        if (egtCat >= LIGHT_OFF) this.doneAt = t;
        return this.secs();
    }
    secs() { return this.doneAt && this.startAt ? Math.round((this.doneAt - this.startAt) / 1000) : null; }
}

/* ---------- formatting ---------- */

/** "5 days ago", "yesterday", "today". */
function ago(t, now) {
    const d = Math.floor((now - t) / DAY);
    if (d < 1) return 'TODAY';
    if (d === 1) return 'YESTERDAY';
    if (d < 14) return d + ' DAYS AGO';
    return Math.round(d / 7) + ' WEEKS AGO';
}
/** "1:24" from seconds. */
function mmss(s) { return Math.floor(s / 60) + ':' + ('0' + Math.round(s % 60)).slice(-2); }

module.exports = { Regen, LightOff, drives, ago, mmss, LIGHT_OFF, COLD_COOLANT };
