'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const SportAmbient = require(path.join(stage, 'sport_ambient'));
const manifest = require('../../apps/vclusters/app.json');
const iface = 'de.bmw.infotainment.misc.ComfortFunctionIuK';
const field = 'statusMenuAmbientePanoramicRoofInteriorLighting';
const dirs = [];

function fixture(slot, pending) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mview-ambient-'));
    dirs.push(dataDir);
    const journal = path.join(dataDir, 'sport-ambient-restore.json');
    if (pending) fs.writeFileSync(journal, JSON.stringify({ previous: 2, target: 5 }));
    const source = { slot, enabled: true, factoryReads: 0, factoryWrites: [], moduleWrites: [], journal };
    const proxy = {
        async getValue(name) {
            assert.strictEqual(name, 'statusAmbientLightInteriorColour');
            source.factoryReads++;
            if (source.disconnected) throw new Error('provider disconnected');
            return { [field]: source.slot };
        },
    };
    const ambient = new SportAmbient({
        dataDir,
        settings: {
            get(key) {
                if (key === 'sportAmbient') return source.enabled;
                assert.fail('rollback must ignore the old factory colour setting ' + key);
            },
        },
        log: { info: () => {}, warn: () => {} },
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
                assert.strictEqual(request.controlMenuAmbientePanoramicRoofInteriorLighting, 'FARBAUSWAHL_2');
                source.factoryWrites.push(2);
                source.slot = 2;
            },
        },
    });
    ambient.factoryRecovery.delay = () => Promise.resolve();
    ambient.mode = 'comfort';
    ambient.diag = { p: {} };
    ambient.discover = async bus => bus.read[0] === 0xda ? [{ bus, nad: 1, brightness: 70 }] : [];
    ambient.request = async (service, did, data) => {
        source.moduleWrites.push({ service, did, data });
        return [0x6e];
    };
    source.ambient = ambient;
    return source;
}

async function main() {
    assert(!manifest.settings.some(it => it.key === 'sportAmbientFactorySlot'));
    assert.strictEqual(manifest.signals[iface].ambientLightInteriorColour, 'w');

    const normal = fixture(2, false);
    normal.ambient.mode = 'sport';
    await normal.ambient.run();
    normal.ambient.mode = 'comfort';
    await normal.ambient.run();
    assert.deepStrictEqual(normal.moduleWrites.map(item => item.data),
        [[1, 1, 70, 254, 0, 0, 30], [1, 0, 0, 0, 0, 0, 0]]);
    assert.strictEqual(normal.factoryReads, 0);
    assert.deepStrictEqual(normal.factoryWrites, []);

    const pending = fixture('FARBAUSWAHL_5', true);
    pending.ambient.mode = 'sport';
    const original = pending.ambient.request;
    pending.ambient.request = (...args) => {
        assert.deepStrictEqual(pending.factoryWrites, [2], 'restore BMW before applying legacy red');
        return original(...args);
    };
    await pending.ambient.run();
    assert.strictEqual(pending.slot, 2);
    assert(!fs.existsSync(pending.journal));
    await pending.ambient.run();
    assert.deepStrictEqual(pending.factoryWrites, [2], 'the migration runs only once');

    for (const slot of [2, 7, 0, 'KOPPLUNG_AN_FES']) {
        const manual = fixture(slot, true);
        await manual.ambient.run();
        assert.deepStrictEqual(manual.factoryWrites, []);
        assert(!fs.existsSync(manual.journal));
    }

    const disconnect = fixture(5, true);
    disconnect.enabled = false;
    disconnect.disconnected = true;
    await disconnect.ambient.run();
    assert.deepStrictEqual(disconnect.factoryWrites, []);
    assert(fs.existsSync(disconnect.journal), 'retain recovery while the service is unreachable');
    disconnect.disconnected = false;
    disconnect.ambient.factoryRecovery.nextAttempt = 0;
    await disconnect.ambient.run();
    assert.deepStrictEqual(disconnect.factoryWrites, [2]);

    const unknown = fixture('SIGNAL_UNBEFUELLT', true);
    unknown.ambient.mode = 'sport';
    await unknown.ambient.run();
    assert.deepStrictEqual(unknown.factoryWrites, []);
    assert.strictEqual(unknown.moduleWrites.length, 1, 'an unavailable BMW profile does not disable legacy red');

    console.log('MView ambient rollback: legacy red and release, guarded factory recovery and retry passed');
}

main().catch(e => { console.error(e); process.exitCode = 1; }).then(() => {
    for (const dir of dirs) {
        for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
        fs.rmdirSync(dir);
    }
});
