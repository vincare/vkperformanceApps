'use strict';

/* Inner edges of the dial opening and of the left widget panel, in cluster pixels. */
const contours = {
    center: [[140, 738, 1182], [209, 697, 1223], [290, 686, 1234], [447, 686, 1234],
        [526, 697, 1223], [588, 724, 1196]],
    left: [[140, 350, 564], [198, 285, 534], [255, 221, 497], [330, 176, 481],
        [406, 205, 488], [478, 241, 508], [548, 290, 537]],
};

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
    const featherX = center ? 38 : 16, featherTop = center ? 27 : 14, featherBottom = center ? 32 : 14;
    const shadow = center ? Array.from({ length: width }, (_, col) => Math.exp(-Math.pow((left + col - 1000) / 136, 2))) : null;
    let segment = 0;
    for (let y = top; y < top + height; y++) {
        while (segment < contour.length - 2 && contour[segment + 1][0] <= y) segment++;
        const a = contour[segment], b = contour[segment + 1];
        const t = (y - a[0]) / (b[0] - a[0]);
        const min = a[1] + (b[1] - a[1]) * t, max = a[2] + (b[2] - a[2]) * t;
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

module.exports = { contours, mask };
