import { PROVIDER } from '../constants.js'

const claudeRereadFields = ['selected_model', 'effort', 'thinking_enabled', 'claude_in_chrome', 'fast_mode']
const codexImpactFields = ['selected_model', 'effort', 'fast_mode']

export function settingsUsageImpact(provider, applied, staged) {
    const isClaude = provider === PROVIDER.CLAUDE_CODE
    if (!isClaude && provider !== PROVIDER.CODEX) return null
    const fields = (isClaude ? claudeRereadFields : codexImpactFields)
        .filter(field => applied[field] !== staged[field])
    if (!fields.length) return null

    return {
        fields,
        reread: isClaude || fields.includes('selected_model'),
        effort: fields.includes('effort'),
        speed: fields.includes('fast_mode'),
        signature: JSON.stringify(fields.map(field => [field, staged[field]])),
    }
}
