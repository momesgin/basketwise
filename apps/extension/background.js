// Clicking the toolbar icon opens (or focuses) the collector tab.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("collector.html");
  const [existing] = await chrome.tabs.query({ url });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
});
