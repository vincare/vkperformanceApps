'use strict';

const path = require('path');
const fonts = require('./kit/fonts');
const { setImage } = require('./kit/record');
const data = require('./kit/pack').open(path.join(__dirname, 'menu_fonts'));

const font = { font: 'vclusters-menu', literal: true };
const italic = { font: 'vclusters-menu-italic', literal: true };
const text = '#e0e1e4';
const secondary = '#b5b7be';
const selection = 0x48520001;
const divider = 0x48520002;
let ready = false;

fonts.register(font.font, data.json('regular.json'));
fonts.register(italic.font, data.json('italic.json'));

function prepare() {
    if (ready) return;
    const width = 512, height = 64;
    const pixels = Buffer.alloc(width * height * 4);
    const rule = Buffer.alloc(width * 4);
    for (let x = 0; x < width; x++) {
        const horizontal = x / (width - 1);
        const glow = Math.pow(Math.sin(Math.PI * horizontal), 0.6) * (1 - 0.32 * horizontal);
        const phase = x * Math.PI / 4.5 + 0.52 * Math.sin(x / 16) + 0.24 * Math.sin(x / 6.7);
        const wave = (1 + Math.cos(phase)) / 2;
        const stripe = 0.62 * wave + 0.38 * Math.pow(wave, 3);
        const fade = Math.min(1, horizontal * 24, (1 - horizontal) * 3.6);
        rule.set([136, 141, 149, Math.round(144 * fade)], x * 4);
        for (let y = 0; y < height; y++) {
            const center = Math.sin(Math.PI * y / (height - 1));
            const red = Math.round(15 + glow * (13 + center * (48 + 34 * stripe)));
            pixels.set([red, 4 + Math.round(6 * center * glow), 8 + Math.round(8 * center * glow), 255], (y * width + x) * 4);
        }
    }
    setImage(selection, width, height, pixels);
    setImage(divider, width, 1, rule);
    ready = true;
}

function panel(cv, x, y, w, h) {
    cv.gradientRect(x, y, w, h, [[0, '#151619'], [0.57, '#121317'], [1, '#101014']]);
}

function section(cv, x, y, w, h, label) {
    cv.fillRect(x, y, w, h, '#25272d');
    cv.fillRect(x, y, w, 1, '#41434a');
    cv.fillRect(x, y + h - 1, w, 1, '#36383e');
    cv.fillRect(x + 21, y + 8, 3, h - 16, '#db1738');
    cv.text(label, x + 34, y + h / 2 + 7, 23, text, font);
}

function row(cv, x, y, w, h, selected, arrow = false) {
    prepare();
    if (selected) {
        cv.image(selection, x, y, w, h);
        cv.fillRect(x + 2, y, w - 2, 1, '#75202e');
        cv.fillRect(x + 2, y + h - 5, w - 4, 3, '#e0283b25');
        cv.fillRect(x + 1, y + h - 2, w - 2, 2, '#e1374b');
        cv.fillRect(x, y + 1, 2, h - 3, '#7e202c');
        cv.fillRect(x + 2, y + 1, 2, h - 3, '#73152550');
    } else {
        cv.image(divider, x, y + h - 1, w, 1);
    }
    if (arrow) {
        const px = x + w - 20, center = y + h / 2;
        cv.quad([[px, center + 4], [px + 7, center], [px, center - 4], [px, center + 4]], secondary);
    }
}

function titleRule(cv, x, y, w) {
    cv.quad([[x, y + 3], [x + 6, y], [x + w, y], [x + w - 6, y + 3]], '#969ba4');
    cv.fillRect(x + 6, y, w - 12, 1, '#c8ccd2');
}

function header(cv, geometry, title) {
    const { left, height, width, titleLimit } = geometry;
    const size = 34;
    const x = left + 18;
    // Cover the native title even when it is longer than the current app title.
    // The renderer reserves the strip to the right for the BMW status area.
    cv.fillRect(left, 0, titleLimit - left, height, '#000000');
    cv.clip(x, 0, titleLimit - x, height);
    cv.text(title, x, height / 2 + 10, size, text, font);
    cv.noclip();
    cv.fillRect(0, height - 4, width, 4, '#000000');
    if (left > 16) titleRule(cv, 3, height - 3, left - 7);
    titleRule(cv, left + 7, height - 3, width - left - 27);
    return titleLimit;
}

function profileValue(cv, x, y, w, value) {
    const h = 40;
    cv.fillRect(x - 1, y - 1, w + 2, h + 2, '#a4253940');
    cv.fillRect(x, y, w, h, '#a02d40');
    cv.fillRect(x + 1, y + 1, w - 2, h - 2, '#110e12');
    cv.text(value, x + w / 2, y + 29, 27, text, Object.assign({ align: 'center' }, font));
    cv.quad([[x + w - 11, y + h - 4], [x + w - 4, y + h - 11],
        [x + w - 4, y + h - 4], [x + w - 11, y + h - 4]], '#ec5968');
}

function checkbox(cv, x, y, selected) {
    cv.fillRect(x, y, 26, 26, selected ? '#cf1836' : '#b8bac0');
    if (selected) {
        cv.line(x + 4, y + 13, x + 10, y + 20, 3.5, '#ffffff');
        cv.line(x + 10, y + 20, x + 22, y + 5, 3.5, '#ffffff');
    } else cv.fillRect(x + 1, y + 1, 24, 24, '#111115');
}

function radio(cv, x, y, selected) {
    const ink = selected ? '#e35364' : '#afb1b8';
    cv.arc(x, y, 9.5, 12, 0, 360, ink);
    if (selected) cv.circle(x, y, 6, ink);
}

module.exports = { font, italic, text, secondary, panel, section, header, row, profileValue, checkbox, radio };
