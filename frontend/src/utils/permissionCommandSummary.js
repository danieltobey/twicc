// Static, deliberately partial descriptions. Never evaluate shell input or copy
// arguments into the explanation: they can contain credentials or large blobs.
function unwrap(command) {
    const match = command.match(/^[ \t]*(?:\/bin\/|\/usr\/bin\/)?(?:bash|sh)[ \t]+-(?:l)?c[ \t]+/)
    if (!match) return command
    const source = command.slice(match[0].length)
    let quote = '', result = '', started = false, done = false
    for (let i = 0; i < source.length; i++) {
        const c = source[i]
        if (quote === "'") {
            if (c === "'") quote = ''
            else result += c
        } else if (quote === '"') {
            if (c === '"') quote = ''
            else if (c === '$' || c === '`' || c === '\\') return null
            else result += c
        } else if (c === "'" || c === '"') {
            if (done) return null
            quote = c
            started = true
        } else if (c === '\\') {
            if (done || ++i >= source.length) return null
            result += source[i]
            started = true
        } else if (c === ' ' || c === '\t') {
            if (started) done = true
        } else {
            // A wrapper script must be entirely quoted or escaped, and no
            // positional arguments may follow it.
            return null
        }
    }
    return started && !quote ? result : null
}

export function unwrapCommand(command) {
    return typeof command === 'string' ? unwrap(command) : null
}

// Split only at top-level shell separators, keeping substitutions and quoted
// strings inert. A malformed input is opaque instead of a partial guess.
function segments(script) {
    const result = []
    let quote = '', depth = 0, part = '', escaped = false
    for (let i = 0; i < script.length; i++) {
        const c = script[i]
        if (escaped) { part += c; escaped = false; continue }
        if (c === '\\' && quote !== "'") { part += c; escaped = true; continue }
        if (quote === "'") { part += c; if (c === "'") quote = ''; continue }
        if (quote === '"') { part += c; if (c === '"') quote = ''; continue }
        if (c === "'" || c === '"') { quote = c; part += c; continue }
        if (c === '#' && (!part || /[ \t]/.test(part.at(-1)))) {
            while (i + 1 < script.length && script[i + 1] !== '\n') i++
            continue
        }
        if (c === '(') { depth++; part += c; continue }
        if (c === ')') { if (!depth) return null; depth--; part += c; continue }
        if (!depth && /[;|&\n]/.test(c)) {
            if (part.trim()) result.push(part.trim())
            part = ''
        } else part += c
    }
    if (quote || depth || escaped) return null
    if (part.trim()) result.push(part.trim())
    return result
}

const OPERATIONS = {
    ls: 'list', find: 'find', rg: 'search', grep: 'search', sed: 'process', cat: 'read',
    head: 'limit', tail: 'limit', cp: 'copy', cmp: 'compare', sha256sum: 'hash',
    md5sum: 'hash', mkdir: 'mkdir', curl: 'download', wget: 'download', wc: 'count',
    mktemp: 'temp', rm: 'remove', python: 'script', python3: 'script',
    systemctl: 'service', bash: 'shell', sh: 'shell', node: 'script',
}

function hasOutputRedirect(part) {
    let quote = '', escaped = false
    for (let i = 0; i < part.length; i++) {
        const c = part[i]
        if (escaped) { escaped = false; continue }
        if (c === '\\' && quote !== "'") { escaped = true; continue }
        if (quote) { if (c === quote) quote = ''; continue }
        if (c === "'" || c === '"') { quote = c; continue }
        if (c === '>') {
            const rest = part.slice(i + 1)
            if (/^\s*\/dev\/null(?:\s|$)/.test(rest)) continue
            if (rest.startsWith('&')) continue
            return true
        }
    }
    return false
}

function unquoted(part) {
    let result = '', quote = '', escaped = false
    for (const c of part) {
        if (escaped) { result += ' '; escaped = false; continue }
        if (c === '\\' && quote !== "'") { result += ' '; escaped = true; continue }
        if (quote) { result += ' '; if (c === quote) quote = ''; continue }
        if (c === "'" || c === '"') { quote = c; result += ' '; continue }
        result += c
    }
    return result
}

export function commandOperations(command) {
    if (typeof command !== 'string' || command.length > 100000) return []
    const script = unwrap(command)
    if (script === null) return []
    // Here-document bodies are not shell commands; do not parse their lines.
    if (script.includes('<<')) return []
    const parts = segments(script)
    if (!parts) return []
    const found = new Set()
    for (const raw of parts) {
        let part = raw.trim()
        // Inspect only command-position tokens, not arbitrary quoted arguments.
        // Recognize the specific assignment-substitution shapes used for temp
        // directories and file discovery, without interpreting their contents.
        const assignment = part.match(/^[A-Za-z_][A-Za-z0-9_]*=\$\((?:timeout[ \t]+[0-9]+[ \t]+)?(mktemp|find)(?:[ \t]|\))/)
        if (assignment) {
            found.add(assignment[1] === 'mktemp' ? 'temp' : 'find')
            const plain = unquoted(part)
            if (assignment[1] === 'find' && /(?:^|[ \t])-delete(?:[ \t)]|$)/.test(plain)) found.add('remove')
            if (assignment[1] === 'find' && /(?:^|[ \t])-(?:exec|execdir|ok|okdir)(?:[ \t)]|$)/.test(plain)) found.add('execute')
            continue
        }
        if (/^trap[ \t]+(['"])rm[ \t]+-[rRf]+[ \t]+--[ \t]+/.test(part) && /[ \t]+EXIT[ \t]*$/.test(part)) {
            const flags = part.match(/^trap[ \t]+['"]rm[ \t]+-([rRf]+)/)?.[1] || ''
            found.add(/[rR]/.test(flags) && flags.includes('f') ? 'cleanupRecursiveForce' : 'cleanup')
            continue
        }
        part = part.replace(/^timeout[ \t]+[0-9]+(?:\.[0-9]+)?[ \t]+/, '')
        const plain = unquoted(part)
        const executable = part.match(/^(?:\/usr\/bin\/|\/bin\/)?([a-z][a-z0-9_-]*)(?=[ \t]|$)/)?.[1]
        if (executable === 'git') {
            const sub = part.match(/^(?:\/usr\/bin\/|\/bin\/)?git[ \t]+([a-z-]+)/)?.[1]
            found.add(sub === 'clone' ? 'clone' : sub === 'reset' ? (/(?:^|[ \t])--hard(?:[ \t]|$)/.test(plain) ? 'gitResetHard' : 'gitReset') : ['status', 'diff', 'log', 'show'].includes(sub) ? 'gitInspect' : 'git')
        } else if (executable === 'npm') {
            found.add(/^(?:\/usr\/bin\/|\/bin\/)?npm[ \t]+(?:run[ \t]+)?(?:test|build)(?:[ \t]|$)/.test(part) ? 'npmTask' : 'npm')
        } else if (executable === 'systemctl') {
            const sub = part.match(/^systemctl[ \t]+(?:--user[ \t]+)?([a-z-]+)/)?.[1]
            found.add(sub === 'restart' ? 'serviceRestart' : sub === 'status' ? 'serviceStatus' : 'service')
        } else if (executable === 'rg' && /(?:^|[ \t])--files(?:[ \t]|$)/.test(plain)) {
            found.add('find')
        } else if (executable === 'rm') {
            const flags = plain.match(/^rm(?:[ \t]+-[rRf]+)+/)?.[0] || ''
            found.add(/[rR]/.test(flags.slice(2)) && flags.includes('f') ? 'removeRecursiveForce' : 'remove')
        } else if (executable && Object.hasOwn(OPERATIONS, executable)) found.add(OPERATIONS[executable])
        if (executable === 'sed' && /(?:^|[ \t])(?:-i(?:[^ \t]*)?|--in-place(?:=[^ \t]*)?)(?:[ \t]|$)/.test(plain)) found.add('edit')
        if (executable === 'find' && /(?:^|[ \t])-delete(?:[ \t]|$)/.test(plain)) found.add('remove')
        if (executable === 'find' && /(?:^|[ \t])-(?:exec|execdir|ok|okdir)(?:[ \t]|$)/.test(plain)) found.add('execute')
        if (executable === 'curl' && /(?:^|[ \t])(?:-o|--output)(?:[ \t]|=)/.test(plain)) found.add('saveResponse')
        // Redirection can write a file, except the common stderr discard.
        if (hasOutputRedirect(part)) found.add('redirect')
    }
    return [...found]
}

export function innerExecutable(command) {
    if (typeof command !== 'string' || command.length > 100000) return ''
    const script = unwrap(command)
    if (script === null) return ''
    const parts = segments(script)
    if (!parts) return ''
    for (const part of parts) {
        const match = part.match(/^[ \t]*(?:timeout[ \t]+[0-9]+[ \t]+)?(?:\.\/|\/usr\/bin\/|\/bin\/)?([a-z][a-z0-9_-]{0,23})(?=[ \t]|$)/)
        if (match && !['set', 'export', 'trap', 'cd'].includes(match[1])) return match[1]
    }
    return ''
}
