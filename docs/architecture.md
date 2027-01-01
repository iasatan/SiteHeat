# Architecture

SiteHeat uses native HTML, CSS, and browser ES modules without a runtime framework. The source files can be served directly for development; the Pages deployment uses a small Node.js build step.

- `js/core/project.mjs` owns the versioned project shape and validation.
- `js/import/` normalizes SiteMeasure exports and renders a room-by-room 2D preview.
- `js/storage/project-store.mjs` stores projects in IndexedDB.
- `js/physics/heat-loss.mjs` performs UI-independent steady-state calculations in SI units.
- `js/app.mjs` connects the form, saved-project selection, local persistence, translation files, and calculations.
- `service-worker.js` precaches the static application shell for repeat/offline access.

The design-load calculator remains a separate single-zone check. The engineering workbench uses explicit multi-zone network inputs, runs the solver in a cancellable module worker, and stores configuration, separate sensor series with passive fits, and named scenario totals per project. Older backups with a single sensor are migrated on opening. It does not infer thermally active boundaries or room-to-zone assignments from imported lines. The 3D view uses an orthographic projection of polygon faces using SVG, with a simple depth sort rather than a GPU depth buffer, so overlapping geometry can occlude incorrectly.

To deploy from a GitHub repository, enable **Settings → Pages → Source → GitHub Actions** and run the Pages workflow on `main`. The workflow tests the modules, builds into `public`, and uploads the static assets. No hosted instance is provisioned by the workflow file alone. Run unit tests locally with `node --test` and a local build with `node scripts/build.mjs`. Serve via HTTPS or localhost to enable the service worker.

`BASE_VERSION` in `js/version.mjs` is the sole application base version. Direct source use and builds without `SITEHEAT_BUILD_NUMBER` use `BASE_VERSION-dev`. The Pages workflow passes GitHub Actions `github.run_number` as `SITEHEAT_BUILD_NUMBER`; the build uses `major.minor.run_number`, replacing the base patch component. Run numbers increase per workflow, while reruns retain the original number; they are not a repository-wide sequence. CI builds require a positive build number. The generated module supplies the same application version to the footer and the optional top-level `applicationVersion` field of project exports. Existing project imports remain supported. This metadata does not change the project schema, IndexedDB version, or SiteMeasure formats.

The build also incorporates the application version into the service-worker cache name, so deployments install a fresh shell. Increment the source service worker's cache revision when changing assets, including for direct source deployments.

The [official eWeLink v2 developer guide](https://github.com/CoolKit-Technologies/eWeLink-API/blob/main/en/DeveloperGuideV2.md) describes signing with an app secret. SiteHeat does not embed secrets or offer a direct authenticated integration. Device-specific history access was not verified; local CSV/JSON is the working path.
