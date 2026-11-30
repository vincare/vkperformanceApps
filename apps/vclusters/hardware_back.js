'use strict';

const FRONT_CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const PRESS_WINDOW_MS = 450;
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
            this.exitTimer = setTimeout(() => this.finishExit(), PRESS_WINDOW_MS);
        });
        signals.watch(FRONT_CCU, '1', { statusPushButtonsState: value => this.receive(value) }, log)
            .catch(error => log.warn('Physical BACK signal: ' + error));
    }

    configure() {
        this.disarm();
        this.press = null;
        this.setupTimer = setTimeout(() => { this.disarm(); this.refresh(); }, SETUP_TIMEOUT_MS);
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
        this.press = null;
        if (edges.length !== 1) return;
        const id = edges[0], at = Date.now();
        if (!this.setupTimer && id !== this.ctx.settings.get('hardwareBackButton')) return;
        if (!this.ctx.ui.isVisible('MAIN') && (!this.hideAt || at - this.hideAt >= PRESS_WINDOW_MS)) return;
        this.press = { id, at };
        this.match();
    }

    match() {
        if (!this.hideAt || !this.press || Math.abs(this.press.at - this.hideAt) >= PRESS_WINDOW_MS) return false;
        const { id } = this.press;
        this.press = null;
        this.hideAt = 0;
        clearTimeout(this.exitTimer);
        if (this.setupTimer) {
            this.disarm();
            this.ctx.settings.set('hardwareBackButton', id);
            this.ctx.log.info('Physical BACK configured on FrontCCU button ' + id);
        } else if (!this.back()) {
            this.onExit();
            return true;
        }
        // The OEM transition owns MAIN first. Reopen it only for the matched BACK event.
        this.reopenTimer = setTimeout(() => {
            if (!this.ctx.ui.isVisible('MAIN')) {
                Promise.resolve(this.ctx.ui.open('MAIN')).catch(error => this.ctx.log.warn('Physical BACK: ' + error));
            }
        }, 200);
        return true;
    }

    finishExit() {
        clearTimeout(this.exitTimer);
        this.hideAt = 0;
        this.press = null;
        this.disarm();
        this.onExit();
    }
}

module.exports = HardwareBack;
