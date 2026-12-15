import { ref } from 'vue'

/**
 * Which pace the quota popover's status gauge shows: 'window' (the whole quota window),
 * 'long' or 'short' (the recent windows). Shared by every popover, kept while the page is open.
 */
export const selectedPace = ref('window')
