"use strict";

// Interchange format used by exp_subj_json_1.json. The file records document
// operations; removed text and selection snapshots can be rebuilt on import.
const ExperimentLog = (() => {
  const ids = { remove:102, replace:103, caretUpdate:104, undo:105, redo:106,
                scrollChange:107, keyPressed:207, keyReleased:208, mouseClicked:309 };
  const keyCodes = {
    Enter:10, NumpadEnter:10, Delete:127, Comma:44, Minus:45, Period:46,
    Slash:47, Semicolon:59, Equal:61, BracketLeft:91, Backslash:92,
    BracketRight:93, Backquote:192, Quote:222, MetaLeft:157, MetaRight:157
  };

  function keyCode(e) {
    if (!e.code) return e.keyCode ?? 0;
    if (Object.hasOwn(keyCodes, e.code)) return keyCodes[e.code];
    if (/^Key[A-Z]$/.test(e.code)) return e.code.charCodeAt(3);
    if (/^Digit[0-9]$/.test(e.code)) return e.code.charCodeAt(5);
    return e.keyCode ?? 0;
  }

  function historyEffect(e) {
    const { offset, length, inserted, removed } = e;
    const action = e.effectType ?? (
      e.method === "undo" && !length && inserted ? "<insertString>" :
      e.method === "redo" && length && !inserted ? "<remove>" : "<replace>"
    );
    if (action === "<insertString>") return { event:action, offset, str:inserted };
    // In a nested remove, str is the deleted text, never inserted content.
    if (action === "<remove>") return { event:action, offset, length, str:removed };
    return { event:"<replace>", offset, length, str:inserted, oldStr:removed };
  }

  function encode(model, selection, area = {}) {
    const entries = model.entries;
    const startTime = model.startTime;
    const events = [];
    let dot = 0, mark = 0, when = startTime;
    function emit(method, payload) {
      const relativeTime = ((when - startTime) / 1e9).toFixed(3);
      events.push({ when, relativeTime, event:"<" + method + ">", eventID:ids[method], ...payload });
    }
    function select(state) {
      if (state.dot === dot && state.mark === mark) return;
      ({ dot, mark } = state);
      emit("caretUpdate", { dot, mark });
    }

    // The sample starts from a blank document. After Clear log, express
    // retained text and position as ordinary events at the recording start.
    const initial = entries[0]?.initial ?? (!entries.length ?
      { text:model.text, ...selection, ...model.scroll } : null);
    if (initial) {
      if (initial.text) {
        emit("replace", { offset:0, length:0, str:initial.text });
        dot = mark = initial.text.length;
      }
      select(initial);
      if (initial.scrollTop || initial.scrollLeft) {
        emit("scrollChange", {viewX:initial.scrollLeft, viewY:initial.scrollTop});
      }
    }

    let previous;
    for (const e of entries) {
      const elapsed = e.resumeDelay ?? (previous ? Math.max(0, Date.parse(e.time) - Date.parse(previous.time)) : 0);
      when = Number.isSafeInteger(e.when) ? e.when : when + elapsed * 1e6;
      previous = e;
      if ("inserted" in e) {
        const {offset, length} = e;
        if (e.method === "undo" || e.method === "redo") emit(e.method, {effect:historyEffect(e)});
        else if (e.method === "remove") emit("remove", {offset, length});
        else emit("replace", {offset, length, str:e.inserted});
        dot = mark = offset + e.inserted.length;
      } else if (e.method === "caretUpdate") {
        ({dot, mark} = e);
        emit(e.method, {dot, mark});
      } else if (e.method === "scrollChange") {
        emit(e.method, {viewX:e.scrollLeft, viewY:e.scrollTop});
      } else if (e.method === "mouseClicked") {
        emit(e.method, {mouseX:e.mouseX, mouseY:e.mouseY});
      } else {
        emit(e.method, {keyCode:keyCode(e)});
      }
    }
    select(selection);
    const header = {
      TextAreaWidth:area.width ?? 0, id_age:"", tokensInFinalText:model.text.length,
      id_language:"", id_task:"", id_condition:"", id_comment:"", TextAreaX:area.x ?? 0,
      osName:area.os ?? "", TextAreaY:area.y ?? 0, lineSpacing:area.spacing ?? 1,
      id_code:"", TextAreaHeight:area.height ?? 0, id_family_name:"", id_project:"",
      textLanguage:"", fontFamily:area.font ?? "", Version:"1.7", id_first_name:"",
      id_gender:"", fontSize:area.size ?? 0, startTime, endTime:when,
      ...model.header
    };
    header.tokensInFinalText = model.text.length;
    header.endTime = Math.max(when, header.endTime);
    // Keep each object on one line, including Unicode and escaped newlines.
    const metadata = JSON.stringify(header).replace(/"lineSpacing":1,/, '"lineSpacing":1.0,');
    return "[\n    [\n        " + metadata + "\n    ],\n    [\n" +
      events.map(e => "        " + JSON.stringify(e)).join(",\n") + "\n    ]\n]" +
      (model.trailingNewline ? "\n" : "");
  }

  function decode(data, Replay) {
    const [metadata, events] = data;
    const header = metadata[0];
    if (data.length !== 2 || metadata.length !== 1 || !Array.isArray(events) ||
        !Number.isSafeInteger(header?.startTime) || !Number.isSafeInteger(header.endTime) ||
        header.endTime < header.startTime) throw new Error("Invalid experiment header.");

    let text = "", dot = 0, mark = 0;
    const entries = events.map((e, i) => {
      const method = typeof e?.event === "string" ? e.event.slice(1,-1) : "";
      if (!Object.hasOwn(ids, method) || e.event !== "<" + method + ">" || e.eventID !== ids[method]) {
        throw new Error("Unknown event or mismatched ID at event " + (i + 1));
      }
      if (!Number.isSafeInteger(e.when) || e.when > header.endTime) {
        throw new Error("Invalid timestamp at event " + (i + 1));
      }
      const entry = { id:i + 1, when:e.when, method };
      const history = method === "undo" || method === "redo";
      if (method === "replace" || method === "remove" || history) {
        const change = history ? e.effect : e;
        if (history && !["<replace>", "<insertString>", "<remove>"].includes(change?.event)) {
          throw new Error("Missing or invalid history effect at event " + (i + 1));
        }
        const {offset} = change;
        const length = change.event === "<insertString>" ? 0 : change.length;
        const inserted = change.event === "<remove>" ? "" : change.str;
        if (typeof inserted !== "string" || !Number.isInteger(offset) || !Number.isInteger(length) ||
            offset < 0 || length < 0 || offset + length > text.length) {
          throw new Error("Invalid edit at event " + (i + 1));
        }
        const removed = text.slice(offset, offset + length);
        if (history) {
          entry.effectType = change.event;
          if ((change.event === "<replace>" && change.oldStr !== removed) ||
              (change.event === "<remove>" && change.str !== removed)) {
            throw new Error("History effect does not match the text at event " + (i + 1));
          }
        }
        text = text.slice(0, offset) + inserted + text.slice(offset + length);
        dot = mark = offset + inserted.length;
        return {...entry, offset, length, inserted, removed};
      }
      if (method === "caretUpdate") {
        ({dot, mark} = e);
        return {...entry, dot, mark};
      }
      if (method === "scrollChange") {
        return {...entry, dot, mark, scrollTop:e.viewY, scrollLeft:e.viewX};
      }
      if (method === "mouseClicked") {
        return {...entry, dot, mark, mouseX:e.mouseX, mouseY:e.mouseY};
      }
      if (!Number.isInteger(e.keyCode)) throw new Error("Invalid key code at event " + (i + 1));
      return {...entry, dot, mark, keyCode:e.keyCode, key:"", code:""};
    });
    if (header.tokensInFinalText !== text.length) {
      throw new Error("The recorded final length does not match the reconstructed document.");
    }
    const initial = {text:"", dot:0, mark:0};
    return new Replay(entries, {header, initial});
  }

  return { encode, decode };
})();
if (typeof module !== "undefined") module.exports = { ExperimentLog };
