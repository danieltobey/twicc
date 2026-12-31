import MarkdownIt from 'markdown-it'
import { formatPermissionExplanation } from './permissionExplanation.js'

// Approval text is untrusted. Start without HTML, links, references, images,
// plugins or highlighting. In particular, opening a prompt must not fetch URLs.
const markdown = new MarkdownIt('zero', { breaks: true }).enable([
    'emphasis', 'backticks', 'strikethrough', 'newline', 'list', 'fence',
    'blockquote', 'heading', 'code',
])

export function renderPermissionMarkdown(source, concise = false) {
    if (typeof source !== 'string' || !source.trim()) return ''
    const env = {}
    const tokens = markdown.parse(source, env)
    // Sentence segmentation before parsing can split a list, fence or code span.
    if (concise && tokens.length === 3 && tokens[0].type === 'paragraph_open'
        && tokens[1].children?.every(token => token.type === 'text')) {
        return '<p>' + markdown.utils.escapeHtml(formatPermissionExplanation(source)) + '</p>'
    }
    return markdown.renderer.render(tokens, markdown.options, env)
}
