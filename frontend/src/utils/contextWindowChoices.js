const FIELD = 'context_max'

export function contextWindowLabel(helpers, size) {
    if (!Number.isFinite(size) || size <= 0) return null
    return helpers?.getChoiceLabel(FIELD, size) || `${Math.round(size / 1000)}K`
}

// Resolve against the model currently selected in the picker. Startup and the
// usage safeguard can lock a choice without changing the model's capabilities.
export function buildContextWindowChoices(helpers, context, configured) {
    const registry = helpers?.getModelRegistry?.()
    const loading = !registry?.length
    const knownModel = registry?.some(model => model.selected_model === context.effectiveModel)
    const choices = knownModel
        ? helpers.getFieldChoices(FIELD).filter(choice => !helpers.isChoiceDisabled(FIELD, choice.value, context))
        : []
    const preferred = context.selectedValue ?? context.defaultValue
    const selected = context.isContextMaxForced && choices.length
        ? Math.max(...choices.map(choice => choice.value))
        : choices.find(choice => choice.value === preferred)?.value ?? choices[0]?.value
    const disabled = choices.length < 2 || helpers.isFieldDisabled(FIELD, context)
    const help = context.isContextMaxForced && choices.length > 1 ? helpers.getFieldHelpText(FIELD, context) : null
    return { choices, selected, configured, loading, disabled, help }
}
