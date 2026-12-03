'use strict';
const assert = require('assert');
const path = require('path');
if (!process.argv[2]) throw new Error('pass a VClusters preview stage directory');
const HudApp = require(path.resolve(process.argv[2], 'source/javascript/hud.js'));

const hud = Object.create(HudApp.prototype);
let state = { rpm: 3200, gear: 3, demo: false };
hud.car = { data: () => state, rpmAt: 1000, torqueAt: 1000 };
hud.log = { info: () => {} };
hud._testRpm = () => null;
hud._gaugeInterval = () => {};
hud.gaugeCadence = {};
hud.lastTickT = 0;
hud.rpmF = null;
hud.rpmShown = null;
hud.rpmSampleAt = null;
hud.rpmSampleValue = null;
hud.gaugeGear = null;
hud.gaugeShiftAt = 0;
hud.rpmShiftSnappedAt = 0;
hud.rpmDropPeak = null;
hud.rpmDropSnapAt = 0;

hud._smoothRpm(1000);
assert.strictEqual(hud.rpmF, 3200);
state = { rpm: 3500, gear: 3, demo: false };
hud.car.rpmAt = 1100;
hud._smoothRpm(1100);
assert.strictEqual(hud.rpmSnapTick, false, 'ordinary acceleration remains smooth');
assert(hud.rpmF < 3500);

state = { rpm: 3500, gear: 4, demo: false };
hud._smoothRpm(1150);
assert.strictEqual(hud.rpmSnapTick, false, 'a gear event does not invent an RPM value');
state = { rpm: 2600, gear: 4, demo: false };
hud.car.rpmAt = 1200;
hud._smoothRpm(1200);
assert.strictEqual(hud.rpmSnapTick, true, 'first post-shift RPM sample snaps');
assert.strictEqual(hud.rpmF, 2600);

state = { rpm: 2700, gear: 4, demo: false };
hud.car.rpmAt = 1300;
hud._smoothRpm(1300);
assert.strictEqual(hud.rpmSnapTick, false, 'later samples resume smoothing');

state = { rpm: 2200, gear: 4, demo: false };
hud.car.rpmAt = 1400;
hud._smoothRpm(1400);
assert.strictEqual(hud.rpmSnapTick, false, 'ordinary RPM fall remains smooth without a gear event');
assert(hud.rpmF > 2200 && hud.rpmF < 2700, 'needle follows the lower sample without jumping');

for (const program of ['S', 'M']) {
    state = { rpm: 5200, gear: 4, stage: 'D', program, speed: 80, demo: false };
    hud.car.rpmAt += 500;
    hud._smoothRpm(hud.car.rpmAt);
    state = { ...state, rpm: 4800 };
    hud.car.rpmAt += 50;
    hud._smoothRpm(hud.car.rpmAt);
    assert.strictEqual(hud.rpmSnapTick, true, program + ' upshift drops immediately even before the gear event');
    assert.strictEqual(hud.rpmF, 4800);
    state = { ...state, rpm: 4600 };
    hud.car.rpmAt += 50;
    hud._smoothRpm(hud.car.rpmAt);
    assert.strictEqual(hud.rpmSnapTick, false, program + ' does not repeatedly jump during the same shift');
    hud.car.rpmAt += 500;
}

for (const name of ['_speedUS', '_distanceUS', '_temperatureF', '_powerHP', '_torqueLbFt']) hud[name] = () => false;
hud._pressureUnit = () => 'bar';
state = { stage: 'D', gear: 2, program: 'S', demo: false };
assert.strictEqual(hud._token('driveStage'), 'D', 'the M-TRACK gear display uses D in automatic Sport');
assert.strictEqual(hud._token('driveGear'), '2', 'the actual gear number stays visible');
state.program = 'M';
assert.strictEqual(hud._token('driveStage'), 'M', 'manual mode keeps M');
state.stage = 'P';
assert.strictEqual(hud._token('driveStage'), 'P', 'park stays P');

const positions = [];
const gauge = { c: { uniform: (_ref, _name, values) => positions.push(values[0]), animate: () => { throw new Error('native animation should not run'); } }, ref: 1 };
hud._animGauge(gauge, 'u_value', 0.4, 1000, 110, false);
hud._animGauge(gauge, 'u_value', 0.5, 1016, 110, false);
hud._animGauge(gauge, 'u_value', 0.5, 1032, 110, false);
assert.strictEqual(positions.length, 3, 'moving RPM is sent on consecutive gauge ticks');
assert(positions[1] > positions[0] && positions[1] < 0.5, 'the RPM scale moves smoothly toward the new reading');
assert(positions[2] > positions[1], 'motion continues between sensor samples');
hud._animGauge(gauge, 'u_value', 0.5, 1048, 110, false);
hud._animGauge(gauge, 'u_value', 0.5, 1064, 110, false);
hud._animGauge(gauge, 'u_value', 0.5, 1080, 110, false);
assert(positions[5] > 0.485, 'normal tracking settles before the next typical RPM sample');

const shiftPositions = [];
const shiftGauge = { c: { uniform: (_ref, _name, values) => shiftPositions.push(values[0]) }, ref: 2 };
hud._animGauge(shiftGauge, 'u_value', 0.6, 2000, 110, false);
hud._animGauge(shiftGauge, 'u_value', 0.3, 2016, 110, true);
hud._animGauge(shiftGauge, 'u_value', 0.3, 2032, 110, false);
assert(shiftPositions[1] < 0.6 && shiftPositions[1] > 0.3, 'shift starts immediately without teleporting the scale');
assert(shiftPositions[2] < shiftPositions[1], 'the fast shift sweep continues on the next frame');
hud._animGauge(shiftGauge, 'u_value', 0.3, 2048, 110, false);
hud._animGauge(shiftGauge, 'u_value', 0.3, 2064, 110, false);
assert(shiftPositions[4] < 0.32, 'the shift scale reaches the new RPM within four 60 Hz frames');
assert(shiftPositions[4] > 0.3, 'the shift response remains a continuous sweep');

hud.gaugeShiftAt = 3000;
hud.rpmPredHist = [];
hud.rpmPredAt = 0;
hud.rpmRate = 0;
hud.car.rpmAt = 2990;
assert.strictEqual(hud._rpmPredict(3200, 3016), 3200, 'old pre-shift RPM is not extrapolated');
hud.car.rpmAt = 3050;
assert.strictEqual(hud._rpmPredict(2600, 3060), 2600, 'the first post-shift RPM is used immediately');
hud.car.rpmAt = 3150;
assert(hud._rpmPredict(2500, 3166) < 2500, 'new post-shift samples restore prediction without a fixed delay');

hud.gaugeShiftAt = 0;
hud.rpmPredHist = [];
hud.rpmPredAt = 0;
hud.rpmRate = 0;
hud.rpmRisingFast = false;
hud.car.rpmAt = 4000;
hud._rpmPredict(3000, 4000);
hud.car.rpmAt = 4100;
const rapidRise = hud._rpmPredict(3600, 4150);
assert(rapidRise > 3950, 'rapid high-RPM acceleration follows the latest sample promptly');
assert(hud._rpmPredict(3600, 4400) <= 4800, 'a stalled RPM signal cannot extrapolate without bound');
hud.car.rpmAt = 4200;
assert(hud._rpmPredict(3300, 4250) < 3300, 'a throttle lift reverses the estimate promptly');

hud.car.rpmAt = 4790;
assert.strictEqual(hud._rpmPredict(5100, 4790), 5100, 'a resumed signal establishes a fresh RPM baseline');
assert.strictEqual(hud._rpmPredict(5100, 4860), 5100, 'the pre-dropout slope is not reused');
hud.car.rpmAt = 4900;
assert(hud._rpmPredict(5390, 4930) > 5390, 'fresh samples restore prediction');

const delayed = [];
const delayedGauge = { c: { uniform: (_ref, _name, values) => delayed.push(values[0]) }, ref: 3 };
hud._animGauge(delayedGauge, 'u_value', 0.2, 4000, 110, false);
hud._animGauge(delayedGauge, 'u_value', 0.8, 4096, 110, false);
assert(delayed[1] > 0.65 && delayed[1] < 0.8, 'a missed timer slot advances the needle by its full elapsed time');

const scan = Object.create(HudApp.prototype);
const updated = [];
scan.gaugePerf = { since: 1000, ticks: 0, late: 0, maxGap: 0, lastTick: 0,
    samples: 0, maxSampleGap: 0, lastSample: 0, blocked: 0 };
scan.clients = [{ blocked: false, beginGaugeFrame() {}, endGaugeFrame() {} }];
scan.client = { ready: true };
scan.widgets = new Map(Array.from({ length: 116 }, (_, i) => [String(i), { w: { id: String(i) } }]));
scan.movingWidgets = [scan.widgets.get('4'), scan.widgets.get('8'), scan.widgets.get('12')];
scan._smoothRpm = () => {};
scan._update = x => updated.push(x.w.id);
scan._tickGauges(1016);
assert.deepStrictEqual(updated, ['4', '8', '12'], 'the gauge timer visits only moving widgets');

scan.movingWidgets[0].w.type = 'mtach';
scan.movingWidgets[0].c = scan.clients[0];
updated.length = 0;
scan._tickGauges(1022, true);
assert.deepStrictEqual(updated, ['4'], 'an RPM sample does not redraw the other gauges');
assert.strictEqual(scan.gaugePerf.ticks, 1, 'sample dispatch is separate from the 60 Hz timer measurements');

function photoHud() {
    const app = Object.create(HudApp.prototype);
    let data;
    Object.assign(app, {
        activeName: 'm340',
        car: { rpmAt: 0, data: () => data },
        _testRpm: () => null,
        _gaugeInterval: () => {},
        _gaugeLog: () => {},
        gaugeGear: null,
        gaugeShiftAt: 0,
        rpmDropSnapAt: 0,
    });
    return {
        app,
        feed(now, sampleAt, rpm, gear, program = 'M') {
            data = { rpm, gear, speed: 50, stage: 'D', program };
            app.car.rpmAt = sampleAt;
            app._smoothRpm(now);
        },
    };
}

for (const [from, to, direction, program] of [[3, 4, -1, 'D'], [4, 3, 1, 'M']]) {
    const { app, feed } = photoHud();
    feed(6000, 6000, 3000, from, program);
    feed(6030, 6000, 3000, to, program);
    assert.strictEqual(app.rpmSnapTick, false, 'a gear event alone never changes the RPM value');
    feed(6090, 6090, 3000 - direction * 100, to, program);
    assert.strictEqual(app.rpmSnapTick, false, 'motion opposite the shift does not consume its fast response');
    assert.strictEqual(app._rpmPredict(3000 - direction * 100, 6130), 3000 - direction * 100);
    feed(6180, 6180, 3000 + direction * 40, to, program);
    assert.strictEqual(app.rpmSnapTick, false, 'small motion does not confirm a shift');
    feed(6270, 6270, 3000 + direction * 100, to, program);
    assert.strictEqual(app.rpmSnapTick, true, 'cumulative motion in the confirmed gear direction triggers fast response');
    assert.strictEqual(app._rpmPredict(3000 + direction * 100, 6350), 3000 + direction * 100);
    feed(6360, 6360, 3000 + direction * 180, to, program);
    assert.strictEqual(app.rpmSnapTick, false, 'later samples cannot restart the same shift');
}

const leading = photoHud();
leading.feed(8000, 8000, 1850, 4);
leading.feed(8100, 8100, 2270, 4);
leading.feed(8150, 8100, 2270, 3);
assert.strictEqual(leading.app.rpmSnapTick, true, 'a measured rev match can precede the downshift notification');

const interrupted = photoHud();
interrupted.feed(8000, 8000, 4000, 3);
interrupted.feed(8080, 8000, 4000, 3);
assert.strictEqual(interrupted.app.rpmRecoveryTick, false, 'a timer tick cannot manufacture a new sample');
interrupted.feed(8550, 8550, 6330, 3);
assert.strictEqual(interrupted.app.rpmRecoveryTick, true, 'a long RPM signal gap starts a fresh, short sweep');
interrupted.feed(8567, 8550, 6330, 3);
assert.strictEqual(interrupted.app.rpmRecoveryTick, false, 'the sweep does not restart before another sample');

for (const [previous, target] of [[0.62, 0.32], [0.24, 0.49]]) {
    const values = [];
    const gauge = { c: { uniform: (_ref, _name, sample) => values.push(sample[0]) }, ref: 4 };
    hud._animGauge(gauge, 'u_value', previous, 9000, 110, false);
    hud._animGauge(gauge, 'u_value', target, 9253, 110, true);
    hud._animGauge(gauge, 'u_value', target, 9269, 110, false);
    const remaining = index => Math.abs(values[index] - target);
    assert(remaining(1) > 0.1 * remaining(0) && remaining(1) < remaining(0),
        'the first confirmed value after a 253 ms stall starts a sweep instead of jumping to its end');
    assert(remaining(2) < remaining(1), 'the next frame continues the shift sweep');
}

console.log('MView RPM: directional D/M shifts, early rev match, stale-sample hold and late-frame sweeps passed');
