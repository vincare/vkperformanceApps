'use strict';

const { inflateSync } = require('zlib');
const { setImage } = require('./kit/record');
const data = require('./hud_data');
const { contours } = require('./waze_mask');
const previews = require('./previews');
const text = require('./hud_text');
const { THEMES, color } = require('./hud_themes');

const artwork = new Map();
const textSheets = new Map();
const mapPreviewIds = new Map();
const { expandedPanels } = require('./panel_art');
let next = 0x48510000;

function art(w) {
    if (!artwork.has(w.asset)) {
        const asset = data.json('art/' + w.asset + '.json');
        if (!asset || !asset.rgba) return null;
        const rgba = inflateSync(Buffer.from(asset.rgba, 'base64'));
        if (rgba.length !== w.w * w.h * 4) return null;
        const id = next++;
        setImage(id, w.w, w.h, w.asset === 'm340' ? expandedPanels(rgba, w.w, w.h) : rgba);
        artwork.set(w.asset, id);
    }
    return artwork.get(w.asset);
}

function drawTextSheet(cv, entries, px, py, scale, sheetKey) {
    if (!entries.length) return;
    const x = Math.floor(Math.min(...entries.map(({ widget }) => widget.x)));
    const y = Math.floor(Math.min(...entries.map(({ widget }) => widget.y)));
    const w = Math.ceil(Math.max(...entries.map(({ widget }) => widget.x + widget.w))) - x;
    const h = Math.ceil(Math.max(...entries.map(({ widget }) => widget.y + widget.h))) - y;
    const key = JSON.stringify(entries.map(({ widget, value, inline }) => [widget.id, value, inline]));
    let sheet = textSheets.get(sheetKey);
    if (!sheet || sheet.key !== key) {
        sheet = { id: sheet ? sheet.id : next++, key };
        const pixels = Buffer.alloc(w * h * 4);
        for (const { widget, value, inline } of entries) {
            const ink = color(THEMES.mdash, widget.color || 'fg');
            const opts = { font: widget.font, align: widget.align, spacing: widget.spacing, color: ink };
            if (widget.fit && text.measure(value, widget.font, widget.spacing) > widget.w) {
                opts.font = widget.fit.find(font => text.measure(value, font, widget.spacing) <= widget.w)
                    || widget.fit[widget.fit.length - 1];
                opts.offsetY = text.loadFont(widget.font).metrics.baseline - text.loadFont(opts.font).metrics.baseline;
            }
            const glyphs = inline ? text.drawInline(widget.w, widget.h,
                [{ text: value, font: widget.font, color: ink }, ...inline], widget.align)
                : text.drawText(widget.w, widget.h, value, opts);
            const x0 = Math.round(widget.x - x), y0 = Math.round(widget.y - y);
            for (let row = 0; row < widget.h; row++) for (let col = 0; col < widget.w; col++) {
                const src = (row * widget.w + col) * 4;
                if (!glyphs[src + 3]) continue;
                glyphs.copy(pixels, ((y0 + row) * w + x0 + col) * 4, src, src + 4);
            }
        }
        setImage(sheet.id, w, h, pixels);
        textSheets.set(sheetKey, sheet);
    }
    cv.image(sheet.id, px + x * scale, py + y * scale, w * scale, h * scale);
}

// The preview uses the same contour as the live map mask. Keep the map content
// behind the dial artwork so its edge disappears naturally under the blade.
function mapPreview(kind) {
    if (mapPreviewIds.has(kind)) return mapPreviewIds.get(kind);
    const x0 = 82, y0 = 112, w = 530, h = 436;
    const oem = kind === 'oem';
    const pixels = Buffer.alloc(w * h * 4);
    const contour = contours.left;
    let segment = 0;
    const clamp = value => Math.max(0, Math.min(1, value));
    const ease = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
    for (let row = 0; row < h; row++) {
        const y = y0 + row;
        if (y < contour[0][0] || y >= contour[contour.length - 1][0]) continue;
        while (segment < contour.length - 2 && contour[segment + 1][0] <= y) segment++;
        const a = contour[segment], b = contour[segment + 1];
        const t = clamp((y - a[0]) / (b[0] - a[0]));
        const min = a[1] + (b[1] - a[1]) * t;
        const max = a[2] + (b[2] - a[2]) * t;
        const vertical = ease((y - y0) / 5) * ease((y0 + h - 1 - y) / 5);
        for (let col = 0; col < w; col++) {
            const x = x0 + col;
            const alpha = vertical * ease((x - min) / 5) * ease((max - 1 - x) / 5);
            if (!alpha) continue;
            const roadX = 330 + 30 * Math.sin(y / 92);
            const crossY = 280 + 12 * Math.sin(x / 65);
            const mainRoad = Math.abs(x - roadX) < (oem ? 2.4 : 2.2);
            const crossRoad = Math.abs(y - crossY) < 1.5;
            const sideRoad = Math.abs(x - (175 + 18 * Math.sin(y / 77))) < 1;
            const oemStreet = oem && (Math.abs(y - (212 + 9 * Math.sin(x / 47))) < 0.9 ||
                Math.abs(x - (447 - 13 * Math.sin(y / 64))) < 0.9);
            const route = !oem && Math.abs(x - roadX) < 1.4 && y > 320;
            const road = mainRoad || crossRoad || sideRoad;
            const glow = Math.max(0, 1 - Math.hypot((x - 330) / 400, (y - 280) / 400));
            const i = (row * w + col) * 4;
            if (oem) {
                const shade = Math.round(7 * glow);
                const ink = mainRoad ? [115, 124, 136] : road ? [79, 89, 102]
                    : oemStreet ? [57, 65, 77] : [29 + shade, 35 + shade, 44 + shade];
                pixels[i] = ink[0]; pixels[i + 1] = ink[1]; pixels[i + 2] = ink[2];
            } else {
                pixels[i] = route ? 58 : road ? 79 : 20;
                pixels[i + 1] = route ? 169 : road ? 95 : 27;
                pixels[i + 2] = route ? 211 : road ? 106 : 37;
            }
            pixels[i + 3] = Math.round(alpha * 255);
        }
    }
    const id = next++;
    setImage(id, w, h, pixels);
    mapPreviewIds.set(kind, id);
    return id;
}

function draw(cv, hud, x, y, width, height, speed, side, sport, map, category, options) {
    if (width <= 0 || height <= 0) return;
    const layout = data.json('layouts/m340.json');
    const tiles = sport ? [] : [previews.get('ic-preview', 'left'), previews.get('ic-preview', 'right')];
    if (tiles.some(tile => !tile)) return;
    const sourceWidth = sport ? 1920 : tiles.reduce((sum, tile) => sum + tile.w, 0);
    const sourceHeight = sport ? 720 : tiles[0].h;
    const scale = Math.min(width / (sport ? 1648 : 1999), height / (sport ? 620 : 675),
        276 * (sport ? 1.22 : 1.13) / sourceHeight);
    const w = sourceWidth * scale, h = sourceHeight * scale;
    const px = x + (width - w) / 2;
    const py = y + height / 2 - h * (sport ? 0.51 : 359.5 / 746);
    let tileX = px;
    for (const tile of tiles) {
        cv.image(tile.id, tileX, py, tile.w * scale, h);
        tileX += tile.w * scale;
    }
    if (sport) {
        drawSport(cv, hud, layout.widgets, px, py, scale, side, category, speed,
            { ...options, mapPreview: map === 'left' ? 'waze' : map === 'oemLeft' ? 'oem' : null });
        if (map === 'center') {
            const contour = contours.center;
            const trace = contour.map(([y, l]) => [px + (l + 19) * scale, py + y * scale]);
            trace.push(...contour.slice().reverse().map(([y, l, r]) =>
                [px + (r - 19) * scale, py + y * scale]), trace[0]);
            cv.polyline(trace, 1, '#718096');
        }
    }
    if (map && !sport) {
        const [mx, my, mw, mh] = [700, 146, 520, 420];
        const left = px + mx * w / 1920, top = py + my * h / 720;
        const right = left + mw * w / 1920, bottom = top + mh * h / 720;
        const ink = '#b5b7be';
        for (const xx of [left, right - 9]) {
            cv.line(xx, top, xx + 9, top, 1, ink);
            cv.line(xx, bottom, xx + 9, bottom, 1, ink);
        }
        for (const xx of [left, right]) {
            cv.line(xx, top, xx, top + 9, 1, ink);
            cv.line(xx, bottom - 9, xx, bottom, 1, ink);
        }
    }
}

function drawShiftLights(cv, x, y, scale, w, h, { yellow, red, critical, segments }) {
    const top = y + 3 * scale, bottom = y + (h - 3) * scale;
    const cx = x + w * scale / 2;
    const outer = [w / 2 - 4, w / 2 - 15];
    const middle = [45, 34];
    const pitch = outer.map((edge, i) => (edge - middle[i] - 2) / segments);
    const coord = (edge, distance) => cx + edge * distance * scale;
    if (red > 0) {
        cv.quad([[coord(-1, middle[0]), top], [coord(1, middle[0]), top],
            [coord(1, middle[1]), bottom], [coord(-1, middle[1]), bottom]], [255, 30, 16, Math.round(255 * red)]);
    }
    for (let i = 0; i < Math.ceil(yellow); i++) {
        const alpha = Math.round(255 * Math.min(1, yellow - i));
        const color = critical ? [255, 30, 16, alpha] : [255, 168, 26, alpha];
        const a = outer.map((edge, j) => edge - pitch[j] * i - 1);
        const b = a.map((edge, j) => edge - pitch[j] + 2);
        for (const side of [-1, 1]) {
            cv.quad([[coord(side, a[0]), top], [coord(side, b[0]), top],
                [coord(side, b[1]), bottom], [coord(side, a[1]), bottom]], color);
        }
    }
}

function drawSport(cv, hud, widgets, px, py, scale, side, category, converted,
    { rightSide, drivingSample, lightPreview, livePanels, mapPreview: showMap } = {}) {
    const selected = category === 'general' ? 'fuelConsumption' : side;
    const fuel = selected === 'fuelConsumption';
    const engine = category === 'engine';
    const driving = category === 'driving';
    const tyre = category === 'tyres';
    const toggles = new Set();
    if (engine || selected === 'engine') toggles.add('leftSide=engine');
    if (engine) toggles.add('rightSide=powerTorque');
    if (tyre || selected === 'tyre') toggles.add('leftSide=tyre');
    if (driving) toggles.add('rightSide=trip');
    if (fuel) toggles.add('leftSide=fuelConsumption');
    if (selected === 'gmeter') toggles.add('leftSide=gmeter');
    if (rightSide) toggles.add('rightSide=' + rightSide);
    const base = new Set(['m340_photo', 'gear_stage', 'gear_bars', 'speed', 'speed_u']);
    if (drivingSample) base.add('gear_number');
    if (lightPreview) base.add('m340_shift_lights');
    if (converted) {
        base.add('converted_speed');
        base.add('converted_speed_u');
    }

    const raw = (signal, fallback) => {
        const value = hud._raw(signal);
        return Number.isFinite(value) ? value : fallback;
    };
    const number = (kind, value, decimals = 0) => hud.unitValue(kind, value).toFixed(decimals);
    const previewSpeed = drivingSample ? 140 : driving ? 120 : 0;
    const samples = {
        speed: number('speed', previewSpeed),
        speed2: String(Math.round(previewSpeed * (hud.unitLabel('speed') === 'mph' ? 1 : 0.621371))),
        driveStage: drivingSample ? 'D' : 'P',
        driveGear: '7',
    };
    if (driving) {
        samples.odo = number('distance', hud.trip.odo == null ? 101368 : hud.trip.odo);
        samples.tripDist = number('distance', hud.trip.dist == null ? 2898.1 : hud.trip.dist, 1);
        samples.tripSpeed = number('speed', hud.trip.speed == null ? 38.4 : hud.trip.speed, 1);
    }
    const averageFuel = fuel && hud.fuelScaleFraction(livePanels ? hud._fuelAverageRaw() : 14.6);
    const instantFuel = fuel && hud.fuelScaleFraction(livePanels ? hud._fuelInstantL100() : 12.4);
    if (fuel && !livePanels) {
        samples.fuelInstantLine = hud.formatInstantFuel(12.4);
        samples.fuelAverage = hud.formatFuelConsumption(14.6);
    }
    const resolve = template => String(template).replace(/\{\{([a-zA-Z0-9:]+)\}\}/g, (_, token) =>
        samples[token] == null ? hud._token(token) : samples[token]);

    const groups = [[], [], [], []];
    const theme = THEMES.mdash;
    function drawWidget(widget) {
        let wx = widget.x;
        const top = py + widget.y * scale, sw = widget.w * scale, sh = widget.h * scale;
        if (widget.id === 'fuel_average' && averageFuel !== null) {
            widget = { ...widget, align: 'center' };
            wx += widget.w * ((64 + 199 * averageFuel) / 290 - 0.5);
        }
        const left = px + wx * scale;
        if (widget.type === 'text') {
            const value = resolve(widget.text);
            const inline = widget.inline && widget.inline.map(run => ({ ...run, text: resolve(run.text) }));
            const group = widget.y >= 630 ? 3 : widget.x < 600 ? 0 : widget.x < 1200 ? 1 : 2;
            groups[group].push({ widget: { ...widget, x: wx }, value, inline });
            return;
        }
        const id = widget.type === 'artwork' ? art(widget) : null;
        if (id !== null) {
            cv.image(id, left, top, sw, sh);
            if (showMap && widget.id === 'm340_photo')
                cv.image(mapPreview(showMap), px + 82 * scale, py + 112 * scale, 530 * scale, 436 * scale);
        }
        else if (widget.type === 'fill') cv.fillRect(left, top, Math.max(1, sw), Math.max(1, sh), '#64686e');
        else if (widget.type === 'mShiftLights') drawShiftLights(cv, left, top, scale, widget.w, widget.h, lightPreview);
        else if (widget.type === 'segbar') {
            const level = Math.round(hud._raw(widget.signal));
            const slant = (widget.slant || 6) * scale;
            const gap = 8 * scale;
            const slot = (sw - slant + gap) / widget.max;
            for (let i = 0; i < widget.max; i++) {
                const x0 = left + i * slot, x1 = x0 + slot - gap;
                cv.quad([[x0 + slant, top], [x1 + slant, top], [x1, top + sh], [x0, top + sh]],
                    level === i + 1 ? hud._setupBarColor(widget, theme) : theme.track);
            }
        } else if (widget.type === 'gdot') {
            const point = hud._rightGPoint();
            if (point) cv.circle(left + sw * (0.5 + point[0] / 240), top + sh * (0.5 + point[1] / 240),
                7 * sw / 240, '#d30920');
        } else if (widget.type === 'bscale') {
            if (widget.lightMarker) {
                if (instantFuel !== null) {
                    const instant = left + sw * (64 + 199 * instantFuel) / 290;
                    cv.line(instant - sh * 0.12, top + sh * 0.25, instant + sh * 0.12, top + sh * 0.6, 1, '#949fac');
                }
                if (averageFuel !== null) {
                    const marker = left + sw * (64 + 199 * averageFuel) / 290;
                    cv.line(marker - sh * 0.18, top + sh * 0.2, marker + sh * 0.18, top + sh * 0.7, Math.max(1, sh * 0.15), '#e9ecf2');
                }
                return;
            }
            const fallback = { coolant: 95, boost: 1.1, crankTorqueNm: 420, crankPowerKw: 185 };
            const bcWidget = rightSide && widget.toggle === 'rightSide=' + rightSide;
            const live = bcWidget || livePanels;
            const reading = live ? hud._raw(widget.signal) : fallback[widget.signal];
            if (live && !Number.isFinite(reading)) return;
            const ratio = hud.unitScaleFraction(widget.scaleUnit, reading);
            const marker = left + sw * (widget.sportMarker ? (16 + 251 * ratio) / 290 : 0.04 + 0.88 * ratio);
            const mid = top + sh * 0.46;
            if (!widget.sportMarker && ratio > 0) cv.line(left + sw * 0.04, mid, marker, mid, Math.max(1, sh * 0.52), '#c6c9d2');
            if (widget.sportMarker) cv.line(left + sw * 16 / 290, mid, marker, mid, Math.max(1, sh * 0.12), '#b71129');
            cv.line(marker - sh * 0.16, mid - sh * 0.26, marker + sh * 0.16, mid + sh * 0.21,
                Math.max(1, sh * 0.14), widget.sportMarker ? '#ff4439' : '#f1f2f4');
        }
    }

    const shown = widgets.filter(widget => base.has(widget.id) || toggles.has(widget.toggle));
    shown.sort((a, b) => (a.z || 0) - (b.z || 0)).forEach(drawWidget);
    if (engine) {
        for (const [kind, demo, y] of [['torque', 420, 233], ['power', 185, 330]]) {
            drawWidget({ id: 'units_preview_' + kind, type: 'text', x: 1455, y, w: 180, h: 30,
                text: kind === 'torque' ? 'Torque ' : 'Power ', font: 'trip_roboto_label',
                inline: [{ text: number(kind, demo), font: 'trip_roboto_value', color: [242, 242, 242, 255] }] });
        }
    }
    if (driving) {
        const item = number('distance', raw('range', 142)) + ' ' + hud.unitLabel('distance');
        drawWidget({ id: 'units_preview_range', x: 185, y: 640, w: 380, h: 40, type: 'text',
            text: 'Remaining range ', font: 'trip_roboto_label',
            inline: [{ text: item, font: 'trip_roboto_value', color: [242, 242, 242, 255] }] });
    }
    groups.forEach((entries, group) => drawTextSheet(cv, entries, px, py, scale, group));
}

module.exports = { draw };
