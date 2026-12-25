"use strict";

// Positions are counts of events already applied. The edit index skips keys,
// scrolling and caret changes, but timed playback follows the entire stream.
class LogReplay {
  constructor(entries, { initial, caret, header, startTime = header?.startTime } = {}) {
    if (!Array.isArray(entries) || (!entries.length && !initial)) throw new Error("Choose a JSON event log.");
    this.entries = entries;
    this.header = header;
    this.startTime = startTime;
    this.initial = entries[0]?.initial ?? initial ?? { text: "", dot: 0, mark: 0 };
    this.text = this.initial.text;
    this.position = 0;
    this.edit = 0;
    this.edits = [0];
    this.times = [0];
    this.elapsed = 0;
    this.speed = 1;

    const validPosition = (n, text) => Number.isInteger(n) && n >= 0 && n <= text.length;
    const validCaret = (e, text) => e && validPosition(e.dot, text) && validPosition(e.mark, text);
    const validScroll = e => Number.isFinite(e.scrollTop) && Number.isFinite(e.scrollLeft);
    if (typeof this.text !== "string" || this.text.includes("\r") || !validCaret(this.initial, this.text)) {
      throw new Error("Invalid starting document.");
    }
    const hasScroll = "scrollTop" in this.initial || "scrollLeft" in this.initial;
    if (hasScroll && !validScroll(this.initial)) throw new Error("Invalid starting scroll position.");
    // Keep references to the last scroll change for exact backward seeks.
    this.scrollAt = [hasScroll ? this.initial : null];

    // Validate the entire sequence before displaying a file. Keep only the
    // edit positions, not a separate copy of the document for every event.
    let text = this.text;
    let previousTime;
    entries.forEach((e, i) => {
      if (e?.id !== i + 1 || (i && "initial" in e) ||
          ("resumeDelay" in e && (!Number.isSafeInteger(e.resumeDelay) || e.resumeDelay < 0))) {
        throw new Error("Invalid event sequence at event " + (i + 1));
      }
      if (Number.isSafeInteger(startTime) && Number.isSafeInteger(e.when)) {
        const elapsed = (e.when - startTime) / 1e6;
        if (elapsed < this.times[i]) throw new Error("Invalid timestamp at event " + (i + 1));
        this.times.push(elapsed);
      } else {
        const time = typeof e.time === "string" ? Date.parse(e.time) : NaN;
        if (!Number.isFinite(time)) throw new Error("Invalid timestamp at event " + (i + 1));
        const delay = i === 0 ? 0 : e.resumeDelay ?? Math.max(0, time - previousTime);
        this.times.push(this.times[i] + delay);
        previousTime = time;
      }
      if (["insertString", "remove", "replace", "undo", "redo"].includes(e.method)) {
        if (typeof e.inserted !== "string" || e.inserted.includes("\r") || typeof e.removed !== "string" ||
            e.length !== e.removed.length || !validPosition(e.offset, text) ||
            !text.startsWith(e.removed, e.offset) ||
            (e.method === "insertString" && e.removed) || (e.method === "remove" && e.inserted) ||
            (e.effectType === "<insertString>" && e.removed) || (e.effectType === "<remove>" && e.inserted)) {
          throw new Error("Edit " + (i + 1) + " does not match the document. Check the starting text.");
        }
        text = this.splice(text, e, false);
        this.edits.push(i + 1);
      } else if (!["keyPressed", "keyReleased", "caretUpdate", "scrollChange", "mouseClicked"].includes(e.method) ||
                 !validCaret(e, text) || "inserted" in e || "offset" in e || "length" in e ||
                 (e.method === "scrollChange" && !validScroll(e)) ||
                 (e.method === "mouseClicked" && (!Number.isInteger(e.mouseX) || !Number.isInteger(e.mouseY))) ||
                 (e.method.startsWith("key") && (typeof e.key !== "string" || typeof e.code !== "string"))) {
        throw new Error("Invalid event " + (i + 1));
      }
      this.scrollAt.push(e.method === "scrollChange" ? e : this.scrollAt[i]);
    });
    if (caret !== undefined && !validCaret(caret, text)) throw new Error("Invalid saved selection.");
    this.savedCaret = caret;
  }

  get event() { return this.entries[this.position - 1]; }
  get editCount() { return this.edits.length - 1; }
  get finished() { return this.position === this.entries.length; }
  get duration() { return this.timeAt(this.entries.length); }

  get scroll() {
    // Legacy recordings without scroll data continue to follow the caret.
    if (!this.scrollAt.at(-1)) return null;
    const state = this.scrollAt[this.position];
    return { scrollTop: state?.scrollTop ?? 0, scrollLeft: state?.scrollLeft ?? 0 };
  }

  get caret() {
    if (this.finished && this.savedCaret) return this.savedCaret;
    const e = this.event;
    if (!e) return { dot: this.initial.dot, mark: this.initial.mark };
    if (!("inserted" in e)) return { dot: e.dot, mark: e.mark };
    const dot = e.offset + e.inserted.length;
    return { dot, mark: dot };
  }

  splice(text, e, reverse) {
    const remove = reverse ? e.inserted : e.removed;
    const insert = reverse ? e.removed : e.inserted;
    return text.slice(0, e.offset) + insert + text.slice(e.offset + remove.length);
  }

  seekEvent(position) {
    if (!Number.isInteger(position) || position < 0 || position > this.entries.length) {
      throw new RangeError("Invalid event position");
    }
    const reverse = position < this.position;
    while (this.position !== position) {
      const e = reverse ? this.entries[--this.position] : this.entries[this.position++];
      if ("inserted" in e) {
        this.text = this.splice(this.text, e, reverse);
        this.edit += reverse ? -1 : 1;
      }
    }
    this.elapsed = this.timeAt(position);
  }

  seekEdit(index) { this.seekEvent(this.edits[index]); }

  timeAt(position) {
    // Fixed spacing makes even simultaneous programmatic edits visible.
    return this.speed === "fixed" ? position * 1000 : this.times[position];
  }

  setSpeed(speed) {
    if (speed !== "fixed" && !(Number.isFinite(speed) && speed > 0)) {
      throw new RangeError("Invalid playback speed");
    }
    const switchClock = (this.speed === "fixed") !== (speed === "fixed");
    this.speed = speed;
    if (switchClock) this.elapsed = this.timeAt(this.position);
  }

  advance(milliseconds) {
    const rate = this.speed === "fixed" ? 1 : this.speed;
    const target = Math.min(this.duration, this.elapsed + milliseconds * rate);
    let next = this.position;
    while (next < this.entries.length && this.timeAt(next + 1) <= target) next++;
    this.seekEvent(next);
    this.elapsed = target;
  }
}

if (typeof module !== "undefined") module.exports = { LogReplay };
