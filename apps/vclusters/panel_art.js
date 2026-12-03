'use strict';

// Cluster pixels. Leave room for the zero, red tip and needle on the OEM fuel dial.
// The black shader cover and the photo artwork both use this aperture.
const FUEL_WINDOW = [[-12, 624], [-12, 412], [95.75, 413],
    [208, 581], [242, 646], [140, 654]];
// Pull the diagonal in between the top of the scale and its red bottom tip.
const FUEL_EDGE_INSET = [409, 437, 584, 611, 18];
const fuelEdges = FUEL_WINDOW.map(([x, y], i) => {
    const [ex, ey] = FUEL_WINDOW[(i + 1) % FUEL_WINDOW.length];
    const len = Math.hypot(ex - x, ey - y);
    return [x, y, (ey - y) / len, (ex - x) / len, i === 2 || i === 3];
});

function smooth(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

function safeLeftMapWindow([left, top, width, height]) {
    const edge = Math.max(left, 176);
    return [edge, top, left + width - edge, height];
}

function fuelMapCutouts([left, top, width, height]) {
    const [ex, ey] = FUEL_WINDOW[2], [bx, by] = FUEL_WINDOW[3];
    // The renderer cuts through every app layer here, including the black
    // cover. Stay inside the fuel opening for the full height of each band.
    const first = Math.max(top, ey + 2), last = Math.min(top + height, by);
    if (first >= last) return [];
    const [start, full, taper, end, insetWidth] = FUEL_EDGE_INSET;
    const bands = [];
    for (let i = 0; i < 8; i++) {
        const y = Math.floor(first + (last - first) * i / 8);
        const bottom = Math.floor(first + (last - first) * (i + 1) / 8);
        if (bottom === y) continue;
        let edge = left + width;
        for (let row = y; row <= bottom; row++) {
            const inset = insetWidth * smooth(start, full, row) * (1 - smooth(taper, end, row));
            const fuelRight = ex + (bx - ex) * (row - ey) / (by - ey) - inset;
            edge = Math.min(edge, fuelRight - 3); // Allow for the feather on the diagonal.
        }
        const w = Math.floor(edge - left);
        if (w > 0) bands.push([left, y, w, bottom - y]);
    }
    return bands;
}

// Reshape the original artwork itself. A separate layer leaves a second panel
// outline visible on the real cluster, so both renderers use this same bitmap.
function expandedPanels(source, width, height) {
    if (width !== 1920 || height !== 546) return source;
    const result = Buffer.from(source);
    const reach = 58; // 3% of the 1920 px cluster canvas, on each outside edge.
    const [start, full, taper, end, insetWidth] = FUEL_EDGE_INSET;
    for (let y = 0; y < height; y++) {
        for (let side = 0; side < 2; side++) {
            for (let x = 0; x < 500; x++) {
                const shift = reach * (1 - smooth(100, 500, x));
                const sx = Math.min(600, x + shift);
                const lo = Math.floor(sx), hi = Math.ceil(sx), fraction = sx - lo;
                const destX = side ? width - 1 - x : x;
                const srcLo = side ? width - 1 - lo : lo;
                const srcHi = side ? width - 1 - hi : hi;
                const dest = (y * width + destX) * 4;
                const a = (y * width + srcLo) * 4;
                const b = (y * width + srcHi) * 4;
                const shade = 1 - 0.075 * (1 - smooth(260, 460, x));
                for (let channel = 0; channel < 4; channel++) {
                    const value = source[a + channel] * (1 - fraction) + source[b + channel] * fraction;
                    result[dest + channel] = Math.round(channel === 3 ? value : value * shade);
                }
            }
        }
        const py = y + 84 + 0.5; // the artwork is placed at y=84 on the cluster
        if (py < 407 || py > 660) continue;
        const inset = insetWidth * smooth(start, full, py) * (1 - smooth(taper, end, py));
        for (let x = 0; x < 248; x++) {
            const alpha = (y * width + x) * 4 + 3;
            if (!result[alpha]) continue;
            let d = -Infinity;
            for (const [ex, ey, dy, dx, diagonal] of fuelEdges) {
                d = Math.max(d, dy * (x + 0.5 - ex + (diagonal ? inset : 0)) - dx * (py - ey));
                if (d >= 5) break;
            }
            if (d < 5) result[alpha] = Math.round(result[alpha] * smooth(1.5, 5, d));
        }
    }
    return result;
}

module.exports = { expandedPanels, fuelMapCutouts, safeLeftMapWindow, FUEL_WINDOW, FUEL_EDGE_INSET };
