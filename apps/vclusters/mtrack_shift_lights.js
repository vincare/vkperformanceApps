'use strict';

// Independent display thresholds. The engine and gearbox settings are read-only here.
const M_TRACK_SHIFT_LIGHTS = {
    yellowStart: 5500,
    yellowFull: 6900,
    redStart: 7000,
    redFull: 7500,
    flashHalfPeriodMs: 250,
    segmentsPerSide: 12,
    sampleTimeoutMs: 500,
    riseTimeMs: 27,
    downshiftSnapRpm: 280,
};
const MIN_BAND_RPM = 750;
const START_MIN_RPM = 2500, FLASH_MIN_RPM = 3500, FLASH_MAX_RPM = 8000;
const START_MAX_RPM = FLASH_MAX_RPM - MIN_BAND_RPM;

function configuration(get) {
    const defaults = M_TRACK_SHIFT_LIGHTS;
    let start = get('mTrackShiftStart'), end = get('mTrackShiftEnd');
    if (!Number.isInteger(start) || start < START_MIN_RPM || start > START_MAX_RPM) start = defaults.yellowStart;
    if (!Number.isInteger(end) || end < FLASH_MIN_RPM || end > FLASH_MAX_RPM) end = defaults.redFull;
    start = Math.min(start, end - MIN_BAND_RPM);
    const band = end - start;
    return Object.assign({}, defaults, {
        enabled: get('mTrackShiftEnabled') !== false,
        yellowStart: start,
        yellowFull: start + Math.round(band * 0.70),
        redStart: start + Math.round(band * 0.75),
        redFull: end,
    });
}

function thresholdChanges(cfg, key, rpm) {
    const changes = [];
    if (key === 'mTrackShiftStart' && rpm > cfg.redFull - MIN_BAND_RPM) {
        changes.push(['mTrackShiftEnd', rpm + MIN_BAND_RPM]);
    } else if (key === 'mTrackShiftEnd' && rpm < cfg.yellowStart + MIN_BAND_RPM) {
        changes.push(['mTrackShiftStart', rpm - MIN_BAND_RPM]);
    }
    changes.push([key, rpm]);
    return changes;
}

function levels(rpm, sampledAt, now, cfg = M_TRACK_SHIFT_LIGHTS) {
    if (!Number.isFinite(rpm) || !Number.isFinite(sampledAt) ||
        now < sampledAt || now - sampledAt > cfg.sampleTimeoutMs || rpm < cfg.yellowStart) return [0, 0];

    const yellow = 1 + (cfg.segmentsPerSide - 1) * Math.min(1, (rpm - cfg.yellowStart) / (cfg.yellowFull - cfg.yellowStart));
    const red = rpm < cfg.redStart ? 0 : 0.30 + 0.70 * Math.min(1, (rpm - cfg.redStart) / (cfg.redFull - cfg.redStart));
    return [Math.round(yellow * 256) / 256, Math.round(red * 256) / 256];
}

module.exports = { M_TRACK_SHIFT_LIGHTS, configuration, thresholdChanges, levels };
