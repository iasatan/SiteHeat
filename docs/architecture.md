# Architecture

SiteHeat currently uses native HTML, CSS, and browser ES modules with no build step or runtime framework. GitHub Pages can serve the files directly.

- `js/core/project.mjs` owns the versioned project shape and validation.
- `js/import/` normalizes SiteMeasure exports and renders a room-by-room 2D preview.
- `js/storage/project-store.mjs` stores projects in IndexedDB.
- `js/physics/heat-loss.mjs` performs UI-independent steady-state calculations in SI units.
- `js/app.mjs` connects the form, saved-project selection, local persistence, translation files, and calculations.
- `service-worker.js` precaches the static application shell for repeat/offline access.

The design-load calculator remains a separate single-zone check. The engineering workbench uses explicit multi-zone network inputs, runs the solver in a cancellable module worker, and stores configuration, separate sensor series with passive fits, and named scenario totals per project. Older backups with a single sensor are migrated on opening. It does not infer thermally active boundaries or room-to-zone assignments from imported lines. The 3D view uses an orthographic projection of polygon faces using SVG, with a simple depth sort rather than a GPU depth buffer, so overlapping geometry can occlude incorrectly.

To deploy from a GitHub repository, enable **Settings → Pages → Source → GitHub Actions** and run the Pages workflow on `main`. The workflow tests the modules and uploads runtime assets as static files. No hosted instance is provisioned by the workflow file alone. Run unit tests locally with `node --test`. Serve via HTTPS or localhost to enable the service worker. Increment its versioned cache name when publishing changed assets.

The [official eWeLink v2 developer guide](https://github.com/CoolKit-Technologies/eWeLink-API/blob/main/en/DeveloperGuideV2.md) describes signing with an app secret. SiteHeat does not embed secrets or offer a direct authenticated integration. Device-specific history access was not verified; local CSV/JSON is the working path.
