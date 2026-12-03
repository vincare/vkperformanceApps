'use strict';

const FRONT_CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const BEFORE_HIDE_MS = 400;
const AFTER_HIDE_MS = 400;
const SETUP_TIMEOUT_MS = 12000;
const REOPEN_RETRY_MS = 100;
const REOPEN_CONFIRM_MS = 350;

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
                this.cancelReopen();
                return;
            }
            if (this.reopening) return;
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
        if (this.reopening) {
            const configured = this.ctx.settings.get('hardwareBackButton');
            if (edges.some(id => id !== configured)) this.finishExit();
            return;
        }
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
        const request = this.reopening = {};
        let changed = false;
        if (!setup) {
            try { changed = this.back(); }
            catch (error) { this.ctx.log.warn('Physical BACK: ' + error); }
        }
        this.ctx.log.info('Physical BACK: restore MView ' + (setup ? 'after setup' : changed ? 'one page back' : 'at the main menu'));
        // Let iDrive finish dispatching its visibility event, then ask for the
        // existing screen immediately. Only real HMI visibility ends recovery.
        this.reopenTimer = setTimeout(() => this.reopen(request, false), 0);
        return true;
    }

    reopen(request, retry) {
        if (this.reopening !== request) return;
        if (this.ctx.ui.isVisible('MAIN')) { this.cancelReopen(); return; }
        const open = this.ctx.reopenMain || (() => this.ctx.ui.open('MAIN'));
        const again = (delay) => {
            if (this.reopening !== request) return;
            if (retry) {
                this.reopenTimer = setTimeout(() => {
                    if (this.reopening !== request) return;
                    this.ctx.log.warn('Physical BACK: MView visibility was not confirmed');
                    this.finishExit();
                }, delay);
            } else this.reopenTimer = setTimeout(() => this.reopen(request, true), delay);
        };
        Promise.resolve().then(open).then(() => again(REOPEN_CONFIRM_MS), (error) => {
            this.ctx.log.warn('Physical BACK: reopen rejected: ' + error);
            again(REOPEN_RETRY_MS);
        });
    }

    cancelReopen() {
        clearTimeout(this.reopenTimer);
        this.reopenTimer = null;
        this.reopening = null;
    }

    finishExit() {
        clearTimeout(this.exitTimer);
        this.cancelReopen();
        this.hideAt = 0;
        this.press = null;
        if (this.setupTimer) this.hint = 'BACK setup cancelled. Select this row to try again.';
        this.disarm();
        this.onExit();
    }
}

module.exports = HardwareBack;
