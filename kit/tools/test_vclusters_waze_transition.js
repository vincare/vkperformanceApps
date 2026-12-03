'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const path = require('path');
if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const HudApp = require(path.join(stage, 'hud'));
const { ClusterRender } = require(path.join(stage, 'cluster_render_client'));
const { FUEL_WINDOW, FUEL_EDGE_INSET, fuelMapCutouts, safeLeftMapWindow } = require(path.join(stage, 'panel_art'));
const { mask, fadePatch } = require(path.join(stage, 'waze_mask'));
const layout = require('../../apps/vclusters/hud/layouts/m340.json');
const rect = layout.widgets.find(w => w.id === 'm340_cover').hole2;
const photo = layout.widgets.find(w => w.id === 'm340_photo');
const safe = safeLeftMapWindow(rect);
const [left, top, , height] = safe;
const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};
const [start, full, taper, end, width] = FUEL_EDGE_INSET;
// The cut-outs reveal the OEM dial through every compositor layer, so their
// corners must stay inside the opening even while Waze fills the left panel.
const base = Buffer.alloc(photo.w * photo.h * 4, 255);
const wide = mask(base, photo, rect, 'left');
const alphaAt = (pixels, x, y) => pixels[((y - photo.y) * photo.w + x - photo.x) * 4 + 3];
const cutouts = fuelMapCutouts(rect);
assert(cutouts.length > 0 && cutouts.length <= 8);
for (let y = top; y < top + height; y++) {
    const [ex, ey] = FUEL_WINDOW[2], [bx, by] = FUEL_WINDOW[3];
    const cut = cutouts.find(band => y >= band[1] && y < band[1] + band[3]);
    if (y < ey + 2) {
        assert(!cut, 'do not expose the original dial above the fuel opening at y=' + y);
        continue;
    }
    const inset = width * smooth(start, full, y) * (1 - smooth(taper, end, y));
    const far = ex + (bx - ex) * (y - ey) / (by - ey) - inset;
    const distance = (left - far) * (by - ey) / Math.hypot(by - ey, bx - ex);
    assert(distance >= 5, 'the hosted rectangle stays clear of the fuel opening at y=' + y);
    assert(cut && cut[0] === rect[0], 'the wide host leaves a window for the OEM fuel gauge at y=' + y);
    const right = cut[0] + cut[2];
    assert(right <= far - 3, 'a rectangular cut-out must never expose the OEM line beside the fuel gauge at y=' + y);
    assert(far - right < 16, 'preserve as much of the fuel opening as each rectangular band permits at y=' + y);
    assert.strictEqual(alphaAt(wide, right - 1, y), 255, 'the fuel clip stays outside the visible map');
    const guardEdge = Math.ceil(far + 3 * Math.hypot(by - ey, bx - ex) / (by - ey));
    for (let x = right; x <= guardEdge; x++) {
        assert.strictEqual(alphaAt(wide, x, y), 255, 'the loading guard stays outside the visible map');
    }
}
assert.strictEqual(alphaAt(wide, 105, 350), 0, 'the full map follows the outside panel arc');
const backdrop = mask(Buffer.alloc(photo.w * photo.h * 4, 255), photo, safe, 'left');
const alpha = (x, y) => alphaAt(backdrop, x, y);
assert.strictEqual(alpha(left - 1, 350), 255);
assert.strictEqual(alpha(left, 350), 255, 'the map has no hard seam at the host edge');
assert(Array.from({ length: 14 }, (_, i) => alpha(left + i, 350)).some(a => a > 0 && a < 255),
    'the new edge is feathered');
assert.strictEqual(alpha(left + 20, 350), 0);
assert.strictEqual(alpha(left + 14, 250), 255, 'the new edge curves inward before meeting the upper panel');

const overlay = fadePatch(base, wide, photo, rect);
for (let y = rect[1]; y < rect[1] + rect[3]; y++) {
    for (let x = rect[0]; x < rect[0] + rect[2]; x++) {
        const hidden = alphaAt(wide, x, y);
        const restored = overlay[((y - rect[1]) * rect[2] + x - rect[0]) * 4 + 3];
        assert.strictEqual(restored, hidden === 255 ? 0 : 255,
            'the temporary layer covers just the opening, including its feather');
    }
}

let ready = false, picked = 'waze';
const events = [];
const put = (ref, opacity) => events.push(['opacity', ref, opacity]);
const mapClient = {
    ready: true, blocked: false,
    set: (ref, opts) => put(ref, opts.opacity),
    uniform: (ref, name, values) => events.push([name, ref, values]),
    drop: ref => events.push(['drop', ref]),
    hasPendingInitialPixels: () => false,
};
const engine = { id: 'engine', type: 'text', menuSide: 'leftSide', toggle: 'leftSide=engine' };
const tyre = { id: 'tyre', type: 'text', menuSide: 'leftSide', toggle: 'leftSide=tyre' };
const tyreEffect = { id: 'tyre-bar', type: 'fill', menuSide: 'leftSide', toggle: 'leftSide=tyre' };
const widgets = [engine, tyre, tyreEffect];
const menu = { current: 'engine', requested: 'engine', widgets };
const hud = Object.assign(Object.create(HudApp.prototype), {
    sideMenus: { leftSide: menu },
    setting: key => key === 'leftSide' ? picked : (key === 'mapLeftUp' || key === 'mapUp') && ready,
    client: mapClient, clients: [mapClient], mapHostRect: rect, mapLive: true, mapShown: false,
    widgets: new Map([
        ['m340_photo', { w: photo, normalBackdrop: base }],
        ['m340_cover', { w: layout.widgets.find(w => w.id === 'm340_cover'), c: mapClient, ref: 1 }],
        ['engine', { w: engine, c: mapClient, ci: 0, ref: 2 }],
    ]),
    placed: [], sheets: [], movingWidgets: [], otherWidgets: [], layerStates: new Map(), stallTimers: new Map(),
    log: { info() {}, warn() {} },
    _syncSideNeeds() {},
    _sideMenuPlan: next => next,
    _createSideWidgets(next, opacity) {
        next.forEach(w => {
            const ref = w.id === 'm340_waze_reveal' ? 3 : w.id === 'tyre' ? 4 : 5;
            this.widgets.set(w.id, { w, c: mapClient, ci: 0, ref });
            put(ref, opacity);
        });
    },
    _blitDiff: (_x, pixels) => events.push(['backdrop', alphaAt(pixels, 105, 350)]),
    _status() {},
});
const tick = now => hud._tickSideMenu('leftSide', now);
const fade = now => hud._tickSideFade('leftSide', now);
tick(300);
assert.strictEqual(menu.current, 'engine', 'keep the readouts while the Waze host is loading');
assert.deepStrictEqual(events, []);
ready = true;
tick(350);
assert.strictEqual(hud.mapShown, false, 'the host cannot open before the fade image is uploaded');
assert.deepStrictEqual(events, [['opacity', 3, 0]]);
hud.layerStates.set('0:3', { state: 'shown' });
tick(400);
assert.strictEqual(hud.mapShown, true);
assert.deepStrictEqual(events.slice(1).map(event => event[0]), ['opacity', 'drop', 'u_hole3', 'backdrop', 'u_hole', 'u_hole2']);
assert.deepStrictEqual(events[1], ['opacity', 3, 1], 'put the opaque cover in place before showing Waze');
fade(900);
assert.deepStrictEqual(events.pop(), ['opacity', 3, 0.5]);
fade(1400);
assert.deepStrictEqual(events.slice(-2), [['opacity', 3, 0], ['drop', 3]]);
assert.strictEqual(hud.mapShown, true, 'the map remains after the temporary image is removed');
assert.strictEqual(hud.widgets.has('m340_waze_reveal'), false);

ready = false;
hud._mapLive();
assert.strictEqual(hud.mapShown, false);
assert.strictEqual(menu.mapWindow, null, 'a paused host can fade in again when it returns');
picked = 'tyre';
tick(1700);
hud.layerStates.set('0:4', { state: 'shown' });
tick(1750);
assert.strictEqual(menu.current, 'waze', 'wait for the entire left menu, including effects');
hud.layerStates.set('0:5', { state: 'shown' });
tick(1800);
assert.strictEqual(menu.current, 'tyre');
fade(2300);
assert.deepStrictEqual(events.slice(-2), [['opacity', 4, 0.5], ['u_sideOpacity', 5, [0.5]]]);
fade(2800);
assert.deepStrictEqual(events.slice(-2), [['opacity', 4, 1], ['u_sideOpacity', 5, [1]]]);
picked = 'none';
tick(2900);
assert.strictEqual(menu.current, 'none');
assert.strictEqual(menu.fade, null);

const connection = new ClusterRender('vclusters');
const messages = [];
connection._send = message => messages.push(message);
connection._event({ ev: 'hello', backend: 'id7', targets: 'map:1088x480,panel:1920x720', host_layers: 1, host_hide: 1, cutout: 1 });
connection.cutout(0, cutouts[0]);
connection.cutout(0);
assert.deepStrictEqual(messages.map(x => [x.op, x.target, x.id, x.w]), [
    ['cutout', 'panel', 0, cutouts[0][2]], ['cutout', 'panel', 0, 0],
]);
connection.hostMap(rect, true);
assert.strictEqual(messages[2].shown, 0);
assert.strictEqual(messages[2].hide, 1, 'a hidden host can keep the producer ready without showing its picture');

const client = new EventEmitter();
Object.assign(client, {
    ready: true, hostLayers: true, hostHide: true, canCutout: true,
    cutout: (id, band) => events.push(['cut', id, band]),
    hostMap: (which, hidden) => events.push(['host', which, hidden]),
    uniform: (_ref, name, values) => events.push([name, values]),
});
let leftChoice = 'waze';
const cover = layout.widgets.find(w => w.id === 'm340_cover');
const routed = Object.assign(Object.create(HudApp.prototype), {
    client, started: true, viewProfile: 'sport', activeName: 'm340',
    mapLayout: true, mapLeftWindow: rect, safeLeftMapWindow: safe, mapWindow: [686, 140, 548, 448],
    ctx: { settings: { get: () => 'sport' } },
    log: { warn() {} },
    setting: key => key === 'viewLeftsport' ? leftChoice : key === 'viewCentersport' ? 'waze' : false,
    vstate: { hold: () => false }, waze: { up: false, want() {} },
    widgets: new Map([['m340_cover', { w: cover, c: client, ref: 1 }]]),
});
const hostEvent = (which, shown) => client.emit('host', {
    target: 'map', into: 'panel', shown, x: which[0], y: which[1], w: which[2], h: which[3],
});
const guard = ['u_fuelMapGuard', [rect[0] - cover.x, rect[1] - cover.y, rect[2], rect[3]]];
const clearGuard = ['u_fuelMapGuard', [0, 0, 0, 0]];
const addCuts = cutouts.map((band, id) => ['cut', id, band]);
const clearCuts = cutouts.map((_, id) => ['cut', id, undefined]);
routed._wireClientEvents(client, 0);
events.length = 0;
routed._wazeWant();
assert.deepStrictEqual(events, [['host', rect, true]], 'no cut-outs or visible wide host while Waze loads');
hostEvent(rect, 0);
assert.strictEqual(routed.mapHostLive, false);
routed.waze.up = true;
events.length = 0;
routed._wazeWant();
assert.deepStrictEqual(events, addCuts.concat([guard, ['host', rect, false]]), 'cover the fuel gap before showing the wide host');
hostEvent(rect, 1);
assert.strictEqual(routed.mapHostLive, true);

routed.waze.up = false;
events.length = 0;
routed._wazeWant();
assert.deepStrictEqual(events, [['host', rect, true]], 'keep the fuel protection while the old host hides');
hostEvent(rect, 1);
assert.strictEqual(events.length, 1, 'an acknowledgement for the old visible host cannot remove protection');
hostEvent(rect, 0);
assert.deepStrictEqual(events.slice(1), [clearGuard].concat(clearCuts));

routed.waze.up = true;
routed._wazeWant();
events.length = 0;
client.emit('refused', 'cutout');
assert.deepStrictEqual(events, [['host', safe, false]]);
hostEvent(rect, 1);
assert.strictEqual(events.length, 1, 'a stale wide host event cannot remove the fuel protection');
hostEvent(safe, 1);
assert.deepStrictEqual(events.slice(1), [clearGuard].concat(clearCuts));

client.hostHide = false;
routed.mapCutoutRefused = false;
routed.waze.up = false;
events.length = 0;
routed._wazeWant();
assert.deepStrictEqual(events, [], 'older renderers keep the safe window while Waze loads');
routed.waze.up = true;
routed._wazeWant();
assert.deepStrictEqual(events, addCuts.concat([guard, ['host', rect, false]]));

events.length = 0;
leftChoice = 'none';
routed._wazeWant();
assert.deepStrictEqual(events, [['host', routed.mapWindow, false]]);
hostEvent(routed.mapWindow, 1);
assert.deepStrictEqual(events.slice(1), [clearGuard].concat(clearCuts));
console.log('MView Waze: full panel contour, guarded loading, fuel cut-outs, renderer fallback and ready fade passed');
