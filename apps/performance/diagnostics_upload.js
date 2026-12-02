'use strict';

const crypto = require('crypto');
const dns = require('dns');
const fs = require('fs');
const https = require('https');
const path = require('path');
const url = require('url');
const zlib = require('zlib');
const gzip = require('util').promisify(zlib.gzip);

// Supabase's public client key; the head unit receives a separate write-only upload code.
const ENDPOINT = 'https://bogqpphmpvcqviznzdbg.supabase.co/functions/v1/perf-log-upload';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJvZ3FwcGhtcHZjcXZpem56ZGJnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDUxMDE1NzksImV4cCI6MjA2MDY3NzU3OX0.heD87dpNv9o29U9EaCUSsjCzV1GA3PZMuMp_Szd8634';
const CODE_LENGTH = 4;
const CHUNK_BYTES = 256 * 1024;
const VALID_CODE = /^\d{4}$/;

// The car's frame number: UDS 22 F1 90 to the engine unit answers the 17-char
// VIN. Read once, cached in the data dir, and stamped on every upload so the
// admin can tell which car a snapshot came from.
const VIN_TARGET = 0x12;
const VIN_DID = [0xF1, 0x90];
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

function readCarVin(signals, log, cacheFile) {
    try {
        const cached = readJson(cacheFile);
        if (cached && VIN_RE.test(cached.vin || '')) return Promise.resolve(cached.vin);
    } catch (err) { /* ask the car */ }
    let link = null;
    try {
        const { ReadOnlyDiag } = require('./kit/readonly-diag');
        link = new ReadOnlyDiag(signals, log || console, { silentAfter: Infinity });
    } catch (err) { return Promise.resolve(null); }
    const done = (vin) => { try { if (link && link.cancel) link.cancel(); } catch (e) {} return vin; };
    return Promise.resolve().then(() => link.init()).then(() => {
        const ok = (u) => u[0] === 0x62 && u[1] === 0xF1 && u[2] === 0x90;
        return link.physical(VIN_TARGET, 0x22, VIN_DID, 2500, ok);
    }).then((u) => {
        if (!u || u[0] !== 0x62 || u.length < 20) return null;
        const vin = String.fromCharCode.apply(null, u.slice(3, 20));
        if (!VIN_RE.test(vin)) return null;
        try { saveJson(cacheFile, { vin, at: Date.now() }); } catch (err) { /* caching is optional */ }
        return vin;
    }).then(done, () => done(null));
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
    }
}

function saveJson(file, data) {
    const temporary = file + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(temporary, file);
}

// The head unit's own resolver does not reach the internet. mgu-uplink writes
// its lease's DNS servers for an allowed app; use them when they are present.
function leaseDns(dir) {
    const files = [path.join(dir, 'uplink.json'), '/run/mgu-uplink/lease.json'];
    for (let i = 0; i < files.length; i++) {
        try {
            const servers = JSON.parse(fs.readFileSync(files[i], 'utf8')).dns;
            if (Array.isArray(servers) && servers.length) return servers;
        } catch (err) { /* no uplink lease there */ }
    }
    return null;
}

function lookupVia(servers) {
    const resolver = new dns.Resolver();
    resolver.setServers(servers);
    return (host, options, callback) => {
        if (typeof options === 'function') callback = options;
        resolver.resolve4(host, (err, addresses) => {
            if (err) return callback(err);
            if (!addresses.length) {
                const error = new Error('getaddrinfo ENOTFOUND ' + host);
                error.code = 'ENOTFOUND';
                return callback(error);
            }
            if (options && options.all) return callback(null, addresses.map((address) => ({ address, family: 4 })));
            callback(null, addresses[0], 4);
        });
    };
}

function endpointOptions(endpoint) {
    if (url.URL) {
        const parsed = new url.URL(endpoint);
        return {
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: parsed.port,
            path: parsed.pathname + parsed.search,
        };
    }
    return url.parse(endpoint);
}

function post(endpoint, code, body, servers) {
    return new Promise((resolve, reject) => {
        const options = Object.assign(endpointOptions(endpoint), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': body.length,
                apikey: ANON_KEY,
                'X-MViews-Upload-Code': code,
            },
        });
        if (servers && servers.length) options.lookup = lookupVia(servers);
        const req = https.request(options, (res) => {
            res.resume();
            res.once('end', () => resolve(res.statusCode));
            res.once('error', reject);
        });
        req.setTimeout(30000, () => {
            req.abort();
            const error = new Error('Request timed out');
            error.code = 'ETIMEDOUT';
            reject(error);
        });
        req.once('error', reject);
        req.end(body);
    });
}

class DiagnosticsUpload {
    constructor(dir, log, version, endpoint = ENDPOINT, events = null) {
        this.endpoint = endpoint;
        this.log = log;
        this.version = version;
        this.dir = dir;
        this.events = events;
        this.codeFile = path.join(dir, 'performance-log-upload.json');
        this.pendingFile = path.join(dir, 'performance-log-pending.json');
        this.checkpointFile = path.join(dir, 'performance-log-checkpoint.json');
        this.inFlight = null;
        this.vinProvider = null;
    }

    /** fn(): Promise<string|null> — the car's VIN, stamped on every snapshot. */
    setVinProvider(fn) { this.vinProvider = typeof fn === 'function' ? fn : null; }

    note(message) {
        try { if (this.events && this.events.info) this.events.info('log upload: ' + message); }
        catch (err) { /* logging must never stop the upload */ }
    }

    configure(code) {
        if (!VALID_CODE.test(code)) throw new Error('Invalid upload code');
        saveJson(this.codeFile, { code });
    }

    discardPending() {
        try { fs.unlinkSync(this.pendingFile); }
        catch (err) { if (err.code !== 'ENOENT') throw err; }
    }

    send() {
        if (!this.inFlight) this.inFlight = this.sync().then((result) => {
            this.inFlight = null;
            return result;
        }, (err) => {
            this.inFlight = null;
            throw err;
        });
        return this.inFlight;
    }

    async sync() {
        const settings = readJson(this.codeFile);
        if (!settings || !VALID_CODE.test(settings.code)) return 'setup';
        const pending = readJson(this.pendingFile);
        let sent = false;
        if (pending) {
            const result = await this.sendPending(pending, settings.code);
            if (result !== 'sent') return result;
            sent = true;
        }
        for (;;) {
            const result = await this.prepareAndSend(settings.code);
            if (result === 'sent') { sent = true; continue; }
            return sent && (result === 'empty' || result === 'current') ? 'sent' : result;
        }
    }

    async prepareAndSend(code) {
        await this.log.refresh();
        const entries = this.log.entries;
        const checkpoint = readJson(this.checkpointFile);
        const text = entries.map((entry) => entry.source.join('\n'));
        if (!text.length) return 'empty';
        const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
        let first = 0;
        let offset = 0;
        if (checkpoint) {
            for (let i = text.length - 1; i >= 0; i--) {
                const fingerprint = hash(text[i]);
                if (fingerprint === checkpoint.partialEntry) {
                    first = i;
                    offset = checkpoint.offset;
                    break;
                }
                if (fingerprint === checkpoint.lastEntry) {
                    first = i + 1;
                    break;
                }
            }
        }
        if (first === text.length) return 'current';
        const chunks = [];
        let bytes = 0, index = first;
        let nextCheckpoint = {};
        while (index < text.length && bytes < CHUNK_BYTES) {
            const source = Buffer.from(text[index]);
            const remaining = source.length - offset;
            const length = Math.min(remaining, CHUNK_BYTES - bytes);
            let end = offset + length;
            if (end < source.length) {
                while (end > offset && (source[end] & 0xc0) === 0x80) end--;
            }
            if (end === offset) break;
            chunks.push(source.slice(offset, end).toString('utf8'));
            bytes += end - offset;
            if (end < source.length) {
                nextCheckpoint = { lastEntry: checkpoint && checkpoint.lastEntry, partialEntry: hash(text[index]), offset: end };
                break;
            }
            nextCheckpoint = { lastEntry: hash(text[index]) };
            index++;
            offset = 0;
        }
        const logText = chunks.join('\n')
            .replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer <redacted>')
            .replace(/\b(password|passcode|(?:access|refresh)[_-]?token|api[_-]?key)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1=<redacted>')
            .replace(/\u0000/g, '\uFFFD');
        let vin = null;
        try { vin = this.vinProvider ? await this.vinProvider() : null; } catch (err) { /* a missed VIN never stops the upload */ }
        const body = JSON.stringify({ version: this.version, entry_count: chunks.length, log_text: logText, car_vin: vin || undefined });
        const compressed = await gzip(Buffer.from(body));
        const pending = { body: compressed.toString('base64'), checkpoint: nextCheckpoint };
        saveJson(this.pendingFile, pending);
        return this.sendPending(pending, code);
    }

    async sendPending(pending, code) {
        const body = Buffer.from(JSON.stringify({ body: pending.body }));
        const servers = leaseDns(this.dir);
        const dnsText = servers ? servers.join(',') : 'system';
        let status;
        try {
            status = await post(this.endpoint, code, body, servers);
        } catch (err) {
            this.note('failed; dns ' + dnsText + '; ' + (err && err.code || 'ERROR') + ' - ' + (err && err.message || err));
            throw err;
        }
        if (status !== 200) this.note('failed; dns ' + dnsText + '; HTTP ' + status);
        if (status === 401 || status === 403) return 'unauthorized';
        if (status === 413) return 'too-large';
        if (status !== 200) return 'unavailable';
        saveJson(this.checkpointFile, pending.checkpoint || { lastEntry: pending.lastEntry });
        this.discardPending();
        return 'sent';
    }
}

module.exports = { DiagnosticsUpload, CODE_LENGTH, leaseDns, lookupVia, readCarVin };
