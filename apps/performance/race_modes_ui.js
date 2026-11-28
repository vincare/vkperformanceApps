'use strict';

const Sheet = require('./flap_ui');

const W = 1600, H = 520;

function draw(cv, G, t, actions) {
    cv.clear(t.bg);
    G.frame(cv, t, ['Engine Data', 'ENGINE CONFIG', 'RACE MODES', 'CAR DATA', 'WARMUP'], 2,
        actions.modeBadge ? [{ text: actions.modeBadge, color: actions.modeColor }] : []);
    G.sectionRule(cv, t, 24, G.TOP || 44, W - 48, t.stripes || '#f32635');
    // Same compact tile geometry as ENGINE CONFIG's section picker (flap_ui drawSectionMenu).
    const items = [
        { title: 'DYNO RUN', sub: 'ROAD POWER & TORQUE ESTIMATE', kind: 'dyno', act: actions && actions.dyno },
        { title: 'DRAG RUN', sub: 'ACCELERATION TIMES & RUN HISTORY', kind: 'drag', act: actions && actions.drag },
    ];
    const ts = Sheet.menuTileSize(cv, items), gap = 20;
    const x0 = Math.round((W - (items.length * ts.w + (items.length - 1) * gap)) / 2);
    const y = (G.TOP || 44) + 30 + Math.round((414 - ts.h) / 2);
    items.forEach((it, i) => {
        Sheet.menuTile(cv, G, t, x0 + i * (ts.w + gap), y, ts.w, ts.h,
            it.title, it.sub, it.kind, it.act, 'performance_race_' + it.kind);
    });
    return cv;
}

module.exports = { W, H, draw };
