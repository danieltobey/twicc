// Loads every style layer stylesheet of this folder (one file per layer, see
// utils/styleLayers.js). Imported by main.js after the app's other global styles, so the
// layers come last in the cascade. Each file only matches under its root class, so a loaded
// layer costs nothing until it is turned on.
import.meta.glob('./*.css', { eager: true })
