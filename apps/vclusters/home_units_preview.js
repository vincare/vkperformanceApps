'use strict';

const { inflateSync } = require('zlib');
const { Canvas } = require('./kit/canvas');
const { setImage } = require('./kit/record');
const data = require('./hud_data');
const text = require('./hud_text');

const SIZE = 310;
const IMAGE = 0x48530001;
let image;

function unitsPreview() {
    if (image) return image;

    const cv = new Canvas(SIZE, SIZE);
    cv.gradientRect(0, 0, SIZE, SIZE, [[0, '#23262a'], [0.50, '#17191c'], [1, '#0c0e10']]);
    const digits = [245, 246, 247, 255];
    const units = [191, 195, 201, 255];

    function label(value, font, color, x, y, width) {
        const height = text.loadFont(font).metrics.cellHeight;
        cv.blit({ w: width, h: height, d: text.drawText(width, height, value, { font, color }) }, x, y);
    }

    function speed(value, unit, font, y, unitY) {
        const width = text.measure(value, font);
        const unitWidth = text.measure(unit, 'm_tiny');
        const gap = 10;
        const x = Math.round((SIZE - width - gap - unitWidth) / 2);
        label(value, font, digits, x, y, width);
        label(unit, 'm_tiny', units, x + width + gap, unitY, unitWidth);
    }

    function scale(assetName, value, y) {
        const asset = data.json('art/' + assetName + '.json');
        const pixels = inflateSync(Buffer.from(asset.rgba, 'base64'));
        for (let i = 0; i < pixels.length; i += 4) {
            const grey = Math.round(pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722);
            pixels[i] = pixels[i + 1] = pixels[i + 2] = grey;
        }
        const [width, height] = [214, 19]; // Engine data rails at their original size.
        cv.blit({ w: width, h: height, d: pixels }, (SIZE - width) / 2, y + 35);
        const labelWidth = text.measure(value, 'rc_reg2');
        label(value, 'rc_reg2', units, Math.round((SIZE - labelWidth) / 2), y, labelWidth);
    }

    speed('120', 'km/h', 'sq_speed_large', 13, 43);
    speed('75', 'mph', 'sq_speed_small', 80, 97);
    cv.fillRect(40, 145, SIZE - 80, 1, '#ffffff23');
    cv.fillRect(40, 221, SIZE - 80, 1, '#ffffff23');
    scale('cool_rail', '°C / °F', 155);
    scale('boost_rail', 'bar / psi', 232);

    setImage(IMAGE, SIZE, SIZE, cv.d);
    image = { id: IMAGE, w: SIZE, h: SIZE };
    return image;
}

module.exports = unitsPreview;
