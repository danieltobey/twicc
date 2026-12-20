import test from 'node:test'
import assert from 'node:assert/strict'

import {
    composerEnterKeyHint,
    isComposerListEnter,
    isComposerSendKey,
    isComposingKeyEvent,
} from './sendWithEnter.js'

const key = (overrides = {}) => ({
    key: 'Enter', keyCode: 13, isComposing: false,
    ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
    ...overrides,
})

test('enterkeyhint is "send" only when Enter sends', () => {
    assert.equal(composerEnterKeyHint(true), 'send')
    assert.equal(composerEnterKeyHint(false), 'enter')
})

test('Ctrl/Meta+Enter always sends, a bare Enter only with the setting', () => {
    assert.equal(isComposerSendKey(key({ ctrlKey: true })), true)
    assert.equal(isComposerSendKey(key({ metaKey: true }), { pickerOpen: true }), true)
    assert.equal(isComposerSendKey(key()), false)
    assert.equal(isComposerSendKey(key(), { sendWithEnter: true }), true)
    assert.equal(isComposerSendKey(key({ key: 'a' }), { sendWithEnter: true }), false)
})

test('Shift+Enter and Alt+Enter never send with the setting on', () => {
    assert.equal(isComposerSendKey(key({ shiftKey: true }), { sendWithEnter: true }), false)
    assert.equal(isComposerSendKey(key({ altKey: true }), { sendWithEnter: true }), false)
    assert.equal(isComposerSendKey(key({ altKey: true, shiftKey: true }), { sendWithEnter: true }), false)
})

test('Enter does not send while a picker is open or an IME composes', () => {
    assert.equal(isComposerSendKey(key(), { sendWithEnter: true, pickerOpen: true }), false)
    assert.equal(isComposingKeyEvent(key({ isComposing: true })), true)
    assert.equal(isComposingKeyEvent(key({ keyCode: 229 })), true)
    assert.equal(isComposingKeyEvent(key()), false)
    assert.equal(isComposerSendKey(key({ isComposing: true }), { sendWithEnter: true }), false)
    assert.equal(isComposerSendKey(key({ keyCode: 229 }), { sendWithEnter: true }), false)
    assert.equal(isComposerSendKey(key({ isComposing: true, ctrlKey: true })), false)
})

test('list continuation uses the newline key available with the current send setting', () => {
    for (const sendWithEnter of [false, true]) {
        const options = { sendWithEnter }
        assert.equal(isComposerListEnter(key(), options), !sendWithEnter)
        assert.equal(isComposerListEnter(key({ shiftKey: true }), options), sendWithEnter)
        for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
            assert.equal(isComposerListEnter(key({ shiftKey: sendWithEnter, [modifier]: true }), options), false)
        }
        assert.equal(isComposerListEnter(key({ shiftKey: sendWithEnter, keyCode: 229 }), options), false)
        assert.equal(isComposerListEnter(key({ shiftKey: sendWithEnter }), { ...options, pickerOpen: true }), false)
    }
})
