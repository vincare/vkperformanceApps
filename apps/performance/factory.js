'use strict';
/**
 * factory.js — PERFORMANCE's PIN-gated Factory menu, reached from the app's own row at the
 * bottom of Settings (ctx.settingsRow). Same flow as VClusters: PIN 3340 opens the factory
 * sheet (log viewer, Send Logs to Admin, Clear Logs); the upload code is 6663.
 *
 * The sheet draws inside the Settings sheet's place (sheet.js): draw(r, t) returns touch
 * targets [{ x, y, w, h, act }]; 'close' from back()/press()/a target's act() returns to
 * the settings list.
 */
const { list, pill, TOP } = require('./kit/sheet');
const { withAlpha } = require('./kit/canvas');

const W = 1600, BOTTOM = 512;
const FACTORY_PIN = '3340';
const UPLOAD_PIN = '6663';
const LOG_LINE_H = 21, LOG_TOP = TOP + 96;

const UPLOAD_STATUS = {
    sent: 'Diagnostic logs delivered successfully.',
    configured: 'Code saved. Select Send Logs to Admin.',
    'setup-failed': 'Could not save the upload code.',
    current: 'Logs are already up to date.',
    empty: 'No logs to send.',
    'too-large': 'Log file is too large to send.',
    unauthorized: 'Upload code rejected.',
    unavailable: 'Upload failed. Send again to retry.',
};

function fit(r, s, size, w) {
    s = String(s);
    if (r.textWidth(s, size) <= w) return s;
    while (s.length > 1 && r.textWidth(s + '...', size) > w) s = s.slice(0, -1);
    return s + '...';
}

/* ---------------- PIN pad ---------------- */
// Shared by the factory PIN and the upload code: four slots that only display, and an on-screen
// numeric keypad — tap a key, or run it with the controller (knob moves the lit key, press types).
const PIN_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'DEL', '0', 'OK'];

function pinView(title, hint, expected, onOk, onCancel) {
    return {
        title, digits: [null, null, null, null], pos: 0, ki: 0, error: null,
        type(d) {
            this.digits[this.pos] = d;
            this.error = null;
            if (this.pos < 3) this.pos++;
            else this.submit();
        },
        erase() {
            if (this.pos > 0) { this.pos--; this.digits[this.pos] = null; }
            this.error = null;
        },
        ok() {
            if (this.digits.some((d) => d === null)) { this.error = 'Enter all 4 digits.'; return; }
            this.submit();
        },
        submit() {
            if (this.digits.join('') === expected) { onOk(); return; }
            this.digits = [null, null, null, null];
            this.pos = 0;
            this.error = 'Incorrect PIN. Please try again.';
        },
        activate(i) {
            const k = PIN_KEYS[i];
            if (k === 'DEL') this.erase();
            else if (k === 'OK') this.ok();
            else this.type(Number(k));
        },
        draw(r, t) {
            r.clear(t.bg);
            const S = t.sel || t.accent;
            const targets = [];
            r.text(title, 44, TOP + 40, 32, t.text, { font: 'bold' });
            r.text(fit(r, hint, 20, W - 88 - 280), 44, TOP + 70, 20, t.dim);
            // the four slots: quiet, same tone as the sheet; the live one carries the accent
            const bw = 104, bh = 104, sgap = 28, sx = (W - (4 * bw + 3 * sgap)) / 2, sy = TOP + 88;
            this.digits.forEach((d, i) => {
                const x = sx + i * (bw + sgap), on = i === this.pos;
                r.roundRect(x, sy, bw, bh, 18, on ? withAlpha(S, 0.14) : withAlpha('#ffffff', 0.04));
                r.strokeRoundRect(x, sy, bw, bh, 18, on ? 2.5 : 1.5, on ? S : withAlpha('#ffffff', 0.16));
                if (d !== null) r.text(String(d), x + bw / 2, sy + bh / 2 + 20, 58,
                    this.error ? '#ff5967' : t.text, { align: 'center', font: 'bold' });
                else r.text('·', x + bw / 2, sy + bh / 2 + 8, 44, withAlpha('#ffffff', 0.22), { align: 'center' });
            });
            // the keypad: 3 x 4, DEL clears the last digit, OK submits a full code
            const kw = 120, kh = 56, kgap = 12, kx = (W - (3 * kw + 2 * kgap)) / 2, ky = TOP + 208;
            PIN_KEYS.forEach((k, i) => {
                const x = kx + (i % 3) * (kw + kgap), y = ky + Math.floor(i / 3) * (kh + kgap), on = i === this.ki;
                const wide = k.length > 1;
                r.roundRect(x, y, kw, kh, 13, on ? withAlpha(S, 0.22) : withAlpha('#ffffff', 0.05));
                r.strokeRoundRect(x, y, kw, kh, 13, on ? 2 : 1.5, on ? S : withAlpha('#ffffff', 0.15));
                r.text(k, x + kw / 2, y + kh / 2 + (wide ? 8 : 10), wide ? 19 : 28,
                    on ? '#ffffff' : (wide ? t.dim : t.text), { align: 'center', font: 'bold', spacing: wide ? 1 : 0 });
                targets.push({ x: x - 6, y: y - 6, w: kw + 12, h: kh + 12, act: () => this.activate(i) });
            });
            r.text(this.error || 'Tap the keys, or turn the knob and press to type.', W / 2, TOP + 486, 20,
                this.error ? '#ff5967' : t.dim, { align: 'center' });
            const cw = 150, cx = W - 40 - cw, cy = TOP + 8;
            pill(r, t, cx, cy, cw, 46, 'Cancel', false);
            targets.push({ x: cx - 10, y: cy - 6, w: cw + 20, h: 58, act: () => onCancel() });
            return targets;
        },
        move(d) {
            this.ki = (this.ki + d + PIN_KEYS.length) % PIN_KEYS.length;
            this.error = null;
        },
        press() { this.activate(this.ki); },
    };
}

/* ---------------- the factory sheet ---------------- */
function factorySheet(ctx, dlog, upload) {
    let view = 'menu';                        // menu | upload | logs
    let pin = null;                           // the upload-code pad while view === 'upload'
    let focus = 0, controller = false;
    let status = null;
    let logFocus = 0, logFilter = null, logRefreshAt = 0;
    let sending = false;

    const lines = () => {
        const list = dlog.entries;
        const filtered = logFilter ? list.filter((e) => e.source.some((line) => logFilter.test(line))) : list;
        return filtered.reduce((all, e) => all.concat(e.lines), []);
    };
    const refreshLogs = (force) => {
        const now = Date.now();
        if (!force && now < logRefreshAt) return;
        logRefreshAt = now + 2000;
        dlog.refresh();
    };
    const sendLogs = () => {
        if (sending) return;
        sending = true;
        status = 'Sending logs…';
        Promise.resolve(upload.send()).then((result) => {
            status = UPLOAD_STATUS[result] || UPLOAD_STATUS.unavailable;
        }, () => {
            status = UPLOAD_STATUS.unavailable;
        }).then(() => { sending = false; });
    };
    const menuRows = () => [
        { label: 'Send Logs to Admin', kind: 'more', value: sending ? 'Sending…' : '' },
        { label: 'View logs', kind: 'more' },
        { label: 'Clear Logs', kind: 'more' },
    ];
    function choose() {
        const row = menuRows()[focus];
        if (!row) return null;
        if (row.label === 'Send Logs to Admin') {
            view = 'upload';
            status = null;
            pin = pinView('Log upload code', 'Enter the 4-digit upload code.', UPLOAD_PIN,
                () => {
                    const code = pin.digits.join('');
                    try { upload.configure(code); status = UPLOAD_STATUS.configured; }
                    catch (e) { status = UPLOAD_STATUS['setup-failed']; }
                    view = 'menu';
                    pin = null;
                    sendLogs();
                },
                () => { view = 'menu'; pin = null; status = null; });
        } else if (row.label === 'View logs') {
            view = 'logs';
            logFocus = 0;
            logFilter = null;
            refreshLogs(true);
        } else if (row.label === 'Clear Logs') {
            if (upload && upload.inFlight) status = 'An upload is in progress.';
            else {
                if (upload && upload.discardPending) upload.discardPending();
                dlog.clear();
                refreshLogs(true);
                status = 'Logs cleared.';
            }
        }
        return null;
    }

    function drawMenu(r, t) {
        r.clear(t.bg);
        const targets = [];
        r.text('Factory menu', 44, TOP + 40, 32, t.text, { font: 'bold' });
        const bw = 150, bx = W - 40 - bw, by = TOP + 8;
        pill(r, t, bx, by, bw, 46, 'Done', controller && focus === -1);
        targets.push({ x: bx - 10, y: by - 6, w: bw + 20, h: 58, act: () => 'close' });
        if (status) r.text(fit(r, status, 20, W - 88 - bw - 40), 44, TOP + 64, 20,
            /delivered|cleared|saved|date/.test(status) ? '#62d68e' : '#ff5967');
        const rects = list(r, t, 'factory', menuRows(), focus, TOP + 96, controller);
        rects.forEach((q) => targets.push(Object.assign(q, { act: () => { focus = q.i; return choose(); } })));
        return targets;
    }

    function drawLogs(r, t) {
        refreshLogs();
        r.clear(t.bg);
        const targets = [];
        const all = lines();
        const shown = Math.max(1, Math.floor((BOTTOM - LOG_TOP) / LOG_LINE_H));
        const maxFocus = Math.max(0, all.length - 1);
        logFocus = Math.max(0, Math.min(logFocus, maxFocus));
        const start = Math.max(0, Math.min(logFocus, all.length - shown));
        r.text('Factory Info  |  ' + all.length + ' lines  |  newest first', 44, TOP + 40, 24, t.text, { font: 'bold' });
        pill(r, t, 40, TOP + 12, 130, 42, 'Back', false);
        targets.push({ x: 34, y: TOP + 6, w: 142, h: 54, act: () => { view = 'menu'; status = null; } });
        let px = W - 40;
        const mk = (label, act, on) => {
            const w = Math.max(118, r.textWidth(label, 20, { font: 'bold' }) + 44);
            px -= w;
            pill(r, t, px, TOP + 12, w, 42, label, !!on);
            targets.push({ x: px - 6, y: TOP + 6, w: w + 12, h: 54, act });
            px -= 12;
        };
        mk('Newer', () => { logFocus = Math.max(0, logFocus - shown); });
        mk('Older', () => { logFocus = Math.min(maxFocus, logFocus + shown); });
        mk(logFilter ? 'PERF_DIAG' : 'All', () => { logFilter = logFilter ? null : /PERF_DIAG/; logFocus = 0; }, !!logFilter);
        r.clip(0, LOG_TOP - 6, W, BOTTOM - LOG_TOP + 6);
        for (let i = 0; i < shown && start + i < all.length; i++) {
            const idx = start + i, y = LOG_TOP + i * LOG_LINE_H, text = all[idx];
            r.text(fit(r, text, 17, W - 88), 44, y + 15, 17,
                idx === logFocus && controller ? '#ffffff' : /PERF_DIAG/.test(text) ? '#8ec5ff' : '#b4becd');
        }
        if (!all.length) r.text('No log entries.', 44, LOG_TOP + 30, 22, t.dim);
        if (r.clipEnd) r.clipEnd();
        return targets;
    }

    return {
        title: 'Factory',
        draw(r, t) {
            if (pin) return pin.draw(r, t);
            if (view === 'logs') return drawLogs(r, t);
            return drawMenu(r, t);
        },
        move(d) {
            if (pin) return pin.move(d);
            controller = true;
            if (view === 'logs') {
                logFocus = Math.max(0, Math.min(Math.max(0, lines().length - 1), logFocus + d * 3));
                return;
            }
            const n = menuRows().length;
            focus = Math.max(-1, Math.min(n - 1, focus + d));
        },
        press() {
            if (pin) return pin.press();
            controller = true;
            if (view === 'logs') return null;
            if (focus === -1) return this.back();
            return choose();
        },
        back() {
            if (pin) { pin = null; view = 'menu'; status = null; return null; }
            if (view === 'logs' || view === 'upload') { view = 'menu'; status = null; return null; }
            return 'close';
        },
        top() { return !pin && view === 'menu' && focus === -1; },
        scroll(dy) {
            if (view === 'logs') { logFocus = Math.max(0, logFocus + Math.round(dy / LOG_LINE_H)); return; }
            const st = list.scroll['factory'];
            if (st) { st.y += dy; st.drag = true; }
        },
        release() {
            const st = list.scroll['factory'];
            if (st) st.drag = false;
        },
    };
}

/**
 * The Settings row: 'Factory menu' at the very bottom of the Settings sheet. open() returns
 * a host sheet that runs the PIN pad first and swaps in the factory sheet on success; its
 * 'close' (Cancel / Back at the top level) returns to the settings list.
 */
function row(ctx, dlog, upload) {
    return {
        label: 'Factory menu',
        desc: 'PIN-protected diagnostics, log upload and maintenance',
        hero: true,
        open() {
            const host = {
                child: null,
                draw(r, t) {
                    const out = (this.child.draw(r, t) || []).map((q) =>
                        Object.assign({}, q, { act: () => this.fromChild(q.act && q.act()) }));
                    return out;
                },
                move(d) { this.child.move(d); },
                press() { return this.fromChild(this.child.press()); },
                back() { return this.fromChild(this.child.back()); },
                top() { return this.child.top ? this.child.top() : false; },
                scroll(dy) { if (this.child.scroll) this.child.scroll(dy); },
                release() { if (this.child.release) this.child.release(); },
                fromChild(res) {
                    return Promise.resolve(res).then((v) => {
                        if (v === 'close') return 'close';   // the settings sheet drops us entirely
                        return null;
                    });
                },
            };
            host.child = pinView('Factory PIN', 'Enter the 4-digit factory PIN.', FACTORY_PIN,
                () => { host.child = factorySheet(ctx, dlog, upload); },
                () => 'close');
            return host;
        },
    };
}

module.exports = { row, FACTORY_PIN, UPLOAD_PIN };
