import { createGlobalState, useLocalStorage } from '@vueuse/core'

// A separate device key lets all connected tabs follow opt-in changes without
// overwriting unrelated preferences in each tab's settings snapshot.
export const useDesktopActivitySetting = createGlobalState(() =>
    useLocalStorage('twicc-agent-desktop-activity', false, { writeDefaults: false }))
