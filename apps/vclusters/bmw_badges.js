'use strict';

const path = require('path');
const { inflateSync } = require('zlib');
const { open } = require('./kit/pack');
const { setImage } = require('./kit/record');
const data = require('./hud_data');
const svg = require('./badge_svg');

const KEY = 'bmwBadge';
const DEFAULT = 'default';
const DEFAULT_ASSET = 'm-logo.svg';
const ZONE = { x: 841, y: 88, w: 260, h: 42 };
// Dedicated M models from the archive, followed by the series sections.
// One design can appear in both places and keeps the same saved ID.
const groups = [
    ['BMW M Models', 'M2 M3 M4 M5 M6 M8'],
    ['BMW 2 Series', 'M220d M220i M230i M240i'],
    ['BMW 3 Series', 'M320d M320i M325i M330d M330i M340d M340i'],
    ['BMW 4 Series', 'M420d M420i M430d M430i M440d M440i'],
    ['BMW 5 Series', 'M520d M520i M525d M530d M530i M540d M540i M550d M550i'],
    ['BMW 6 Series', 'M6'],
    ['BMW 8 Series', 'M840d M840i M850i'],
];
const entries = [{ id: DEFAULT, label: 'M Badge', rowKey: DEFAULT }];
const catalogue = new Map([[DEFAULT, entries[0]]]);
for (const [group, models] of groups) {
    for (const model of models.split(' ')) {
        const id = model.toLowerCase();
        const badge = { id, label: model + ' Badge', group, rowKey: group + ':' + id };
        entries.push(badge);
        if (!catalogue.has(id)) catalogue.set(id, badge);
    }
}
const icons = open(path.join(__dirname, 'Icons'));
const vectors = new Map(), patches = new Map(), thumbnails = new Map(), previewIds = new Map();
let original, warming = false;
let nextImage = 0x48560000;

function vector(id) {
    if (!catalogue.has(id)) return null;
    if (!vectors.has(id)) {
        let parsed = null;
        try {
            const file = id === DEFAULT ? DEFAULT_ASSET : id + '-logo.svg';
            const source = icons.bytes('BMW_Badges/' + file);
            if (source) parsed = svg.parse(source.toString('utf8'));
        } catch (e) { /* fall back to M, or to the original artwork if M is missing */ }
        vectors.set(id, parsed);
    }
    return vectors.get(id);
}

function entry(id) { return catalogue.get(vector(id) ? id : DEFAULT); }

function crop(backdrop, w) {
    const result = Buffer.alloc(ZONE.w * ZONE.h * 4);
    const stride = ZONE.w * 4;
    for (let row = 0; row < ZONE.h; row++) {
        const from = ((ZONE.y - w.y + row) * w.w + ZONE.x - w.x) * 4;
        backdrop.copy(result, row * stride, from, from + stride);
    }
    return result;
}

function put(backdrop, w, pixels) {
    const stride = ZONE.w * 4;
    for (let row = 0; row < ZONE.h; row++) {
        const to = ((ZONE.y - w.y + row) * w.w + ZONE.x - w.x) * 4;
        pixels.copy(backdrop, to, row * stride, (row + 1) * stride);
    }
}

function patch(id) {
    const design = vector(id);
    if (!design) return null;
    if (!patches.has(id)) {
        const pixels = Buffer.alloc(ZONE.w * ZONE.h * 4);
        const width = ZONE.w - 8, height = 30;
        const transparent = svg.raster(design, width, height);
        for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
        for (let row = 0; row < height; row++) {
            for (let x = 0; x < width; x++) {
                const src = (row * width + x) * 4;
                const dst = ((row + (ZONE.h - height) / 2) * ZONE.w + x + 4) * 4;
                const a = transparent[src + 3] / 255;
                for (let ch = 0; ch < 3; ch++) pixels[dst + ch] = Math.round(transparent[src + ch] * a);
            }
        }
        patches.set(id, pixels);
    }
    return patches.get(id);
}

function originalThumbnail() {
    if (!original) {
        const artwork = data.json('art/m340.json');
        original = crop(inflateSync(Buffer.from(artwork.rgba, 'base64')), { x: 0, y: 84, w: 1920 });
        for (let i = 0; i < original.length; i += 4) {
            const alpha = Math.max(original[i], original[i + 1], original[i + 2]);
            if (alpha) for (let ch = 0; ch < 3; ch++) original[i + ch] = Math.round(original[i + ch] * 255 / alpha);
            original[i + 3] = alpha;
        }
    }
    return original;
}

function thumbnail(id) {
    const design = vector(id);
    if (!thumbnails.has(id)) {
        const w = design ? 480 : ZONE.w, h = design ? 50 : ZONE.h;
        const image = nextImage++;
        setImage(image, w, h, design ? svg.raster(design, w, h) : originalThumbnail());
        thumbnails.set(id, image);
    }
    return thumbnails.get(id);
}

function drawThumbnail(cv, id, x, middle) {
    id = entry(id).id;
    if (vector(id)) cv.image(thumbnail(id), x, middle - 12.5, 240, 25);
    else cv.image(thumbnail(DEFAULT), x + 12, middle - 18, 216, 36);
}

function drawPreview(cv, id, x, y, scale) {
    id = entry(id).id;
    const pixels = patch(id);
    if (!pixels) return;
    if (!previewIds.has(id)) {
        const image = nextImage++;
        setImage(image, ZONE.w, ZONE.h, pixels);
        previewIds.set(id, image);
    }
    cv.image(previewIds.get(id), x + ZONE.x * scale, y + ZONE.y * scale, ZONE.w * scale, ZONE.h * scale);
}

function warm() {
    if (warming) return;
    warming = true;
    let index = 0;
    const next = () => {
        const { id } = entry(entries[index++].id);
        thumbnail(id);
        patch(id);
        if (index < entries.length) setTimeout(next, 45).unref();
    };
    setTimeout(next, 45).unref();
}

module.exports = { KEY, DEFAULT, ZONE, entries, entry, crop, put, patch, drawThumbnail, drawPreview, warm };
