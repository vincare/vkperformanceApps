'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { inflateSync } = require('zlib');
if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const badges = require(path.join(stage, 'bmw_badges'));
const svg = require(path.join(stage, 'badge_svg'));
const Hud = require(path.join(stage, 'hud'));
const Page = require(path.join(stage, 'page'));
const { RenderClient } = require(path.join(stage, 'kit/renderd'));
const { Recorder, imageById, setImage } = require(path.join(stage, 'kit/record'));
const layout = require('../../apps/vclusters/hud/layouts/m340.json');
const art = require('../../apps/vclusters/hud/art/m340.json');
const original = inflateSync(Buffer.from(art.rgba, 'base64'));
const source = path.resolve(__dirname, '../../apps/vclusters/Icons/BMW_Badges');
const pack = require(path.join(stage, 'kit/pack')).open(path.join(stage, 'Icons'));
const fileNames = fs.readdirSync(source).filter(name => name.endsWith('.svg')).sort();
assert.strictEqual(fileNames.length, 52);
assert.deepStrictEqual(badges.entries[0], { id: badges.DEFAULT, label: 'M Badge', rowKey: badges.DEFAULT });
const inMenu = new Set(badges.entries.slice(1).map(({ id }) => id + '-logo.svg'));
const removed = 'm m225d m228i m235i m325d m328i m335d m335i m425d m428i m435d m435i m525i m528i m535d m535i m545i';
assert.deepStrictEqual(fileNames.filter(name => !inMenu.has(name)),
    removed.split(' ').map(id => id + '-logo.svg').sort());
assert.strictEqual(inMenu.size, 35);
assert.deepStrictEqual(badges.entries.filter(badge => badge.group === 'BMW M Models').map(badge => badge.id),
    ['m2', 'm3', 'm4', 'm5', 'm6', 'm8']);
assert.deepStrictEqual(badges.entries.filter(badge => badge.group === 'BMW 6 Series').map(badge => badge.id), ['m6']);
assert.strictEqual(badges.entry('m6').group, 'BMW M Models', 'reopening focuses the main M6 entry');
assert.deepStrictEqual(badges.entries.filter(badge => badge.group === 'BMW 8 Series').map(badge => badge.id),
    ['m840d', 'm840i', 'm850i']);
for (const name of fileNames) {
    const bytes = fs.readFileSync(path.join(source, name));
    assert(pack.bytes('BMW_Badges/' + name).equals(bytes), 'the packed SVG is byte-identical');
    const model = name.slice(0, -9);
    const parsed = svg.parse(bytes.toString('utf8'));
    assert(parsed.shapes.length >= 4);
    const image = svg.raster(parsed, 480, 50);
    assert(image[3] === 0 && image.some((v, i) => i % 4 === 3 && v === 255));
    assert.strictEqual(badges.entry(model).id, inMenu.has(name) ? model : badges.DEFAULT);
}
assert.strictEqual(badges.entry('missing').id, badges.DEFAULT);
assert.throws(() => svg.parse('<svg viewBox="0 0 1 1"><path d="M"/></svg>'));

const mSvg = svg.parse(pack.bytes('BMW_Badges/m-logo.svg').toString('utf8'));
const mPatch = badges.patch(badges.DEFAULT);
const badgeFrame = new Recorder(1600, 520);
badges.drawThumbnail(badgeFrame, badges.DEFAULT, 0, 30);
badges.drawThumbnail(badgeFrame, 'missing', 0, 30);
assert.strictEqual(badgeFrame.images.size, 1, 'a missing badge uses the M thumbnail');
const [mThumbnail] = badgeFrame.images;
assert(imageById.get(mThumbnail).data.equals(svg.raster(mSvg, 480, 50)), 'M Badge shows the original m-logo.svg');
badgeFrame.reset();
badges.drawPreview(badgeFrame, badges.DEFAULT, 0, 0, 1);
const [mPreview] = badgeFrame.images;
assert(imageById.get(mPreview).data.equals(mPatch), 'the preview uses the same M badge as the cluster');

const ids = badges.entries.map(({ rowKey }) => rowKey);
assert.strictEqual(new Set(ids).size, ids.length, 'both M6 rows have separate focus targets');
const display = { focusKey: ids[0] };
const menu = Object.assign(Object.create(Page.prototype), { ctx: { display }, kick() {} });
const headingsSeen = new Set();
let rows, headings;
const canvas = { fillRect() {}, text: (label, x, y) => {
    headings.push({ label, y });
    headingsSeen.add(label);
} };
function drawList() {
    rows = [];
    headings = [];
    menu.menuRows(canvas, 'view:badges', ids, 0, 0, 600, 440,
        (i, y, h) => rows.push({ id: ids[i], y, h }), i => badges.entries[i].group);
}
drawList();
assert.deepStrictEqual(headings.map(({ label }) => label), ['BMW M Models']);
for (const id of ids.slice(1)) {
    assert(menu.moveMenuList(1));
    drawList();
    assert.strictEqual(display.focusKey, id, 'rotation skips section headers');
    assert(rows.some(row => row.id === id), 'the focused badge remains visible');
    assert(rows.every(({ y, h }) => y + h <= 440), 'badge rows fit under the section headings');
    assert(headings.every(({ y }) => rows.some(row => row.y > y)), 'no orphaned section heading');
    const first = badges.entries.find(entry => entry.rowKey === rows[0].id);
    if (first.group) assert.strictEqual(headings[0].label, first.group, 'the current group stays visible');
}
assert.strictEqual(headingsSeen.size, 7);
menu.menuList = null;
drawList();
assert(rows.some(row => row.id === badges.entry('m850i').rowKey), 'reopening the menu reveals the saved section');
assert(menu.swipeMenuList(-10000));
drawList();
assert.strictEqual(rows[0].id, badges.DEFAULT);

const renderer = new RenderClient('vclusters');
const resident = new Set();
const uploaded = new Map();
const backdrop = 1;
const frame = new Recorder(1600, 520);
Object.assign(renderer, {
    ready: true, native: true, placement: {}, info: { pixmaps: true, maxPixmapSide: 2048 },
    _write(message) {
        const type = message.readUInt32LE(0);
        if (type === 0x4d520003) {
            const id = message.readUInt32LE(8);
            resident.add(id);
            uploaded.set(id, (uploaded.get(id) || 0) + 1);
            assert(resident.size <= 64, 'the renderer never receives more than 64 live textures');
        } else if (type === 11) {
            const id = message.readUInt32LE(8);
            assert(!frame.images.has(id), 'eviction keeps textures needed by the incoming frame');
            assert(!renderer.frameImages.has(id), 'only unused textures need eviction in this menu');
            assert(resident.delete(id));
        } else if (type === 0x4d520004) {
            assert(resident.has(message.readUInt32LE(8)), 'only resident textures receive pixels');
        } else if (type === 7) {
            for (const id of frame.images) assert(resident.has(id), 'all badge images can be drawn');
        }
        return true;
    },
});
setImage(backdrop, 1, 1, Buffer.from([0, 0, 0, 255]));
const order = ids.map((_, i) => i);
const models = badges.entries.map(({ id }) => id);
for (const i of order.concat(order.slice().reverse())) {
    frame.reset().image(backdrop, 0, 0, 800, 360);
    for (const id of models.slice(Math.max(0, i - 5), i + 1)) badges.drawThumbnail(frame, id, 100, 50);
    badges.drawPreview(frame, models[i], 400, 40, 0.5);
    assert(renderer.frame(frame));
}
assert.strictEqual(uploaded.get(backdrop), 1, 'a visible texture stays resident throughout scrolling');
assert(Array.from(uploaded.values()).some(count => count > 1), 'returning to an evicted badge reloads its texture');
assert.strictEqual(resident.size, 64, 'the test reaches the renderer limit in both scroll directions');

const w = layout.widgets.find(w => w.id === 'm340_photo');
const normal = Buffer.from(original), withWaze = Buffer.from(original), withBmw = Buffer.from(original);
const photo = { w, normalBackdrop: normal, bmwBackdrop: withBmw, px: withWaze,
    mapBackdrops: new Map([['waze', withWaze]]), defaultBadge: badges.crop(original, w) };
let picked = 'm2';
const writes = [];
const hud = Object.assign(Object.create(Hud.prototype), {
    setting: () => picked,
    _blit: (_layer, dirty, pixels) => writes.push({ dirty, bytes: pixels.length }),
});
const { x, y, w: width, h } = badges.ZONE;
const dirty = [{ x: x - w.x, y: y - w.y, w: width, h }];
hud._clusterBadge(photo);
assert.deepStrictEqual(writes, [{ dirty, bytes: width * h * 4 }]);
hud._clusterBadge(photo);
assert.strictEqual(writes.length, 1, 're-selecting a badge produces no upload');
for (const changed of [normal, withWaze, withBmw]) {
    const expected = Buffer.from(original);
    badges.put(expected, w, badges.patch('m2'));
    assert(changed.equals(expected), 'only the badge rectangle changes, including in the Waze backdrop');
}
for (const model of ['m6', 'm8']) {
    picked = model;
    hud._clusterBadge(photo);
    const expected = Buffer.from(original);
    badges.put(expected, w, badges.patch(model));
    assert(normal.equals(expected) && withWaze.equals(expected) && withBmw.equals(expected));
}
assert.strictEqual(writes.length, 3);
picked = 'm235i';
hud._clusterBadge(photo);
assert.strictEqual(writes.length, 4);
const expectedDefault = Buffer.from(original);
badges.put(expectedDefault, w, mPatch);
assert(!expectedDefault.equals(original), 'M replaces the M340i baked into the original artwork');
assert(normal.equals(expectedDefault) && withWaze.equals(expectedDefault) && withBmw.equals(expectedDefault),
    'an excluded saved badge falls back to M on each cluster backdrop');
picked = badges.DEFAULT;
hud._clusterBadge(photo);
assert.strictEqual(writes.length, 4, 'selecting the already visible M emblem needs no repaint');
console.log('BMW Badges: sections, original SVGs, live updates and standalone M in all previews passed');
