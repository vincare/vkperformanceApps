'use strict';
/**
 * qrlog.js - Settings > QR log: the app's recent log as QR codes on screen, for a phone scan or photo. Someone without
 * SSH can send the photos with an issue; kit/tools/qrlog_decode.py turns them back into the log.
 *
 * A code: an ASCII header "MGULOG3:D<dictionary>:<app>:<version>:<page>/<pages>:" followed by the page's
 * compressed log encoded as Base45 (with a trailing sentinel). QR alphanumeric mode keeps this scan-friendly ASCII payload about the same
 * size as the old binary form. The decoder accepts both MGULOG2 photos and scanned/copied MGULOG3 text.
 *
 *   pages(text, size, head)  the log cut into codes' worth of whole lines, the newest on page 1: [ASCII Buffer]
 *   logText(file)            the log made short: times without the date, stack lines left out, a VIN masked
 *   qrLogSheet(opts)         the sheet (sheet.js): { file, app, version } -> a page with the code, page and size buttons
 *
 * Sizes: the same version for every page of one size, so the code stays the same size while paging.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const qr = require('./qr');
const { pill, TOP } = require('./sheet');

const SIZES = {
    // (on the car's 1920 x 720 screen: about 6, 5 and 3 screen pixels a module; version 23 is left out, a common
    // reader library reads it wrong)
    large: { version: 15, label: 'Large' },           // 77 modules: easiest to scan, least text per code
    medium: { version: 20, label: 'Medium' },         // 97
    small: { version: 30, label: 'Small' },           // 137: the most text, needs a steady photo
};
const ORDER = ['large', 'medium', 'small'];
// the compression dictionary (kit/tools/qrlog_dict.js); a published one never changes, a new one gets the next number
const DICT = 1;
let dict = null;
function dictionary() {
    if (dict === null) { try { dict = fs.readFileSync(path.join(__dirname, 'qrlog-dict-' + DICT + '.txt')); } catch (e) { dict = false; } }
    return dict || null;
}
const MAX_PAGES = 8, LINE_MAX = 300, SDK_MAX = 160, TAIL_BYTES = 128 * 1024;
const TEXT_QR = { version: 15, ecl: 'M' };
const MAX_TEXT_PAGES = 16;

/** The log made short for the codes: the last TAIL_BYTES, times as hh:mm:ss, stack and noise lines left out. */
function logText(file) {
    let raw = '';
    try {
        const fd = fs.openSync(file, 'r'), st = fs.fstatSync(fd), n = Math.min(st.size, TAIL_BYTES), buf = Buffer.alloc(n);
        fs.readSync(fd, buf, 0, n, st.size - n);
        fs.closeSync(fd);
        raw = buf.toString('utf8');
        if (n < st.size) raw = raw.slice(raw.indexOf('\n') + 1);          // a whole first line
    } catch (e) { return ''; }
    let day = '', last = null;
    const out = [];
    raw.split('\n').forEach((l) => {
        const m = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)\.\d+Z (\w+) (.*)$/.exec(l);
        if (!m) return;                                    // stack lines and wrapped SDK dumps
        if (/^(loop MAIN|display: \d)/.test(m[4])) return; // frame-rate lines
        // BMW's SDK: its errors only, cut short (they run to whole stack dumps); its warnings and info left out
        if (/^SDK_/.test(m[3]) && m[3] !== 'SDK_ERROR') return;
        const msg = m[4].slice(0, m[3] === 'SDK_ERROR' ? SDK_MAX : LINE_MAX);
        if (msg === last) return;                          // the same line again
        last = msg;
        if (m[1] !== day) { day = m[1]; out.push('-- ' + day + ' (UTC)'); }
        const lvl = m[3] === 'INFO' ? '' : m[3] + ' ';
        out.push(m[2] + ' ' + lvl + msg);
    });
    // a VIN (17 characters, no I O Q) is not needed to read a log
    return out.join('\n').replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '<VIN>');
}

/** A page's lines with each time after the first as "+<seconds>" since the line before (a step back: the time again). */
function relTimes(lines) {
    let last = null;
    return lines.map((l) => {
        const m = /^(\d\d):(\d\d):(\d\d) (.*)$/.exec(l);
        if (!m) return l;
        const t = +m[1] * 3600 + +m[2] * 60 + +m[3], out = last === null || t < last ? l : '+' + (t - last) + ' ' + m[4];
        last = t;
        return out;
    });
}
const pack = (lines) => {
    const d = dictionary(), o = d ? { level: 9, dictionary: d } : { level: 9 };
    return zlib.deflateRawSync(Buffer.from(relTimes(lines).join('\n'), 'utf8'), o);
};
// (no dictionary file: "d0", plain deflate, still read by the decoder)
const magic = () => 'MGULOG3:D' + (dictionary() ? DICT : 0);
const BASE45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
function base45(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 2) {
        let n = bytes[i] * 256 + (i + 1 < bytes.length ? bytes[i + 1] : 0);
        const a = n % 45; n = Math.floor(n / 45);
        const b = n % 45; n = Math.floor(n / 45);
        out += BASE45[a] + BASE45[b];
        if (i + 1 < bytes.length) out += BASE45[n];
    }
    return out;
}

/**
 * The log cut into pages, each the most whole lines whose compressed size fits the size's code, from the newest back:
 * page 1 has the newest lines (oldest first within a page), and the oldest are left out when they don't all fit in
 * MAX_PAGES. -> [ASCII Buffer] (header + Base45 compressed data)
 */
function pages(text, size, head) {
    const version = SIZES[size].version, cap = qr.capacityAlphanumeric(version, 'L');
    const meta = String(head || 'app').replace(/[^A-Za-z0-9 .-]/g, '-').trim().split(/\s+/);
    const app = (meta[0] || 'APP').toUpperCase(), appVersion = (meta[1] || '0').toUpperCase();
    const top = (n, of) => magic() + ':' + app + ':' + appVersion + ':' + n + '/' + of + ':';
    const packed = (a, b, of) => top(1, of).length + base45(pack(part(a, b))).length + 1;
    const lines = String(text || '').split('\n').filter((l) => l.length);
    // each page starts with its day (the "-- date" line before its first line), so every page reads alone
    const days = [];
    lines.forEach((l, i) => { days[i] = /^-- /.test(l) ? null : (i && (/^-- /.test(lines[i - 1]) ? lines[i - 1] : days[i - 1])) || null; });
    const part = (a, b) => (days[a] ? [days[a]] : []).concat(lines.slice(a, b));
    const rev = [];
    let end = lines.length;
    while (end > 0 && rev.length < MAX_PAGES) {
        // the most lines ending at `end` that fit (binary search: compressed size grows with the lines)
        let lo = 1, hi = end;
        if (packed(end - 1, end, MAX_PAGES) > cap) { end--; continue; }   // one line too long alone: left out
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (packed(end - mid, end, MAX_PAGES) <= cap) lo = mid; else hi = mid - 1;
        }
        rev.push(pack(part(end - lo, end)));
        end -= lo;
    }
    if (!rev.length) rev.push(pack(['(the log is empty)']));
    const list = rev;
    return list.map((z, i) => Buffer.from(top(i + 1, list.length) + base45(z) + '0', 'ascii'));
}

// Plain UTF-8 for phones that can copy scanned text without a separate decoder.
function textPages(text, app, version) {
    const heading = (page, count) => 'MGULOG TEXT ' + app + ' ' + version + ' ' + page + '/' + count + '\n';
    const budget = qr.capacity(TEXT_QR.version, TEXT_QR.ecl) - Buffer.byteLength(heading(MAX_TEXT_PAGES, MAX_TEXT_PAGES));
    const lines = [];
    String(text || '(the log is empty)').split('\n').forEach(line => {
        let part = '', bytes = 0;
        for (const ch of line) {
            const length = Buffer.byteLength(ch);
            if (bytes + length > budget) { lines.push(part); part = ''; bytes = 0; }
            part += ch;
            bytes += length;
        }
        lines.push(part);
    });
    const result = [];
    let end = lines.length;
    while (end > 0 && result.length < MAX_TEXT_PAGES) {
        let start = end - 1, bytes = Buffer.byteLength(lines[start]);
        while (start > 0) {
            const previous = Buffer.byteLength(lines[start - 1]) + 1;
            if (bytes + previous > budget) break;
            bytes += previous;
            start--;
        }
        result.push(lines.slice(start, end).join('\n'));
        end = start;
    }
    return result.map((body, i) => Buffer.from(heading(i + 1, result.length) + body, 'utf8'));
}

function drawCode(r, q, x, y, box) {
    const sc = r.textScale || 1, n = q.size + 8;
    const dev = Math.max(1, Math.floor(box * sc / n)), side = dev * n / sc;
    const ox = Math.round((x + (box - side) / 2) * sc), oy = Math.round((y + (box - side) / 2) * sc);
    const at = (o, k) => (o + k * dev) / sc;
    r.fillRect(at(ox, 0), at(oy, 0), side, side, '#ffffff');
    for (let row = 0; row < q.size; row++) {
        for (let col = 0; col < q.size;) {
            if (!q.get(col, row)) { col++; continue; }
            let end = col + 1;
            while (end < q.size && q.get(end, row)) end++;
            r.fillRect(at(ox, col + 4), at(oy, row + 4), (end - col) * dev / sc, dev / sc, '#000000');
            col = end;
        }
    }
}

function menuSheet(o) {
    const { style, left, split, rowHeight } = o.menu;
    let format = 'text', focus = 'next', page = 0, snapshot, list, code;
    function load() {
        page = 0;
        list = format === 'text' ? textPages(snapshot, o.app, o.version) : pages(snapshot, 'medium', o.app + ' ' + o.version);
        code = null;
    }
    function turn(delta) { page += delta; code = null; }
    const refresh = () => { snapshot = logText(o.file); load(); };
    refresh();
    const rows = () => [
        ['previous', 'Previous page', page > 0, () => turn(-1)],
        ['next', 'Next page', page + 1 < list.length, () => turn(1)],
        ['format', 'Format: ' + (format === 'text' ? 'Readable text' : 'Compact'), true,
            () => { format = format === 'text' ? 'compact' : 'text'; load(); }],
        ['refresh', 'Refresh logs', true, refresh],
        ['back', 'Back', true, () => 'close'],
    ];
    const available = () => rows().filter(row => row[2]);
    const repairFocus = () => {
        const options = available();
        if (!options.some(row => row[0] === focus)) focus = options[0][0];
        return options;
    };
    return {
        title: 'QR log',
        animate: false,
        draw(r) {
            const top = TOP, bottom = 512 + (r.extra || 0) - 10;
            const w = split - left - 27, right = split + 37, rightWidth = 1600 - right - 48;
            r.clear('#000000');
            style.panel(r, left, top, w, bottom - top);
            r.fillRect(split, top, 1, bottom - top, '#30343c');
            repairFocus();
            const targets = [];
            rows().forEach(([id, label, enabled, run], i) => {
                const y = top + i * rowHeight;
                style.row(r, left, y, w, rowHeight, id === focus);
                r.text(label, left + 21, y + rowHeight / 2 + 10, 31, enabled ? style.text : '#70747c', style.font);
                if (enabled) targets.push({ x: left, y, w, h: rowHeight, act: () => { focus = id; return run(); } });
            });
            r.text('Page ' + (page + 1) + ' of ' + list.length + ' · Newest first', left + 21,
                top + rowHeight * 5 + 33, 24, style.secondary, style.font);
            r.text(format === 'text' ? 'Scan and copy the text, or share a photo.' : 'Share a photo or the copied MGULOG3 text.',
                left + 21, top + rowHeight * 5 + 66, 23, style.secondary, style.font);
            const box = Math.min(bottom - top, rightWidth);
            if (!code) code = qr.encode(list[page], format === 'text' ? TEXT_QR
                : { version: SIZES.medium.version, ecl: 'L', mode: 'alphanumeric' });
            drawCode(r, code, right + (rightWidth - box) / 2, top, box);
            return targets;
        },
        move(d) {
            const options = repairFocus();
            const pos = options.findIndex(row => row[0] === focus);
            focus = options[Math.max(0, Math.min(options.length - 1, pos + (d > 0 ? 1 : -1)))][0];
        },
        press() { return repairFocus().find(row => row[0] === focus)[3](); },
        back() { return 'close'; },
        top() {
            const options = repairFocus();
            return focus === options[0][0];
        },
    };
}

/** The settings' QR log sheet. opts: { file (the app's log), app (its id), version, settings (for the size) } */
function qrLogSheet(opts) {
    const o = opts || {};
    if (o.menu) return menuSheet(o);
    const st = { size: 'medium', page: 0, list: null, codes: {} };      // Medium each time it opens
    const load = () => {
        st.list = pages(logText(o.file), st.size, (o.app || 'app') + ' ' + (o.version || ''));
        st.page = Math.min(st.page, st.list.length - 1);
        st.codes = {};
    };
    // the buttons, in the controller's order: turning moves along them, pressing uses one (Next first)
    const BUTTONS = [
        { id: 'prev', label: () => 'Previous', run: () => { turn(-1); return null; } },
        { id: 'next', label: () => 'Next', run: () => { turn(1); return null; } },
        { id: 'size', label: () => 'Size: ' + SIZES[st.size].label, run: () => { nextSize(); return null; } },
        { id: 'refresh', label: () => 'Refresh', run: () => { load(); return null; } },
        { id: 'back', label: () => 'Back', run: () => 'close' },
    ];
    st.focus = 1;
    const code = (i) => st.codes[i] || (st.codes[i] = qr.encode(st.list[i], { version: SIZES[st.size].version, ecl: 'L', mode: 'alphanumeric' }));
    const setSize = (s) => {
        st.size = s; st.page = 0; load();
    };
    const nextSize = () => setSize(ORDER[(ORDER.indexOf(st.size) + 1) % ORDER.length]);
    const turn = (d) => { st.page = Math.max(0, Math.min(st.list.length - 1, st.page + d)); };
    load();
    return {
        title: 'QR log',
        animate: false,
        draw(r, t) {
            r.clear(t.bg);
            const targets = [], bottom = 512 + (r.extra || 0) - 6;
            // the code: as big as the page allows, black on white with its quiet zone (4 modules). Each module a whole
            // number of screen pixels (sc: screen pixels a page pixel), so no seams between the rows to trip a reader.
            const x0 = 40;
            const box = bottom - (TOP + 4);
            drawCode(r, code(st.page), x0, TOP + 4, box);
            // the text and the buttons on the right
            const tx = x0 + box + 50, tw = 1600 - 40 - tx;
            const headingOffset = o.titleInHeader ? 46 : 0;
            if (!o.titleInHeader) r.text('QR log', tx, TOP + 46, 34, t.text, { font: 'bold' });
            r.text('Page ' + (st.page + 1) + ' of ' + st.list.length, tx, TOP + 92 - headingOffset, 26, t.text);
            const help = ['Scan to copy diagnostic text · no web link.', 'Share each page with support.', 'Newest log lines are on page 1.'];
            help.forEach((h, i) => r.text(h, tx, TOP + 138 + i * 32 - headingOffset, 22, t.dim));
            // the buttons: the controller's one lit (Next until the controller moves it)
            const by = TOP + 250 - headingOffset, bw = Math.floor((tw - 16) / 2), sy = by + 68, ky = sy + 68;
            const place = { prev: [tx, by, bw], next: [tx + bw + 16, by, bw], size: [tx, sy, bw], refresh: [tx + bw + 16, sy, bw], back: [tx, ky, tw] };
            BUTTONS.forEach((b, i) => {
                const [x, y, w] = place[b.id];
                pill(r, t, x, y, w, 50, b.label(), i === st.focus);
                targets.push({ x: x, y: y - 6, w: w, h: 62, act: () => { st.focus = i; return b.run(); } });
            });
            r.text(st.size === 'small' ? 'Small: more text per code, hold the phone steady.' : st.size === 'large' ? 'Large: easiest to scan, more pages.' : 'Too hard to scan? Try Size: Large.',
                tx, Math.min(bottom - 8, ky + 92), 20, t.dim);
            return targets;
        },
        // the controller: turning (or pushing up / down) moves along the buttons, pressing uses the lit one, left goes
        // back; pushed up from the first button: the header's tabs
        move(d) { st.focus = Math.max(0, Math.min(BUTTONS.length - 1, st.focus + (d > 0 ? 1 : -1))); },
        press() { return BUTTONS[st.focus].run(); },
        back() { return 'close'; },
        top() { return st.focus === 0; },
    };
}

module.exports = { qrLogSheet, pages, logText, SIZES };
