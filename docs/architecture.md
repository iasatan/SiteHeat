# Architecture

SiteHeat currently uses native HTML, CSS, and browser ES modules with no build step or runtime framework. GitHub Pages can serve the files directly.

- `js/core/project.mjs` owns the versioned project shape and validation.
- `js/import/` normalizes SiteMeasure exports and renders a room-by-room 2D preview.
- `js/storage/project-store.mjs` stores projects in IndexedDB.
- `js/physics/heat-loss.mjs` performs UI-independent steady-state calculations in SI units.
- `js/app.mjs` connects the form, saved-project selection, local persistence, translation files, and calculations.
- `service-worker.js` precaches the static application shell for repeat/offline access.

Heat-loss analysis is limited to one thermal zone and manually entered planar external boundaries. The SiteMeasure preview is stored separately from thermal inputs; 3D rendering, multi-zone simulation, sensors, and related integrations remain future phases. Increment the versioned cache name in `service-worker.js` when shipping changed application assets so existing installations replace their cached shell.
