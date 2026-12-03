'use strict';

const assert = require('assert');
const path = require('path');

if (!process.argv[2]) throw new Error('pass an MView preview stage directory');
const stage = path.resolve(process.argv[2], 'source/javascript');
const HardwareBack = require(path.join(stage, 'hardware_back'));
const Page = require(path.join(stage, 'page'));
const { Display } = require(path.join(stage, 'kit/display'));

function fixture() {
    const state = { visible: true, focus: true, settings: false, button: 2, opens: 0, closes: 0, exits: 0, painted: [] };
    const ctx = {
        display: {},
        log: { info: () => {}, warn: () => {} },
        settings: { get: () => state.button, set: (_key, value) => { state.button = value; } },
        ui: {
            isVisible: name => name === 'MAIN' ? state.visible : state.settings,
            hasFocus: () => state.focus,
            onVisible: callback => { state.visibility = callback; },
            close: name => { assert.strictEqual(name, 'MAIN'); state.closes++; state.hide(); },
        },
        signals: {
            watch(_iface, _instance, handlers) {
                state.buttonEvent = handlers.statusPushButtonsState;
                return Promise.resolve({});
            },
        },
        reopenMain() {
            state.opens++;
            return state.open ? state.open() : Promise.resolve();
        },
    };
    const page = Object.assign(Object.create(Page.prototype), {
        ctx, instrumentOpen: true, viewMenu: 'profile', uploadCode: null, diagnosticsPin: null,
    });
    const hardware = new HardwareBack(ctx,
        () => {
            if (!ctx.display.sheet) return page.backFromMenu();
            ctx.display.sheet = null;
            return true;
        },
        () => { state.exits++; },
        () => {},
        () => state.painted.push(page.instrumentOpen ? page.viewMenu : 'home'),
        () => !!ctx.display.sheet || page.canGoBack());
    hardware.start();

    state.hide = () => {
        state.visible = false;
        if (ctx.display.sheet) {
            hardware.noteClosedSheet();
            ctx.display.sheet = null;
        }
        state.visibility('MAIN', false);
    };
    state.show = () => {
        state.visible = true;
        state.visibility('MAIN', true);
    };
    state.signal = (id = 2, value = 1, source = 'event') => state.buttonEvent({ ['frontOperationButton' + id]: value }, source);
    state.tap = (id = 2) => { state.signal(id); state.signal(id, 0); };
    return { state, page, hardware };
}

async function until(predicate, message) {
    const end = Date.now() + 1800;
    while (!predicate() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10));
    assert(predicate(), message);
}

async function main() {
    let displayVisibility, seenSheet;
    const display = new Display({ onVisible: callback => { displayVisibility = callback; } },
        { info: () => {} }, { screens: [{ name: 'MAIN', kind: 'canvas' }] },
        { get: () => 'software', onChange: () => {} });
    const modal = display.sheet = {};
    display.onHiddenSheet = () => { seenSheet = display.sheet; };
    displayVisibility('MAIN', false);
    assert.strictEqual(seenSheet, modal, 'the display reports the modal before its normal cleanup');
    assert.strictEqual(display.sheet, null);

    let mainVisible = true, nativeSettingsVisible = false, recovering = true;
    const calls = [];
    const retained = Object.assign(Object.create(Display.prototype), {
        atomicFirstFrame: true, screen: { name: 'MAIN' },
        ui: { isVisible: name => name === 'MAIN' ? mainVisible : nativeSettingsVisible },
        keepFrameOnBack: () => recovering,
        gpu: { ready: true, native: true, info: { frontGate: true }, visible: true, show: on => calls.push(on) },
    });
    mainVisible = false;
    retained._syncVisible();
    assert.deepStrictEqual(calls, [], 'a short matched BACK does not send HIDE');
    mainVisible = true;
    retained._syncVisible();
    assert.strictEqual(retained.backFrameTimer, null, 'visibility cancels the delayed hide');
    assert.deepStrictEqual(calls, [], 'the existing foreground-gated frame is reused');
    mainVisible = false;
    retained._syncVisible();
    await until(() => calls.length === 1, 'a page still hidden after the grace period must disappear');
    assert.deepStrictEqual(calls, [false]);
    nativeSettingsVisible = true;
    retained._syncVisible();
    assert.deepStrictEqual(calls, [false, false], 'native settings must never retain the app frame');
    nativeSettingsVisible = false;
    recovering = false;
    retained._syncVisible();
    assert.deepStrictEqual(calls, [false, false, false], 'an ordinary exit still hides the app immediately');

    retained.mayKeepFrameOnBack = () => true;
    calls.length = 0;
    retained._syncVisible();
    assert.deepStrictEqual(calls, [], 'an HMI event in a submenu can precede the physical button event');
    recovering = true;
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.deepStrictEqual(calls, [], 'a confirmed late press extends retention until MView is shown again');
    mainVisible = true;
    retained._syncVisible();
    assert.strictEqual(retained.backFrameTimer, null);
    recovering = false;
    mainVisible = false;
    retained._syncVisible();
    await until(() => calls.length === 1, 'a submenu visibility loss without BACK only gets a short grace');

    const early = fixture();
    early.state.signal(2, 1, 'getter');
    assert.strictEqual(early.page.viewMenu, 'profile', 'a getter snapshot is not a physical press');
    early.state.signal();
    early.state.signal(2, 2);
    assert.strictEqual(early.page.viewMenu, 'configure', 'one held press changes the page immediately');
    early.state.hide();
    await until(() => early.state.opens === 1, 'hidden screen is reopened');
    assert.deepStrictEqual(early.state.painted, [], 'wait for actual HMI visibility');
    early.state.show();
    assert.deepStrictEqual(early.state.painted, ['configure'], 'first restored frame is already on the right page');

    const late = fixture();
    late.state.hide();
    late.state.tap();
    late.state.show();
    assert.strictEqual(late.page.viewMenu, 'configure', 'the hide may arrive before the press');
    assert.deepStrictEqual(late.state.painted, ['configure']);

    const covered = fixture();
    covered.state.tap();
    covered.state.hide();
    covered.state.focus = false;
    covered.state.show();
    assert.deepStrictEqual(covered.state.painted, [], 'a reopened state waits for the focus event to settle');
    covered.state.focus = true;
    await until(() => covered.state.painted.length === 1, 'repaint after HMI focus returns');
    assert.deepStrictEqual(covered.state.painted, ['configure']);

    const sheet = fixture();
    sheet.page.ctx.display.sheet = {};
    sheet.state.hide();
    sheet.state.tap();
    sheet.state.show();
    assert.strictEqual(sheet.page.viewMenu, 'profile', 'BACK dismisses a sheet without moving its page');
    assert.deepStrictEqual(sheet.state.painted, ['profile']);

    const queued = fixture();
    queued.state.tap();
    queued.state.hide();
    queued.state.tap();
    queued.state.show();
    assert.deepStrictEqual(queued.state.painted, [null], 'two fast presses go back two pages');
    queued.state.hide();
    queued.state.show();
    assert.deepStrictEqual(queued.state.painted, [null, null], 'a late hide does not consume a third page');

    const root = fixture();
    root.page.instrumentOpen = false;
    root.page.viewMenu = null;
    root.state.tap();
    assert.strictEqual(root.hardware.keepsFrame(), false, 'root BACK does not retain the app overlay');
    root.state.hide();
    assert.strictEqual(root.state.exits, 1, 'root BACK lets the native exit finish');
    assert.strictEqual(root.state.opens, 0, 'root BACK never reopens MView');
    assert.strictEqual(root.state.closes, 0, 'do not close a state the HMI has already left');

    const lateRoot = fixture();
    lateRoot.page.instrumentOpen = false;
    lateRoot.page.viewMenu = null;
    lateRoot.state.hide();
    lateRoot.state.tap();
    assert.strictEqual(lateRoot.state.exits, 1);
    assert.strictEqual(lateRoot.state.opens, 0, 'root BACK still exits when the visibility event arrives first');

    const quietRoot = fixture();
    quietRoot.page.instrumentOpen = false;
    quietRoot.page.viewMenu = null;
    quietRoot.state.tap();
    await until(() => quietRoot.state.closes === 1, 'close if the HMI did not process root BACK');
    assert.strictEqual(quietRoot.state.opens, 0);

    const lastPage = fixture();
    lastPage.page.viewMenu = null;
    lastPage.state.tap();
    lastPage.state.hide();
    lastPage.state.tap();
    lastPage.state.show();
    await until(() => lastPage.state.closes === 1, 'a queued BACK after reaching the main menu exits');
    assert.deepStrictEqual(lastPage.state.painted, [], 'do not repaint a root page that is already exiting');

    const nativeSettings = fixture();
    nativeSettings.state.focus = false;
    nativeSettings.state.settings = true;
    nativeSettings.state.tap();
    assert.strictEqual(nativeSettings.page.viewMenu, 'profile', 'native screens keep their own BACK');
    assert.strictEqual(nativeSettings.state.opens, 0);

    const retry = fixture();
    retry.state.tap();
    retry.state.hide();
    await until(() => retry.state.opens === 2, 'retry when the first open did not restore visibility');
    retry.state.show();
    assert.deepStrictEqual(retry.state.painted, ['configure']);

    const setup = fixture();
    setup.state.button = 0;
    setup.hardware.configure();
    setup.state.tap(2);
    setup.state.hide();
    setup.state.show();
    assert.strictEqual(setup.state.button, 2);
    assert.deepStrictEqual(setup.state.painted, ['profile'], 'setup captures the button without going back');

    const home = fixture();
    home.state.tap();
    home.state.hide();
    home.state.tap(3);
    assert.strictEqual(home.state.opens, 0);
    assert.strictEqual(home.state.exits, 1, 'another physical button cancels recovery');

    const hung = fixture();
    hung.state.open = () => new Promise(() => {});
    hung.state.tap();
    hung.state.hide();
    await until(() => hung.state.exits === 1, 'an unresolved OEM request cannot leave BACK locked');
    assert.strictEqual(hung.state.opens, 1, 'do not overlap an unresolved HMI open');
    assert.deepStrictEqual(hung.state.painted, []);
    console.log('MView BACK: root exit, early and late submenu transitions, sheets, queued presses and timeout passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
