'use strict';

/* Inner edges of the dial opening and of the left widget panel, in cluster pixels. */
const traced = {
    center: [[140, 738, 1182], [209, 697, 1223], [290, 686, 1234], [447, 686, 1234],
        [526, 697, 1223], [588, 724, 1196]],
    /* Traced from the panel as the cluster renders it (the expanded artwork, measured every 8 px
       and verified against the black gap before the blade trim), inset a few px from the silver lines. */
    left: [[112, 545, 595], [116, 499, 597], [120, 449, 597], [124, 416, 595], [128, 390, 592],
        [132, 359, 588], [136, 336, 585], [140, 329, 577], [144, 307, 579], [148, 293, 571],
        [176, 235, 553], [208, 183, 528], [240, 142, 505], [272, 110, 493], [304, 91, 484], [336, 91, 480],
        [368, 99, 483], [400, 113, 495], [432, 130, 506], [464, 150, 516], [496, 172, 527],
        [528, 206, 540], [536, 220, 543], [548, 250, 470]],
};

/* Monotone cubic interpolation (Fritsch–Carlson): a smooth curve through every point
   exactly, never overshooting between them — the edges stay inside the panel lines. */
function monotoneCubic(points) {
    const n = points.length;
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const dx = [], slope = [];
    for (let i = 0; i < n - 1; i++) {
        dx.push(xs[i + 1] - xs[i]);
        slope.push((ys[i + 1] - ys[i]) / dx[i]);
    }
    const tangent = [slope[0]];
    for (let i = 1; i < n - 1; i++) {
        if (slope[i - 1] * slope[i] <= 0) tangent.push(0);
        else {
            const w1 = 2 * dx[i] + dx[i - 1], w2 = dx[i] + 2 * dx[i - 1];
            tangent.push((w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]));
        }
    }
    tangent.push(slope[n - 2]);
    return (x) => {
        if (x <= xs[0]) return ys[0];
        if (x >= xs[n - 1]) return ys[n - 1];
        let i = 0;
        while (i < n - 2 && xs[i + 1] < x) i++;
        const h = dx[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * tangent[i] +
            (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * tangent[i + 1];
    };
}

/* The rows resampled along the smooth curve every few px: the window's edge renders as a curve,
   not the control points' polygon (the mask interpolates linearly only inside these tiny spans). */
function smoothContour(rows, step) {
    const fMin = monotoneCubic(rows.map((r) => [r[0], r[1]]));
    const fMax = monotoneCubic(rows.map((r) => [r[0], r[2]]));
    const y0 = rows[0][0], y1 = rows[rows.length - 1][0];
    const ys = new Set();
    for (let y = y0; y < y1; y += step) ys.add(y);
    rows.forEach((r) => ys.add(r[0]));   // the traced points themselves: the measured edges exactly
    ys.add(y1);
    return [...ys].sort((a, b) => a - b).map((y) => [y, fMin(y), fMax(y)]);
}

const contours = {
    center: smoothContour(traced.center, 6),
    // At the crown the traced edge touched the bright panel outline. Ease it
    // eight pixels inward so the visible gap matches the sides and lower edge.
    left: smoothContour(traced.left.map(([y, min, max]) => {
        const t = Math.max(0, Math.min(1, (y - 112) / 208));
        const easing = t * t * (3 - 2 * t);
        return [y + 8 * (1 - easing), min, max];
    }), 6),
};
const outerLeft = Math.min(...contours.left.map(row => row[1]));
const leftBendWidth = 250;

function smooth(start, end, value) {
    const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
    return t * t * (3 - 2 * t);
}

function mask(base, widget, rect, position) {
    const output = Buffer.from(base);
    const [left, top, width, height] = rect;
    const contour = contours[position];
    const center = position === 'center';
    // The left window's feather is tighter: the driver asked for the map filling the panel,
    // a small inset inside the inner edge (the silver outline sits further out anyway).
    const featherX = center ? 38 : 5, featherTop = center ? 27 : 5, featherBottom = center ? 32 : 5;
    const inset = center ? 0 : Math.max(0, left + 2 - outerLeft);
    const shadow = center ? Array.from({ length: width }, (_, col) => Math.exp(-Math.pow((left + col - 1000) / 136, 2))) : null;
    let segment = 0;
    for (let y = top; y < top + height; y++) {
        if (y < contour[0][0] || y >= contour[contour.length - 1][0]) continue;
        while (segment < contour.length - 2 && contour[segment + 1][0] <= y) segment++;
        const a = contour[segment], b = contour[segment + 1];
        const t = (y - a[0]) / (b[0] - a[0]);
        const inner = a[1] + (b[1] - a[1]) * t, max = a[2] + (b[2] - a[2]) * t;
        // Ease the whole outside arc inward where the host stops short of the
        // fuel dial, with a continuous slope where it meets the original contour.
        const bend = Math.max(0, 1 - (inner - outerLeft) / leftBendWidth);
        const min = inner + inset * bend * bend;
        const vertical = smooth(top, top + featherTop, y) * (1 - smooth(top + height - featherBottom, top + height - 1, y));
        const separator = center && y >= 382 && y <= 400;
        const readouts = center
            ? Math.max(0.26 * Math.exp(-Math.pow((y - 321) / 47, 2)), 0.31 * Math.exp(-Math.pow((y - 477) / 58, 2))) : 0;
        const offset = ((y - widget.y) * widget.w + left - widget.x) * 4;
        for (let x = left; x < left + width; x++) {
            const i = offset + (x - left) * 4;
            const sourceAlpha = base[i + 3] / 255;
            const peak = separator ? Math.max(base[i], base[i + 1], base[i + 2]) : 0;
            const ink = peak > 5 ? Math.min(1, peak / 60) : 0;
            const shade = shadow ? 1 - readouts * shadow[x - left] : 1;
            const edge = smooth(min, min + featherX, x) * (1 - smooth(max - featherX - 1, max - 1, x));
            const opacity = 1 - vertical * edge * shade * (1 - ink);
            // Restore the silver separator's antialiased foreground without retaining the black behind it.
            if (opacity > 0 && (ink || sourceAlpha < 1)) {
                for (let channel = 0; channel < 3; channel++) {
                    output[i + channel] = Math.min(255, Math.round(base[i + channel] * sourceAlpha / (ink ? opacity : 1)));
                }
            }
            output[i + 3] = Math.round(255 * opacity);
        }
    }
    return output;
}

function fadePatch(base, masked, widget, rect) {
    const [left, top, width, height] = rect;
    const patch = Buffer.alloc(width * height * 4);
    for (let row = 0; row < height; row++) {
        const offset = ((top + row - widget.y) * widget.w + left - widget.x) * 4;
        for (let col = 0; col < width; col++) {
            const source = offset + col * 4;
            const from = base[source + 3], to = masked[source + 3];
            if (from <= to) continue;
            const dest = (row * width + col) * 4;
            patch[dest] = base[source];
            patch[dest + 1] = base[source + 1];
            patch[dest + 2] = base[source + 2];
            // Composited over the masked image, full opacity restores the original panel.
            patch[dest + 3] = Math.round(255 * (from - to) / (255 - to));
        }
    }
    return patch;
}

module.exports = { contours, mask, fadePatch };
