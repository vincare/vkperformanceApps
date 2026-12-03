'use strict';
/**
 * VClusters: redraws the iDrive 7 instrument cluster (the 1920x720 "panel" target) through cluster-render,
 * in the M8-style M theme.
 *
 * The center screen is the app's own page (page.js, a canvas screen): the theme with its picture, which
 * drive mode shows it, and the settings. Each choice is saved in the app's data/settings.json by the kit;
 * the engine (hud.js) listens and redraws at once. It keeps running after the page is closed (OAP apps stay
 * up in the background), so the page is only needed for changes. The kit's own settings list stays one tap
 * away (the bar's All settings).
 */
const mgu = require('./kit/mgu');
const HudApp = require('./hud');
const Page = require('./page');
const { DiagnosticsLog } = require('./diagnostics_log');
const { DiagnosticsUpload } = require('./diagnostics_upload');
const oemMapProbe = require('./oem_map_probe');

let diagnosticsUpload;
function getDiagnosticsUpload(ctx) {
    if (!diagnosticsUpload) {
        const log = new DiagnosticsLog(ctx.dataDir, ctx.spec.id);
        diagnosticsUpload = new DiagnosticsUpload(ctx.dataDir, log, ctx.spec.version, undefined, ctx.log);
    }
    return diagnosticsUpload;
}

/** The engine, started once: by background() when the car starts the app (app.json "autostart", issue #16), or by
 * start() when it was opened first. null when it failed (nothing drawn, but the app stays up: an exit here would
 * count as a crash on the car). */
function startHud(ctx) {
    try {
        const settings = ctx.settings;
        // A saved choice from an earlier version must not reopen an empty OEM map window.
        for (const key of ['leftSide', 'viewLeftsport']) {
            if (settings.get(key) === 'oemNavi') settings.set(key, 'none');
        }
        if (['map', 'oemNavi'].includes(settings.get('viewCentersport'))) settings.set('viewCentersport', 'off');
        const legacyLeft = settings.get('leftSide');
        const defaultLeft = settings.item('leftSide').options.some(([id]) => id === legacyLeft) ? legacyLeft : 'none';
        // Preserve the previous shared selection on first use of each independent profile.
        if (settings.get('viewLeftsport') == null) settings.set('viewLeftsport', defaultLeft);
        if (settings.get('viewLeftsport') === 'waze' && settings.get('viewCentersport') === 'waze') settings.set('viewCentersport', 'off');
        if (settings.get('viewProfile') === 'track') settings.set('viewProfile', 'road');
        const hud = new HudApp(ctx);
        hud.start();
        process.on('exit', () => { try { hud.stop(); } catch (e) { /* exiting anyway */ } });
        return hud;
    } catch (e) {
        ctx.log.error('Cluster failed to start: ' + (e && e.stack || e));
        return null;
    }
}

mgu.run({
    background(bg) {
        oemMapProbe.logSnapshot(bg.log, 'background startup', null);
        // "Start with the car" off: nothing drawn until the app is opened (start() then starts the engine)
        if (bg.settings.get('autoStart') === false) { bg.log.info('Start with the car is off: waiting to be opened'); return null; }
        return startHud(bg);
    },
    start(ctx) {
        const hud = ctx.background || startHud(ctx);
        if (hud) {
            ctx.ui.onVisible((name, visible) => {
                if (name === 'MAIN' && visible) hud.resumeOnOpen();
            });
            if (ctx.ui.isVisible('MAIN')) hud.resumeOnOpen();
        }
        oemMapProbe.logSnapshot(ctx.log, 'app opened', hud);
        const probeTimer = setTimeout(() => oemMapProbe.logSnapshot(ctx.log, 'renderer ready check', hud), 2000);
        if (probeTimer.unref) probeTimer.unref();
        new Page(ctx, hud, {
            title: ctx.spec.title, what: 'cluster',
            instrumentMenu: true,
            diagnosticsUpload: getDiagnosticsUpload(ctx),
            look: { name: 'Theme', style: 'hero', tags: { m: 'M3 / M4 G80 / G82' } },
            tabs: ['look', 'left', 'readouts', 'badge', 'map', 'alerts', 'gmeter', 'settings'],
            settings: ['units', 'tempUnits', 'pressureUnits', 'timeZone', 'tankLitres', 'redline', 'shiftBefore', 'coldGuard', 'showBoost', 'nightDim', 'cameraNotch', 'keepStrip', 'autoStart', 'holiday', 'demo'],
            // the drive mode check's candidates this app's app.json listens to (issue #8; shared/hud.js modeDiagLines)
            modeCheck: ['HMI', 'MDrive', 'Engine', 'Sport2'],
        }).start();
    },
});
