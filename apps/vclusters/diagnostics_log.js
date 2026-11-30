'use strict';

const fs = require('fs');
const path = require('path');

const HEADER = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)\.\d+Z (\w+) (.*)$/;
const FILTERS = {
    model: /BMW vehicle (model|preview)|BMW current vehicle model|VehicleModelProvider/i,
    bc: /\bBC:|statusKombiSelection/i,
};

function read(file, previous) {
    return new Promise((resolve, reject) => {
        fs.stat(file, (err, stat) => {
            if (err) return err.code === 'ENOENT' ? resolve(null) : reject(err);
            const key = [stat.ino, stat.size, stat.mtimeMs].join(':');
            if (previous && previous.key === key) return resolve(previous);
            fs.readFile(file, 'utf8', (error, text) => {
                if (error) return error.code === 'ENOENT' ? resolve(null) : reject(error);
                resolve({ key, text });
            });
        });
    });
}

function parse(parts) {
    const entries = [];
    parts.forEach((part) => {
        if (!part) return;
        let entry;
        const lines = part.text.replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '<VIN>').split(/\r?\n/);
        if (lines[lines.length - 1] === '') lines.pop();
        lines.forEach((line) => {
            const header = HEADER.exec(line);
            if (header || !entry) {
                entry = { source: [], lines: [] };
                entries.push(entry);
            }
            entry.source.push(line);
            entry.lines.push(header ? header[1] + ' ' + header[2] + '  ' + header[3] + '  ' + header[4] : line);
        });
    });
    return entries;
}

function wrap(line, width, measure) {
    const rows = [];
    const chars = Array.from(line.replace(/\t/g, '    '));
    let start = 0;
    while (start < chars.length) {
        // Bound each measurement, even with a long uninterrupted dump.
        let lo = 1, hi = Math.min(chars.length - start, 256);
        const part = (n) => chars.slice(start, start + n).join('');
        if (measure(part(hi)) <= width) lo = hi;
        else {
            while (lo < hi) {
                const mid = Math.ceil((lo + hi) / 2);
                if (measure(part(mid)) <= width) lo = mid;
                else hi = mid - 1;
            }
        }
        let count = lo;
        if (start + count < chars.length && /\S/.test(chars[start + count])) {
            const space = part(count).lastIndexOf(' ');
            if (space > 0) {
                const wordEnd = Array.from(part(count).slice(0, space + 1)).length;
                if (wordEnd > count * 0.65) count = wordEnd;
            }
        }
        rows.push(part(count));
        start += count;
    }
    return rows.length ? rows : [''];
}

class DiagnosticsLog {
    constructor(dir, id) {
        this.file = path.join(dir, id + '.log');
        this.parts = [null, null];
        this.entries = [];
        this.generation = 0;
    }

    async refresh() {
        const generation = this.generation;
        // Read the active file first, so a simultaneous rotation can be picked
        // up on the following poll.
        const current = await read(this.file, this.parts[1]);
        let older = await read(this.file + '.1', this.parts[0]);
        if (current && older && current.key === older.key) older = null;
        if (generation !== this.generation || (current === this.parts[1] && older === this.parts[0])) return false;
        this.parts = [older, current];
        this.entries = parse(this.parts);
        return true;
    }

    clear() {
        this.generation++;
        // The logger opens the active file for each append. Removing the older
        // file first keeps it from reappearing after a successful clear.
        [this.file + '.1', this.file].forEach((file) => {
            try { fs.unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
        });
        this.parts = [null, null];
        this.entries = [];
    }
}

function rows(entries, filter, width, measure) {
    const pattern = FILTERS[filter];
    const output = [];
    let entry = entries.length - 1;
    let lines = null, line = -1;
    return (page, count) => {
        const end = (page + 1) * count;
        while (output.length <= end && (line >= 0 || entry >= 0)) {
            if (line < 0) {
                const next = entries[entry--];
                if (pattern && !next.source.some((text) => pattern.test(text))) continue;
                lines = next.lines;
                line = lines.length - 1;
            }
            const i = line--;
            const wrapped = wrap(lines[i], width, measure);
            for (let j = wrapped.length - 1; j >= 0; j--) output.push({ text: wrapped[j], continued: i > 0 || j > 0 });
        }
        return { visible: output.slice(end - count, end).reverse(), older: output.length > end };
    };
}

module.exports = { DiagnosticsLog, rows };
