import assert from 'node:assert/strict'
import test from 'node:test'
import { renderPermissionMarkdown as render } from './permissionMarkdown.js'

test('approval Markdown keeps structured explanations intact', () => {
    const html = render('**Check** *these*:\n\n- `a.txt`\n- b\n- c\n\n~~~sh\necho "<file>"\n~~~', true)
    assert.match(html, /<strong>Check<\/strong> <em>these<\/em>/)
    assert.match(html, /<code>a.txt<\/code>/)
    assert.equal(html.match(/<li>/g).length, 3)
    assert.match(html, /<pre><code[^>]*>echo &quot;&lt;file&gt;&quot;/)
    assert.match(render('one\ntwo\nthree', true), /one<br>\ntwo<br>\nthree/)
})

test('approval Markdown never creates embeds, links or executable HTML', () => {
    for (const source of [
        '<img src=x onerror=alert(1)>', '<script>alert(1)</script>',
        '[open](https://example.com) ![image](https://example.com/image)',
        '**<button>Approve</button>**', '~~~"><img src=x>\ntext\n~~~',
    ]) {
        for (const concise of [true, false]) {
            const html = render(source, concise)
            assert.doesNotMatch(html, /<(?:img|script|button|a|iframe)\b/i)
        }
    }
})

test('short plain previews retain the two sentence rule and escape text', () => {
    assert.equal(render('A & B. Second. Third.', true), '<p>A &amp; B. Second.</p>')
    assert.match(render('A & B. Second. Third.'), /Third\./)
    assert.equal(render('  '), '')
})
