// Age of a model, from the ``release_date`` of its registry entry. The unit is
// chosen so that neighbouring models compare easily: days under 14 days, weeks
// under 26 weeks, then months.
const DAY_MS = 24 * 60 * 60 * 1000
const WEEKS_FROM_DAYS = 14
const MONTHS_FROM_DAYS = 26 * 7

/**
 * @param {string|null|undefined} releaseDate  ISO day string ("2026-09-22").
 * @param {string} today                       ISO day string, in local time.
 * @returns {{ unit: 'day'|'week'|'month', count: number }|null} null without a
 *   release date. A date still ahead (a time zone behind the release) is 0 days.
 */
export function modelAge(releaseDate, today) {
    if (!releaseDate) return null
    // Both parse as UTC midnights, so a daylight saving change never costs a day.
    const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(releaseDate)) / DAY_MS))
    if (days < WEEKS_FROM_DAYS) return { unit: 'day', count: days }
    if (days < MONTHS_FROM_DAYS) return { unit: 'week', count: Math.floor(days / 7) }
    const [y1, m1, d1] = releaseDate.split('-').map(Number)
    const [y2, m2, d2] = today.split('-').map(Number)
    return { unit: 'month', count: (y2 - y1) * 12 + m2 - m1 - (d2 < d1 ? 1 : 0) }
}
