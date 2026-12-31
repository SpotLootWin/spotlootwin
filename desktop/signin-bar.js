// The strip above the store's page in a sign-in window (signin-bar.html): SpotLootWin's own page, apart from the store's,
// so neither can see or press the other. What it says comes from signin-help.js; its buttons are answered in store-host.js.
"use strict";
const { ipcRenderer } = require("electron");
window.addEventListener("DOMContentLoaded", () => {
  const $ = id => document.getElementById(id), bar = $("bar");
  const tell = what => () => ipcRenderer.send("signin:do", what);
  for (const id of ["back", "way", "skip", "chrome"]) $(id).addEventListener("click", tell(id));
  ipcRenderer.on("signin:say", (e, m) => {
    bar.className = m.step;
    $("title").textContent = m.title + "."; $("text").textContent = m.text;
    $("way").textContent = m.way; $("way").className = m.step === "google" ? "main" : "";
    for (const id of ["back", "way", "skip", "chrome"]) $(id).hidden = !m[id];
  });
  // the store's page starts right below the strip, however many lines that takes
  new ResizeObserver(() => ipcRenderer.send("signin:height", Math.ceil(bar.getBoundingClientRect().height))).observe(bar);
  tell("ready")();
});
