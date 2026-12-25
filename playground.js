"use strict";

const byId = id => document.getElementById(id);
const editor = byId("editor");
const logStore = new LocalLogStore();
let logName = "document-log.json";
let revision = 0;
function markChanged() {
  revision++;
  byId("modified").hidden = false;
}

function readSelection() {
  const { selectionStart: start, selectionEnd: end, selectionDirection } = editor;
  return selectionDirection === "backward" ? { dot:start, mark:end } : { dot:end, mark:start };
}
const rows = byId("events");
const tableWrap = document.querySelector(".tableWrap");
const buttons = [...document.querySelectorAll("[data-filter]")];
let method = "all";
let newestFirst = true;
const counts = Object.fromEntries(buttons.map(button => [button.dataset.filter, 0]));

function updatePosition() {
  const pos = editor.selectionDirection === "backward" ? editor.selectionStart : editor.selectionEnd;
  const before = editor.value.slice(0, pos);
  byId("position").textContent = "Ln " + before.split("\n").length + ", Col " + (pos - before.lastIndexOf("\n"));
}

function updateEditor() {
  const n = editor.value.length;
  const lines = editor.value.split("\n").length;
  byId("lines").textContent = Array.from({length: lines}, (_, i) => i + 1).join("\n");
  byId("count").textContent = n + (n === 1 ? " character" : " characters");
  byId("clearText").disabled = !n;
  updatePosition();
}

editor.addEventListener("scroll", () => {
  byId("lines").style.transform = "translateY(" + -editor.scrollTop + "px)";
});

function describe(entry) {
  if (entry.method === "mouseClicked") {
    return "X " + entry.mouseX + " px  ·  Y " + entry.mouseY + " px";
  }
  if ("inserted" in entry) {
    const changes = [];
    if (entry.removed) changes.push("Removed " + JSON.stringify(entry.removed));
    if (entry.inserted) changes.push("Inserted " + JSON.stringify(entry.inserted));
    return changes.join("  ·  ") || "No change";
  }
  if (entry.method === "caretUpdate") {
    return "Dot " + entry.dot + "  ·  Mark " + entry.mark;
  }
  if (entry.method === "scrollChange") {
    return "Top " + entry.scrollTop + " px  ·  Left " + entry.scrollLeft + " px";
  }
  if (!entry.code && !entry.key) return "keyCode " + entry.keyCode;
  const modifiers = ["Ctrl", "Alt", "Shift", "Meta"].filter(name => entry[name.toLowerCase() + "Key"]);
  const parts = [JSON.stringify(entry.key), entry.code, modifiers.join("+")];
  if (entry.repeat) parts.push("Repeat");
  if (entry.isComposing) parts.push("Composing");
  return parts.filter(Boolean).join("  ·  ");
}

function showRow(entry) {
  if (method !== "all" && entry.method !== method) return;
  const time = entry.when !== undefined ? ((entry.when - doc.startTime) / 1e9).toFixed(3) + " s"
    : new Date(entry.time).toTimeString().slice(0, 8) + entry.time.slice(19, 23);
  const offset = entry.offset ?? Math.min(entry.dot, entry.mark);
  const length = entry.length ?? Math.abs(entry.dot - entry.mark);
  const fields = [entry.id, time, entry.method, offset, length, describe(entry)];
  const query = byId("query").value.toLowerCase();
  if (query && !fields.some(value => String(value).toLowerCase().includes(query))) return;
  const row = rows.insertRow(newestFirst ? 0 : -1);
  fields.forEach((value, i) => {
    const cell = row.insertCell();
    if (i === 1) cell.title = entry.when !== undefined ? entry.when + " ns" : entry.time;
    if (i === 2) {
      // Only fixed method names are used for icons. User text is always plain text.
      const badge = document.createElement("span");
      badge.className = "badge " + value;
      badge.innerHTML = '<svg aria-hidden="true"><use href="#' + value + '"/></svg>';
      badge.append(value);
      cell.append(badge);
    } else {
      cell.textContent = value;
    }
  });
}

function updateControls() {
  for (const button of buttons) {
    button.querySelector("span").textContent = counts[button.dataset.filter];
    button.setAttribute("aria-pressed", method === button.dataset.filter);
  }
  byId("clearLog").disabled = !counts.all;
  byId("empty").hidden = !!rows.rows.length;
  byId("empty").textContent = counts.all ? "No matching events." : "Move the caret or type in the editor to record an event.";
}

function refresh() {
  rows.replaceChildren();
  doc.entries.forEach(showRow);
  tableWrap.scrollTop = 0;
  updateControls();
}

function resetLogView() {
  for (const name in counts) counts[name] = 0;
  for (const entry of doc.entries) {
    counts.all++;
    counts[entry.method]++;
  }
  method = "all";
  byId("query").value = "";
  refresh();
  updateEditor();
}

const doc = bindEditor(editor, entry => {
  markChanged();
  counts.all++;
  counts[entry.method]++;
  showRow(entry);
  updateControls();
  if ("inserted" in entry) updateEditor();
  else if (entry.method === "caretUpdate") updatePosition();
});

const dialect = byId("dialect");
doc.inputDialect = dialect.value;
dialect.onchange = () => { doc.inputDialect = dialect.value; };

// Use the same input path as the editor for the starter example.
doc.applyInput(0, 0, "The slow brown fox");
doc.applyInput(doc.text.length, 0, " jumps over the very lazy dog.");
doc.applyInput(4, 4, "quick");
doc.applyInput(doc.text.indexOf("very "), 5, "");
doc.applyInput(doc.text.length, 0, "\nThe dog keeps sleeping.");
editor.setSelectionRange(0, 0);
byId("modified").hidden = true;
updatePosition();

byId("clearText").onclick = () => {
  doc.remove(0, doc.text.length);
  editor.focus();
};
byId("clearLog").onclick = () => {
  const { dot, mark } = readSelection();
  doc.clearLog(dot, mark);
  resetLogView();
  markChanged();
};
buttons.forEach(button => button.onclick = () => {
  method = button.dataset.filter;
  refresh();
});
byId("query").oninput = refresh;
byId("sort").onclick = () => {
  newestFirst = !newestFirst;
  byId("sort").querySelector("span").textContent = newestFirst ? "↓" : "↑";
  byId("sort").parentElement.setAttribute("aria-sort", newestFirst ? "descending" : "ascending");
  refresh();
};

let timeout;
function notify(message) {
  clearTimeout(timeout);
  byId("notice").textContent = message;
  timeout = setTimeout(() => byId("notice").textContent = "", 2400);
}

function serialize() {
  const box = editor.getBoundingClientRect();
  const style = getComputedStyle(editor);
  const size = parseFloat(style.fontSize);
  const platform = navigator.userAgentData?.platform || navigator.platform;
  return ExperimentLog.encode(doc, readSelection(), {
    x: Math.round(box.x), y: Math.round(box.y),
    width: Math.round(box.width), height: Math.round(box.height),
    size: Math.round(size), spacing: Number((parseFloat(style.lineHeight) / size).toFixed(3)),
    font: style.fontFamily.split(",")[0].replace(/["']/g, ""),
    os: platform.startsWith("Linux") ? "Linux" : platform
  });
}
byId("viewJSON").onclick = () => {
  byId("jsonText").textContent = serialize();
  byId("jsonView").showModal();
};
byId("closeJSON").onclick = () => byId("jsonView").close();
byId("jsonView").onclose = () => byId("jsonText").textContent = "";
byId("saveSession").onclick = () => {
  byId("jsonView").close();
  saveLog(true);
};
byId("saveJSON").onclick = () => {
  byId("jsonView").close();
  saveLog(false);
};
byId("copyLog").onclick = async () => {
  try {
    await navigator.clipboard.writeText(serialize());
    notify("Log copied");
  } catch {
    notify("Clipboard unavailable. Use Save log to save a copy.");
  }
};
byId("saveLog").onclick = () => saveLog(false);
async function saveLog(session) {
  const saving = revision;
  byId("saveLog").disabled = true;
  byId("fileError").textContent = "";
  try {
    const name = session ? logName.replace(/[.]json$/i, "-session.json") : logName;
    await logStore.save(name, session ? LogFile.encode(doc, readSelection()) : serialize());
    if (revision === saving) byId("modified").hidden = true;
    notify("Log download started");
  } catch (error) {
    byId("fileError").textContent = "Could not save log. " + error.message;
  } finally {
    byId("saveLog").disabled = false;
  }
}

function confirmReplacement(name) {
  const dialog = byId("confirmOpen");
  byId("incomingName").textContent = name;
  dialog.returnValue = "cancel";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "open"), { once: true });
    dialog.showModal();
  });
}

byId("openLog").onclick = () => byId("openFile").click();
byId("openFile").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  byId("openLog").disabled = true;
  byId("fileError").textContent = "";
  try {
    // Parse and validate before touching either the model or the editor.
    const replay = LogFile.decode(await logStore.load(file));
    if (!byId("modified").hidden && !await confirmReplacement(file.name)) return;
    doc.restore(replay);
    dialect.value = doc.inputDialect;
    revision++;
    logName = /[.]json$/i.test(file.name) ? file.name : file.name + ".json";
    byId("logName").textContent = logName;
    byId("modified").hidden = true;
    resetLogView();
    notify("Log opened. Continue editing.");
  } catch (error) {
    byId("fileError").textContent = "Could not open log. " + error.message;
  } finally {
    byId("openLog").disabled = false;
  }
};
byId("help").onclick = () => byId("guide").showModal();
byId("dismiss").onclick = () => byId("guide").close();
