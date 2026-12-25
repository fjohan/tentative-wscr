"use strict";

// The persisted value is one JSON string. The codec has no browser or storage
// dependencies, so replay and editing can also consume logs from another store.
const LogFile = {
  encode(model, { dot, mark }) {
    const entries = model.entries;
    return JSON.stringify({
      format: "document-filter-log",
      version: 1,
      inputDialect: model.inputDialect,
      clockStart: model.startTime,
      trailingNewline: model.trailingNewline,
      ...(model.header ? { header:model.header } : {}),
      // After Clear log, the first event normally holds the baseline. If
      // nothing has happened yet, the baseline is the entire recording.
      ...(!entries.length ? { initial: { text: model.text, dot, mark, ...model.scroll } } : {}),
      entries,
      caret: { dot, mark }
    }, null, 2);
  },

  decode(json) {
    const Replay = typeof module !== "undefined" ? require("./replay.js").LogReplay : LogReplay;
    let data;
    try {
      data = JSON.parse(json);
    } catch {
      throw new Error("This file is not valid JSON.");
    }
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const codec = typeof module !== "undefined" ? require("./experiment-log.js").ExperimentLog : ExperimentLog;
      const replay = codec.decode(data, Replay);
      replay.trailingNewline = json.endsWith("\n");
      return replay;
    }
    // Older exports contain just the ordered event array.
    if (Array.isArray(data)) return new Replay(data);
    if (data?.format !== "document-filter-log") throw new Error("Choose a DocumentFilter log.");
    if (data.version !== 1) throw new Error("Unsupported log version.");
    if (!Array.isArray(data.entries) || !data.caret ||
        (data.entries.length && "initial" in data)) throw new Error("Invalid saved log.");
    const replay = new Replay(data.entries, { initial:data.initial, caret:data.caret, header:data.header });
    if (data.inputDialect !== undefined && !["insertString", "replace"].includes(data.inputDialect)) {
      throw new Error("Unknown typing dialect.");
    }
    replay.inputDialect = data.inputDialect ?? "insertString";
    replay.trailingNewline = data.trailingNewline !== false;
    if (!data.header && Number.isSafeInteger(data.clockStart)) replay.startTime = data.clockStart;
    return replay;
  }
};

// Storage contract: load a reference as JSON text and save JSON under a name.
// Only this adapter knows about File objects, Blob URLs and browser downloads.
class LocalLogStore {
  async load(file) {
    return file.text();
  }

  async save(name, json) {
    const file = new Blob([json], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
}

if (typeof module !== "undefined") module.exports = { LogFile, LocalLogStore };
