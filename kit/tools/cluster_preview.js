'use strict';
/**
 * cluster_preview.js - watch a cluster (cluster-render) app's design live in the browser.
 *
 *   node kit/tools/cluster_preview.js vclusters [--port 8078]
 *
 * The app's HUD_CLUSTER_SOCKET is pointed at a fake cluster-render here (a Windows named
 * pipe), which relays every layer/uniform/frame message to the page over a WebSocket.
 * The page composites the panel (1920x720) in WebGL: image layers as textures, effect
 * layers as GLSL ES 1.00 - the same shader source the app sends to the car's daemon.
 * A save under apps/<id>/ rebuilds the preview's own stage and restarts the app.
 */
const fs = require('fs');
const net = require('net');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn, fork, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const PORT = Number(opt('--port', 8078));
const APP = args[0];
if (!APP) { console.log('usage: node kit/tools/cluster_preview.js <app> [--port 8078]'); process.exit(1); }
const PIPE = opt('--pipe', '\\\\.\\pipe\\cluster-render-preview');
const STAGING = path.join(ROOT, 'dist', 'cluster-preview-' + PORT);
const settings = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', APP, 'app.json'), 'utf8')).settings || [];
const peakOptions = (key, fallback, extra) => Array.from(new Set([...(settings.find(item => item.key === key) || {}).steps || fallback, ...extra])).sort((a, b) => a - b);
const POWER_PEAKS = peakOptions('powerScaleHp', [200, 350, 550, 800, 1200], [382, 700]);
const TORQUE_PEAKS = peakOptions('torqueScaleNm', [200, 500, 900, 1500], []);
const peakValues = (values, selected, unit) => values.map(value =>
    '<option' + (value === selected ? ' selected' : '') + ' value="' + value + '">' + value + ' ' + unit + '</option>').join('');

const JSON_T = 0x4a, FRAME_T = 0x46;

const clients = new Set();          // ws sockets
// replay state for late-joining pages, per pipe conn: structural ops in order,
// latest value per uniform, latest frame per layer ref. An append-only log loses
// layer declarations to needle-angle uniform spam (thousands per minute), so a
// late joiner used to get 0 layers and a black canvas.
const replay = new Map();           // conn -> { ops:[], uniforms:Map, frames:Map }
function replayFor(conn) {
    let R = replay.get(conn);
    if (!R) { R = { ops: [], uniforms: new Map(), frames: new Map(), anims: new Map() }; replay.set(conn, R); }
    return R;
}
let clientSeq = 0;

/* ---------- the page ---------- */
const PAGE = `<!doctype html><meta charset="utf-8"><title>Cluster preview</title>
<style>
  html,body{margin:0;min-height:100%;background:#181818;display:flex;flex-direction:column;align-items:center;font:13px sans-serif;color:#aaa}
  #wrap{position:relative;width:96vw;max-width:1600px}
  canvas{width:100%;aspect-ratio:1920/720;background:#000;box-shadow:0 0 40px #000;display:block}
  #ref{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;display:none;pointer-events:none}
  #refSplit{width:96vw;max-width:1600px;aspect-ratio:1920/720;object-fit:fill;background:#000;display:none;margin-top:10px}
  #bar,#rpmBar{margin-top:8px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:center}
  #fps{color:#888}
  #carDetails{display:flex;flex-wrap:wrap;align-items:center;gap:12px 18px;margin:8px 0;padding:8px 12px;border:1px solid #30343b;border-radius:6px;background:#1c2027}
  #carDetails strong{color:#e2e5ea;font-size:11px;letter-spacing:.08em}
  #carDetails select{background:#101318;color:#edf0f4;border:1px solid #414752;border-radius:4px;padding:3px 6px}
  button[aria-pressed=true]{border-color:#ee4b50;color:#fff}
  #drivingState{font-variant-numeric:tabular-nums;color:#dbe2ed;min-width:110px}

  select,input[type=range]{accent-color:#888}
  button{background:#1c2027;color:#cfd3da;border:1px solid #3a4048;border-radius:4px;padding:3px 10px;font:inherit;cursor:pointer}
  button:hover{background:#262b33}button.dm.on{border-color:#e33}
</style>
<div id="wrap"><canvas id="cv" width="1920" height="720"></canvas><img id="ref" src="/ref.jpg"></div>
<img id="refSplit" src="/ref.jpg">
<div id="bar"><span id="st">connecting…</span><span id="fps"></span>
  <label>view <select id="mode"><option value="live">live</option><option value="split">split</option><option value="overlay">overlay</option></select></label>
  <label>opacity <input id="op" type="range" min="0" max="100" value="50" style="width:90px"></label>
  <span style="margin-left:24px">drive</span>
  <button class="dm" data-m="ECO">ECO</button>
  <button class="dm" data-m="COMFORT">COMFORT</button>
  <button class="dm" data-m="SPORT">SPORT</button>
  <button class="dm" data-m="SPORT_PLUS">SPORT+</button>
  <button class="dm" data-m="SPORT_INDIVIDUAL">SPORT INDIV.</button>
  <button id="demo" style="margin-left:24px">&#9654; DEMO DRIVE</button>
  <button id="demostop">&#9632; STOP</button>
  <button id="manual" style="margin-left:24px">LIVE DRIVE</button>
  <button id="gas" style="width:120px;background:#1c5a24">&#9207; THROTTLE</button>
  <button id="brake" style="width:100px;background:#6a1a1a">&#9209; BRAKE</button>
</div>
<div id="rpmBar">
  <label for="rpm">RPM</label>
  <input id="rpm" type="range" min="0" max="8000" step="50" value="5000">
  <output id="rpmValue" for="rpm">Auto</output>
  <button id="rpmAuto">Auto RPM</button>
</div>
<div id="carDetails">
  <strong>CAR DETAILS</strong>
  <label>Power Peak <select id="powerPeak">${peakValues(POWER_PEAKS, 382, 'hp')}</select></label>
  <label>Torque Peak <select id="torquePeak">${peakValues(TORQUE_PEAKS, 500, 'Nm')}</select></label>
  <button id="gearbox" aria-pressed="false">MANUAL GEARBOX</button>
  <button id="gearDown" title="Left Ctrl" aria-label="Downshift">− Gear</button>
  <button id="gearUp" title="Shift" aria-label="Upshift">+ Gear</button>
  <output id="drivingState"></output>
  <button id="engineSound" aria-pressed="true">ENGINE SOUND · READY</button>
  <label>Volume <input id="engineVolume" type="range" min="0" max="100" value="65"></label>
</div>
<script>
const ctl = (p) => fetch('/ctl/' + p, { method: 'POST' });
${fs.readFileSync(path.join(__dirname, 'cluster_engine_audio.js'), 'utf8')}
document.querySelectorAll('button.dm').forEach((b) => { b.onclick = () => ctl('mode/' + b.dataset.m); });
const rpm = document.getElementById('rpm'), rpmValue = document.getElementById('rpmValue');
let rpmInputFrame = 0;
const releaseRpm = () => {
    cancelAnimationFrame(rpmInputFrame);
    rpmInputFrame = 0;
    rpmValue.textContent = 'Auto';
};
rpm.oninput = () => {
    unlockEngineSound();
    rpmValue.textContent = rpm.value;
    if (!rpmInputFrame) rpmInputFrame = requestAnimationFrame(() => {
        rpmInputFrame = 0;
        ctl('rpm/' + rpm.value);
    });
};
document.getElementById('rpmAuto').onclick = () => { releaseRpm(); ctl('rpm/auto'); };
document.getElementById('demo').onclick = () => { releaseRpm(); ctl('demo/on'); };
document.getElementById('demostop').onclick = () => { releaseRpm(); ctl('demo/off'); };
const powerPeak = document.getElementById('powerPeak'), torquePeak = document.getElementById('torquePeak');
for (const [kind, select] of [['power', powerPeak], ['torque', torquePeak]]) {
    select.onchange = () => {
        ctl('peak/' + kind + '/' + select.value);
        select.blur();
    };
}
document.getElementById('manual').onclick = () => { releaseRpm(); ctl('manual/on'); };
document.getElementById('gearbox').onclick = () => { releaseRpm(); ctl('gearbox/toggle'); };
document.getElementById('gearDown').onclick = () => ctl('gear/down');
document.getElementById('gearUp').onclick = () => ctl('gear/up');

const keys = { KeyW: 'gas', KeyS: 'brake', ArrowUp: 'gas', ArrowDown: 'brake' };
const held = new Set(), pointers = new Map();
let requestedPedals = '', sentPedals = '', sendingPedals = false;
async function sendPedals() {
    if (sendingPedals) return;
    sendingPedals = true;
    try {
        while (sentPedals !== requestedPedals) {
            const snapshot = requestedPedals;
            const response = await ctl('pedals/' + snapshot);
            if (!response.ok) break;
            sentPedals = snapshot;
        }
    } catch (_) { /* The next input resends the current pedal state. */ }
    finally { sendingPedals = false; }
}
function updatePedals() {
    const values = ['gas', 'brake'].map(op => {
        const active = pointers.has(op) || Array.from(held).some(code => keys[code] === op);
        document.getElementById(op).style.filter = active ? 'brightness(1.7)' : '';
        return active ? 100 : 0;
    });
    requestedPedals = values.join('/');
    sendPedals();
}
for (const op of ['gas', 'brake']) {
    const button = document.getElementById(op);
    button.onpointerdown = (e) => {
        if (e.button !== 0 || pointers.has(op)) return;
        e.preventDefault();
        button.setPointerCapture(e.pointerId);
        pointers.set(op, e.pointerId);
        if (op === 'gas') unlockEngineSound();
        releaseRpm();
        updatePedals();
    };
    const release = (e) => {
        if (pointers.get(op) !== e.pointerId) return;
        pointers.delete(op);
        updatePedals();
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = release;
}
function driveKey(code, down) {
    const op = keys[code];
    if (op) {
        if (down === held.has(code)) return true;
        if (down) {
            held.add(code);
            if (op === 'gas') unlockEngineSound();
            releaseRpm();
        } else held.delete(code);
        updatePedals();
        return true;
    }
    if (code !== 'ShiftLeft' && code !== 'ShiftRight' && code !== 'ControlLeft') return false;
    if (down && !held.has(code)) { held.add(code); ctl(code === 'ControlLeft' ? 'gear/down' : 'gear/up'); }
    if (!down) held.delete(code);
    return true;
}
addEventListener('keydown', (e) => {
    const pedalKey = e.code === 'KeyW' || e.code === 'KeyS';
    if (e.target.matches?.('textarea, input:not([type=range])') ||
        (!pedalKey && e.target.matches?.('select, input[type=range]')) ||
        e.metaKey || e.altKey || (e.ctrlKey && e.code !== 'ControlLeft')) return;
    if (driveKey(e.code, true)) e.preventDefault();
});
addEventListener('keyup', (e) => { if (held.has(e.code) && driveKey(e.code, false)) e.preventDefault(); });
addEventListener('message', (e) => {
    if (e.origin === location.origin && e.source === parent && e.data?.clusterDriveKey) driveKey(e.data.code, e.data.down);
});
function releasePedals() {
    held.clear();
    pointers.clear();
    updatePedals();
}
addEventListener('blur', releasePedals);
document.addEventListener('visibilitychange', () => { if (document.hidden) releasePedals(); });
async function paintDriveControls() {
    try {
        const state = await (await ctl('state')).json();
        document.querySelectorAll('.dm').forEach(b => b.classList.toggle('on', b.dataset.m === state.mode));
        document.getElementById('gearbox').setAttribute('aria-pressed', state.gearbox);
        document.getElementById('manual').setAttribute('aria-pressed', state.live);
        document.getElementById('drivingState').textContent = state.gear + ' · ' + Math.round(state.speed) + ' km/h';
        if (document.activeElement !== powerPeak) powerPeak.value = state.power;
        if (document.activeElement !== torquePeak) torquePeak.value = state.torque;
    } catch (_) { /* A restart can briefly disconnect the controls. */ }
}
paintDriveControls();
setInterval(paintDriveControls, 250);
if (parent !== window) {
    const details = document.getElementById('carDetails');
    const reportSize = () => parent.postMessage({ clusterPreviewHeight: Math.ceil(details.getBoundingClientRect().bottom + scrollY + 8) }, location.origin);
    const observer = new ResizeObserver(reportSize);
    for (const id of ['wrap', 'bar', 'rpmBar', 'carDetails', 'refSplit']) observer.observe(document.getElementById(id));
    reportSize();
}

const refImg = document.getElementById('ref'), refSplit = document.getElementById('refSplit');
document.getElementById('mode').onchange = (e) => {
    const m = e.target.value;
    refImg.style.display = m === 'overlay' ? 'block' : 'none';
    refSplit.style.display = m === 'split' ? 'block' : 'none';
};
document.getElementById('op').oninput = (e) => { refImg.style.opacity = e.target.value / 100; };
refImg.style.opacity = 0.5;
const cv = document.getElementById('cv'), gl = cv.getContext('webgl', {alpha:false, antialias:false, premultipliedAlpha:false});
const SHOT = /[?&]shot/.test(location.search);   // only the headless shot page posts snapshots; other open tabs must not overwrite shot.png
const st = document.getElementById('st'), fpsEl = document.getElementById('fps');
const layers = new Map();           // (conn:ref) -> layer
let dirty = true, orderDirty = true, drawList = [], needsAnim = false;
let fpsAt = performance.now(), fpsN = 0, shotT = 0;
const programInfo = new WeakMap();
function uniform(prog, name) {
    const cache = programInfo.get(prog).uniforms;
    if (!cache.has(name)) cache.set(name, gl.getUniformLocation(prog, name));
    return cache.get(name);
}

const VS = 'attribute vec2 a_uv;varying vec2 v_uv;uniform vec4 u_rect;' +
  'void main(){v_uv=a_uv;vec2 p=u_rect.xy+a_uv*u_rect.zw;' +
  'gl_Position=vec4(p.x/960.0-1.0,1.0-p.y/360.0,0.0,1.0);}';
const IMG_FS = 'precision mediump float;varying vec2 v_uv;uniform sampler2D u_img;uniform float u_opacity;' +
  'void main(){vec4 c=texture2D(u_img,v_uv);gl_FragColor=vec4(c.rgb,c.a*u_opacity);}';

function shader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(s), src); return null; }
    return s;
}
function program(fsSrc) {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(p)); return null; }
    programInfo.set(p, { uv: gl.getAttribLocation(p, 'a_uv'), uniforms: new Map() });
    return p;
}
const quad = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, quad);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 1,0, 0,1, 1,1]), gl.STATIC_DRAW);
const imgProg = program(IMG_FS);

function texture() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
}

function onOp(conn, m) {
    if (['layer', 'asset', 'set', 'drop', 'hello', 'bye'].includes(m.op)) orderDirty = true;
    if (m.op === 'layer' || m.op === 'asset') {
        const ref = conn + ':' + m.ref;
        const L = { kind: m.kind || m.op, target: m.target || 'panel', x: m.x || 0, y: m.y || 0, w: m.w || 0, h: m.h || 0,
            z: m.z || 0, klass: m.class || 'content', visible: m.visible !== 0, opacity: m.opacity === undefined ? 1 : m.opacity,
            uniforms: {}, binds: {}, tex: null, prog: null, iw: m.iw || m.w || 0, ih: m.ih || m.h || 0,
            bpp: m.format === 'r8' ? 1 : 4, time: !!m.time, t0: performance.now() };
        if (L.kind === 'effect' && m.fs) {
            L.fs = m.fs; L.vs = m.vs;
            L.prog = program(m.fs.replace(/void\\s+main\\s*\\(/, 'void drawEffect(') +
                '\\nuniform mediump float u_previewOpacity; void main() { drawEffect(); gl_FragColor.a *= u_previewOpacity; }');
        }
        if (L.kind === 'image' || L.kind === 'asset') L.tex = texture();
        layers.set(ref, L);
    } else if (m.op === 'uniform') {
        const L = layers.get(conn + ':' + m.ref);
        if (L) L.uniforms[m.name] = m.v.split(' ').map(Number);
    } else if (m.op === 'animate') {
        const L = layers.get(conn + ':' + m.ref);
        if (L) {
            if (!L.anims) L.anims = new Map();
            const keys = String(m.keys || '').split(' ').filter(Boolean).map((tok) => {
                const pair = tok.split(':');
                return [Number(pair[0])].concat(String(pair[1] || '').split(',').map(Number));
            }).filter((k) => k.length > 1 && isFinite(k[0]));
            if (keys.length) L.anims.set(m.anim, { keys: keys, loop: !!m.loop, interp: m.interp || 'linear',
                property: m.property, name: m.name, t0: performance.now() });
        }
    } else if (m.op === 'stop') {
        const L = layers.get(conn + ':' + m.ref);
        if (L && L.anims) L.anims.delete(m.anim);
    } else if (m.op === 'bind') {
        const L = layers.get(conn + ':' + m.ref);
        if (L) L.binds[m.sampler] = conn + ':' + m.asset;
    } else if (m.op === 'set') {
        const L = layers.get(conn + ':' + m.ref);
        if (L) {
            ['x','y','w','h','z'].forEach((k) => { if (m[k] !== undefined) L[k] = m[k]; });
            if (m.visible !== undefined) L.visible = m.visible !== 0;
            if (m.opacity !== undefined) L.opacity = m.opacity;
            if (m.class !== undefined) L.klass = m.class;
        }
    } else if (m.op === 'drop') {
        const ref = conn + ':' + m.ref, L = layers.get(ref);
        if (L) { if (L.tex) gl.deleteTexture(L.tex); if (L.prog) gl.deleteProgram(L.prog); layers.delete(ref); }
    } else if (m.op === 'hello' || m.op === 'bye') {
        const pfx = conn + ':';
        [...layers.keys()].filter((k) => k.startsWith(pfx)).forEach((ref) => {
            const L = layers.get(ref);
            if (L.tex) gl.deleteTexture(L.tex);
            if (L.prog) gl.deleteProgram(L.prog);
            layers.delete(ref);
        });
    }
    dirty = true;
}

function onFrame(conn, b) {
    /* ref u32 | id u64 | nrects u16 | rects(x,y,w,h u16) | px */
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const ref = dv.getUint32(0, true), n = dv.getUint16(12, true);
    const L = layers.get(conn + ':' + ref);
    if (!L || !L.tex) return;
    let off = 14 + n * 8;
    gl.bindTexture(gl.TEXTURE_2D, L.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (!n) {                            // whole image
        const px = new Uint8Array(b.buffer, b.byteOffset + off, b.byteLength - off);
        const fmt = L.bpp === 1 ? gl.LUMINANCE : gl.RGBA;
        gl.texImage2D(gl.TEXTURE_2D, 0, fmt, L.iw, L.ih, 0, fmt, gl.UNSIGNED_BYTE, px);
    } else {
        for (let i = 0; i < n; i++) {
            const x = dv.getUint16(14 + i * 8, true), y = dv.getUint16(16 + i * 8, true);
            const w = dv.getUint16(18 + i * 8, true), h = dv.getUint16(20 + i * 8, true);
            const sz = w * h * L.bpp;
            const px = new Uint8Array(b.buffer, b.byteOffset + off, sz);
            const fmt = L.bpp === 1 ? gl.LUMINANCE : gl.RGBA;
            gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, fmt, gl.UNSIGNED_BYTE, px);
            off += sz;
        }
    }
    dirty = true;
}

/* The renderer's animation curve at t ms after the op arrived: linear or step between the
 * keys, the first before them, the last after them (or round again when looping). */
function evalAnim(a, t) {
    const keys = a.keys, first = keys[0], last = keys[keys.length - 1];
    let tt = t;
    if (a.loop && last[0] > 0) tt = t % last[0];
    if (tt <= first[0]) return first.slice(1);
    if (!a.loop && tt >= last[0]) return last.slice(1);
    for (let i = 1; i < keys.length; i++) {
        if (tt <= keys[i][0]) {
            if (a.interp === 'step') return keys[i - 1].slice(1);
            const span = keys[i][0] - keys[i - 1][0], f = span > 0 ? (tt - keys[i - 1][0]) / span : 1;
            const out = [];
            for (let j = 1; j < keys[i].length; j++) out.push(keys[i - 1][j] + (keys[i][j] - keys[i - 1][j]) * f);
            return out;
        }
    }
    return last.slice(1);
}

function drawLayer(L, dt) {
    if (!L.visible || L.w <= 0 || L.h <= 0) return;
    const isImg = L.kind === 'image' || L.kind === 'asset';
    const prog = isImg ? imgProg : L.prog;
    if (!prog) return;
    if (!isImg && L.kind !== 'effect') return;   // video/mesh: no preview
    gl.useProgram(prog);
    const au = programInfo.get(prog).uv;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(au);
    gl.vertexAttribPointer(au, 2, gl.FLOAT, false, 0, 0);
    gl.uniform4f(uniform(prog, 'u_rect'), L.x, L.y, L.w, L.h);
    let unit = 0;
    if (isImg) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, L.tex);
        gl.uniform1i(uniform(prog, 'u_img'), unit++);
        gl.uniform1f(uniform(prog, 'u_opacity'), L.opacity);
    } else {
        for (const name in L.binds) {
            const A = layers.get(L.binds[name]);
            if (!A || !A.tex) continue;
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, A.tex);
            gl.uniform1i(uniform(prog, name), unit++);
        }
        const sz = uniform(prog, 'u_size');
        if (sz) gl.uniform2f(sz, L.w, L.h);
        const op = uniform(prog, 'u_previewOpacity');
        if (op) gl.uniform1f(op, L.opacity);
        let uentries = L.uniforms;
        if (L.anims && L.anims.size) {
            uentries = Object.assign({}, L.uniforms);
            L.anims.forEach((an) => {
                if (an.property !== 'uniform' || !an.name) return;
                uentries[an.name] = evalAnim(an, performance.now() - an.t0);
            });
        }
        for (const name in uentries) {
            const loc = uniform(prog, name), v = uentries[name];
            if (!loc || !v.length) continue;
            (v.length === 16 ? gl.uniformMatrix4fv(loc, false, v)
                : [gl.uniform1f, gl.uniform2f, gl.uniform3f, gl.uniform4f][v.length - 1]).call(gl, loc, ...v);
        }
        if (L.time) {
            const t = uniform(prog, 'u_time');
            if (t) gl.uniform1f(t, dt / 1000);
        }
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function frame(t) {
    requestAnimationFrame(frame);
    if (orderDirty) {
        drawList = [...layers.values()].filter(L => L.visible && (L.kind === 'image' || L.kind === 'effect')).sort((a, b) =>
            (a.klass === 'overlay' ? 1 : 0) - (b.klass === 'overlay' ? 1 : 0) || a.z - b.z);
        needsAnim = drawList.some(L => L.time);
        orderDirty = false;
    }
    if (!dirty && !needsAnim) { reportFps(t); return; }
    dirty = false;
    gl.viewport(0, 0, 1920, 720);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const L of drawList) drawLayer(L, t - L.t0);
    if (SHOT && t - shotT > 2000) { shotT = t; try { fetch('/shot?hud=1', { method: 'POST', body: cv.toDataURL('image/png') }).catch(() => {}); } catch (e) {} }
    fpsN++;
    reportFps(t);
}
function reportFps(t) {
    if (t - fpsAt >= 1000) {
        fpsEl.textContent = (fpsN * 1000 / (t - fpsAt)).toFixed(0) + ' fps · ' + layers.size + ' layers';
        fpsN = 0;
        fpsAt = t;
    }
}
requestAnimationFrame(frame);

function clearLayers() {    // a dead conn never says 'bye': on reconnect its layers are ghosts over the new ones
    for (const L of layers.values()) { if (L.tex) gl.deleteTexture(L.tex); if (L.prog) gl.deleteProgram(L.prog); }
    layers.clear();
    orderDirty = dirty = true;
}
function connect() {
    const ws = new WebSocket('ws://' + location.host + '/ws');
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { clearLayers(); st.textContent = 'connected'; };
    ws.onclose = () => { latestDrive = { rpm: 850, load: 0 }; updateEngineSound(); clearLayers(); st.textContent = 'disconnected — retrying…'; setTimeout(connect, 700); };
    ws.onerror = () => {};
    ws.onmessage = (e) => {
        if (typeof e.data === 'string') {
            const m = JSON.parse(e.data);
            if (m.t === 'op') onOp(m.conn, m.op);
            else if (m.t === 'state') st.textContent = m.s;
            else if (m.t === 'drive') { latestDrive = m; updateEngineSound(); }
        } else {
            const b = new Uint8Array(e.data);
            const conn = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true);
            onFrame(conn, b.slice(4));
        }
    };
}
connect();
</script>`;

/* ---------- minimal ws (RFC 6455) ---------- */
function wsAccept(sock, key) {
    const h = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Accept: ' + h + '\r\n\r\n');
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 2) {
            const len0 = buf[1] & 0x7f;
            const hl = 2 + (len0 === 126 ? 2 : len0 === 127 ? 8 : 0) + 4;
            if (buf.length < hl) return;
            const paylen = len0 === 126 ? buf.readUInt16BE(2) : len0 === 127 ? Number(buf.readBigUInt64BE(2)) : len0;
            if (buf.length < hl + paylen) return;
            const mask = buf.slice(hl - 4, hl), body = buf.slice(hl, hl + paylen);
            for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
            buf = buf.slice(hl + paylen);
        }
    });
}
function wsSend(sock, data, binary) {
    const p = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const len = p.length;
    let head;
    if (len < 126) head = Buffer.from([binary ? 0x82 : 0x81, len]);
    else if (len < 65536) head = Buffer.from([binary ? 0x82 : 0x81, 126, len >> 8, len & 255]);
    else {
        head = Buffer.alloc(10);
        head[0] = binary ? 0x82 : 0x81;
        head[1] = 127;
        head.writeUInt32BE(0, 2);
        head.writeUInt32BE(len, 6);
    }
    sock.write(Buffer.concat([head, p]));
}
function broadcast(data, binary, conn) {
    if (conn !== undefined) {
        const R = replayFor(conn);
        if (binary) {
            // per layer ref: newest full upload + dirty-rect tail after it, so a late
            // joiner can rebuild the texture (texSubImage2D needs the full alloc first)
            const ref = data.readUInt32LE(4);
            let F = R.frames.get(ref);
            if (!F) R.frames.set(ref, F = { full: null, tail: [] });
            const buf = Buffer.from(data);
            if (data.readUInt16LE(16) === 0) { F.full = buf; F.tail.length = 0; }
            else F.tail.push(buf);   // every dirty rect matters: dropping any leaves the joiner's texture torn
        } else if (data.op && data.op.op === 'uniform') {
            R.uniforms.set(data.op.ref + ':' + data.op.name, JSON.stringify(data));
        } else if (data.op && data.op.op === 'animate') {
            R.anims.set(data.op.ref + ':' + data.op.anim, JSON.stringify(data));
        } else if (data.op && data.op.op === 'stop') {
            R.anims.delete(data.op.ref + ':' + data.op.anim);
        } else {
            if (data.op && data.op.op === 'drop') {                 // forget the dropped layer's queued state
                const ref = data.op.ref;
                for (const k of [...R.uniforms.keys()]) if (k.startsWith(ref + ':')) R.uniforms.delete(k);
                for (const k of [...R.anims.keys()]) if (k.startsWith(ref + ':')) R.anims.delete(k);
                R.frames.delete(ref);
            }
            R.ops.push(JSON.stringify(data));
            if (R.ops.length > 4000) R.ops = R.ops.slice(-2000);
        }
    }
    const msg = binary ? data : JSON.stringify(data);
    for (const s of clients) { try { wsSend(s, msg, binary); } catch (e) { /* gone */ } }
}

/* ---------- fake cluster-render on a named pipe ---------- */
const pipe = net.createServer((sock) => {
    const conn = ++clientSeq;
    console.log('[pipe] conn ' + conn + ' from ' + (sock.remoteAddress || 'local'));
    let inbuf = Buffer.alloc(0);
    const awaitingFrame = new Set();
    const sendJson = (o) => sock.write((() => { const b = Buffer.from(JSON.stringify(o)); const m = Buffer.alloc(5 + b.length); m.writeUInt32LE(b.length + 1, 0); m[4] = JSON_T; b.copy(m, 5); return m; })());
    sock.on('data', (d) => {
        inbuf = inbuf.length ? Buffer.concat([inbuf, d]) : d;
        while (inbuf.length >= 5) {
            const len = inbuf.readUInt32LE(0);
            if (len < 1 || len > 64 * 1024 * 1024 || inbuf.length < 4 + len) break;
            const type = inbuf[4], body = inbuf.slice(5, 4 + len);
            inbuf = inbuf.slice(4 + len);
            if (type === JSON_T) {
                let ev = null;
                try { ev = JSON.parse(body.toString('utf8')); } catch (e) { continue; }
                if (ev.op === 'hello') {
                    replay.delete(conn);                               // this conn's replay restarts
                    sendJson({ ev: 'hello', backend: 'pc-preview', targets: 'panel hud' });
                } else if (ev.op === 'status') sendJson({ ev: 'status', text: 'target panel: slot 0x203 scene 0x10004f8 1920x720\ntarget hud: slot 0x204 scene 0x10004f9 1920x720' });
                else if (ev.op === 'layer' && ev.kind === 'effect') sendJson({ ev: 'layer', ref: ev.ref, state: 'shown' });
                else if (ev.op === 'layer' && ev.kind === 'image') awaitingFrame.add(ev.ref);
                else if (ev.op === 'drop') awaitingFrame.delete(ev.ref);
                broadcast({ t: 'op', conn, op: ev }, false, conn);
            } else if (type === FRAME_T) {
                if (body.length >= 4) {
                    const ref = body.readUInt32LE(0);
                    if (awaitingFrame.delete(ref)) sendJson({ ev: 'layer', ref, state: 'shown' });
                }
                const head = Buffer.alloc(4);
                head.writeUInt32LE(conn, 0);
                broadcast(Buffer.concat([head, body]), true, conn);
            }
        }
    });
    sock.on('close', () => {
        replay.delete(conn);
        broadcast({ t: 'op', conn, op: { op: 'bye' } }, false);
    });
    sock.on('error', () => {});
});
pipe.on('error', (e) => { console.error('pipe:', e.message); process.exit(1); });
pipe.listen(PIPE, () => console.log('fake cluster-render on ' + PIPE));

/* ---------- http + ws ---------- */
const REF_IMG = (() => {                       // the design reference for overlay/split compare
    try {
        const dir = path.join(ROOT, 'apps', APP, 'Designs');
        const f = fs.readdirSync(dir).find((n) => /\.(jpe?g|png|webp)$/i.test(n));
        return f ? fs.readFileSync(path.join(dir, f)) : null;
    } catch (e) { return null; }
})();
const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url.startsWith('/shot')) {  // the page posts a rolling canvas snapshot for headless debugging
        const ok = req.url.includes('hud=1');                    // only the ?shot headless page may write shot.png; stale open tabs are ignored
        let b = '';
        req.on('data', (c) => { if (ok) b += c; });
        req.on('end', () => {
            const m = /^data:image\/png;base64,(.+)$/.exec(b || '');
            if (m) try { fs.writeFileSync(path.join(ROOT, 'preview', 'cluster_preview', APP, 'shot.png'), Buffer.from(m[1], 'base64')); } catch (e) {}
            res.writeHead(204); res.end();
        });
        return;
    }
    if (req.method === 'POST' && req.url.startsWith('/ctl/')) {
        const op = decodeURIComponent(req.url.slice(5));
        if (op.startsWith('mode/')) {
            const mode = op.slice(5);
            if (Object.prototype.hasOwnProperty.call(SETUP_BY_DRIVE, mode)) curDrive = mode;
            if (!driving) sendSig({ t: 'sig', mode: 'manual', v: parked() });   // parked: one frame carries the new mode to FES
        } else if (op === 'state') {
            res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
            res.end(JSON.stringify({ mode: curDrive, live: manual && driving, gearbox: manualGearbox,
                power: SIM.power, torque: SIM.torque, speed: SIM.speed,
                gear: !manual || SIM.parked ? 'P' : (manualGearbox ? 'M' : 'D') + SIM.gear }));
            return;
        } else if (op === 'bc-preview') {
            res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
            res.end(JSON.stringify({ rightSide: previewRightSide, sample: previewSample, sequence: previewSequence }));
            return;
        } else if (op.startsWith('peak/')) {
            const [, kind, value] = op.split('/');
            const n = Number(value);
            if (kind === 'power' && POWER_PEAKS.includes(n)) SIM.power = n;
            if (kind === 'torque' && TORQUE_PEAKS.includes(n)) SIM.torque = n;
        } else if (op === 'gearbox/toggle') {
            if (!manual || !driving) startLiveDrive();
            manualGearbox = !manualGearbox;
        } else if (op === 'gear/up' || op === 'gear/down') {
            if (manual && manualGearbox) shiftGear(op === 'gear/up' ? 1 : -1);
        } else if (op === 'ensure-running') {
            if (!child && !building) rebuild();
        } else if (op.startsWith('rpm/')) {
            const setting = op.slice(4);
            if (setting === 'auto') rpmOverride = null;
            else if (/^[0-9]+$/.test(setting) && Number(setting) <= 8000) rpmOverride = Number(setting);
            if (!driving) sendSig({ t: 'sig', mode: 'manual', v: parked() });
        } else if (op === 'demo/on') { rpmOverride = null; driving = true; manual = false; animT0 = Date.now(); }
        else if (op === 'demo/off') { rpmOverride = null; driving = false; manual = false; simReset(); sendSig({ t: 'sig', mode: 'manual', v: parked() }); }
        else if (op === 'manual/on') { if (!manual || !driving) startLiveDrive(); }
        else if (op === 'manual/off') { rpmOverride = null; manual = false; driving = false; simReset(); sendSig({ t: 'sig', mode: 'manual', v: parked() }); }
        else if (op.startsWith('left/')) { const v = op.slice(5); if (child && child.connected) try { child.send({ t: 'set', k: 'leftSide', v }); } catch (e) { /* ipc gone */ } }
        else if (op === 'bc') { if (child && child.connected) try { child.send({ t: 'bc' }); } catch (e) { /* ipc gone */ } }
        else if (op.startsWith('right/')) { const v = op.slice(6); if (child && child.connected) try { child.send({ t: 'set', k: 'rightSide', v }); } catch (e) { /* ipc gone */ } }
        else if (op.startsWith('set/')) {   // the MGU emulator mirrors its page's settings here (its --cluster embed)
            const s = op.slice(4).split('/'), k = decodeURIComponent(s[0]);
            let v; try { v = JSON.parse(decodeURIComponent(s.slice(1).join('/'))); } catch (e) { v = s.slice(1).join('/'); }
            if (child && child.connected) try { child.send({ t: 'set', k, v }); } catch (e) { /* ipc gone */ }
        }
        else if (/^pedals\/(0|100)\/(0|100)$/.test(op)) {
            const [, gas, brake] = op.split('/');
            if ((gas === '100' || brake === '100') && (!manual || !driving)) startLiveDrive();
            SIM.pedal = Number(gas) / 100;
            SIM.brake = Number(brake) / 100;
            if (SIM.pedal || SIM.brake) rpmOverride = null;
        }
        else if (op.startsWith('gas/') || op.startsWith('brake/')) {
            const [pedal, value] = op.split('/');
            const percent = Number(value);
            if (Number.isFinite(percent)) {
                if (percent > 0 && (!manual || !driving)) startLiveDrive();
                if (percent > 0) rpmOverride = null;
                SIM[pedal === 'gas' ? 'pedal' : 'brake'] = Math.min(1, Math.max(0, percent / 100));
            }
        }
        else if (op.startsWith('tyre/')) {
            const c = op.slice(5).split('/');
            if (c.length === 2 && /^(FL|FR|RL|RR)$/.test(c[0])) {
                if (c[1] === 'auto') delete tyreOver[c[0]]; else tyreOver[c[0]] = Number(c[1]);
                sendSig({ t: 'sig', mode: 'manual', v: driving ? driveFrame((Date.now() - animT0) / 1000) : parked() });
            }
        }
        res.writeHead(204); res.end(); return;
    }
    if (req.url === '/ref.jpg') {
        if (!REF_IMG) { res.writeHead(404); res.end('no Designs/ image'); return; }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' });
        res.end(REF_IMG);
        return;
    }
    // CORP cross-origin: the MGU emulator's page (COEP require-corp) embeds this one as the cluster view
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'cross-origin' });
    res.end(PAGE);
});
server.on('upgrade', (req, sock) => {
    if (!req.url.startsWith('/ws')) { sock.destroy(); return; }
    const key = (req.headers['sec-websocket-key'] || '').trim();
    if (!key) { sock.destroy(); return; }
    wsAccept(sock, key);
    clients.add(sock);
    for (const R of replay.values()) {
        for (const s of R.ops) wsSend(sock, s, false);
        for (const s of R.uniforms.values()) wsSend(sock, s, false);
        for (const s of R.anims.values()) wsSend(sock, s, false);
        for (const F of R.frames.values()) {
            if (F.full) wsSend(sock, F.full, true);
            for (const b of F.tail) wsSend(sock, b, true);
        }
    }
    sock.on('close', () => clients.delete(sock));
    sock.on('error', () => clients.delete(sock));
});
server.listen(PORT, '127.0.0.1', () => console.log('cluster preview: http://localhost:' + PORT));

/* ---------- the app: build + hu-stub child ---------- */
let child = null, building = false, wantRestart = false;
let previewRightSide, previewSample, previewSequence = 0;
function build() {
    const r = spawnSync(process.platform === 'win32' ? 'python' : 'python3',
        [path.join(ROOT, 'kit', 'tools', 'build.py'), APP, '--preview-only', '--preview-port', String(PORT)], { cwd: ROOT });
    if (r.status !== 0) { console.error(String(r.stdout) + String(r.stderr)); return false; }
    console.log('[build] ok');
    return true;
}
function startApp() {
    const stage = path.join(STAGING, APP);
    const data = path.join(ROOT, 'preview', 'cluster_preview', APP);
    fs.mkdirSync(data, { recursive: true });
    const env = Object.assign({}, process.env, {
        HUD_CLUSTER_SOCKET: PIPE,
        MGU_RENDERD_FILE: path.join(data, 'gpu.bin'),
    });
    const app = child = fork(path.join(__dirname, 'hu-stub.js'), [stage, data], { cwd: data, env: { ...env, CLUSTER_PREVIEW_DIRECT_SIGNALS: '1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    child.stdout.on('data', (d) => process.stdout.write('[app] ' + d));
    child.stderr.on('data', (d) => process.stdout.write('[app!] ' + d));
    child.on('message', (m) => { if (m && m.t === 'log') console.log('[app:' + m.l + '] ' + m.s); });
    child.on('message', (m) => {
        if (m && (m.t === 'spec' || m.t === 'settings')) previewRightSide = m.values.rightSide;
        if (m && m.t === 'loaded' && !driving) sendSig({ t: 'sig', mode: 'manual', v: parked() });
    });
    app.on('exit', (code, sig) => {
        console.log('[app] exited code=' + code + ' sig=' + sig);
        if (child === app) child = null;
    });
}
function rebuild() {
    if (building) { wantRestart = true; return; }
    building = true;
    if (child) { try { child.kill(); } catch (e) { /* already gone */ } child = null; }
    setTimeout(() => {                    // let the child let the files go (Windows locks dist/ under it)
        if (build()) startApp();
        building = false;
        if (wantRestart) { wantRestart = false; rebuild(); }
    }, 500);
}

rebuild();
let deb = null;
fs.watch(path.join(ROOT, 'apps', APP), { recursive: true }, () => {
    clearTimeout(deb);
    deb = setTimeout(rebuild, 400);
});
console.log('editing apps/' + APP + ' rebuilds live');

/* ---------- a canned drive per drive mode (hu.feed, 20 Hz): idle, pulls through the gears, lift, back
 *  to P. SPORT_PLUS ramps hardest and rev-matches the downshifts; COMFORT/ECO shift early and stay calm.
 *  The cluster reads rpm / speed / gear / temps / torque / fuel from these. ---------- */
const DRIVES = {
    COMFORT: [
        { t: 0,    rpm: 900,  speed: 0,   gear: 'P'  },
        { t: 2.0,  rpm: 950,  speed: 0,   gear: 'P'  },
        { t: 2.6,  rpm: 1100, speed: 0,   gear: 'D1' },
        { t: 6.0,  rpm: 4200, speed: 55,  gear: 'D1' },
        { t: 6.8,  rpm: 2800, speed: 56,  gear: 'D2' },
        { t: 10.5, rpm: 4600, speed: 95,  gear: 'D2' },
        { t: 11.3, rpm: 3000, speed: 96,  gear: 'D3' },
        { t: 15.0, rpm: 3800, speed: 128, gear: 'D3' },
        { t: 15.8, rpm: 3200, speed: 130, gear: 'D4' },
        { t: 19.0, rpm: 2900, speed: 135, gear: 'D4' },
        { t: 22.0, rpm: 2300, speed: 110, gear: 'D4' },
        { t: 24.5, rpm: 1500, speed: 60,  gear: 'D3' },
        { t: 26.0, rpm: 1000, speed: 20,  gear: 'D2' },
        { t: 27.0, rpm: 850,  speed: 0,   gear: 'P'  },
        { t: 29.0, rpm: 850,  speed: 0,   gear: 'P'  },
    ],
    SPORT: [
        { t: 0,    rpm: 900,  speed: 0,   gear: 'P'  },
        { t: 2.0,  rpm: 950,  speed: 0,   gear: 'P'  },
        { t: 2.4,  rpm: 1100, speed: 0,   gear: 'D1' },
        { t: 4.5,  rpm: 6800, speed: 68,  gear: 'D1' },
        { t: 4.9,  rpm: 3700, speed: 66,  gear: 'D2' },
        { t: 7.0,  rpm: 6900, speed: 112, gear: 'D2' },
        { t: 7.4,  rpm: 4100, speed: 110, gear: 'D3' },
        { t: 10.0, rpm: 7000, speed: 160, gear: 'D3' },
        { t: 10.5, rpm: 4400, speed: 158, gear: 'D4' },
        { t: 13.0, rpm: 5700, speed: 195, gear: 'D4' },
        { t: 15.5, rpm: 2400, speed: 150, gear: 'D4' },
        { t: 17.5, rpm: 1500, speed: 85,  gear: 'D3' },
        { t: 19.0, rpm: 900,  speed: 25,  gear: 'D2' },
        { t: 20.0, rpm: 850,  speed: 0,   gear: 'P'  },
        { t: 22.0, rpm: 850,  speed: 0,   gear: 'P'  },
    ],
    SPORT_PLUS: [
        { t: 0,    rpm: 900,  speed: 0,   gear: 'P'  },
        { t: 1.6,  rpm: 1000, speed: 0,   gear: 'P'  },
        { t: 1.9,  rpm: 1200, speed: 0,   gear: 'D1' },
        { t: 3.9,  rpm: 6900, speed: 72,  gear: 'D1' },
        { t: 4.25, rpm: 3900, speed: 70,  gear: 'D2' },
        { t: 6.3,  rpm: 7000, speed: 118, gear: 'D2' },
        { t: 6.65, rpm: 4300, speed: 116, gear: 'D3' },
        { t: 9.0,  rpm: 7100, speed: 168, gear: 'D3' },
        { t: 9.45, rpm: 4600, speed: 166, gear: 'D4' },
        { t: 11.8, rpm: 6300, speed: 198, gear: 'D4' },
        { t: 13.2, rpm: 3500, speed: 165, gear: 'D4' },
        { t: 13.7, rpm: 4200, speed: 160, gear: 'D3' },   // rev-matched downshift
        { t: 15.0, rpm: 3300, speed: 140, gear: 'D3' },
        { t: 15.4, rpm: 3900, speed: 132, gear: 'D2' },   // rev-matched downshift
        { t: 16.5, rpm: 2200, speed: 80,  gear: 'D2' },
        { t: 17.5, rpm: 1100, speed: 25,  gear: 'D1' },
        { t: 18.2, rpm: 850,  speed: 0,   gear: 'P'  },
        { t: 20.0, rpm: 850,  speed: 0,   gear: 'P'  },
    ],
};
DRIVES.ECO = DRIVES.COMFORT;
// each drive mode's M Setup rows (engine / chassis / steering / brake, gearbox drivelogic), as an M car's
// M Systems / M Configuration wraps report them; INDIVIDUAL is a mix on purpose, like a saved setup
const SETUP_BY_DRIVE = {
    COMFORT:          { engine: 1, chassis: 1, steering: 1, brake: 1, gearbox: 'D1' },
    ECO:              { engine: 1, chassis: 1, steering: 1, brake: 1, gearbox: 'D1' },
    SPORT:            { engine: 2, chassis: 2, steering: 2, brake: 2, gearbox: 'S2' },
    SPORT_PLUS:       { engine: 3, chassis: 3, steering: 2, brake: 2, gearbox: 'S3' },
    SPORT_INDIVIDUAL: { engine: 3, chassis: 1, steering: 2, brake: 1, gearbox: 'S2' },
};
let curDrive = 'SPORT';        // the mode buttons change this; every frame carries it so FES is (re)sent
let driving = true;            // the canned drive runs until STOP parks it
let animT0 = Date.now();
const tyreOver = {};           // /ctl/tyre/<corner>/<psi> overrides a corner's feed for testing TPMS colours
function driveFrame(now) {
    const K = DRIVES[curDrive] || DRIVES.SPORT;
    const t = now % K[K.length - 1].t;
    let i = K.length - 2;
    while (i > 0 && K[i].t > t) i--;
    const a = K[i], b = K[i + 1];
    const f = Math.min(1, Math.max(0, (t - a.t) / Math.max(0.01, b.t - a.t)));
    const rpm = a.rpm + (b.rpm - a.rpm) * f;
    const speed = a.speed + (b.speed - a.speed) * f;
    const fuelL = Math.max(8, 52 - now * 0.015);  // a slow, gradual drain (~0.9 L/min) so the needle visibly sinks
    // oil warms up like a real engine: cold start ~48 C, asymptoting to ~112 over a few minutes, ±1.5 ripple;
    // coolant follows quicker to ~92
    const oil = 48 + 64 * (1 - Math.exp(-now / 110)) + Math.sin(now * 0.23) * 1.5;
    const coolant = 55 + 37 * (1 - Math.exp(-now / 55)) + Math.sin(now * 0.31) * 0.8;
    return {
        rpm, speed, gear: a.gear,
        gLong: Math.max(-1.2, Math.min(1.2, (b.rpm - a.rpm) / 3000)),
        gLat: Math.sin(now * 0.4) * 0.15,
        coolant, oil, torque: Math.min(680, rpm * 0.09),
        boost: Math.max(0, Math.min(1.6, (rpm - 850) / 5500 * 1.15)),
        fuelL, rangeKm: Math.round(fuelL * 11.5), ambient: 21.5,
        tyreP: Object.assign({ FL: 29, FR: 29, RL: 35, RR: 33 }, tyreOver), tyreT: { FL: 7, FR: 7, RL: 6, RR: 6 },
        drive: curDrive,
        setup: SETUP_BY_DRIVE[curDrive],
        // TRIP DATA: the odometer creeps up ~1 km/min, the INDIVIDUAL trip and its average sit plausible
        odo: 12483 + Math.floor(now / 60), tripDist: 182.6 + now * speed / 3600, tripAvg: 54.8,
    };
}
const parked = () => Object.assign(driveFrame(0), { rpm: 850, speed: 0, torque: 55, gLong: 0, gLat: 0, oil: 104, coolant: 92, fuelL: 50 });

/* ---------- local live-drive model ---------- */
const RPK = [0, 115, 77, 51, 41, 31, 24, 20, 16]; // crank rpm per km/h
const MASS_KG = 1750;
const LIMIT_RPM = 7800;
const PEDAL_PROFILES = {
    ECO:              { curve: 1.65, launch: 1500, shift: 5200, response: 6 },
    COMFORT:          { curve: 1.20, launch: 2200, shift: 6200, response: 8 },
    SPORT:            { curve: 0.86, launch: 3200, shift: 7000, response: 13 },
    SPORT_PLUS:       { curve: 0.62, launch: 3900, shift: 7500, response: 20 },
    SPORT_INDIVIDUAL: { curve: 0.78, launch: 3400, shift: 7200, response: 16 },
};
let manual = false, manualGearbox = false;
const SIM = { power: 382, torque: 500, pedal: 0, brake: 0, rpm: 850, speed: 0, gear: 1, parked: true, shiftCut: 0 };
function simReset() { Object.assign(SIM, { pedal: 0, brake: 0, rpm: 850, speed: 0, gear: 1, parked: true, shiftCut: 0 }); }
function startLiveDrive() {
    simReset();
    rpmOverride = null;
    manual = driving = true;
    animT0 = Date.now();
}
function shiftGear(direction) {
    const next = SIM.gear + direction;
    if (next < 1 || next >= RPK.length || SIM.speed * RPK[next] >= LIMIT_RPM) return false;
    SIM.gear = next;
    SIM.parked = false;
    SIM.shiftCut = SIM.power >= 700 ? 0.065 : 0.12;
    SIM.rpm = Math.max(850, SIM.speed * RPK[next]);
    return true;
}
function simFrame(dt, now) {
    const S = SIM, profile = PEDAL_PROFILES[curDrive];
    const demand = Math.pow(S.pedal, profile.curve);
    if (demand > 0) S.parked = false;
    const shiftRpm = 2400 + (profile.shift - 2400) * demand;
    let wheelRpm = S.speed * RPK[S.gear];
    if (!manualGearbox && !S.parked && S.shiftCut <= 0) {
        if (wheelRpm >= shiftRpm) shiftGear(1);
        else if (S.gear > 1 && wheelRpm < 1100 + demand * 1800 &&
            S.speed * RPK[S.gear - 1] < shiftRpm - 500) shiftGear(-1);
        wheelRpm = S.speed * RPK[S.gear];
    }
    const slip = Math.max(0, 1 - S.speed / 30);
    const target = Math.min(LIMIT_RPM, Math.max(850, wheelRpm) + demand * profile.launch * slip);
    S.rpm += (target - S.rpm) * (1 - Math.exp(-dt * profile.response));
    S.shiftCut = Math.max(0, S.shiftCut - dt);

    // Torque climbs into the midrange. The selected horsepower caps T × angular speed.
    const omega = S.rpm * Math.PI / 30;
    const lowRev = Math.min(1, 0.45 + Math.max(0, S.rpm - 850) / 2700);
    const peakWatts = S.power * 745.699872;
    const availableTorque = Math.min(S.torque * lowRev, peakWatts / omega);
    const torque = S.shiftCut > 0 || wheelRpm >= LIMIT_RPM || S.parked ? 0 : demand * availableTorque;
    const ratio = RPK[S.gear] * Math.PI * 3.6 / 30; // wheel force per Nm before losses
    // Strong builds model a performance tyre and drivetrain setup, not stock grip.
    const tune = Math.max(0, Math.min(1, (S.power - 382) / (1200 - 382)));
    const traction = 0.86 + 0.45 * tune;
    const efficiency = 0.87 + 0.04 * tune;
    const force = Math.min(MASS_KG * 9.80665 * traction, torque * ratio * efficiency);
    const velocity = S.speed / 3.6;
    const drag = S.speed > 0 ? 175 + 0.43 * velocity * velocity : 0;
    const acc = (force - drag) / MASS_KG - S.brake * 8.5;
    S.speed = Math.max(0, S.speed + acc * dt * 3.6);
    if (S.speed < 0.1 && demand === 0) S.speed = 0;
    return Object.assign(driveFrame(now), {
        rpm: S.parked ? 850 : S.rpm, speed: S.speed, gear: S.parked ? 'P' : (manualGearbox ? 'M' : 'D') + S.gear,
        gLong: S.speed > 0 ? Math.max(-1.2, Math.min(1.2, acc / 9.80665)) : 0, gLat: 0, torque,
        boost: Math.min(1.6, demand * 1.45),
    });
}
let rpmOverride = null, soundAt = -Infinity;
function sendSig(v) {
    if (rpmOverride !== null) v.v.rpm = rpmOverride;
    previewSample = v.v;
    previewSequence++;
    const now = performance.now();
    if (clients.size && (now - soundAt >= 30 || (!driving && rpmOverride === null))) {
        soundAt = now;
        const load = rpmOverride !== null ? Math.max(0, (v.v.rpm - 850) / 7200)
            : !driving ? 0 : manual ? SIM.shiftCut > 0 ? SIM.pedal * 0.12 : SIM.pedal : (v.v.boost || 0) / 1.2;
        broadcast({ t: 'drive', rpm: v.v.rpm, load }, false);
    }
    if (child && child.connected) {
        try { child.send(v); } catch (e) { /* ipc gone */ }
    }
}
const FRAME_MS = 1000 / 60;
let lastSignalAt = performance.now(), nextSignalAt = lastSignalAt + FRAME_MS;
function signalTick() {
    const at = performance.now();
    const dt = Math.min(0.125, (at - lastSignalAt) / 1000);
    lastSignalAt = at;
    if (driving) {
        const now = (Date.now() - animT0) / 1000;
        let frame;
        if (manual) {
            const steps = Math.max(1, Math.ceil(dt * 60));
            for (let i = 0; i < steps; i++) frame = simFrame(dt / steps, now);
        } else frame = driveFrame(now);
        sendSig({ t: 'sig', mode: 'manual', v: frame });
    } else if (rpmOverride !== null) {
        sendSig({ t: 'sig', mode: 'manual', v: parked() });
    }
    nextSignalAt += FRAME_MS * Math.max(1, Math.floor((at - nextSignalAt) / FRAME_MS) + 1);
    setTimeout(signalTick, Math.max(1, Math.ceil(nextSignalAt - performance.now())));
}
setTimeout(signalTick, Math.ceil(FRAME_MS));
