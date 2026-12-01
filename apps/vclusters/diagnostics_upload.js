'use strict';

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const url = require('url');
const zlib = require('zlib');
const gzip = require('util').promisify(zlib.gzip);

// Supabase's public client key; the head unit receives a separate write-only upload code.
const ENDPOINT = 'https://bogqpphmpvcqviznzdbg.supabase.co/functions/v1/mview-log-upload';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJvZ3FwcGhtcHZjcXZpem56ZGJnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDUxMDE1NzksImV4cCI6MjA2MDY3NzU3OX0.heD87dpNv9o29U9EaCUSsjCzV1GA3PZMuMp_Szd8634';
const CODE_LENGTH = 4;
const CHUNK_BYTES = 256 * 1024;
const VALID_CODE = /^\d{4}$/;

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

function post(endpoint, code, body) {
    return new Promise((resolve, reject) => {
        const req = https.request(Object.assign(url.parse(endpoint), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': body.length,
                apikey: ANON_KEY,
                'X-MViews-Upload-Code': code,
            },
        }), (res) => {
            res.resume();
            res.once('end', () => resolve(res.statusCode));
            res.once('error', reject);
        });
        const timeout = setTimeout(() => req.destroy(new Error('Request timed out')), 15000);
        req.once('close', () => clearTimeout(timeout));
        req.once('error', reject);
        req.end(body);
    });
}

class DiagnosticsUpload {
    constructor(dir, log, version, endpoint = ENDPOINT) {
        this.endpoint = endpoint;
        this.log = log;
        this.version = version;
        this.codeFile = path.join(dir, 'vclusters-log-upload.json');
        this.pendingFile = path.join(dir, 'vclusters-log-pending.json');
        this.checkpointFile = path.join(dir, 'vclusters-log-checkpoint.json');
        this.inFlight = null;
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
        const body = JSON.stringify({ version: this.version, entry_count: chunks.length, log_text: logText });
        const compressed = await gzip(Buffer.from(body));
        const pending = { body: compressed.toString('base64'), checkpoint: nextCheckpoint };
        saveJson(this.pendingFile, pending);
        return this.sendPending(pending, code);
    }

    async sendPending(pending, code) {
        const body = Buffer.from(JSON.stringify({ body: pending.body }));
        const status = await post(this.endpoint, code, body);
        if (status === 401 || status === 403) return 'unauthorized';
        if (status !== 200) return 'unavailable';
        saveJson(this.checkpointFile, pending.checkpoint || { lastEntry: pending.lastEntry });
        this.discardPending();
        return 'sent';
    }
}

module.exports = { DiagnosticsUpload, CODE_LENGTH };
