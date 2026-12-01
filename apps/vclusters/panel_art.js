'use strict';

// Reshape the original artwork itself. A separate layer leaves a second panel
// outline visible on the real cluster, so both renderers use this same bitmap.
function expandedPanels(source, width, height) {
    if (width !== 1920 || height !== 546) return source;
    const result = Buffer.from(source);
    const reach = 58; // 3% of the 1920 px cluster canvas, on each outside edge.
    const blend = (a, b, x) => {
        const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
        return t * t * (3 - 2 * t);
    };
    for (let y = 0; y < height; y++) {
        for (let side = 0; side < 2; side++) {
            for (let x = 0; x < 500; x++) {
                const shift = reach * (1 - blend(100, 500, x));
                const sx = Math.min(600, x + shift);
                const lo = Math.floor(sx), hi = Math.ceil(sx), fraction = sx - lo;
                const destX = side ? width - 1 - x : x;
                const srcLo = side ? width - 1 - lo : lo;
                const srcHi = side ? width - 1 - hi : hi;
                const dest = (y * width + destX) * 4;
                const a = (y * width + srcLo) * 4;
                const b = (y * width + srcHi) * 4;
                const shade = 1 - 0.075 * (1 - blend(260, 460, x));
                for (let channel = 0; channel < 4; channel++) {
                    const value = source[a + channel] * (1 - fraction) + source[b + channel] * fraction;
                    result[dest + channel] = Math.round(channel === 3 ? value : value * shade);
                }
            }
        }
    }
    return result;
}

module.exports = { expandedPanels };
