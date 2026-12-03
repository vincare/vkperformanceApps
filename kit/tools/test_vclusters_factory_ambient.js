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

    const warm = fixture(2, false);
    warm.ambient.discover = SportAmbient.prototype.discover;
    warm.ambient.request = async (service, did, data) => {
        warm.moduleWrites.push({ service, data });
        return service === 0x22 ? [0x62, ...did, 5, 0, 0, 0, 70, 0, 0, 0, 0, 0] : [0x6e];
    };
    const realNow = Date.now;
    let time = 100000;
    Date.now = () => time;
    try {
        await warm.ambient.run();
        assert.deepStrictEqual(warm.moduleWrites.map(item => item.service), [0x22, 0x22], 'Comfort warms the two buses without changing a light');
        time += 29000;
        await warm.ambient.run();
        assert.strictEqual(warm.moduleWrites.length, 2, 'do not poll a fresh Comfort snapshot');
        warm.ambient.mode = 'sport';
        await warm.ambient.run();
        assert.deepStrictEqual(warm.moduleWrites.map(item => item.service), [0x22, 0x22, 0x2e, 0x2e],
            'SPORT can start with colour writes without another scan');
        assert.deepStrictEqual(warm.moduleWrites.slice(2).map(item => item.data),
            [[1, 1, 70, 254, 0, 0, 30], [1, 1, 70, 254, 0, 0, 30]], 'keep individual writes, brightness and the temporary lease');

        const partial = fixture(2, false);
        partial.ambient.discover = async bus => bus.read[0] === 0xda
            ? [1, 2].map(nad => ({ bus, nad, brightness: 70 })) : [];
        partial.ambient.mode = 'sport';
        let misses = 1;
        partial.ambient.request = async (_, _did, data) => {
            partial.moduleWrites.push(data);
            return data[0] === 2 && misses-- > 0 ? null : [0x6e];
        };
        await partial.ambient.run();
        assert.strictEqual(partial.ambient.applyRetry, 1500);
        time += 1500;
        await partial.ambient.run();
        assert.deepStrictEqual(partial.moduleWrites.map(data => data[0]), [1, 2, 2],
            'retry the missing light early without repeating the acknowledged one');
        time += 12001;
        await partial.ambient.run();
        assert.deepStrictEqual(partial.moduleWrites.slice(-2).map(data => data[0]), [1, 2], 'regular renewal still refreshes both lights');
    } finally { Date.now = realNow; }

    console.log('MView ambient: early SPORT writes, targeted retries, release and guarded BMW recovery passed');
}

main().catch(e => { console.error(e); process.exitCode = 1; }).then(() => {
    for (const dir of dirs) {
        for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
        fs.rmdirSync(dir);
    }
});
