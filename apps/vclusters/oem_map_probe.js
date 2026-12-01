'use strict';

const fs = require('fs');

// Metadata only: discover whether a navigation video producer is exposed to
// this app. Never read or copy map frames, route data, or personal locations.
function inspect() {
    const matches = [];
    const relevant = /(?:map|navi|navd|video|cluster|kombi)/i;
    for (const dir of ['/dev/shm', '/run', '/var/run']) {
        try {
            for (const name of fs.readdirSync(dir)) {
                if (relevant.test(name)) matches.push(dir + '/' + name);
                if (matches.length >= 24) break;
            }
        } catch (e) { /* unavailable on the simulator or this MGU */ }
        if (matches.length >= 24) break;
    }
    try {
        const unix = fs.readFileSync('/proc/net/unix', 'utf8').split('\n');
        for (const line of unix) {
            const name = line.trim().split(/\s+/).pop();
            if (name && name[0] === '/' && relevant.test(name) && !matches.includes(name)) matches.push(name);
            if (matches.length >= 32) break;
        }
    } catch (e) { /* not available */ }
    return matches;
}

function logSnapshot(log, phase, hud) {
    const matches = inspect();
    const host = hud && hud.client;
    log.info('OEM map probe [' + phase + ']: cluster-render map hosting=' +
        (!host || !host.ready ? 'not yet connected' : host.hostLayers ? 'available' : 'unavailable') +
        '; candidate endpoints=' + (matches.length ? matches.join(', ') : 'none visible'));
    log.info('OEM map probe: endpoint names do not prove access to BMW map frames. No map data was read.');
}

module.exports = { inspect, logSnapshot };
