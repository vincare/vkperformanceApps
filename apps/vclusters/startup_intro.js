'use strict';

const { withAlpha } = require('./kit/gauges');
const { italic } = require('./menu_style');

const DURATION = 2000;
const TITLE_AT = 500;
const TITLE_END = 780;
const QUOTE_AT = 1500;
const QUOTE_END = 1670;
const FADE_OUT_AT = 1800;
const QUOTE = '2018 to today · BMW M Power makes every apex count.';

function ease(now, from, to) {
    const t = Math.max(0, Math.min(1, (now - from) / (to - from)));
    return t * t * (3 - 2 * t);
}

function draw(canvas, elapsed) {
    const fade = 1 - ease(elapsed, FADE_OUT_AT, DURATION);
    const title = ease(elapsed, TITLE_AT, TITLE_END) * fade;
    const quote = ease(elapsed, QUOTE_AT, QUOTE_END) * fade;
    const titleSize = Math.round(canvas.w * 0.052);
    const quoteSize = Math.round(canvas.w * 0.02);
    canvas.clear('#000000');
    if (title > 0) canvas.text('MView', canvas.w / 2, canvas.h / 2 - 7, titleSize,
        withAlpha('#ffffff', title), { font: 'bold', spacing: titleSize * 0.022, align: 'center', literal: true });
    if (quote > 0) canvas.text(QUOTE, canvas.w / 2, canvas.h / 2 + titleSize * 0.56, quoteSize,
        withAlpha('#d8e0ec', quote), Object.assign({ align: 'center' }, italic));
}

function nextFrame(elapsed) {
    if (elapsed < TITLE_AT) return TITLE_AT;
    if (elapsed < TITLE_END) return Math.min(elapsed + 32, TITLE_END);
    if (elapsed < QUOTE_AT) return QUOTE_AT;
    if (elapsed < QUOTE_END) return Math.min(elapsed + 32, QUOTE_END);
    if (elapsed < FADE_OUT_AT) return FADE_OUT_AT;
    return Math.min(elapsed + 32, DURATION);
}

module.exports = { DURATION, draw, nextFrame };
