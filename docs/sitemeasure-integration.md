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
| Opening heights | Optional; SiteMeasure renders 2.1 m for a missing door height and 1.2 m for a missing window height. SiteHeat uses those values for geometry and opening-area estimates only when the exported height is omitted; they are display defaults, not measured values. Review them in the 3D editor before adding exterior areas to the load calculator. An exported window `sillHeightMeters` is the sill height above the floor and is used by SiteHeat. |

## Import and validation

Use **Import project** to preview SiteMeasure geometry by room. SiteHeat preserves source axes (+X right, +Y down in the 2D preview) and the shared room coordinates within a building, but does not assume floor elevations, geographic orientation, or exterior wall assignments. Room outlines, wall segments and door/window spans are drawn independently so disagreements remain visible. The importer reports geometry issues by room. Invalid points, IDs, dimensions or opening references prevent those individual records from being used in the preview. Topology issues do not prevent saving a reference, but the geometry is not used for heat-loss calculations.

Confirmation saves the preview model and original JSON text with its filename inside a new SiteHeat project (including in subsequent JSON backups). The attachment may include private photos, addresses or notes; it stays local unless exported. The 3D workspace preserves room positions across each building's floors and separates different buildings. It places each successive imported level above the preceding level's greatest room height plus 0.3 m. The imported level nearest zero is the elevation reference; missing ordinal levels are not interpolated. If any height on a level is missing, dependent automatic elevations remain unresolved until it is supplied. This is an editable starting layout, not a survey: generated offsets and elevations can be edited, and clearing an elevation restores automatic calculation. Existing room placements are preserved; use **Restore imported room positions** to replace their offsets and rotations, including layouts created by older versions. Existing elevations are preserved; use **Recalculate floor elevations automatically** to replace them. Missing room/opening heights and window sills still require review. Openings cut the host wall; incomplete walls are omitted.

Select a verified exterior wall and choose **Add selected wall as exterior** to add its net opaque surface and separate door/window areas to the single-zone design-load table. The calculator uses drawn segment lengths, not optional measured overrides. Apertures represented as gaps are added to gross wall area before subtraction, so they are counted exactly once. Areas of newly added rows update automatically after geometry edits; unresolved geometry clears the areas until corrected. Older copied rows remain editable snapshots: remove all rows for a wall group and add it again to enable automatic updates. Check imported geometry warnings and enter U-values for each surface. Classification is manual; do not classify both room-side representations of a shared wall as exterior.

## Sensor markers

In **Sensor observations**, select a sensor and a placed room, then enter X and Y in the original room coordinates and height above the floor. The position follows room rotation and floor elevation. Points outside the room are rejected; markers are hidden if a later geometry edit makes the point invalid. Markers respect floor visibility and room isolation and show the latest imported observation. Placement does not change the sensor's independent simulation-zone assignment.
