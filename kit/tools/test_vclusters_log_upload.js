'use strict';

// VClusters diagnostic log upload: gzip payload, checkpoint retry, uplink DNS selection.
// The HTTP endpoint is local; nothing leaves the machine.
//   node kit/tools/test_vclusters_log_upload.js

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { DiagnosticsLog } = require('../../apps/vclusters/diagnostics_log');
const { DiagnosticsUpload, leaseDns } = require('../../apps/vclusters/diagnostics_upload');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vclusters-log-upload-'));
const clean = () => {
    fs.readdirSync(dir).forEach((file) => fs.unlinkSync(path.join(dir, file)));
    fs.rmdirSync(dir);
};

(async () => {
    const realRequest = https.request;
    const captured = [];
    https.request = function(options, callback) {
        captured.push(options);
        if (options.protocol === 'http:') return http.request(options, callback);
        return realRequest.apply(this, arguments);
    };

    const requests = [];
    let status = 200;
    const server = http.createServer((req, res) => {
        const parts = [];
        req.on('data', (part) => parts.push(part));
        req.on('end', () => {
            const outer = JSON.parse(Buffer.concat(parts).toString('utf8'));
            const compressed = Buffer.from(outer.body, 'base64');
            const payload = JSON.parse(zlib.gunzipSync(compressed).toString('utf8'));
            requests.push({ headers: req.headers, payload });
            res.statusCode = status;
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
        const endpoint = 'http://127.0.0.1:' + server.address().port + '/upload';
        const logFile = path.join(dir, 'vclusters.log');
        fs.writeFileSync(logFile,
            '2026-12-01T18:00:00.000Z INFO first upload line\n' +
            '2026-12-01T18:00:01.000Z INFO second upload line\n');
        const notes = [];
        const events = { info: (message) => notes.push(message) };
        const upload = new DiagnosticsUpload(dir, new DiagnosticsLog(dir, 'vclusters'), '1.1.70', endpoint, events);
        upload.configure('6663');

        assert.strictEqual(await upload.send(), 'sent');
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].headers['x-mviews-upload-code'], '6663');
        assert.strictEqual(requests[0].payload.version, '1.1.70');
        assert.strictEqual(requests[0].payload.entry_count, 2);
        assert(requests[0].payload.log_text.includes('first upload line'));
        assert(requests[0].payload.log_text.includes('second upload line'));
        assert(!fs.existsSync(path.join(dir, 'vclusters-log-pending.json')), 'successful upload clears the pending file');
        assert(fs.existsSync(path.join(dir, 'vclusters-log-checkpoint.json')), 'successful upload writes the checkpoint');

        assert.strictEqual(await upload.send(), 'current', 'without new log entries there is nothing to upload');
        assert.strictEqual(requests.length, 1);

        fs.appendFileSync(logFile, '2026-12-01T18:01:00.000Z INFO retry upload line\n');
        status = 500;
        assert.strictEqual(await upload.send(), 'unavailable');
        assert.strictEqual(requests.length, 2);
        assert(fs.existsSync(path.join(dir, 'vclusters-log-pending.json')), 'failed upload keeps the pending payload');
        assert(notes.some((line) => line.includes('log upload: failed') && line.includes('HTTP 500')), notes.join('\n'));

        status = 200;
        assert.strictEqual(await upload.send(), 'sent', 'the kept pending payload is retried');
        assert.strictEqual(requests.length, 3, 'the checkpoint prevents a duplicate second upload');
        assert(requests[2].payload.log_text.includes('retry upload line'));

        if (!fs.existsSync('/run/mgu-uplink/lease.json')) assert.strictEqual(leaseDns(dir), null);
        fs.writeFileSync(path.join(dir, 'uplink.json'), JSON.stringify({ dns: ['10.80.151.102'] }));
        assert.deepStrictEqual(leaseDns(dir), ['10.80.151.102']);
        fs.appendFileSync(logFile, '2026-12-01T18:02:00.000Z INFO uplink dns line\n');
        assert.strictEqual(await upload.send(), 'sent');
        assert.strictEqual(typeof captured[captured.length - 1].lookup, 'function', 'uplink DNS servers install a custom lookup');

        console.log('VClusters log upload checks passed (gzip payload / checkpoint / retry / uplink DNS).');
    } finally {
        https.request = realRequest;
        await new Promise((resolve) => server.close(resolve));
        clean();
    }
})().catch((err) => {
    console.error(err);
    try { clean(); } catch (e) { /* already clean */ }
    process.exit(1);
});
