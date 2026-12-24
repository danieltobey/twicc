import { commandOperations, innerExecutable, unwrapCommand } from './permissionCommandSummary.js'

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })

// Accept only a deliberately small shell subset. Never expand or execute it.
// Quotes group literal text; escapes, expansions and operators are rejected.
function literalWords(text) {
    if (typeof text !== 'string' || /[\\$`#\n\r]/.test(text)) return null
    const words = []
    let word = '', quote = '', started = false
    for (const char of text) {
        if (quote) {
            if (char === quote) quote = ''
            else word += char
        } else if (char === "'" || char === '"') {
            quote = char
            started = true
        } else if (char === ' ' || char === '\t') {
            if (started) { words.push(word); word = ''; started = false }
        } else {
            if (/[;|&<>()\s\x00-\x1f\x7f]/.test(char)) return null
            word += char
            started = true
        }
    }
    if (quote) return null
    if (started) words.push(word)
    return words
}

function literalRemoval(command) {
    let words = literalWords(command)
    if (!words?.length) return null
    if (['bash', '/bin/bash', '/usr/bin/bash'].includes(words[0])) {
        if (words.length !== 3 || !['-c', '-lc'].includes(words[1])) return null
        words = literalWords(words[2])
    }
    if (!words?.length || !['rm', '/bin/rm', '/usr/bin/rm'].includes(words[0])) return null
    let recursive = false, force = false, endOptions = false
    const paths = []
    for (const word of words.slice(1)) {
        if (!endOptions && word === '--') { endOptions = true; continue }
        if (!endOptions && word.startsWith('-')) {
            if (word === '--recursive') recursive = true
            else if (word === '--force') force = true
            else if (/^-[rRf]+$/.test(word)) {
                recursive ||= /[rR]/.test(word)
                force ||= word.includes('f')
            } else return null
        } else paths.push(word)
    }
    // Even quoted glob characters are rejected: do not imply expansion or a
    // broader footprint. Empty, control-character and dynamic paths are opaque.
    if (paths.length !== 1 || !paths[0] || /[*?\[\]{}~\x00-\x1f\x7f]/.test(paths[0])) return null
    return { key: `remove${recursive ? 'Recursive' : ''}${force ? 'Force' : ''}`, params: { path: paths[0] } }
}

function literalAction(command) {
    const words = literalWords(command)
    if (!words?.length) return null
    const name = words[0].replace(/^\/(?:usr\/)?bin\//, '')
    const args = words.slice(1).filter((word, index) => !(index === 0 && word === '--'))
    // A small literal path subset, with no option, expansion or credential-like
    // component. Everything else stays in the explicitly partial summary.
    const safePath = (path) => typeof path === 'string' && /^[\w./ -]{1,160}$/.test(path)
        && !path.startsWith('-') && !/(?:secret|token|password|credential|api.?key)/i.test(path)
    if (name === 'cat' && args.length === 1 && safePath(args[0])) return { key: 'readFile', params: { path: args[0] } }
    if (name === 'cp' && args.length === 2 && args.every(safePath)) return { key: 'copyFiles', params: { source: args[0], destination: args[1] } }
    if (name === 'mkdir' && args.length === 1 && safePath(args[0])) return { key: 'makeDirectory', params: { path: args[0] } }
    if (name === 'systemctl') {
        if (args[0] === '--user') args.shift()
        if (args.length === 2 && ['status', 'restart'].includes(args[0]) && /^[\w.-]{1,80}\.service$/.test(args[1])
            && !/(?:secret|token|password|credential|api.?key)/i.test(args[1])) {
            return { key: args[0] === 'restart' ? 'restartService' : 'statusService', params: { service: args[1] } }
        }
    }
    return null
}

export function formatPermissionExplanation(text) {
    if (typeof text !== 'string') return ''

    const entries = sentences.segment(text.trim())[Symbol.iterator]()
    const first = entries.next().value?.segment ?? ''
    const second = entries.next().value?.segment ?? ''
    return (first + second).trim()
}

// These summaries describe only fields supplied by the provider. In particular,
// a command's first word is not evidence of everything the command will do.
export function permissionSummary({ provider, tool, input = {} }) {
    const data = input && typeof input === 'object' ? input : {}
    const value = (v) => typeof v === 'string' && v.trim() ? v.trim() : ''
    const commandSummary = (command) => {
        const removal = literalRemoval(command)
        if (removal) return removal
        const action = literalAction(command)
        if (action) return action
        const unwrapped = unwrapCommand(command)
        if (unwrapped !== null && unwrapped !== command) {
            const wrappedAction = literalAction(unwrapped)
            if (wrappedAction) return { key: 'wrappedAction', params: { action: wrappedAction } }
        }
        const operations = commandOperations(command)
        if (operations.length) return { key: 'commandSteps', params: { operations } }
        const inner = innerExecutable(command)
        if (inner) return { key: 'commandExecutable', params: { executable: inner } }
        const executable = value(command).match(/^[ \t]*([\w./+-]+)(?=[ \t]|$)/)?.[1]
        return executable
            ? { key: 'commandExecutable', params: { executable } }
            : { key: 'commandUnknown' }
    }
    const target = (key, path) => value(path)
        ? { key, params: { path: value(path) } }
        : { key: `${key}Unknown` }

    if (provider === 'claude') {
        if (tool === 'Bash') return commandSummary(data.command)
        if (tool === 'Write') return target('writeFile', data.file_path)
        if (tool === 'Edit') return target('editFile', data.file_path)
        if (tool === 'NotebookEdit') return target('editFile', data.notebook_path)
        if (tool === 'Read') return target('readFile', data.file_path)
        if (tool === 'WebFetch' && value(data.url)) return { key: 'networkHost', params: { host: value(data.url) } }
    } else if (provider === 'codex') {
        const item = data._item_payload && typeof data._item_payload === 'object' ? data._item_payload : {}
        if (tool === 'commandExecution' || (tool === 'fileChange' && !item.changes?.length && item.command)) {
            const source = tool === 'commandExecution' ? data : item
            const host = value(data.networkApprovalContext?.host)
            if (host) return { key: 'networkHost', params: { host } }
            const actions = source.commandActions
            if (Array.isArray(actions) && actions.length === 1) {
                const action = actions[0]
                // Only use a parsed action when it covers the entire command.
                // A partial action in a compound command cannot describe the rest.
                if (value(action?.command) && value(action.command) === value(source.command)
                    && !/[;&|<>`$\n\r]/.test(source.command)) {
                    if (action.type === 'read' && value(action.path)) return target('readFile', action.path)
                    if (action.type === 'listFiles' && value(action.path)) return target('listFiles', action.path)
                    if (action.type === 'search' && value(action.path)) return target('searchFiles', action.path)
                }
            }
            return commandSummary(source.command)
        }
        if (tool === 'fileChange') {
            const changes = Array.isArray(item.changes) ? item.changes : []
            if (changes.length === 1 && value(changes[0]?.path)) return target('changeFile', changes[0].path)
            if (changes.length > 1 && value(changes[0]?.path)) return target('changeFilesIncluding', changes[0].path)
            return { key: 'changeFiles' }
        }
        if (tool === 'permissions') return { key: 'permissions' }
        if (tool === 'autoReviewDenial') {
            const action = data.action && typeof data.action === 'object' ? data.action : {}
            if (action.type === 'command') return commandSummary(action.command)
            if (action.type === 'execve') return commandSummary(action.program || action.argv?.[0])
            if (action.type === 'networkAccess' && value(action.host || action.target)) {
                return { key: 'networkHost', params: { host: value(action.host || action.target) } }
            }
            if (action.type === 'applyPatch') return { key: 'changeFiles' }
            if (action.type === 'requestPermissions') return { key: 'permissions' }
            if (action.type === 'mcpToolCall') return { key: 'unknownTool', params: { tool: value(action.toolTitle) || value(action.toolName) || 'MCP' } }
        }
        if (tool === 'mcpToolCall') {
            const name = value(data._meta?.tool_title) || value(data.serverName)
            return name ? { key: 'unknownTool', params: { tool: name } } : { key: 'unknownAction' }
        }
    }
    return value(tool) ? { key: 'unknownTool', params: { tool: value(tool) } } : { key: 'unknownAction' }
}

export function permissionSummaryText(t, options, locale) {
    const { key, params = {} } = permissionSummary(options)
    if (key === 'commandSteps') {
        const actions = new Intl.ListFormat(locale || undefined, { style: 'long', type: 'conjunction' })
            .format(params.operations.map((operation) => t(`session.permissionOperation.${operation}`)))
        return t('session.permissionSummary.commandSteps', { actions })
    }
    if (key === 'wrappedAction') {
        return t('session.permissionSummary.wrappedAction', {
            action: t(`session.permissionSummary.${params.action.key}`, params.action.params),
        })
    }
    return t(`session.permissionSummary.${key}`, params)
}
// Only native Bash defines this field as a command explanation. An arbitrary
// tool's description argument is data and must stay with the request details.
export function claudeSuppliedExplanation(tool, input, editing) {
    const description = input?.description
    return tool === 'Bash' && !editing && typeof description === 'string' ? description.trim() : ''
}

export function claudeEditedInput(tool, input) {
    if (tool !== 'Bash' || !input || typeof input !== 'object' || Array.isArray(input)) return input
    const { description, ...rest } = input
    return rest
}
