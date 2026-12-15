import { ref } from 'vue'

/**
 * Which pace the quota popover's status gauge (and the sidebar gauges) show, per period:
 * 'window' (the whole quota window), 'long' or 'short' (the recent windows). The two periods
 * are independent. Shared by every popover, kept while the page is open.
 */
export const selectedPace = ref({ 'five-hour': 'window', 'seven-day': 'window' })
