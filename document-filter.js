"use strict";

// Plain text, with the same UTF-16 offsets used by Java strings and textareas.
class DocumentFilter {
  #text = "";
  #entries = [];
  #initial;
  #resumedAt;
  #clockOffset = 0;
  startTime = Math.round(performance.now() * 1e6);
  header = null;
  trailingNewline = true;
  // Existing bindEditor callers keep the original insertion convention.
  inputDialect = "insertString";
  #scroll = Object.freeze({ scrollTop: 0, scrollLeft: 0 });

  constructor(onEvent = () => {}, onRestore = () => {}) {
    this.onEvent = onEvent;
    this.onRestore = onRestore;
  }

  get text() { return this.#text; }
  get entries() { return this.#entries.slice(); }
  get scroll() { return this.#scroll; }
  clearLog(dot = 0, mark = dot) {
    this.#entries = [];
    this.#resumedAt = undefined;
    this.header = null;
    this.trailingNewline = true;
    this.#clockOffset = 0;
    this.startTime = Math.round(performance.now() * 1e6);
    // A recording may start in the middle of an existing document.
    this.#initial = Object.freeze({ text: this.#text, dot, mark, ...this.#scroll });
  }

  // Restore a validated recording without generating new edits or caret events.
  restore(replay) {
    replay.seekEvent(replay.entries.length);
    this.#initial = Object.freeze({ ...replay.initial });
    this.#entries = replay.entries.map(entry => Object.freeze({ ...entry,
      ...(entry.initial ? { initial: this.#initial } : {})
    }));
    this.#text = replay.text;
    if (replay.inputDialect) this.inputDialect = replay.inputDialect;
    this.header = replay.header ?? null;
    this.trailingNewline = replay.trailingNewline ?? true;
    this.startTime = replay.startTime ?? this.#entries[0]?.when ?? 0;
    const last = this.#entries.at(-1)?.when ?? this.startTime + Math.round(replay.duration * 1e6);
    this.#clockOffset = last - Math.round(performance.now() * 1e6);
    this.#resumedAt = this.#entries.length ? Date.now() : undefined;
    this.#scroll = Object.freeze(replay.scroll ?? { scrollTop: 0, scrollLeft: 0 });
    this.onRestore(this.#text, replay.caret, this.#scroll);
  }

  insertString(offset, text) {
    return this.#edit("insertString", offset, 0, text);
  }

  // JTextPane routes typing through replaceSelection, even at an empty
  // selection. Direct document calls always retain their own method names.
  applyInput(offset, length, text) {
    if (!text) return this.remove(offset, length);
    if (!length && this.inputDialect === "insertString") return this.insertString(offset, text);
    return this.replace(offset, length, text);
  }

  replace(offset, length, text) {
    return this.#edit("replace", offset, length, text ?? "");
  }

  remove(offset, length) {
    return this.#edit("remove", offset, length, "");
  }

  // The browser owns its undo stack and may group several keystrokes.
  // Record exactly one splice for the change it actually applied.
  applyHistory(method, next, caret) {
    if (method !== "undo" && method !== "redo") throw new TypeError("Invalid history action");
    const last = this.#entries.findLast(e => "inserted" in e);
    // Keep an entire replacement (including matching prefixes/suffixes)
    // when the inverse of the last edit explains the browser result.
    if (last && this.#text.slice(0, last.offset) + last.removed +
        this.#text.slice(last.offset + last.inserted.length) === next) {
      return this.#edit(method, last.offset, last.inserted.length, last.removed);
    }
    const [start, end] = changedRange(this.#text, next, null, caret) ?? [caret, caret];
    return this.#edit(method, start, end - start, next.slice(start, end + next.length - this.#text.length));
  }

  mouseClicked(mouseX, mouseY, dot, mark) {
    return this.#record("mouseClicked", { mouseX, mouseY, dot, mark });
  }

  caretUpdate(dot, mark) {
    return this.#record("caretUpdate", { dot, mark });
  }

  scrollChange(scrollTop, scrollLeft, dot, mark) {
    this.#scroll = Object.freeze({ scrollTop, scrollLeft });
    return this.#record("scrollChange", { scrollTop, scrollLeft, dot, mark });
  }

  keyPressed(event, dot, mark) {
    return this.#key("keyPressed", event, dot, mark);
  }

  keyReleased(event, dot, mark) {
    return this.#key("keyReleased", event, dot, mark);
  }

  #key(method, event, dot, mark) {
    // Snapshot primitives only. Never retain the DOM event or its target.
    const { key, code, location, repeat, ctrlKey, altKey, shiftKey, metaKey, isComposing } = event;
    return this.#record(method, {
      keyCode: event.keyCode || 0,
      key, code, location, repeat, ctrlKey, altKey, shiftKey, metaKey, isComposing, dot, mark
    });
  }

  #edit(method, offset, length, text) {
    if (!Number.isInteger(offset) || !Number.isInteger(length) ||
        offset < 0 || length < 0 || offset + length > this.#text.length) {
      throw new RangeError("Invalid document range");
    }
    if (typeof text !== "string") throw new TypeError("Expected a string");
    // Match the newline convention of a browser textarea.
    const inserted = text.replace(/\r\n?/g, "\n");
    const removed = this.#text.slice(offset, offset + length);
    this.#text = this.#text.slice(0, offset) + inserted + this.#text.slice(offset + length);
    return this.#record(method, { offset, length, removed, inserted });
  }

  #record(method, fields) {
    const now = Date.now();
    const when = this.#clockOffset + Math.round(performance.now() * 1e6);
    const entry = Object.freeze({
      id: this.#entries.length + 1, time: new Date(now).toISOString(), when,
      // Preserve wall times while excluding time off-line from playback.
      ...(this.#resumedAt === undefined ? {} : { resumeDelay: Math.max(0, now - this.#resumedAt) }),
      ...(!this.#entries.length && this.#initial ? { initial: this.#initial } : {}),
      method, ...fields
    });
    this.#resumedAt = undefined;
    this.#entries.push(entry);
    this.onEvent(entry);
    return entry;
  }
}

// Infer the span in the original document that the browser changed.
function changedRange(old, next, selection, caret) {
  const delta = next.length - old.length;
  // Preserve the whole selected range, even when some characters match.
  if (selection) {
    const [start, end] = selection;
    if ((start !== end || delta > 0) && end + delta >= start &&
        next.startsWith(old.slice(0, start)) && next.endsWith(old.slice(end))) {
      return selection;
    }
  }
  if (old === next) return null;

  // The resulting caret disambiguates edits in repeated text like "aaaa".
  if (delta < 0 && old.slice(0, caret) + old.slice(caret - delta) === next) {
    return [caret, caret - delta];
  }
  if (delta > 0 && caret >= delta &&
      next.slice(0, caret - delta) + next.slice(caret) === old) {
    return [caret - delta, caret - delta];
  }

  // For autocorrection, history or missing beforeinput, find the changed
  // span by skipping equal prefixes and suffixes without splitting emoji.
  let start = 0, end = old.length;
  while (start < Math.min(end, next.length) &&
         old.codePointAt(start) === next.codePointAt(start)) {
    start += old.codePointAt(start) > 0xffff ? 2 : 1;
  }
  while (end > start && end + delta > start && old[end - 1] === next[end + delta - 1]) end--;
  if (end < old.length && /[\uDC00-\uDFFF]/.test(old[end])) end++;
  return [start, end];
}

// Preserve native browser editing, including paste, composition and undo.
// Route each observed change through one method, even for replacements.
function bindEditor(editor, onEvent) {
  let lastTop = editor.scrollTop;
  let lastLeft = editor.scrollLeft;
  const model = new DocumentFilter(entry => {
    if ("inserted" in entry && editor.value !== model.text) editor.value = model.text;
    onEvent?.(entry);
  }, (text, caret, scroll) => {
    selection = beforeType = undefined;
    ({ dot, mark } = caret);
    editor.value = text;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(Math.min(dot, mark), Math.max(dot, mark),
      dot < mark ? "backward" : "forward");
    editor.scrollTop = scroll.scrollTop;
    editor.scrollLeft = scroll.scrollLeft;
    // The browser may clamp positions when reopening on a smaller screen.
    // Ignore the asynchronous scroll notification caused by restoration.
    lastTop = editor.scrollTop;
    lastLeft = editor.scrollLeft;
  });
  if (editor.value) model.insertString(0, editor.value);

  // Swing's dot is the moving end of a selection and mark is its anchor.
  function readCaret() {
    const { selectionStart: start, selectionEnd: end, selectionDirection } = editor;
    return selectionDirection === "backward" ? [start, end] : [end, start];
  }
  let [dot, mark] = readCaret();
  editor.addEventListener("scroll", () => {
    const { scrollTop, scrollLeft } = editor;
    if (scrollTop === lastTop && scrollLeft === lastLeft) return;
    lastTop = scrollTop;
    lastLeft = scrollLeft;
    model.scrollChange(scrollTop, scrollLeft, ...readCaret());
  });
  function syncCaret() {
    const [nextDot, nextMark] = readCaret();
    if (nextDot === dot && nextMark === mark) return;
    dot = nextDot;
    mark = nextMark;
    model.caretUpdate(dot, mark);
  }

  // selectionchange may be delivered later or coalesced. Flush pending
  // movement at key boundaries so arrow keys and repeats stay in order.
  for (const type of ["selectionchange", "select", "pointerup"]) {
    editor.addEventListener(type, syncCaret);
  }
  // A tap generates a click too. Listening to touchend as well would double
  // count it. Coordinates are relative to the scrolled text component.
  function recordClick(event) {
    syncCaret();
    const rect = editor.getBoundingClientRect();
    const x = event.clientX - rect.left - editor.clientLeft;
    const y = event.clientY - rect.top - editor.clientTop;
    if (x < 0 || y < 0 || x >= editor.clientWidth || y >= editor.clientHeight) return;
    model.mouseClicked(Math.round(x + editor.scrollLeft), Math.round(y + editor.scrollTop), dot, mark);
  }
  editor.addEventListener("click", recordClick);
  editor.addEventListener("auxclick", recordClick);
  editor.addEventListener("keydown", event => {
    syncCaret();
    model.keyPressed(event, dot, mark);
  });
  editor.addEventListener("keyup", event => {
    syncCaret();
    model.keyReleased(event, dot, mark);
  });

  let selection, beforeType;
  editor.addEventListener("beforeinput", event => {
    syncCaret();
    beforeType = event.inputType;
    selection = [editor.selectionStart, editor.selectionEnd];
  });
  editor.addEventListener("input", event => {
    const old = model.text;
    const next = editor.value;
    const type = event.inputType || beforeType;
    const original = selection;
    selection = beforeType = undefined;
    if (type === "historyUndo" || type === "historyRedo") {
      model.applyHistory(type === "historyUndo" ? "undo" : "redo", next, editor.selectionStart);
      return;
    }
    const range = changedRange(old, next, original, editor.selectionStart);
    if (!range) return;
    const [start, end] = range;
    const inserted = next.slice(start, end + (next.length - old.length));
    model.applyInput(start, end - start, inserted);
  });
  editor.addEventListener("input", syncCaret);
  return model;
}

if (typeof module !== "undefined") module.exports = { DocumentFilter, bindEditor };
