const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })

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
        const executable = value(command).match(/^\s*([\w./+-]+)(?=\s|$)/)?.[1]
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

export function permissionSummaryText(t, options) {
    const { key, params = {} } = permissionSummary(options)
    return t(`session.permissionSummary.${key}`, params)
}
