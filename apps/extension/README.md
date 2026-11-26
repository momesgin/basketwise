# Basketwise collector (Chrome extension)

Store sites refuse automated clients but serve a normal browser. This extension
runs Basketwise's store searches inside your own Chrome: one background tab per
store, one search at a time, reading the same data the store's page loads for you.

It only talks to Basketwise on your own computer (`127.0.0.1:3002`), and only
reads the store sites listed in `manifest.json`.

## Install (once)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick this folder (`apps/extension`).
3. Pin the Basketwise icon if you like.

## Use

1. Click the Basketwise icon. A "Basketwise collector" tab opens. Leave it open.
2. Run `pnpm try-list` (or `pnpm collector`). The tab shows "Connected" and logs each search.

If a store asks you to sign in or shows a check, open that store's tab, do it
yourself once, and run again. The extension never fills in or solves anything.
