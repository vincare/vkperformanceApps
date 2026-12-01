'use strict';

const FRONT_CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const BEFORE_HIDE_MS = 2000;
const AFTER_HIDE_MS = 1000;
const SETUP_TIMEOUT_MS = 12000;

function pressed(value) {
    if (value && typeof value === 'object') value = value.name || value.value;
    return /^(?:[12]|(?:TASTE_)?(?:KURZ|LANG)_GEDRUECKT|(?:SHORT|LONG)_PRESS(?:ED)?)$/i.test(String(value));
}

class HardwareBack {
    constructor(ctx, back, onExit, refresh) {
        this.ctx = ctx;
        this.back = back;
        this.onExit = onExit;
        this.refresh = refresh;
        this.down = new Set();
    }

    start() {
        const { ui, signals, log } = this.ctx;
        ui.onVisible((name, visible) => {
            if (name !== 'MAIN') return;
            if (visible) {
                if (this.hideAt) this.finishExit();
                this.press = null;
                clearTimeout(this.reopenTimer);
                return;
            }
            if (!this.setupTimer && !this.ctx.settings.get('hardwareBackButton')) {
                this.onExit();
                return;
            }
            this.hideAt = Date.now();
            if (this.match()) return;
            this.exitTimer = setTimeout(() => this.finishExit(), AFTER_HIDE_MS);
        });
        signals.watch(FRONT_CCU, '1', { statusPushButtonsState: value => this.receive(value) }, log)
            .then(sub => { if (sub && sub.error) log.warn('Physical BACK input unavailable: ' + sub.error); })
            .catch(error => log.warn('Physical BACK signal: ' + error));
    }

    configure() {
        this.disarm();
        this.press = null;
        this.hint = 'Press the physical BACK button beside the iDrive controller.';
        this.setupTimer = setTimeout(() => {
            this.disarm();
            this.hint = 'No BACK signal received. Select this row to try again.';
            this.ctx.log.warn('Physical BACK setup: no controller press received');
            this.refresh();
        }, SETUP_TIMEOUT_MS);
    }

    disarm() {
        clearTimeout(this.setupTimer);
        this.setupTimer = null;
    }

    receive(payload) {
        if (!payload || typeof payload !== 'object') return;
        const edges = [];
        for (let id = 1; id <= 8; id++) {
            const key = 'frontOperationButton' + id;
            if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
            if (pressed(payload[key])) {
                if (!this.down.has(id)) edges.push(id);
                this.down.add(id);
            } else this.down.delete(id);
        }
        if (!edges.length) return;
        clearTimeout(this.reopenTimer);
        this.press = null;
        if (edges.length !== 1) return;
        const id = edges[0], at = Date.now();
        const setup = !!this.setupTimer;
        if (!setup && id !== this.ctx.settings.get('hardwareBackButton')) return;
        if (!this.ctx.ui.isVisible('MAIN') && (!this.hideAt || at - this.hideAt >= AFTER_HIDE_MS)) return;
        this.press = { at, setup };
        if (setup) {
            this.disarm();
            this.hint = 'Physical BACK is configured.';
            this.ctx.settings.set('hardwareBackButton', id);
            this.ctx.log.info('Physical BACK configured on FrontCCU button ' + id);
            this.refresh();
        }
        this.match();
    }

    match() {
        if (!this.hideAt || !this.press || this.hideAt - this.press.at >= BEFORE_HIDE_MS ||
            this.press.at - this.hideAt >= AFTER_HIDE_MS) return false;
        const { setup } = this.press;
        this.press = null;
        this.hideAt = 0;
        clearTimeout(this.exitTimer);
        if (!setup && !this.back()) {
            this.onExit();
            return true;
        }
        // The OEM transition owns MAIN first. Reopen it only for the matched BACK event.
        this.reopenTimer = setTimeout(() => {
            if (!this.ctx.ui.isVisible('MAIN')) {
                this.ctx.log.info('Physical BACK: reopening MViews' + (setup ? ' after setup' : ' one page back'));
                const reopen = this.ctx.reopenMain || (() => this.ctx.ui.open('MAIN'));
                Promise.resolve().then(reopen).catch(error => this.ctx.log.warn('Physical BACK: ' + error));
            }
        }, 200);
        return true;
    }

    finishExit() {
        clearTimeout(this.exitTimer);
        this.hideAt = 0;
        this.press = null;
        if (this.setupTimer) this.hint = 'BACK setup cancelled. Select this row to try again.';
        this.disarm();
        this.onExit();
    }
}

module.exports = HardwareBack;
