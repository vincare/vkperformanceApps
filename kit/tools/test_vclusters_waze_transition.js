'use strict';

const assert = require('assert');
const path = require('path');
if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const HudApp = require(path.join(stage, 'hud'));
const { FUEL_WINDOW, FUEL_EDGE_INSET } = require(path.join(stage, 'panel_art'));
const { mask } = require(path.join(stage, 'waze_mask'));
const layout = require('../../apps/vclusters/hud/layouts/m340.json');
const rect = layout.widgets.find(w => w.id === 'm340_cover').hole2;
const photo = layout.widgets.find(w => w.id === 'm340_photo');
const [left, top, , height] = rect;
const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};
const [start, full, taper, end, width] = FUEL_EDGE_INSET;
// This edge opens the OEM fuel dial. A host under the app's layers also
// shows through there, before the Waze producer's first complete frame.
for (let y = top; y <= top + height; y++) {
    const [ex, ey] = FUEL_WINDOW[2], [bx, by] = FUEL_WINDOW[3];
    if (y < ey) continue;
    const inset = width * smooth(start, full, y) * (1 - smooth(taper, end, y));
    const distance = ((by - ey) * (left - ex + inset) - (bx - ex) * (y - ey)) /
        Math.hypot(by - ey, bx - ex);
    assert(distance >= 5, 'the hosted rectangle stays clear of the fuel opening at y=' + y);
}
const backdrop = mask(Buffer.alloc(photo.w * photo.h * 4, 255), photo, rect, 'left');
const alpha = (x, y) => backdrop[((y - photo.y) * photo.w + x - photo.x) * 4 + 3];
assert.strictEqual(alpha(left - 1, 350), 255);
assert.strictEqual(alpha(left, 350), 255, 'the map has no hard seam at the host edge');
assert(Array.from({ length: 14 }, (_, i) => alpha(left + i, 350)).some(a => a > 0 && a < 255),
    'the new edge is feathered');
assert.strictEqual(alpha(left + 20, 350), 0);
assert.strictEqual(alpha(left + 14, 250), 255, 'the new edge curves inward before meeting the upper panel');

let ready = false;
const events = [];
const menu = { current: 'trip', alpha: 1, at: 100 };
const hud = Object.assign(Object.create(HudApp.prototype), {
    sideMenus: { leftSide: menu },
    setting: key => key === 'leftSide' ? 'waze' : ready,
    widgets: new Map(),
    _sideRefs: () => new Map(),
    _sideOpacity: (_refs, value) => events.push(value),
    _status() {},
});
hud._tickLeftSide(300);
assert.strictEqual(menu.alpha, 1, 'keep the readouts while the Waze host is loading');
assert.deepStrictEqual(events, []);
ready = true;
hud._mapLive();
assert.strictEqual(menu.alpha, 0, 'hide the previous readouts as the map window opens');
assert.deepStrictEqual(events, [0]);
console.log('MView Waze: the host avoids the fuel gauge, has a feathered edge and keeps readouts until ready');
