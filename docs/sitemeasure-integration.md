# SiteMeasure integration

## Verified source format

SiteMeasure's `src/app.ts` exports via `src/data/project-files.ts` (`serializeProject`, `projectFilename`). A `*.sitemeasure.json` single-project file is an object with `format: "sitemeasure-project"`, `formatVersion: 1`, `exportedAt`, `applicationVersion`, and a `project` object with `schemaVersion: 1`. The separate `sitemeasure-backup` format (plural `projects`) is not accepted. The 20 MiB limit for a single export matches SiteMeasure.

The domain model is in `src/domain/models.ts`, validation in `src/data/schema.ts`, and geometry conventions in `src/geometry.ts`, `src/editor/floor-plan-editor.ts`, and `src/reports/room-visualization.ts`. A real local export was inspected without copying it into this repository. It contains nine rooms, split openings, omitted heights, and some endpoint/measurement discrepancies. Tests use synthetic fixtures.

| Source | Interpretation |
| --- | --- |
| `project.buildings[].floors[].rooms[]` | Explicit hierarchy with IDs; `floor.level` is an ordinal, not an elevation. |
| `room.points[]` | Ordered room polygon, implicitly closed; coordinates are meters regardless of the `preferredUnits` display setting. |
| `room.walls[]` | Room-local wall segments with endpoints and thickness in meters. Optional `lengthMeters` is a measurement override, not necessarily the endpoint distance; both are retained. |
| `room.heightMeters` | Optional. SiteMeasure displays 2.7 m if absent; SiteHeat marks it as missing, not measured. |
| `room.doors[]`, `room.windows[]` | An unsplit opening is measured from `wall.start` along the wall. With `rightWallId`, there is a gap from the first segment's end to the right segment's start. The serialized offset then need not be local to either segment; the gap determines the position and is checked against the declared width. |
| Opening heights | Optional; SiteMeasure renders 2.1 m for a missing door height and 1.2 m for a missing window height. Its 0.9 m window sill is a display convention, not an exported measurement. SiteHeat does not substitute these values. |

## Import and validation

Use **Import project** to preview SiteMeasure geometry by room. SiteHeat preserves source axes (+X right, +Y down in the 2D preview) and does not assume shared room origins, floor elevations, geographic orientation, or exterior wall assignments. Room outlines, wall segments and door/window spans are drawn independently so disagreements remain visible. The importer reports geometry issues by room. Invalid points, IDs, dimensions or opening references prevent those individual records from being used in the preview. Topology issues do not prevent saving a reference, but the geometry is not used for heat-loss calculations.

Confirmation saves the preview model and original JSON text with its filename inside a new SiteHeat project (including in subsequent JSON backups). The attachment may include private photos, addresses or notes; it stays local unless exported. The 3D workspace takes explicit floor elevations, room XY offsets and rotations, and missing room/opening heights and window sills. Openings cut the host wall; incomplete walls are omitted. Thermal inputs are entered separately: imported rooms are not automatically converted to zones, and walls are not assumed to be exterior.
