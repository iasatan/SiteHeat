import { buildScene, initializeLayout, planRooms, sensorPosition, updateFloorElevations } from "./model.mjs";
import { exteriorAreas } from "./envelope.mjs";

export function mountBuilding(container, project, t, changed, addExterior) {
  container.replaceChildren();
  if (!project.building.siteMeasureGeometry) return;
  const rooms = planRooms(project.building.siteMeasureGeometry);
  const layout = project.building.layout ??= { floors: {}, rooms: {} };
  if (initializeLayout(rooms, layout)) changed();
  const options = (items, label) => {
    const select = document.createElement("select");
    for (const [value, name] of items) select.add(new Option(name, value));
    return field(label, select);
  };
  function field(label, control) {
    const wrap = document.createElement("label");
    wrap.className = "field";
    wrap.append(label, control);
    return { wrap, control };
  }
  function number(label, value, apply, min) {
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    if (min !== undefined) input.min = min;
    input.value = value ?? "";
    input.addEventListener("change", () => {
      if (!input.validity.valid) return input.reportValidity();
      apply(input.value === "" ? null : input.valueAsNumber);
      changed();
      rebuild();
    });
    return field(label, input).wrap;
  }
  const choose = options(rooms.map(({ key, room, floor, building }) => [key, `${building.name} / ${floor.name} / ${room.name}`]), t("smRoom"));
  const floorFilter = options([["", t("allFloors")], ...new Map(rooms.map(r => [r.floorKey, `${r.building.name} / ${r.floor.name}`]))], t("floorVisibility"));
  const panel = document.createElement("div");
  panel.className = "field-grid";
  const wallFields = document.createElement("div");
  wallFields.className = "field-grid";
  const openingFields = document.createElement("div");
  openingFields.className = "field-grid";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const inspector = document.createElement("p");
  inspector.setAttribute("role", "status");
  const toolbar = document.createElement("div");
  toolbar.className = "button-row scene-tools";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("building-scene");
  svg.setAttribute("viewBox", "0 0 720 420");
  svg.setAttribute("aria-label", t("model3D"));
  container.append(choose.wrap, panel, wallFields, openingFields, toolbar, status, svg, inspector);
  toolbar.append(floorFilter.wrap);
  let angle = Math.PI / 4, pitch = 0.62, zoom = 1, panX = 0, panY = 0;
  let ceilings = false, transparent = false, isolated = false, exploded = false;
  let selection = null, scene, drag;
  let temperatures = null;
  function button(label, action) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "button button-secondary";
    node.textContent = label;
    node.addEventListener("click", () => { action(); draw(); });
    toolbar.append(node);
  }
  button("↶", () => angle -= Math.PI / 12);
  button("↷", () => angle += Math.PI / 12);
  button("+", () => zoom = Math.min(8, zoom * 1.2));
  button("−", () => zoom = Math.max(0.2, zoom / 1.2));
  button(t("ceilingVisibility"), () => ceilings = !ceilings);
  button(t("wallTransparency"), () => transparent = !transparent);
  button(t("roomIsolation"), () => isolated = !isolated);
  button(t("explodeFloors"), () => exploded = !exploded);
  button(t("restoreRoomPositions"), () => {
    if (!window.confirm(t("restoreRoomPositionsConfirm"))) return;
    if (initializeLayout(rooms, layout, { resetPositions: true })) changed();
    fields();
    rebuild();
  });
  button(t("autoFloorElevations"), () => {
    if (!window.confirm(t("autoFloorElevationsConfirm"))) return;
    for (const { floorKey } of rooms) layout.autoFloors[floorKey] = true;
    updateFloorElevations(rooms, layout);
    fields();
    changed();
    rebuild();
  });
  floorFilter.control.addEventListener("change", draw);
  function persist() { project.building.layout = layout; }
  function fields() {
    const { key, floorKey, room } = rooms.find(r => r.key === choose.control.value);
    const placement = layout.rooms[key] ??= { x: null, y: null, angle: null, height: null, openings: {} };
    const update = key => value => { placement[key] = value; persist(); };
    panel.replaceChildren(
      number(t("floorElevation"), layout.floors[floorKey], value => {
        layout.autoFloors[floorKey] = value === null;
        layout.floors[floorKey] = value;
        updateFloorElevations(rooms, layout);
        persist();
        fields();
      }),
      number(t("roomX"), placement.x, update("x")),
      number(t("roomY"), placement.y, update("y")),
      number(t("roomAngle"), placement.angle, update("angle")),
      number(t("roomHeight"), placement.height ?? room.heightM, value => {
        update("height")(value);
        updateFloorElevations(rooms, layout);
        fields();
      }, 0.001),
      number(t("observedZone"), placement.zone, update("zone"), 1),
    );
    openingFields.replaceChildren();
    wallFields.replaceChildren();
    if (room.walls.length) {
      const wall = options(room.walls.map(w => [w.id, w.id]), t("boundaryName"));
      if (selection?.key === key && room.walls.some(w => w.id === selection.wallId)) wall.control.value = selection.wallId;
      function updateWallField() {
        wallFields.replaceChildren(wall.wrap);
        const current = room.walls.find(w => w.id === wall.control.value);
        const wallKey = JSON.stringify(current.id);
        wallFields.append(number(t("wallThickness"), placement.walls?.[wallKey] ?? current.thicknessM, value => {
          (placement.walls ??= {})[wallKey] = value;
          persist();
        }, 0.001));
        const add = document.createElement("button");
        add.type = "button";
        add.className = "button button-secondary";
        add.textContent = t("addExterior");
        add.addEventListener("click", () => {
          try {
            addExterior(key, room.name, exteriorAreas(room, current.id, placement));
            inspector.textContent = t("exteriorAdded");
          } catch (error) {
            inspector.textContent = t(error.message);
          }
        });
        wallFields.append(add);
      }
      wall.control.addEventListener("change", updateWallField);
      updateWallField();
    }
    for (const o of room.openings) {
      const update = key => value => {
        const setting = Object.hasOwn(placement.openings, o.id) ? placement.openings[o.id] : {};
        Object.defineProperty(placement.openings, o.id, { value: { ...setting, [key]: value }, configurable: true, enumerable: true, writable: true });
        persist();
      };
      const name = `${t(o.kind)} ${o.id}`;
      openingFields.append(number(`${name} · ${t("roomHeight")}`, placement.openings[o.id]?.height ?? o.heightM, update("height"), 0.001));
      if (o.kind === "window") openingFields.append(number(`${name} · ${t("windowSill")}`, placement.openings[o.id]?.sill ?? o.sillM, update("sill"), 0));
    }
  }
  choose.control.addEventListener("change", () => { fields(); draw(); });
  function rebuild() {
    scene = buildScene(rooms, layout);
    status.textContent = `${t("unresolved3D")}: ${scene.unresolved.length}`;
    draw();
  }
  function draw() {
    svg.replaceChildren();
    const visible = f => (!isolated || f.key === choose.control.value) &&
      (!floorFilter.control.value || f.floorKey === floorFilter.control.value);
    const projectPoint = ([x, y, z], floor) => {
      const forward = x * Math.sin(angle) + y * Math.cos(angle);
      const up = z + (exploded ? floor.level * 2 : 0);
      return [x * Math.cos(angle) - y * Math.sin(angle), forward * Math.sin(pitch) - up * Math.cos(pitch),
        forward * Math.cos(pitch) + up * Math.sin(pitch)];
    };
    const projected = scene.faces.filter(f => (ceilings || f.kind !== "ceiling") && visible(f)).map(face => {
      const floor = rooms.find(r => r.floorKey === face.floorKey).floor;
      const points = face.points.map(point => projectPoint(point, floor));
      return { ...face, points, depth: points.reduce((sum, p) => sum + p[2], 0) / points.length };
    });
    if (!projected.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const face of projected) for (const [x, y] of face.points) {
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    const scale = zoom * Math.min(650 / Math.max(maxX - minX, 0.01), 350 / Math.max(maxY - minY, 0.01));
    const screen = ([x, y]) => [360 + panX + (x - (minX + maxX) / 2) * scale, 210 + panY + (y - (minY + maxY) / 2) * scale];
    for (const face of projected.sort((a, b) => a.depth - b.depth)) {
      const polygon = document.createElementNS(svg.namespaceURI, "polygon");
      polygon.setAttribute("points", face.points.map(point => screen(point).join(",")).join(" "));
      const zone = layout.rooms[face.key]?.zone;
      const temperature = Number.isInteger(zone) ? temperatures?.[zone - 1] : undefined;
      const hue = Math.min(240, Math.max(0, (30 - temperature) / 20 * 240));
      polygon.setAttribute("fill", Number.isFinite(temperature) ? `hsl(${hue} 65% 68%)` :
        face.kind === "wall" ? "#dce6e8" : "#8bc7b7");
      polygon.setAttribute("stroke", "#58727d");
      if (face.kind === "wall" && transparent) polygon.setAttribute("opacity", "0.33");
      if (selection?.key === face.key && selection.wallId === face.wallId) polygon.setAttribute("fill", "#ffc578");
      polygon.addEventListener("click", () => {
        if (drag?.moved) return;
        selection = face;
        choose.control.value = face.key;
        fields();
        const room = rooms.find(r => r.key === face.key).room;
        const wall = room.walls.find(w => w.id === face.wallId);
        inspector.textContent = wall ? `${room.name} · ${t("boundaryName")} ${wall.id} · ${wall.lengthM.toFixed(2)} m` : room.name;
        draw();
      });
      svg.append(polygon);
    }
    (project.analysis?.sensors ?? []).forEach((sensor, i) => {
      const room = rooms.find(r => r.key === sensor.placement?.roomKey);
      if (!room || !visible(room)) return;
      const position = sensorPosition(room, layout, sensor.placement);
      if (!position) return;
      const [x, y] = screen(projectPoint(position, room.floor));
      const mark = document.createElementNS(svg.namespaceURI, "circle");
      const title = document.createElementNS(svg.namespaceURI, "title");
      const reading = sensor.measurements.at(-1);
      const label = sensor.name.trim() || `${t("sensorName")} ${i + 1}`;
      title.textContent = reading
        ? `${label} · ${new Date(reading.time).toISOString()} · ${reading.temperatureC ?? "—"} °C · ${reading.humidity ?? "—"}%` : label;
      mark.setAttribute("cx", x); mark.setAttribute("cy", y); mark.setAttribute("r", 6);
      mark.setAttribute("fill", "#172b3a"); mark.setAttribute("stroke", "white");
      mark.setAttribute("role", "img"); mark.setAttribute("aria-label", title.textContent);
      mark.append(title);
      svg.append(mark);
    });
  }
  svg.addEventListener("pointerdown", event => {
    drag = { x: event.clientX, y: event.clientY, moved: false, pan: event.shiftKey || event.button === 1 };
  });
  svg.addEventListener("pointermove", event => {
    if (!drag || !event.buttons) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag = { ...drag, x: event.clientX, y: event.clientY, moved: true };
    if (drag.pan) { panX += dx; panY += dy; }
    else { angle += dx * 0.01; pitch = Math.max(0.1, Math.min(1.45, pitch + dy * 0.01)); }
    draw();
  });
  fields();
  rebuild();
  return { showFrame: frame => { temperatures = frame; draw(); }, refresh: draw };
}
