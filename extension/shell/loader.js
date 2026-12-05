// Runs on every web.whatsapp.com page load. It only asks the background page
// to inject the current logic from the server into this tab.
chrome.runtime.sendMessage({ type: 'janna-load' });
