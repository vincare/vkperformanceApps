'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const path = require('path');
if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const HudApp = require(path.join(stage, 'hud'));
const { ClusterRender } = require(path.join(stage, 'cluster_render_client'));
const { FUEL_WINDOW, FUEL_EDGE_INSET, fuelMapCutouts, safeLeftMapWindow } = require(path.join(stage, 'panel_art'));
const { mask } = require(path.join(stage, 'waze_mask'));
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
// This edge opens the OEM fuel dial. A host under the app's layers also
// shows through there, before the Waze producer's first complete frame.
const wide = mask(Buffer.alloc(photo.w * photo.h * 4, 255), photo, rect, 'left');
const alphaAt = (pixels, x, y) => pixels[((y - photo.y) * photo.w + x - photo.x) * 4 + 3];
const cutouts = fuelMapCutouts(rect);
assert(cutouts.length > 0 && cutouts.length <= 8);
for (let y = top; y < top + height; y++) {
    const [ex, ey] = FUEL_WINDOW[2], [bx, by] = FUEL_WINDOW[3];
    if (y < ey) continue;
    const inset = width * smooth(start, full, y) * (1 - smooth(taper, end, y));
    const far = ex + (bx - ex) * (y - ey) / (by - ey) - inset;
    const distance = (left - far) * (by - ey) / Math.hypot(by - ey, bx - ex);
    assert(distance >= 5, 'the hosted rectangle stays clear of the fuel opening at y=' + y);
    const cut = cutouts.find(band => y >= band[1] && y < band[1] + band[3]);
    assert(cut && cut[0] === rect[0] && cut[0] + cut[2] >= far + 2, 'the wide host clips the fuel opening at y=' + y);
    assert.strictEqual(alphaAt(wide, cut[0] + cut[2] - 1, y), 255, 'the fuel clip stays outside the visible map');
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

const connection = new ClusterRender('vclusters');
const messages = [];
connection._send = message => messages.push(message);
connection._event({ ev: 'hello', backend: 'id7', targets: 'map:1088x480,panel:1920x720', host_layers: 1, host_hide: 1, cutout: 1 });
connection.cutout(0, cutouts[0]);
connection.cutout(0);
assert.deepStrictEqual(messages.map(x => [x.op, x.target, x.id, x.w]), [
    ['cutout', 'panel', 0, cutouts[0][2]], ['cutout', 'panel', 0, 0],
]);

const client = new EventEmitter();
Object.assign(client, {
    ready: true, hostLayers: true, hostHide: true, canCutout: true,
    cutout: (id, band) => events.push(['cut', id, band]),
    hostMap: (which, hidden) => events.push(['host', which, hidden]),
});
let leftChoice = 'waze';
const routed = Object.assign(Object.create(HudApp.prototype), {
    client, started: true, viewProfile: 'sport', activeName: 'm340',
    mapLayout: true, mapLeftWindow: rect, safeLeftMapWindow: safe, mapWindow: [686, 140, 548, 448],
    ctx: { settings: { get: () => 'sport' } },
    log: { warn() {} },
    setting: key => key === 'viewLeftsport' ? leftChoice : key === 'viewCentersport' ? 'waze' : false,
    vstate: { hold: () => false }, waze: { want() {} },
});
routed._wireClientEvents(client, 0);
events.length = 0;
routed._wazeWant();
assert.deepStrictEqual(events.slice(0, -1), cutouts.map((band, id) => ['cut', id, band]));
assert.deepStrictEqual(events[events.length - 1], ['host', rect, false]);
events.length = 0;
client.emit('refused', 'cutout');
assert.deepStrictEqual(events, [['host', safe, false]]);
client.emit('host', { target: 'map', into: 'panel', shown: 1, x: rect[0], y: rect[1], w: rect[2], h: rect[3] });
assert.strictEqual(events.length, 1, 'a stale wide host event cannot remove the fuel protection');
client.emit('host', { target: 'map', into: 'panel', shown: 1, x: safe[0], y: safe[1], w: safe[2], h: safe[3] });
assert.deepStrictEqual(events.slice(1), cutouts.map((_, id) => ['cut', id, undefined]));
leftChoice = 'none';
routed._wazeWant();
assert.deepStrictEqual(events[events.length - 1], ['host', routed.mapWindow, false]);
console.log('MView Waze: full panel contour, fuel cut-outs, renderer fallback and ready transition passed');
