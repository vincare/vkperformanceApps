'use strict';

const FRONT_CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const BEFORE_HIDE_MS = 400;
const AFTER_HIDE_MS = 400;
const SETUP_TIMEOUT_MS = 12000;
const REOPEN_RETRY_MS = 60;
const REOPEN_CONFIRM_MS = 160;
const REOPEN_DEADLINE_MS = 900;
const ROOT_EXIT_MS = 150;
const MAX_QUEUED_PRESSES = 4;

function pressed(value) {
    if (value && typeof value === 'object') value = value.name || value.value;
    return /^(?:[12]|(?:TASTE_)?(?:KURZ|LANG)_GEDRUECKT|(?:SHORT|LONG)_PRESS(?:ED)?)$/i.test(String(value));
}

class HardwareBack {
    constructor(ctx, back, onExit, refresh, repaint = refresh, canNavigate = () => true) {
        this.ctx = ctx;
        this.back = back;
        this.onExit = onExit;
        this.refresh = refresh;
        this.repaint = repaint;
        this.canNavigate = canNavigate;
        this.down = new Set();
    }

    start() {
        const { ui, signals, log } = this.ctx;
        ui.onVisible((name, visible) => {
            if (name !== 'MAIN') return;
            if (visible) {
                if (this.reopening) { this.completeReopen(); return; }
                if (this.hideAt) this.finishExit();
                clearTimeout(this.rootExitTimer);
                this.press = null;
                this.sheetClosedOnHide = false;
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
        signals.watch(FRONT_CCU, '1', {
            statusPushButtonsState: (value, source) => { if (source === 'event') this.receive(value); },
        }, log, { onAvailability: available => { if (!available) this.down.clear(); } })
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
            else {
                this.reopening.queued = Math.min(MAX_QUEUED_PRESSES, this.reopening.queued + 1);
                this.reopening.lastQueuedAt = Date.now();
            }
            return;
        }
        clearTimeout(this.rootExitTimer);
        this.press = null;
        if (edges.length !== 1) return;
        const id = edges[0], at = Date.now();
        const setup = !!this.setupTimer;
        if (!setup && id !== this.ctx.settings.get('hardwareBackButton')) return;
        const { ui } = this.ctx;
        const visible = ui.isVisible('MAIN');
        if (ui.isVisible('SETTINGS')) return;
        if (!visible && (!this.hideAt || at - this.hideAt >= AFTER_HIDE_MS)) return;
        const press = this.press = { at, setup };
        if (setup) {
            this.disarm();
            this.hint = 'Physical BACK is configured.';
            this.ctx.settings.set('hardwareBackButton', id);
            this.ctx.log.info('Physical BACK configured on FrontCCU button ' + id);
            this.refresh();
        } else if (visible && (!ui.hasFocus || ui.hasFocus('MAIN'))) {
            // Handle the page immediately while it still has focus. A later
            // native hide can reopen it, but must not navigate a second time.
            press.handled = true;
            press.changed = this.navigate();
            if (!press.changed) this.leaveRoot(press);
        }
        this.match();
    }

    match() {
        if (!this.hideAt || !this.press || this.hideAt - this.press.at >= BEFORE_HIDE_MS ||
            this.press.at - this.hideAt >= AFTER_HIDE_MS) return false;
        const { setup, handled, changed } = this.press;
        this.press = null;
        this.hideAt = 0;
        clearTimeout(this.exitTimer);
        const navigated = !setup && (handled ? changed : this.sheetClosedOnHide || this.navigate());
        this.sheetClosedOnHide = false;
        if (!setup && !navigated) {
            this.finishExit();
            return true;
        }
        const request = this.reopening = { queued: 0 };
        this.ctx.log.info('Physical BACK: restore MView ' + (setup ? 'after setup' : 'one page back'));
        // Let iDrive finish dispatching its visibility event, then ask for the
        // existing screen immediately. Only real HMI visibility ends recovery.
        this.reopenTimer = setTimeout(() => this.reopen(request, false), 0);
        this.reopenDeadline = setTimeout(() => {
            if (this.reopening !== request) return;
            this.ctx.log.warn('Physical BACK: MView visibility was not confirmed');
            this.finishExit();
        }, REOPEN_DEADLINE_MS);
        return true;
    }

    navigate() {
        try { return this.back(); }
        catch (error) { this.ctx.log.warn('Physical BACK: ' + error); return false; }
    }

    noteClosedSheet() { this.sheetClosedOnHide = true; }

    mayKeepFrame() {
        return !!this.setupTimer || (!!this.ctx.settings.get('hardwareBackButton') &&
            (this.sheetClosedOnHide || this.canNavigate()));
    }

    keepsFrame() {
        const press = this.press;
        return !!this.reopening || !!(press && Date.now() - press.at < BEFORE_HIDE_MS &&
            (press.setup || (press.handled ? press.changed : this.mayKeepFrame())));
    }

    leaveRoot(press, delay = ROOT_EXIT_MS) {
        if (!this.ctx.ui.close) return;
        this.rootExitTimer = setTimeout(() => {
            if (this.press !== press || !this.ctx.ui.isVisible('MAIN') || this.ctx.ui.isVisible('SETTINGS')) return;
            Promise.resolve().then(() => this.ctx.ui.close('MAIN'))
                .catch(error => this.ctx.log.warn('Physical BACK close: ' + error));
        }, delay);
    }

    reopen(request, retry) {
        if (this.reopening !== request) return;
        if (this.ctx.ui.isVisible('MAIN')) { this.completeReopen(); return; }
        const open = this.ctx.reopenMain || (() => this.ctx.ui.open('MAIN'));
        const again = (delay) => {
            if (this.reopening === request && !retry) this.reopenTimer = setTimeout(() => this.reopen(request, true), delay);
        };
        Promise.resolve().then(() => this.reopening === request && open()).then(() => again(REOPEN_CONFIRM_MS), (error) => {
            if (this.reopening !== request) return;
            this.ctx.log.warn('Physical BACK: reopen rejected: ' + error);
            again(REOPEN_RETRY_MS);
        });
    }

    cancelReopen() {
        clearTimeout(this.reopenTimer);
        clearTimeout(this.reopenDeadline);
        this.reopenTimer = null;
        this.reopenDeadline = null;
        this.reopening = null;
    }

    completeReopen() {
        const { queued, lastQueuedAt } = this.reopening;
        this.cancelReopen();
        let changed = true;
        for (let i = 0; i < queued && changed; i++) changed = this.navigate();
        if (!changed) {
            this.press = { at: Date.now(), handled: true, changed: false };
            this.leaveRoot(this.press, 0);
            return;
        }
        // The last queued BACK may send one more hide after the first reopen.
        if (queued && Date.now() - lastQueuedAt < REOPEN_CONFIRM_MS) {
            this.press = { at: lastQueuedAt, handled: true, changed };
        }
        const paint = () => {
            if (!this.ctx.ui.isVisible('MAIN') || this.reopening) return;
            try { Promise.resolve(this.repaint()).catch(error => this.ctx.log.warn('Physical BACK redraw: ' + error)); }
            catch (error) { this.ctx.log.warn('Physical BACK redraw: ' + error); }
        };
        // The HMI reports visibility and restores focus in separate callbacks.
        // Let that dispatch finish before painting if it still reports a popup.
        if (this.ctx.ui.hasFocus && !this.ctx.ui.hasFocus('MAIN')) setImmediate(paint);
        else paint();
    }

    finishExit() {
        clearTimeout(this.exitTimer);
        clearTimeout(this.rootExitTimer);
        this.cancelReopen();
        this.hideAt = 0;
        this.press = null;
        this.sheetClosedOnHide = false;
        if (this.setupTimer) this.hint = 'BACK setup cancelled. Select this row to try again.';
        this.disarm();
        this.onExit();
    }
}

module.exports = HardwareBack;
