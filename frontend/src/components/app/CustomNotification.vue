<script setup>
/**
 * CustomNotification - A toast notification component that mirrors Notivue's
 * built-in Notification component but allows rich HTML content in the message area.
 *
 * Uses the exact same CSS classes, structure, icons, and theming as Notivue's
 * Notification component so it looks identical. The only difference is that
 * instead of rendering the message as plain text in a <p>, it provides a slot
 * for arbitrary content.
 *
 * Usage (via useToast):
 *   toast.custom(MyComponent, { title: 'Done', type: 'success', props: { ... } })
 *
 * Or with raw HTML:
 *   toast.custom(null, { title: 'Done', type: 'success', html: '<strong>Bold</strong> text' })
 */
import { shallowRef, ref, watch, computed, onMounted, onBeforeUnmount } from 'vue'
import { filledIcons } from 'notivue'
import { notificationHistory } from '../../composables/notificationHistory.js'

const props = defineProps({
    item: {
        type: Object,
        required: true,
    },
    title: {
        type: String,
        default: null,
    },
    theme: {
        type: Object,
        default: () => ({}),
    },
    icons: {
        type: Object,
        default: () => filledIcons,
    },
    hideClose: {
        type: Boolean,
        default: false,
    },
    closeAriaLabel: {
        type: String,
        default: null,
    },
})

// Reactive icon based on notification type (mirrors Notivue's behavior)
const Icon = shallowRef(props.icons[props.item.type])
watch(
    () => props.item.type,
    (t) => (Icon.value = props.icons[t]),
    { flush: 'sync' },
)
const CloseIcon = props.icons.close

const displayTitle = computed(() => props.title ?? props.item.title)
const hasTitle = computed(() => Boolean(displayTitle.value))

// Access the content component and its props from item.props (set by useToast)
const contentComponent = computed(() => props.item.props?.content)
const contentProps = computed(() => props.item.props?.contentProps || {})
const contentHtml = computed(() => props.item.props?.html)

// Merge theme with optional style overrides from item.props (e.g. --nv-width)
const mergedStyle = computed(() => ({
    ...props.theme,
    ...props.item.props?.style,
}))

const secondsRemaining = ref(null)
const initialSeconds = ref(null)
const messageRef = ref(null)
const actionTarget = shallowRef(null)
let actionObserver = null
let dismissalTimer = null
let countdownTimer = null

function cancelDismissal() {
    clearTimeout(dismissalTimer)
    clearTimeout(countdownTimer)
    dismissalTimer = null
    countdownTimer = null
    secondsRemaining.value = null
}

function startDismissal() {
    cancelDismissal()
    const duration = props.item.props?.dismissAfter
    initialSeconds.value = Number.isFinite(duration) && duration > 0 ? Math.ceil(duration / 1000) : null
    if (initialSeconds.value === null) return
    const deadline = Date.now() + duration
    // Wake only when the displayed second changes, including a fractional first second.
    const updateCountdown = () => {
        const remaining = Math.max(0, deadline - Date.now())
        secondsRemaining.value = Math.ceil(remaining / 1000)
        if (remaining > 1000) countdownTimer = setTimeout(updateCountdown, remaining % 1000 || 1000)
    }
    updateCountdown()
    dismissalTimer = setTimeout(() => {
        secondsRemaining.value = 0
        props.item.props?.markAutoClear?.()
        props.item.clear()
    }, duration)
}

// A localized message can get a new item object on re-render. Restart only
// when the keyed timer bar also restarts, never on an unrelated update.
watch([() => props.item.id, () => props.item.createdAt], startDismissal, { immediate: true })
onBeforeUnmount(cancelDismissal)

function findActionTarget() {
    const target = messageRef.value?.querySelector(
        '.session-toast-actions, .peer-toast-actions, .upload-toast-actions, .provider-auth-toast-actions, .mcp-toast-actions, .tip-footer',
    ) || null
    if (target !== actionTarget.value) actionTarget.value = target
}

onMounted(() => {
    findActionTarget()
    actionObserver = new MutationObserver(findActionTarget)
    if (messageRef.value) actionObserver.observe(messageRef.value, { childList: true, subtree: true })
})
onBeforeUnmount(() => actionObserver?.disconnect())

function addressNotification() {
    notificationHistory.readOne(props.item.props?.notificationId)
}

function onPointerEnter(event) {
    addressNotification()
    if (event.pointerType !== 'touch') cancelDismissal()
}
</script>

<template>
    <div
        class="Notivue__notification"
        :data-notivue="item.type"
        :data-notivue-has-title="hasTitle"
        :style="mergedStyle"
        @pointerenter="onPointerEnter"
        @focusin="addressNotification"
        @pointerdown.capture="addressNotification"
        @click.capture="addressNotification"
    >
        <!-- Icon -->
        <template v-if="Icon">
            <component
                :is="Icon"
                v-if="typeof Icon === 'object'"
                class="Notivue__icon"
                aria-hidden="true"
            />
            <div v-else-if="typeof Icon === 'string'" class="Notivue__icon" aria-hidden="true">
                {{ Icon }}
            </div>
        </template>

        <!-- Content -->
        <div
            class="Notivue__content"
            :aria-live="item.ariaLive"
            :role="item.ariaRole"
            aria-atomic="true"
        >
            <!-- Title (same as Notivue: plain text in h3) -->
            <h3 v-if="displayTitle" class="Notivue__content-title" v-text="displayTitle" />
            <!-- Keep Notivue's enter/leave animation handlers separate from the timer. -->
            <div v-if="hasTitle || initialSeconds !== null"
                :key="item.id + ':' + item.createdAt"
                class="notification-timer" aria-hidden="true"
                :class="{ running: secondsRemaining !== null }"
                :style="secondsRemaining === null ? null : {
                    animationDuration: item.props.dismissAfter + 'ms',
                    '--remaining': secondsRemaining / initialSeconds,
                }"
                @animationend.stop
            ></div>

            <!-- Rich content area: slot, component, HTML, or fallback to plain message -->
            <div ref="messageRef" class="Notivue__content-message">
                <slot>
                    <component
                        v-if="contentComponent"
                        :is="contentComponent"
                        v-bind="contentProps"
                        :item="item"
                    />
                    <div v-else-if="contentHtml" v-html="contentHtml" />
                    <template v-else>{{ item.message }}</template>
                </slot>
            </div>
            <div class="notification-actions" :class="{ 'has-inline-target': actionTarget }">
                <Teleport :to="actionTarget || 'body'" :disabled="!actionTarget">
                    <wa-button v-if="!hideClose && !item.props?.persistent && CloseIcon && item.type !== 'promise'"
                        size="small" appearance="outlined" class="notification-dismiss" @click="item.clear">
                        <span class="notification-dismiss-label">
                            <span v-if="initialSeconds !== null" class="notification-dismiss-measure" aria-hidden="true">
                                {{ $t('session.questions.dismiss') }} ({{ initialSeconds }})
                            </span>
                            <span>{{ $t('session.questions.dismiss') + (secondsRemaining === null ? '' : ` (${secondsRemaining})`) }}</span>
                        </span>
                    </wa-button>
                </Teleport>
            </div>
        </div>

        <!-- Close button -->
        <button
            v-if="!hideClose && !item.props?.persistent && CloseIcon && item.type !== 'promise'"
            class="Notivue__close"
            :aria-label="closeAriaLabel ?? $t('common.actions.close')"
            type="button"
            tabindex="-1"
            @click="item.clear"
        >
            <component
                :is="CloseIcon"
                v-if="typeof CloseIcon === 'object'"
                class="Notivue__close-icon"
            />
            <div v-else-if="typeof CloseIcon === 'string'" aria-hidden="true">
                {{ CloseIcon }}
            </div>
        </button>
    </div>
</template>

<style scoped>
/* Ensure the content area respects the notification's max-width
   so that children (like session toast rows) can truncate properly.
   The flex chain (notification → content → message) needs min-width: 0
   at each level to allow text-overflow: ellipsis to work. */
.Notivue__content {
    min-width: 0;
}
.Notivue__content-title {
    margin-bottom: 0;
    padding-bottom: var(--nv-spacing);
}
.notification-timer {
    height: 1px;
    margin-bottom: var(--nv-spacing);
    background: var(--nv-accent, var(--nv-global-accent));
    transform-origin: left;
}
.notification-timer.running {
    animation: drain linear forwards;
}
@keyframes drain {
    from { transform: scaleX(1); }
    to { transform: scaleX(0); }
}
/* Override the animated transform without restarting the clock if the
   preference changes while this notification is visible. */
:root.reduce-motion .notification-timer.running {
    transform: scaleX(var(--remaining)) !important;
}
.Notivue__content-message {
    overflow: hidden;
    white-space: normal;
}
.notification-actions:not(.has-inline-target) {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--wa-space-s);
}

/* Size to the initial countdown while centering the visible label at every tick
   and after hover removes the number. Use equal-width digits for the reserve. */
.notification-dismiss-label {
    display: inline-grid;
    font-variant-numeric: tabular-nums;
    text-align: center;
}
.notification-dismiss-label > span {
    grid-area: 1 / 1;
}
.notification-dismiss-measure {
    visibility: hidden;
}
</style>
