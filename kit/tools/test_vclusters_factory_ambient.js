'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const SportAmbient = require(path.join(stage, 'sport_ambient'));
const manifest = require('../../apps/vclusters/app.json');
const field = 'statusMenuAmbientePanoramicRoofInteriorLighting';
const iface = 'de.bmw.infotainment.misc.ComfortFunctionIuK';
const dirs = [];

function fixture() {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mview-ambient-'));
    dirs.push(dataDir);
    const source = { slot: 2, reads: 0, writes: [], enabled: true, selected: 5, errors: [] };
    const proxy = {
        async getValue(name) {
            assert.strictEqual(name, 'statusAmbientLightInteriorColour');
            source.reads++;
            if (source.read) return source.read();
            return { [field]: source.slot };
        },
    };
    const ctx = {
        dataDir,
        settings: {
            get: key => key === 'sportAmbient' ? source.enabled : source.selected,
            set(key, value) {
                assert.strictEqual(key, 'sportAmbientFactorySlot');
                source.selected = value;
            },
        },
        log: { info: () => {}, warn: s => source.errors.push(s) },
        signals: {
            async proxy(name, instance) {
                assert.strictEqual(name, iface);
                assert.strictEqual(instance, '1');
                return proxy;
            },
            async set(targetProxy, name, request) {
                assert.strictEqual(targetProxy, proxy);
                assert.strictEqual(name, 'ambientLightInteriorColour');
                assert.strictEqual(request.controlBrightnessValueBrightnessOffsetAmbientePanoramicRoofInteriorLighting, 255);
                assert.strictEqual(request.controlDynamicInteriorLighting, 'SIGNAL_UNBEFUELLT');
                assert.strictEqual(request.controlHueValueLayer1IndividualGroup, 255);
                const next = Number(request.controlMenuAmbientePanoramicRoofInteriorLighting.split('_').pop());
                const journal = JSON.parse(fs.readFileSync(path.join(dataDir, 'sport-ambient-restore.json'), 'utf8'));
                assert.strictEqual(journal.target, 5);
                assert.strictEqual(journal.previous, 2);
                source.writes.push(next);
                if (source.write) return source.write(next);
                source.slot = next;
            },
        },
    };
    source.make = () => {
        const ambient = new SportAmbient(ctx);
        ambient.factory.delay = () => Promise.resolve();
        ambient.runModules = async () => { throw new Error('native profile sent commands to individual modules'); };
        ambient.mode = 'comfort';
        return ambient;
    };
    source.ambient = source.make();
    return source;
}

async function main() {
    const signals = manifest.signals[iface];
    assert.strictEqual(signals.ambientLightInteriorColour, 'w');
    assert.strictEqual(signals.statusAmbientLightInteriorColour, 'rs');

    const normal = fixture();
    normal.slot = 'FARBAUSWAHL_5';
    normal.selected = 0;
    await normal.ambient.captureFactoryColour();
    assert.strictEqual(normal.selected, 5);
    assert.deepStrictEqual(normal.writes, [], 'capture is read-only');
    normal.slot = 2;
    normal.ambient.mode = 'sport';
    await normal.ambient.run();
    await normal.ambient.run();
    assert.deepStrictEqual(normal.writes, [5], 'one factory write with no renewal');
    assert.match(normal.ambient.status, /#5 confirmed/);
    normal.ambient.mode = 'comfort';
    await normal.ambient.run();
    assert.deepStrictEqual(normal.writes, [5, 2]);
    assert.strictEqual(normal.ambient.factory.session, null);
    assert.match(normal.ambient.status, /#2 restored/);

    const disabled = fixture();
    disabled.ambient.mode = 'sport';
    await disabled.ambient.run();
    disabled.enabled = false;
    await disabled.ambient.run();
    assert.deepStrictEqual(disabled.writes, [5, 2], 'turning the feature off restores in SPORT');

    const rebooted = fixture();
    rebooted.ambient.mode = 'sport';
    await rebooted.ambient.run();
    const restarted = rebooted.make();
    await restarted.run();
    assert.deepStrictEqual(rebooted.writes, [5, 2], 'restart loads the saved previous colour');

    for (const manualSlot of [7, 0, 'KOPPLUNG_AN_FES']) {
        const manual = fixture();
        manual.ambient.mode = 'sport';
        await manual.ambient.run();
        manual.slot = manualSlot;
        manual.ambient.mode = 'comfort';
        await manual.ambient.run();
        assert.deepStrictEqual(manual.writes, [5], 'manual iDrive colour or mode is kept');
        assert.strictEqual(manual.ambient.factory.session, null);
    }

    for (const start of [0, 13, 'SIGNAL_UNBEFUELLT', 5]) {
        const unavailable = fixture();
        unavailable.slot = start;
        unavailable.ambient.mode = 'sport';
        await unavailable.ambient.run();
        assert.deepStrictEqual(unavailable.writes, [], 'no write without a different restorable BMW slot');
        assert.strictEqual(unavailable.ambient.factory.session, null);
    }

    const doubtful = fixture();
    doubtful.write = () => { throw new Error('setter timed out'); };
    doubtful.ambient.mode = 'sport';
    await doubtful.ambient.run();
    assert.match(doubtful.ambient.status, /not confirmed/);
    assert(doubtful.ambient.factory.session, 'retain recovery when the command outcome is unknown');
    doubtful.slot = 5; // a timed-out request later applied
    doubtful.write = undefined;
    doubtful.ambient.mode = 'comfort';
    await doubtful.ambient.run();
    assert.deepStrictEqual(doubtful.writes, [5, 2]);

    const disconnected = fixture();
    disconnected.ambient.mode = 'sport';
    await disconnected.ambient.run();
    disconnected.ambient.mode = 'comfort';
    disconnected.read = () => { throw new Error('provider disconnected'); };
    await assert.rejects(disconnected.ambient.run(), /disconnected/);
    assert(disconnected.ambient.factory.session);
    disconnected.read = undefined;
    await disconnected.ambient.run();
    assert.deepStrictEqual(disconnected.writes, [5, 2]);

    const reverse = fixture();
    reverse.ambient.mode = 'sport';
    reverse.read = () => {
        reverse.ambient.mode = 'comfort';
        return { [field]: 2 };
    };
    await reverse.ambient.run();
    assert.deepStrictEqual(reverse.writes, [], 'mode changed while reading, before any write');

    const legacy = fixture();
    legacy.selected = 0;
    legacy.ambient.mode = 'sport';
    let runs = 0;
    legacy.ambient.runModules = async () => { runs++; };
    await legacy.ambient.run();
    assert.strictEqual(runs, 1, 'existing custom red path still runs without a saved BMW colour');
    assert.deepStrictEqual(legacy.writes, []);

    console.log('MView factory ambient: capture, single write, read-back, recovery, driver choice, rapid switch and custom red passed');
}

main().catch(e => { console.error(e); process.exitCode = 1; }).then(() => {
    for (const dir of dirs) {
        for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
        fs.rmdirSync(dir);
    }
});
