import test from 'node:test'
import assert from 'node:assert/strict'
import { computed } from 'vue'
import { createAppI18n, loadLocaleMessages } from './index.js'
import { getComposerPlaceholder } from './composerPlaceholder.js'

// These rendering tests exercise both catalogs; production loads them on demand.
await loadLocaleMessages('pt-BR')

function placeholder(locale, options = {}) {
    const instance = createAppI18n(locale)
    return getComposerPlaceholder(instance.global.t, locale, {
        provider: 'Claude Code', commandChars: ['/'], ...options,
    })
}

test('composer keyboard hints contain localized alternatives and complete shortcut messages', () => {
    assert.equal(placeholder('en'), 'Shortcuts: At start: / = commands, ! and Up/PageUp = message history; Anywhere: @ = file paths; Ctrl↵ or Meta↵ to send')
    assert.equal(placeholder('pt-BR'), 'Atalhos: No início: / = comandos e ! e ↑/PageUp = histórico de mensagens; Em qualquer lugar: @ = caminhos de arquivos; Ctrl↵ ou Meta↵ para enviar')
    assert.match(placeholder('pt-BR', { isMac: true }), /⌘↵ ou Ctrl↵ para enviar$/)
    assert.match(placeholder('pt-BR', { commandChars: ['/', '$', '@'] }), /\/, \$ ou @ = comandos/)
})

test('touch and draft hints omit unavailable shortcuts without leaving punctuation fragments', () => {
    assert.equal(placeholder('pt-BR', { isTouchDevice: true }), 'Atalhos: No início: / = comandos e ! = histórico de mensagens; Em qualquer lugar: @ = caminhos de arquivos')
    assert.equal(placeholder('en', { isDraft: true, commandChars: [], isTouchDevice: true }), 'Shortcuts: Anywhere: @ = file paths')
    assert.equal(placeholder('pt-BR', { isDraft: true, commandChars: [] }), 'Atalhos: Em qualquer lugar: @ = caminhos de arquivos; Ctrl↵ ou Meta↵ para enviar')
    assert.doesNotMatch(placeholder('en', { isDraft: true }), /message history/)
})

test('starting and working states use complete messages including the provider note', () => {
    assert.equal(placeholder('pt-BR', { state: 'starting', provider: 'Codex' }), 'Iniciando processo do Codex...')
    assert.equal(placeholder('pt-BR', { state: 'assistant_turn', provider: 'Codex' }), 'Você pode enviar uma mensagem agora. Codex a receberá assim que possível (durante ou após o trabalho).')
    // A provider can replace the working message with its own catalog key.
    assert.equal(placeholder('pt-BR', {
        state: 'assistant_turn', workingMessageKey: 'composer.status.startingProvider', provider: 'Codex',
    }), 'Iniciando processo do Codex...')
})

test('the composer calculation follows the current locale', () => {
    const instance = createAppI18n('en')
    const value = computed(() => getComposerPlaceholder(instance.global.t, instance.global.locale.value, {
        provider: 'Codex', commandChars: ['/', '$'], isDraft: true,
    }))
    assert.match(value.value, /\/ or \$ = commands/)
    instance.global.locale.value = 'pt-BR'
    assert.match(value.value, /\/ ou \$ = comandos/)
    assert.doesNotMatch(value.value, / or /)
})

// Recording stub: returns the key and stores every call.
function recordingPlaceholder(options = {}) {
    const calls = []
    const t = (key, params) => { calls.push({ key, params }); return key }
    const result = getComposerPlaceholder(t, 'en', { provider: 'Claude Code', commandChars: ['/'], ...options })
    return { result, calls }
}

test('message key follows the @ hint, send keys and start hints', () => {
    const cases = [
        // [atEnabled, sendEnabled, isTouchDevice, hasStart, expected key]
        [true, true, false, false, 'composer.shortcuts.keyboard'],
        [true, true, false, true, 'composer.shortcuts.keyboardWithStart'],
        [true, false, false, false, 'composer.shortcuts.touch'],
        [true, false, false, true, 'composer.shortcuts.touchWithStart'],
        [true, true, true, true, 'composer.shortcuts.touchWithStart'],
        [true, false, true, false, 'composer.shortcuts.touch'],
        [false, true, false, false, 'composer.shortcuts.keyboardSendOnly'],
        [false, true, false, true, 'composer.shortcuts.keyboardStartOnlyWithSend'],
        [false, false, false, true, 'composer.shortcuts.touchStartOnly'],
        [false, true, true, true, 'composer.shortcuts.touchStartOnly'],
        [false, false, false, false, ''],
        [false, true, true, false, ''],
    ]
    for (const [atEnabled, sendEnabled, isTouchDevice, hasStart, expected] of cases) {
        const { result, calls } = recordingPlaceholder({
            atEnabled, sendEnabled, isTouchDevice,
            commandChars: hasStart ? ['/'] : [], isDraft: true,
        })
        assert.equal(result, expected, JSON.stringify({ atEnabled, sendEnabled, isTouchDevice, hasStart }))
        if (!expected) assert.equal(calls.length, 0)
    }
})

test('historyHintEnabled false drops the history hint from the start hints', () => {
    const withHint = recordingPlaceholder({ commandChars: [] })
    assert.ok(withHint.calls.some(c => c.key === 'composer.shortcuts.historyKeyboard'))
    const without = recordingPlaceholder({ commandChars: [], historyHintEnabled: false })
    assert.ok(!without.calls.some(c => c.key.startsWith('composer.shortcuts.history')))
    assert.equal(without.result, 'composer.shortcuts.keyboard')
})

test('defaults keep the existing output', () => {
    assert.equal(
        recordingPlaceholder({}).result,
        'composer.shortcuts.keyboardWithStart',
    )
    assert.equal(
        placeholder('en', { sendEnabled: true, atEnabled: true, historyHintEnabled: true }),
        placeholder('en'),
    )
})

test('send with Enter shows the Enter and Shift+Enter keys on keyboard devices', () => {
    assert.equal(
        placeholder('en', { sendWithEnter: true }),
        'Shortcuts: At start: / = commands, ! and Up/PageUp = message history; Anywhere: @ = file paths; ↵ to send, Shift↵ for a new line',
    )
    assert.equal(placeholder('en', { sendWithEnter: true, isMac: true }), placeholder('en', { sendWithEnter: true }))
    const cases = [
        // [atEnabled, hasStart, expected key]
        [true, false, 'composer.shortcuts.keyboardEnter'],
        [true, true, 'composer.shortcuts.keyboardEnterWithStart'],
        [false, false, 'composer.shortcuts.keyboardEnterSendOnly'],
        [false, true, 'composer.shortcuts.keyboardEnterStartOnlyWithSend'],
    ]
    for (const [atEnabled, hasStart, expected] of cases) {
        const { result } = recordingPlaceholder({
            atEnabled, sendWithEnter: true, commandChars: hasStart ? ['/'] : [], isDraft: true,
        })
        assert.equal(result, expected)
    }
})

test('send with Enter leaves touch hints and a disabled send shortcut unchanged', () => {
    assert.equal(
        placeholder('en', { sendWithEnter: true, isTouchDevice: true }),
        placeholder('en', { isTouchDevice: true }),
    )
    assert.equal(
        placeholder('en', { sendWithEnter: true, sendEnabled: false }),
        placeholder('en', { sendEnabled: false }),
    )
})

test('the End key hint is appended in every locale, only when on and not on touch devices', () => {
    for (const locale of ['en', 'fr', 'de', 'es', 'pt-BR', 'ko']) {
        const plain = placeholder(locale)
        const hinted = placeholder(locale, { endKeyJump: true })
        assert.notEqual(hinted, plain)
        assert.ok(hinted.includes(plain.slice(0, 12)))
        assert.equal(placeholder(locale, { endKeyJump: false }), plain)
        assert.equal(placeholder(locale, { endKeyJump: true, isTouchDevice: true }), placeholder(locale, { isTouchDevice: true }))
    }
    assert.equal(
        placeholder('en', { endKeyJump: true, isDraft: true, commandChars: [], atEnabled: false, sendEnabled: false }),
        'Shortcuts: At end: End = latest reply',
    )
    assert.match(placeholder('en', { endKeyJump: true }), /to send; At end: End = latest reply$/)
})

test('the End key hint also shows while the agent is working', () => {
    for (const locale of ['en', 'fr', 'de', 'es', 'pt-BR', 'ko']) {
        const plain = placeholder(locale, { state: 'assistant_turn' })
        const hinted = placeholder(locale, { state: 'assistant_turn', endKeyJump: true })
        assert.notEqual(hinted, plain)
        assert.ok(hinted.startsWith(plain.slice(0, 12)))
        assert.equal(placeholder(locale, { state: 'assistant_turn', endKeyJump: true, isTouchDevice: true }), placeholder(locale, { state: 'assistant_turn', isTouchDevice: true }))
    }
})

test('the working hint names the mode the send keys use', () => {
    const working = { state: 'assistant_turn', provider: 'Codex' }
    assert.equal(
        placeholder('en', { ...working, sendMode: 'queue', sendWithEnter: true }),
        'You can send a message now. Codex will receive it as soon as possible (while working or after). ↵ queues it; Ctrl↵ or Meta↵ interrupts the agent first.',
    )
    assert.equal(
        placeholder('en', { ...working, sendMode: 'interrupt', sendWithEnter: true }),
        'You can send a message now. Codex will answer it next. ↵ interrupts the agent and sends it; Ctrl↵ or Meta↵ queues it.',
    )
    assert.equal(
        placeholder('en', { ...working, sendMode: 'queue', isMac: true }),
        'You can send a message now. Codex will receive it as soon as possible (while working or after). ⌘↵ or Ctrl↵ queues it.',
    )
    assert.equal(
        placeholder('en', { ...working, sendMode: 'interrupt' }),
        'You can send a message now. Codex will answer it next. Ctrl↵ or Meta↵ interrupts the agent and sends it.',
    )
    // No keys to name (touch, send shortcut off) or no mode given: the plain hint.
    const plain = placeholder('en', working)
    assert.equal(placeholder('en', { ...working, sendMode: 'interrupt', isTouchDevice: true }), plain)
    assert.equal(placeholder('en', { ...working, sendMode: 'interrupt', sendEnabled: false }), plain)
})

test('every locale has the four mode hints, with the End hint still appended', () => {
    for (const locale of ['en', 'fr', 'de', 'es', 'pt-BR', 'ko']) {
        for (const sendMode of ['queue', 'interrupt']) {
            for (const sendWithEnter of [true, false]) {
                const hint = placeholder(locale, { state: 'assistant_turn', sendMode, sendWithEnter })
                assert.match(hint, /↵/)
                assert.doesNotMatch(hint, /composer\.|\{/)
                assert.notEqual(placeholder(locale, { state: 'assistant_turn', sendMode, sendWithEnter, endKeyJump: true }), hint)
            }
        }
    }
})
