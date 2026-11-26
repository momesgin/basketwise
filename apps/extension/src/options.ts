import { dayOf, DAILY_CAP } from "./limits.ts";
import { getLog, getSettings, getStoreState, saveSettings } from "./storage.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STORES = [
  ["saveon", "Save-On-Foods"],
  ["superstore", "Real Canadian Superstore"],
  ["loblaws", "Loblaws"],
] as const;

async function render() {
  const s = await getSettings();
  $<HTMLInputElement>("apiBase").value = s.apiBase;
  $<HTMLInputElement>("token").value = s.token;
  $<HTMLInputElement>("helpOthers").checked = s.helpOthers;

  const rows: string[] = [];
  const today = dayOf(Date.now());
  for (const [id, name] of STORES) {
    const st = await getStoreState(id);
    const used = st.day === today ? st.count : 0;
    const paused = st.blockedUntil > Date.now() ? `paused until ${new Date(st.blockedUntil).toLocaleString()}` : "ok";
    rows.push(`<tr><td>${name}</td><td>${used} of ${DAILY_CAP}</td><td>${paused}</td></tr>`);
  }
  $("stores").innerHTML = rows.join("");

  const log = await getLog();
  $("log").textContent = log.length
    ? log.map((e) => `${new Date(e.at).toLocaleString()}  ${e.store}  "${e.what}"  ${e.outcome}`).join("\n")
    : "Nothing yet.";
}

$("save").addEventListener("click", async () => {
  const apiBase = $<HTMLInputElement>("apiBase").value.trim().replace(/\/+$/, "");
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(apiBase)) {
    $("saved").textContent = "For now the API must run on this computer (http://127.0.0.1:…).";
    return;
  }
  await saveSettings({
    apiBase,
    token: $<HTMLInputElement>("token").value.trim(),
    helpOthers: $<HTMLInputElement>("helpOthers").checked,
  });
  $("saved").textContent = "Saved.";
  await render();
});

$("collector").addEventListener("click", () => void chrome.tabs.create({ url: chrome.runtime.getURL("collector.html") }));
chrome.storage.onChanged.addListener(() => void render());
void render();
