'use strict';

const assert = require('assert');
const path = require('path');
if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const intro = require(path.join(stage, 'startup_intro'));
const Page = require(path.join(stage, 'page'));

function frame(elapsed) {
    const text = [];
    intro.draw({
        w: 1600, h: 520,
        clear: color => assert.strictEqual(color, '#000000'),
        text: (str, x, y, size, color, opts) => text.push({ str, x, y, size, alpha: color[3], font: opts.font }),
    }, elapsed);
    return text;
}

assert.deepStrictEqual(frame(499), []);
assert.deepStrictEqual(frame(500), []);
assert(frame(600)[0].alpha > 0 && frame(600)[0].alpha < 255, 'the title fades in after half a second');
const title = frame(1499);
assert.strictEqual(title.length, 1);
assert.strictEqual(title[0].str, 'MView');
assert.strictEqual(title[0].x, 800);
assert.strictEqual(title[0].alpha, 255);
assert.strictEqual(title[0].font, 'bold');
assert.strictEqual(frame(1500).length, 1);
const quote = frame(1585)[1];
assert(/2018.*BMW M Power/.test(quote.str));
assert.strictEqual(quote.x, 800);
assert(quote.alpha > 0 && quote.alpha < 255);
assert(/italic/.test(quote.font));
assert.strictEqual(frame(2450).length, 2, 'the quote is shown before the credits');
const credit = frame(2625)[2];
assert.strictEqual(credit.str, 'Created by VKPERFORMANCE LTD & VKDIGITALS.ORG');
assert.strictEqual(credit.x, quote.x);
assert(credit.y > quote.y && credit.size < quote.size, 'the credits sit below the quote as a smaller line');
assert(credit.alpha > 0 && credit.alpha < 255, 'the credits fade in');
assert(frame(3300).every(line => line.alpha === 255), 'hold the three lines so the credits can be read');
assert(frame(3800).every(line => line.alpha > 0 && line.alpha < 255), 'all three lines fade out together');
assert.deepStrictEqual(frame(4000), []);
assert.strictEqual(intro.DURATION, 4000);
assert.strictEqual(intro.nextFrame(0), 500);
assert.strictEqual(intro.nextFrame(1050), 1500);
assert.strictEqual(intro.nextFrame(2000), 2450);
assert.strictEqual(intro.nextFrame(2900), 3600);

let count = 0, clock = 10;
const realTime = process.uptime;
process.uptime = () => clock;
const ordinaryPage = new Error('normal menu');
const page = Object.assign(Object.create(Page.prototype), {
    ctx: { display: { presentIntro: () => { count++; } }, canvas: () => { throw ordinaryPage; } },
});
try {
    page.introVisibility(true);
    page.render();
    clock = 13.3;
    page.render();
    assert.strictEqual(count, 2);
    clock = 14;
    assert.throws(() => page.render(), error => error === ordinaryPage, 'the normal menu takes over at four seconds');
    page.introVisibility(false);
    page.introVisibility(true);
    assert.throws(() => page.render(), error => error === ordinaryPage, 'the same process never replays the intro');
    assert.strictEqual(count, 2);

    const interrupted = Object.assign(Object.create(Page.prototype), { ctx: page.ctx });
    interrupted.introVisibility(true);
    interrupted.introVisibility(false);
    interrupted.introVisibility(true);
    assert.throws(() => interrupted.render(), error => error === ordinaryPage, 'a skipped intro does not restart on a warm reopen');
} finally {
    clearTimeout(page.introTimer);
    process.uptime = realTime;
}
console.log('MView intro: black start, staged title, quote and credits, four-second handoff and no replay passed');
