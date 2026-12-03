const assert = require('assert');
const path = require('path');
const EventEmitter = require('events');

const stagePath = process.argv[2];
if (!stagePath) throw new Error('pass a VClusters preview stage directory');
const stageJs = path.resolve(stagePath, 'source/javascript');
const HudApp = require(path.join(stageJs, 'hud.js'));
const { ClusterRender } = require(path.join(stageJs, 'cluster_render_client.js'));
const layout = require('../../apps/vclusters/hud/layouts/m340.json');

const hud = Object.create(HudApp.prototype);
const events = [];
let selected = 'setup';
let currentRef = 0;
const client = new EventEmitter();
Object.assign(client, {
    app: 'vclusters', ready: true, blocked: false, backend: 'id7',
    drop(ref) { events.push(['drop', ref]); },
    set(ref, opts) { events.push(['alpha', ref, opts.opacity]); },
    uniform(ref, _name, values) { events.push(['alpha', ref, values[0]]); },
    hasPendingInitialPixels: () => false,
    status(request) { events.push(['status', request]); },
});
const widgets = [].concat(...['setup', 'engine', 'trip'].map(mode => ['text', 'fill'].map(type => ({
    id: mode + '-' + type, type, toggle: 'rightSide=' + mode, menuSide: 'rightSide',
}))));
Object.assign(hud, {
    client, clients: [client], widgets: new Map(), setting: () => selected,
    sideMenus: { rightSide: { widgets, current: 'setup', requested: 'setup' } },
    layerStates: new Map(), stallTimers: new Map(), placed: [], sheets: [], movingWidgets: [], otherWidgets: [],
    log: { info: () => {}, warn: message => events.push(['warn', message]) },
    _sideMenuPlan: next => next,
    _syncSideNeeds: () => {},
    _createSideWidgets(next, opacity) {
        next.forEach(w => {
            const ref = ++currentRef;
            this.widgets.set(w.id, { w, ref, ci: 0, c: client });
            events.push(['create', ref, opacity]);
        });
    },
});
hud._wireClientEvents(client, 0);
hud._createSideWidgets(widgets.slice(0, 2), 1);
const right = hud.sideMenus.rightSide;
hud.layerStates.set('0:1', { state: 'shown' });
const imageStatus = (writes) => [
    'layer 10 image of vclusters on panel, content z 4: shown',
    '  1 writes, 28 KB, 0 failed',
    'layer 11 image of vclusters on panel, content z 4: shown',
    '  ' + writes + ' writes, 28 KB, 0 failed',
].join('\n');

selected = 'engine';
client.blocked = true;
hud._tickSideMenu('rightSide', 95);
assert.strictEqual(right.pending, undefined, 'a congested socket does not start a new panel upload');
assert.strictEqual(right.requested, 'setup', 'the requested change remains pending until drainage');
client.blocked = false;
hud._tickSideMenu('rightSide', 100);
assert.deepStrictEqual(events.slice(-2), [['create', 3, 0], ['create', 4, 0]]);
hud.layerStates.set('0:4', { state: 'shown' });
hud._tickSideMenu('rightSide', 125);
assert.strictEqual(right.current, 'setup', 'an acknowledged effect alone must stay hidden');
assert.deepStrictEqual(events.slice(-2), [['create', 3, 0], ['create', 4, 0]]);
hud.layerStates.set('0:3', { state: 'shown' });
hud._tickSideMenu('rightSide', 150);
assert.strictEqual(events[events.length - 1][0], 'status');
const first = right.pending.uploadCheck;
client.emit('status', imageStatus(0), first);
hud._tickSideMenu('rightSide', 200);
assert.strictEqual(right.current, 'setup', 'shown without a committed pixel write must stay hidden');
hud._tickSideMenu('rightSide', 250);
const second = right.pending.uploadCheck;
client.emit('status', imageStatus(1), first);
hud._tickSideMenu('rightSide', 260);
assert.strictEqual(right.current, 'setup', 'a response for another request cannot unveil the panel');
client.emit('status', imageStatus(1), second);
hud._tickSideMenu('rightSide', 270);
assert.strictEqual(right.current, 'engine');
assert.deepStrictEqual(events.slice(-2), [['drop', 1], ['drop', 2]]);
hud._tickSideFade('rightSide', 270);
assert.deepStrictEqual(events.slice(-2), [['alpha', 3, 0], ['alpha', 4, 0]]);
hud._tickSideFade('rightSide', 770);
assert.deepStrictEqual(events.slice(-2), [['alpha', 3, 0.5], ['alpha', 4, 0.5]]);
hud._tickSideFade('rightSide', 1270);
assert.deepStrictEqual(events.slice(-2), [['alpha', 3, 1], ['alpha', 4, 1]]);
assert.strictEqual(right.fade, null);

selected = 'trip';
hud._tickSideMenu('rightSide', 1400);
selected = 'setup';
hud._tickSideMenu('rightSide', 1420);
assert.deepStrictEqual(events.slice(-4), [['drop', 5], ['drop', 6], ['create', 7, 0], ['create', 8, 0]]);
assert.strictEqual(right.current, 'engine', 'rapid presses discard only an unfinished menu');
hud._tickSideMenu('rightSide', 4000);
assert.strictEqual(right.current, 'engine', 'a timeout preserves the last complete menu');
assert.strictEqual(right.pending, null);
assert(hud.widgets.has('engine-text') && hud.widgets.has('engine-fill'));
assert(!hud.widgets.has('setup-text'));

hud._sideMenuPlan = (next, replacing) => replacing || !hud.widgets.size ? next : null;
selected = 'trip';
hud._tickSideMenu('rightSide', 4100);
assert.deepStrictEqual(events.slice(-4), [['drop', 3], ['drop', 4], ['create', 9, 0], ['create', 10, 0]]);
client.emit('refused', 'layer', 9, 'pixel limit');
hud._tickSideMenu('rightSide', 4200);
assert.strictEqual(right.pending.target, 'engine', 'on a constrained renderer a refused replacement reloads the previous menu');
assert.deepStrictEqual(events.slice(-2), [['create', 11, 0], ['create', 12, 0]]);
client.backend = 'pc-preview';
hud.layerStates.set('0:11', { state: 'shown' });
hud.layerStates.set('0:12', { state: 'shown' });
hud._tickSideMenu('rightSide', 4220);
assert.strictEqual(right.pending, null);
assert.strictEqual(right.current, 'engine');
assert(hud.widgets.has('engine-text') && hud.widgets.has('engine-fill'));

hud.viewProfile = 'sport';
hud.activeName = 'm340';
hud.ctx = { settings: { get: () => 'mtrack', set: () => assert.fail('fixed M-TRACK must ignore BC') } };
hud._nextBcWidget();

// The real transport preserves request order, including ordinary status requests.
const transport = new ClusterRender('vclusters');
const replies = [];
transport.connected = true;
transport._send = () => {};
transport.on('status', (_text, request) => replies.push(request));
transport.status();
transport.status(first);
transport.status(second);
for (let i = 0; i < 3; i++) transport._event({ ev: 'status', text: '' });
assert.deepStrictEqual(replies, [null, first, second]);

// Check both panels against the renderer's layer and texture budgets.
const planning = Object.create(HudApp.prototype);
planning.size = [1920, 720];
const capacity = 1920 * 720 / 4;
const all = layout.widgets.map(w => {
    const side = /^(leftSide|rightSide)=/.exec(w.toggle || '');
    return side ? Object.assign({ menuSide: side[1] }, w) : w;
});
const modes = side => Array.from(new Set(all.filter(w => w.menuSide === side).map(w => w.toggle)));
const [mapX, mapY, mapW, mapH] = all.find(w => w.id === 'm340_cover').hole2;
const mapFade = { type: 'artwork', id: 'm340_waze_reveal', own: true, x: mapX, y: mapY, w: mapW, h: mapH,
    z: 1, menuSide: 'leftSide', toggle: 'leftSide=waze' };
const leftModes = modes('leftSide').concat('leftSide=none', 'leftSide=waze');
const rightModes = modes('rightSide');
let variants = 0;
for (const left of leftModes) {
    for (const right of rightModes) {
        const shown = all.filter(w => !w.menuSide || w.toggle === left || w.toggle === right);
        let initial = planning._plan(shown, capacity, 4);
        if (planning._connCounts(initial).some(n => n > 8)) initial = planning._plan(shown, Infinity, Infinity);
        for (const next of leftModes.concat(rightModes).filter(mode => mode !== right && mode !== left)) {
            const side = next.split('=')[0];
            planning._layerRefs = () => initial.map((e, key) => ({ ci: e.conn, key }));
            const nextWidgets = next === mapFade.toggle ? [mapFade] : all.filter(w => w.toggle === next);
            const replacing = new Set(initial.map((e, key) => (e.kind === 'sheet' ? e.menuSide : e.w.menuSide) === side ? key : -1));
            const staged = planning._sideMenuPlan(nextWidgets);
            if (next === mapFade.toggle) assert(staged, 'Waze can fade in with the previous left menu still resident');
            const incoming = staged || planning._sideMenuPlan(nextWidgets, replacing);
            const resident = staged ? initial : initial.filter((_, key) => !replacing.has(key));
            assert(incoming, 'cannot stage ' + next + ' while showing ' + right + ' and ' + left);
            const before = planning._connCounts(resident);
            assert(planning._connCounts(resident.concat(incoming)).every((count, i) => count <= Math.max(8, before[i] || 0)));
            const bytes = resident.concat(incoming).reduce((total, e) => {
                if (e.kind === 'sheet') return total + e.w * e.h * 8;
                if (['artwork', 'text', 'icon'].includes(e.w.type)) return total + e.w.w * e.w.h * 8;
                return total;
            }, 0);
            assert(bytes <= 16 * 1024 * 1024, 'both menus must fit in the renderer pixel budget');
            variants++;
        }
    }
}
console.log('BC right panel: readiness, shared fade, rapid presses, timeout, fixed M-TRACK and ' + variants + ' left/right layer plans passed');
