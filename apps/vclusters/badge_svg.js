'use strict';

// Renderer for the badge SVGs: even-odd paths, quadratic curves, translation
// and vertical object-bounding-box gradients. The original XML stays in the pack.
const NUMBER = /[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;
const PATH_TOKEN = /[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;
const SUBPIXELS = 4;

function attrs(xml) {
    const result = {};
    for (const match of xml.match(/[-\w:]+="[^"]*"/g) || []) {
        const at = match.indexOf('=');
        result[match.slice(0, at)] = match.slice(at + 2, -1);
    }
    return result;
}

function requireValue(ok) {
    if (!ok) throw new Error('Invalid badge SVG');
}

function paths(d, dx, dy) {
    const tokens = d.match(PATH_TOKEN) || [];
    requireValue(!d.replace(PATH_TOKEN, '').replace(/[\s,]/g, ''));
    const edges = [];
    let x = dx, y = dy, x0, y0, command, min = Infinity, max = -Infinity;
    const line = (nx, ny) => {
        min = Math.min(min, y, ny);
        max = Math.max(max, y, ny);
        if (y !== ny) edges.push(y < ny ? [x, y, nx, ny] : [nx, ny, x, y]);
        x = nx; y = ny;
    };
    const close = () => { if (x0 !== undefined) line(x0, y0); };
    let i = 0;
    const value = () => {
        const n = Number(tokens[i++]);
        requireValue(Number.isFinite(n));
        return n;
    };
    while (i < tokens.length) {
        if (/^[A-Za-z]$/.test(tokens[i])) command = tokens[i++];
        requireValue(command);
        const kind = command.toUpperCase();
        const relative = kind !== command;
        const ox = relative ? x : dx, oy = relative ? y : dy;
        requireValue(kind === 'M' || x0 !== undefined);
        if (kind === 'M') {
            const nx = value() + ox, ny = value() + oy;
            close();
            x = x0 = nx; y = y0 = ny;
            command = relative ? 'l' : 'L';
        } else if (kind === 'L') line(value() + ox, value() + oy);
        else if (kind === 'H') line(value() + ox, y);
        else if (kind === 'V') line(x, value() + oy);
        else if (kind === 'Q') {
            const cx = value() + ox, cy = value() + oy;
            const nx = value() + ox, ny = value() + oy;
            const ax = x, ay = y;
            const count = Math.max(2, Math.ceil(Math.sqrt(Math.hypot(ax - 2 * cx + nx, ay - 2 * cy + ny))));
            for (let j = 1; j <= count; j++) {
                const t = j / count, u = 1 - t;
                line(u * u * ax + 2 * u * t * cx + t * t * nx, u * u * ay + 2 * u * t * cy + t * t * ny);
            }
        } else if (kind === 'Z') {
            close();
            command = null;
        } else requireValue(false);
    }
    close();
    requireValue(edges.length > 0 && max > min);
    return { edges, min, max };
}

function parse(svg) {
    const root = /^\s*<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(svg);
    requireValue(root);
    const view = (attrs(root[1]).viewBox || '').match(NUMBER);
    requireValue(view && view.length === 4);
    const [x, y, w, h] = view.map(Number);
    requireValue(w > 0 && h > 0);
    const gradients = new Map(), shapes = [];
    const remaining = root[2].replace(/<defs>([\s\S]*?)<\/defs>/g, (_, definitions) => {
        const unknown = definitions.replace(/<linearGradient\b([^>]*)>([\s\S]*?)<\/linearGradient>/g, (_, fields, content) => {
            const a = attrs(fields), stops = [];
            requireValue(a.id && a.x2 === '0' && a.y2 === '100%');
            const extra = content.replace(/<stop\b([^>]*)\/>/g, (_, fields) => {
                const stop = attrs(fields), at = Number(stop.offset);
                requireValue(Number.isFinite(at) && /^#[\da-f]{6}$/i.test(stop['stop-color']));
                stops.push([at, ...stop['stop-color'].slice(1).match(/../g).map(c => parseInt(c, 16))]);
                return '';
            });
            requireValue(!extra.trim() && stops.length >= 2 && stops[0][0] === 0 && stops[stops.length - 1][0] === 1 &&
                stops.every((stop, i) => !i || stop[0] > stops[i - 1][0]));
            gradients.set(a.id, stops);
            return '';
        });
        requireValue(!unknown.trim());
        return '';
    }).replace(/<path\b([^>]*)\/>/g, (_, fields) => {
        const a = attrs(fields), fill = /^url\(#([\w-]+)\)$/.exec(a.fill);
        const move = a.transform ? /^translate\(([-\d.]+)\s+([-\d.]+)\)$/.exec(a.transform) : [null, 0, 0];
        requireValue(fill && gradients.has(fill[1]) && a['fill-rule'] === 'evenodd' && a.d && move);
        shapes.push(Object.assign({ stops: gradients.get(fill[1]) }, paths(a.d, Number(move[1]), Number(move[2]))));
        return '';
    });
    requireValue(!remaining.trim() && shapes.length > 0);
    return { x, y, w, h, shapes };
}

function raster(svg, width, height) {
    const scale = Math.min(width / svg.w, height / svg.h);
    const ox = (width - svg.w * scale) / 2 - svg.x * scale;
    const oy = (height - svg.h * scale) / 2 - svg.y * scale;
    const pixels = Buffer.alloc(width * height * 4);
    const row = new Float32Array(width * 4);
    for (const { edges, min, max, stops } of svg.shapes) {
        const from = Math.max(0, Math.floor(min * scale + oy));
        const to = Math.min(height, Math.ceil(max * scale + oy));
        for (let y = from; y < to; y++) {
            row.fill(0);
            for (let sample = 0; sample < SUBPIXELS; sample++) {
                const py = (y + (sample + 0.5) / SUBPIXELS - oy) / scale;
                if (py < min || py >= max) continue;
                const crossings = [];
                for (const [x0, y0, x1, y1] of edges) {
                    if (py >= y0 && py < y1) crossings.push((x0 + (x1 - x0) * (py - y0) / (y1 - y0)) * scale + ox);
                }
                crossings.sort((a, b) => a - b);
                const t = (py - min) / (max - min);
                const end = stops.findIndex(stop => stop[0] > t);
                const a = stops[end - 1], b = stops[end], f = (t - a[0]) / (b[0] - a[0]);
                const r = a[1] + f * (b[1] - a[1]), g = a[2] + f * (b[2] - a[2]), blue = a[3] + f * (b[3] - a[3]);
                for (let i = 0; i + 1 < crossings.length; i += 2) {
                    const left = Math.max(0, crossings[i]), right = Math.min(width, crossings[i + 1]);
                    for (let x = Math.floor(left); x < right; x++) {
                        const area = (Math.min(x + 1, right) - Math.max(x, left)) / SUBPIXELS, at = x * 4;
                        row[at] += r * area; row[at + 1] += g * area; row[at + 2] += blue * area; row[at + 3] += area;
                    }
                }
            }
            for (let x = 0; x < width; x++) {
                const s = x * 4, d = (y * width + x) * 4, alpha = row[s + 3];
                if (!alpha) continue;
                const keep = pixels[d + 3] / 255 * (1 - alpha);
                const combined = alpha + keep;
                for (let ch = 0; ch < 3; ch++) pixels[d + ch] = Math.round((row[s + ch] + pixels[d + ch] * keep) / combined);
                pixels[d + 3] = Math.round(combined * 255);
            }
        }
    }
    return pixels;
}

module.exports = { parse, raster };
