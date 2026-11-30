'use strict';

const soundButton = document.getElementById('engineSound');
const volume = document.getElementById('engineVolume');
let engineAudio, soundEnabled = true, latestDrive = { rpm: 850, load: 0 };

function buildEngineAudio() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    const ctx = new Audio();
    const master = ctx.createGain(), compressor = ctx.createDynamicsCompressor();
    master.gain.value = 0;
    compressor.threshold.value = -17;
    master.connect(compressor).connect(ctx.destination);

    const exhaust = ctx.createBiquadFilter(), body = ctx.createBiquadFilter();
    exhaust.type = 'lowpass'; exhaust.Q.value = 0.55;
    body.type = 'peaking'; body.frequency.value = 135; body.Q.value = 0.8; body.gain.value = 5;
    exhaust.connect(body).connect(master);

    // Six cylinders fire three times per crank revolution on a four-stroke engine.
    // The second voice gives the exhaust pulse train a quieter, uneven lower texture.
    function voice(harmonics, target) {
        const source = ctx.createOscillator(), gain = ctx.createGain();
        source.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(harmonics.length), Float32Array.from(harmonics)));
        gain.gain.value = 0;
        source.connect(gain).connect(target);
        source.start();
        return { source, gain };
    }
    const firing = voice([0, 0.88, 0.46, 0.31, 0.16, 0.10, 0.07, 0.05, 0.035], exhaust);
    const texture = voice([0, 0.15, 0.24, 0.01, 0.1, 0.01, 0.07], exhaust);

    const noise = ctx.createBufferSource(), intake = ctx.createBiquadFilter(), air = ctx.createGain();
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise.buffer = buffer; noise.loop = true;
    intake.type = 'bandpass'; intake.Q.value = 0.65;
    air.gain.value = 0;
    noise.connect(intake).connect(air).connect(master);
    noise.start();
    return { ctx, master, firing, texture, exhaust, intake, air };
}

function updateEngineSound() {
    if (!engineAudio || !soundEnabled) return;
    const { ctx, firing, texture, exhaust, intake, air } = engineAudio;
    const rpm = Math.max(600, latestDrive.rpm);
    const load = Math.max(0, Math.min(1, latestDrive.load));
    const high = Math.min(1, rpm / 7500);
    const set = (param, value, delay) => param.setTargetAtTime(value, ctx.currentTime, delay);
    set(firing.source.frequency, rpm / 20, 0.026);
    set(texture.source.frequency, rpm / 40, 0.031);
    set(firing.gain.gain, 0.055 + load * (0.17 + 0.45 * high) + 0.13 * high, 0.034);
    set(texture.gain.gain, 0.032 + load * (0.11 + 0.10 * high), 0.043);
    set(exhaust.frequency, 350 + 750 * high + 1550 * load, 0.06);
    set(intake.frequency, 580 + 980 * high + 280 * load, 0.1);
    set(air.gain, 0.07 * load * high, 0.08);
}

function setEngineVolume() {
    if (engineAudio) engineAudio.master.gain.setTargetAtTime(soundEnabled ? Number(volume.value) / 100 : 0,
        engineAudio.ctx.currentTime, 0.025);
}

function paintSoundControl() {
    soundButton.setAttribute('aria-pressed', soundEnabled);
    soundButton.textContent = !soundEnabled ? 'ENGINE SOUND · OFF'
        : engineAudio?.ctx.state === 'running' ? 'ENGINE SOUND · ON' : 'ENGINE SOUND · READY';
}

function unlockEngineSound() {
    if (!soundEnabled) return;
    try {
        if (!engineAudio) engineAudio = buildEngineAudio();
        if (engineAudio.ctx.state !== 'running') {
            engineAudio.ctx.resume().then(paintSoundControl, paintSoundControl);
        }
        setEngineVolume();
        updateEngineSound();
        paintSoundControl();
    } catch (_) {
        soundButton.textContent = 'ENGINE SOUND UNAVAILABLE';
    }
}

soundButton.onclick = () => {
    if (soundEnabled && engineAudio?.ctx.state !== 'running') {
        unlockEngineSound();
        return;
    }
    soundEnabled = !soundEnabled;
    if (soundEnabled) unlockEngineSound();
    else { setEngineVolume(); paintSoundControl(); }
};
volume.oninput = setEngineVolume;
