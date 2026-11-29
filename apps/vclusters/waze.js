'use strict';
// Integrate with the Waze on Cluster renderer over its unprivileged control socket.
// The producer draws on the native map target, which cluster-render can host in M-TRACK.
const fs = require('fs');
const net = require('net');
const path = require('path');

const STATUS_PATH = '/run/waze-on-cluster/status.json';
const CONTROL_PATH = '/dev/shm/waze-on-cluster/ctl.sock';
const POLL_MS = 1000;
const STALE_MS = 10000;          // a status file older than this: the service isn't running
const RETRY_MS = 5000;           // between two sends (busy, error, or waiting for the status to show the switch)
const LINGER_MS = 800;           // how long we stay connected after the command (its answer, then close)

class Waze {
    /**
     * opts: { status, control, dataDir }; env WAZE_STATUS / WAZE_CTL override the paths (the Mac bench's fake).
     * onChange(): called when "up" (the map is showing inside the theme) or the page's status text changes.
     */
    constructor(opts, log, onChange) {
        opts = opts || {};
        this.statusPath = process.env.WAZE_STATUS || opts.status || STATUS_PATH;
        this.controlPath = process.env.WAZE_CTL || opts.control || CONTROL_PATH;
        this.memo = opts.dataDir ? path.join(opts.dataDir, 'waze.json') : null;
        this.log = log;
        this.onChange = onChange || (() => {});
        this.target = null;
        this.st = null;              // the last status read: { state, target } or null (no file / unreadable / stale)
        this.up = false;             // the map is showing on the panel
        this.sending = false;
        this.nextTry = 0;
        this.problem = null;         // 'busy' | an error text, from the last send
        this.moved = false;          // we put it on the panel (so we put it back)
        try { this.moved = JSON.parse(fs.readFileSync(this.memo, 'utf8')).moved === true; } catch (e) { /* first run */ }
        this.lastText = null;
    }

    start() {
        this.timer = setInterval(() => this._poll(), POLL_MS);
        this._poll();
    }

    stop() {
        clearInterval(this.timer);
        if (!this.sending && this.st && this.st.target === 'panel' && this.moved) this._send({ cmd: 'start', target: 'map' });
    }

    want(target) {
        if (target === this.target) return;
        this.target = target;
        this.nextTry = 0;
        this._update(this.st);
    }

    info() {
        const s = this.st;
        if (!s) return { text: "Waze on Cluster isn't running", up: false, ok: false };
        if (s.state === 'unsupported') return { text: "Waze on Cluster: this car isn't supported", up: false, ok: false };
        if (this.problem) return { text: 'Waze control: ' + this.problem, up: false, ok: false };
        if (this.target === 'off') return { text: 'Waze map off', up: false, ok: true };
        if (this.target === 'map') return { text: 'ROAD: choose Map view in the BMW instrument cluster.', up: false, ok: true };
        if (this.target === 'panel' && s.state === 'showing') {
            return { text: 'Map showing in M-TRACK', up: true, ok: true };
        }
        return { text: 'Waiting for the Waze map', up: false, ok: true };
    }

    _poll() {
        fs.stat(this.statusPath, (err, st) => {
            if (err || Date.now() - st.mtime.getTime() > STALE_MS) return this._update(null);
            fs.readFile(this.statusPath, 'utf8', (e, txt) => {
                let s = null;
                try { if (!e) { const j = JSON.parse(txt); s = { state: String(j.state || ''), target: j.target == null ? null : String(j.target), cluster: j.cluster }; } } catch (x) { s = null; }
                this._update(s);
            });
        });
    }

    _update(s) {
        this.st = s;
        if (s && s.target === 'map' && this.moved) this._setMoved(false);
        const up = !!(this.target === 'panel' && s && s.state === 'showing' && ![false, 0, '0'].includes(s.cluster));
        const text = this.info().text;
        const changed = up !== this.up || text !== this.lastText;
        this.up = up;
        this.lastText = text;
        this._sync();
        if (changed) this.onChange();
    }

    _sync() {
        const s = this.st, target = this.target;
        if (this.sending || Date.now() < this.nextTry || !s || s.state === 'unsupported') return;
        const enabled = s.cluster === true || s.cluster === 1 || s.cluster === '1';
        const hasClusterSwitch = enabled || s.cluster === false || s.cluster === 0 || s.cluster === '0';
        if (target === 'off') {
            if (enabled) this._send({ cmd: 'cluster', on: '0' });
            else if (!hasClusterSwitch && (s.target === 'map' || s.target === 'panel') && s.state !== 'off') {
                this._send({ cmd: 'start', target: 'cluster' });
            }
        } else if (target && hasClusterSwitch && !enabled) {
            this._send({ cmd: 'cluster', on: '1' });
        } else if (target && !hasClusterSwitch && (s.target !== 'map' || s.state === 'off')) {
            this._send({ cmd: 'start', target: 'map' });
        } else if (!target && this.moved && s.target === 'panel') {
            this._send({ cmd: 'start', target: 'map' });
        }
    }

    _send(command) {
        this.sending = true;
        this.nextTry = Date.now() + RETRY_MS;
        let answer = '', done = false;
        const sock = net.connect(this.controlPath);
        const finish = (problem) => {
            if (done) return;
            done = true;
            clearTimeout(t);
            sock.destroy();
            this.sending = false;
            for (const line of answer.split('\n')) {
                try {
                    const reply = JSON.parse(line);
                    if (reply.reason === 'busy') problem = 'Waze app is open; retrying';
                    else if (reply.ev === 'error' || reply.ok === false) problem = reply.reason || 'Command refused';
                } catch (e) { /* incomplete or non-JSON line */ }
            }
            this.problem = problem || null;
            if (!problem && command.target === 'panel') this._setMoved(true);
        };
        const t = setTimeout(() => finish(null), LINGER_MS + 1000);
        sock.setEncoding('utf8');
        sock.on('data', (d) => { if (answer.length < 4096) answer += d; });
        sock.on('error', (e) => finish(e.code || e.message));
        sock.on('close', () => finish(null));
        sock.on('connect', () => {
            sock.write(JSON.stringify(command) + '\n');
            setTimeout(() => { try { sock.end(); } catch (e) { /* closed */ } }, LINGER_MS);
        });
    }

    _setMoved(on) {
        this.moved = on;
        if (!this.memo) return;
        try { fs.writeFileSync(this.memo, JSON.stringify({ moved: on })); } catch (e) { this.log.warn('waze: cannot save ' + this.memo + ' (' + e.message + ')'); }
    }
}

module.exports = Waze;
