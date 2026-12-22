// The Windows app's part of "Copy report" (the health panel): what a helper needs to see why something does not work,
// and nothing about the person. No game titles, store user names, e-mail addresses, cookies or tokens, and the
// Windows user name and home folder are replaced by placeholders, including inside the update log's last lines.
"use strict";

const LOG_LINES = 30;

/* Remove what could identify the person from one line of text. */
function scrub(text, { home = "", user = "" } = {}) {
  let t = String(text || "").replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>");
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (home) t = t.replace(new RegExp(esc(home), "gi"), "<home>").replace(new RegExp(esc(home.replace(/\\/g, "/")), "gi"), "<home>");
  if (user && user.length >= 2) t = t.replace(new RegExp("\\b" + esc(user) + "\\b", "gi"), "<user>");
  return t
    .replace(/\b(token|password|cookie|authorization|secret|key)(["'\s:=]+)[^\s"',]+/gi, "$1$2<hidden>")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "<id>");
}

/**
 * @param {object} o  facts gathered by main.js
 * @returns {string}
 */
function report(o) {
  const lines = [];
  const add = (k, v) => lines.push(k + ": " + v);
  add("App", "SpotLootWin " + (o.version || "?") + (o.packaged === false ? " (not installed)" : ""));
  add("Windows", [o.platform, o.release, o.arch].filter(Boolean).join(" "));
  add("Running for", Math.round((o.uptimeS || 0) / 60) + " min");
  const u = o.update || {};
  add("Updates", (u.state || "idle") + (u.version ? " " + u.version : "") + (u.msg ? " · " + u.msg : ""));
  const a = o.autopilot;
  if (a) {
    const on = Object.keys(a.on || {}).filter(k => a.on[k]);
    const last = (a.runs || [])[0];
    const counts = last ? Object.entries((last.items || []).reduce((m, x) => (m[x.r] = (m[x.r] || 0) + 1, m), {})).map(([k, n]) => k + " " + n).join(", ") : "";
    add("Autopilot", (on.length ? "on for " + on.join(", ") : "off") + (Object.keys(a.paused || {}).length ? " · paused: " + Object.keys(a.paused).join(", ") : "")
      + (last ? " · last run " + new Date(last.at).toISOString().slice(0, 16) + "Z (" + (last.why || "") + ")" + (counts ? ": " + counts : ": nothing to loot") : ""));
  }
  const s = o.saves;
  if (s) add("Save backup", !s.found ? "Ludusavi not found" : s.last ? (s.last.error ? "last run failed" : s.last.games + " games, " + new Date(s.last.at).toISOString().slice(0, 16) + "Z" + (s.last.someFailed ? ", some failed" : "")) + (s.auto ? " · daily" : "") : "found, not run yet");
  if (o.listAt) add("Free-games list on this PC", new Date(o.listAt).toISOString().slice(0, 16) + "Z");
  const log = String(o.log || "").trim().split(/\r?\n/).filter(Boolean).slice(-LOG_LINES);
  if (log.length) { lines.push("Update log, last " + log.length + " lines:"); for (const l of log) lines.push("  " + l.slice(0, 300)); }
  return lines.map(l => scrub(l, o)).join("\n");
}

module.exports = { report, scrub };
