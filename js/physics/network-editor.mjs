export function removeNetworkZone(settings, index) {
  return {
    ...settings,
    zones: settings.zones.filter((_, i) => i !== index),
    links: settings.links.filter(link => link.a !== index && link.b !== index).map(link => ({
      ...link, a: Number.isInteger(link.a) && link.a > index ? link.a - 1 : link.a,
      b: Number.isInteger(link.b) && link.b > index ? link.b - 1 : link.b,
    })),
  };
}

export function mountNetworkEditor(parent, t, read, write, designLoss, geometryLoss) {
  const root = document.createElement("details");
  parent.append(root);
  const element = (host, tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    host.append(node);
    return node;
  };
  element(root, "summary", t("networkEditor"));
  element(root, "p", t("networkEditorNote")).className = "section-note";
  const status = element(root, "p");
  status.setAttribute("role", "status");
  const body = element(root, "div");
  let settings;
  function refresh() {
    body.replaceChildren();
    status.textContent = "";
    try {
      settings = read();
      if (!settings || typeof settings !== "object" ||
          !Array.isArray(settings.zones) || !Array.isArray(settings.links) ||
          [...settings.zones, ...settings.links].some(item => !item || typeof item !== "object" || Array.isArray(item)) ||
          settings.zones.some(zone => zone.solarWindows !== undefined &&
            (!Array.isArray(zone.solarWindows) || zone.solarWindows.some(item => !item || typeof item !== "object" || Array.isArray(item))))) {
        throw new Error("invalidSimulation");
      }
      render();
    } catch (error) {
      status.textContent = t("networkEditorInvalid");
      if (!(error instanceof SyntaxError) && error.message !== "invalidSimulation") console.error(error);
    }
  }
  function render() {
    body.replaceChildren();
    const update = next => {
      if (!write(next)) {
        status.textContent = t("networkEditorBusy");
        return false;
      }
      settings = next;
      status.textContent = "";
      return true;
    };
    const button = (host, key, action) => {
      const node = element(host, "button", t(key));
      node.type = "button";
      node.className = "button button-secondary";
      node.addEventListener("click", action);
      return node;
    };
    const field = (host, key, original, apply, type = "number") => {
      const label = element(host, "label", t(key));
      label.className = "field";
      const input = element(label, "input");
      input.type = type;
      if (type === "number") input.step = "any";
      input.value = original ?? "";
      input.addEventListener("change", () => {
        const value = type === "text" ? input.value : Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;
        if (!apply(value)) input.value = original ?? "";
      });
      return input;
    };
    const grid = host => {
      const node = element(host, "div");
      node.className = "field-grid";
      return node;
    };
    const period = grid(body);
    for (const key of ["outdoor", "hours", "stepMinutes", "offHours"]) {
      field(period, `network_${key}`, settings[key], value => update({ ...settings, [key]: value }));
    }
    settings.zones.forEach((zone, index) => {
      const box = element(body, "fieldset");
      element(box, "legend", `${t("zoneName")} ${index + 1}`);
      const fields = grid(box);
      const set = (key, value) => update({
        ...settings, zones: settings.zones.map((item, i) => i === index ? { ...item, [key]: value } : item),
      });
      field(fields, "zoneName", zone.name, value => set("name", value), "text");
      const controls = {};
      for (const key of ["capacity", "loss", "initial", "target", "coolTarget", "heat", "cool", "gains", "cop"]) {
        controls[key] = field(fields, `network_${key}`, zone[key], value => set(key, value));
      }
      button(box, "networkUseLoss", () => {
        const value = designLoss();
        if (!Number.isFinite(value)) {
          status.textContent = t("networkNeedsLoss");
          return;
        }
        if (set("loss", value)) controls.loss.value = value;
      });
      if (geometryLoss) {
        const envelope = element(box, "details");
        element(envelope, "summary", t("networkGeometryLoss"));
        element(envelope, "p", t("networkGeometryNote")).className = "section-note";
        const airChanges = field(envelope, "airChanges", zone.envelopeAirChanges, value => set("envelopeAirChanges", value));
        airChanges.min = 0;
        const output = element(envelope, "p");
        output.setAttribute("role", "status");
        button(envelope, "networkCopyGeometryLoss", () => {
          try {
            const value = geometryLoss(index + 1, airChanges.valueAsNumber);
            if (set("loss", value)) {
              controls.loss.value = value;
              output.textContent = t("networkGeometryCopied");
            }
          } catch (error) {
            output.textContent = t(error.message);
          }
        });
      }
      const windows = zone.solarWindows ?? [];
      windows.forEach((window, i) => {
        const glazing = element(box, "fieldset");
        element(glazing, "legend", `${t("networkSolarWindow")} ${i + 1}`);
        const glazingFields = grid(glazing);
        for (const [key, label] of [["azimuth", "networkSolarAzimuth"], ["area", "glassArea"], ["shgc", "shgc"], ["shading", "shading"]]) {
          field(glazingFields, label, window[key], value => set("solarWindows",
            settings.zones[index].solarWindows.map((item, j) => i === j ? { ...item, [key]: value } : item)));
        }
        button(glazing, "networkRemoveWindow", () => {
          if (set("solarWindows", settings.zones[index].solarWindows.filter((_, j) => j !== i))) render();
        });
      });
      button(box, "networkAddWindow", () => {
        if (set("solarWindows", [...(settings.zones[index].solarWindows ?? []), {}])) render();
      }).disabled = windows.length >= 64;
      button(box, "networkRemoveZone", () => {
        if (update(removeNetworkZone(settings, index))) render();
      }).disabled = settings.zones.length === 1;
    });
    button(body, "networkAddZone", () => {
      if (update({ ...settings, zones: [...settings.zones, {}] })) render();
    }).disabled = settings.zones.length >= 24;
    settings.links.forEach((link, index) => {
      const box = element(body, "fieldset");
      element(box, "legend", `${t("networkLink")} ${index + 1}`);
      const fields = grid(box);
      const set = (key, value) => update({
        ...settings, links: settings.links.map((item, i) => i === index ? { ...item, [key]: value } : item),
      });
      for (const key of ["a", "b"]) {
        const label = element(fields, "label", t(`network_${key}`));
        label.className = "field";
        const select = element(label, "select");
        select.add(new Option(t("networkSelectZone"), ""));
        settings.zones.forEach((_, i) => select.add(new Option(`${t("zoneName")} ${i + 1}`, i)));
        select.value = link[key] ?? "";
        select.addEventListener("change", () => {
          if (!set(key, select.value === "" ? null : Number(select.value))) select.value = link[key] ?? "";
        });
      }
      field(fields, "network_h", link.h, value => set("h", value));
      button(box, "networkRemoveLink", () => {
        if (update({ ...settings, links: settings.links.filter((_, i) => i !== index) })) render();
      });
    });
    button(body, "networkAddLink", () => {
      if (update({ ...settings, links: [...settings.links, {}] })) render();
    }).disabled = settings.zones.length < 2;
  }
  root.addEventListener("toggle", () => { if (root.open) refresh(); });
  return () => { if (root.open) refresh(); };
}
