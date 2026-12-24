if (/android/i.test(navigator.userAgent)) document.documentElement.classList.add("phone");
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const label = s => s.state === "in" ? "✓ Signed in" + (s.user ? " as " + s.user : "") : s.state === "out" ? "Not signed in" : "Can't tell yet";
const say = t => { $("msg").textContent = t; $("msg").hidden = !t; };
function show(status, mine) {
  $("list").innerHTML = Object.entries(status || {}).filter(([k]) => !mine || mine.includes(k)).map(([k, s]) =>
    `<div class="row"><b>${esc(k)}</b><span class="s ${esc(s.state)}" title="${esc(s.how || "")}">${esc(label(s))} · <a href="${esc(s.state === "in" ? s.library : s.login)}" target="_blank">${s.state === "in" ? "open" : "sign in"}</a></span></div>`).join("");
}
const left = to => { const ms = Date.parse(to) - Date.now(); if (!to || !(ms > 0)) return ""; const d = Math.floor(ms / 864e5); return d >= 1 ? d + (d === 1 ? " day left" : " days left") : Math.max(1, Math.floor(ms / 36e5)) + " h left"; };
function showRun(r) {
  const items = (r && r.items) || [], todo = items.filter(x => !x.opened);
  $("runhead").textContent = "Claim run" + (items.length ? ": " + items.length + (items.length === 1 ? " game" : " games") + " to collect" : "");
  $("runnote").textContent = !r || !r.src ? "No list yet. Check that you are online, then open this again in a minute." : !items.length ? "Nothing new to collect right now."
    : (r.src === "app" ? "From SpotLootWin. " : "From the free-games list. SpotLootWin knows best what you already own. ") + "Open a game, then press the store's own free “Get” button.";
  $("run").innerHTML = items.slice(0, 12).map(x => `<div class="row"><b title="${esc(x.t)}">${esc(x.t)}</b><span class="s"><small>${esc([x.s, left(x.to)].filter(Boolean).join(" · "))}</small> <button class="mini" data-id="${esc(x.id)}">${x.opened ? "Open again" : "Open"}</button></span></div>`).join("")
    + (items.length > 12 ? `<div class="row"><span class="s"><small>and ${items.length - 12} more</small></span></div>` : "");
  $("openall").hidden = todo.length < 1; $("openall").textContent = todo.length === 1 ? "Open it in a tab" : "Open all " + todo.length + " in tabs";
  $("openall").onclick = () => { $("openall").disabled = true; chrome.runtime.sendMessage({ fgr: "openrun", ids: todo.map(x => x.id) }, () => load()); };
}
function load() {
  chrome.runtime.sendMessage({ fgr: "popup" }, r => { if (!r) return; showRun(r.run); $("alerts").checked = !!r.alerts; $("openall").disabled = false; });
}
$("run").onclick = e => { const b = e.target.closest("button[data-id]"); if (b) chrome.runtime.sendMessage({ fgr: "openrun", ids: [b.dataset.id] }, () => load()); };
$("openapp").onclick = () => chrome.runtime.sendMessage({ fgr: "openapp" }, r => { if (r && r.ok) window.close(); else say("SpotLootWin is not running on this PC. Start “Try it on this PC” in the SpotLootWin folder, then press the button again."); });
$("alerts").onchange = e => chrome.runtime.sendMessage({ fgr: "alerts", on: e.target.checked });
chrome.storage.local.get("mine", ({ mine }) => chrome.runtime.sendMessage({ fgr: "status" }, r => show(r && r.status, mine)));
$("connect").onclick = () => chrome.storage.local.get(["status", "mine"], ({ status, mine }) =>
  chrome.runtime.sendMessage({ fgr: "connect", keys: Object.keys(status || {}).filter(k => status[k].state !== "in" && (!mine || mine.includes(k))) }, () => window.close()));
load();
