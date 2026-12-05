# Chrome extension: one touch into her app

## Why (Daniel's words, not concrete)
She keeps asking to move videos, photos and voice messages from WhatsApp Web and YouTube
into her app. Downloading, finding the folder and dragging the file in is too hard for her.
Daniel wants one touch, plus room for more QOL features later.

## Settled
- Her PC: Windows 7, Chrome ~109. Unpacked (developer-mode) extension, not the Web Store.
- Updating must never mean Daniel reloading it by hand on her PC.
  Proposal: a thin MV2 shell (Chrome 109 still runs MV2) that loads its logic from her
  server at runtime, so a deploy updates it. An .exe or script updater is the fallback
  if that fails.
- Every photo, video and voice message gets a «В приложение» button. Several files means
  tapping it several times. No selection mode.
- Daniel: "just build it however you think", then adjust once it's on her PC.

## The order
- [x] 1. Bare-bones dummy: the shell plus remote-loaded logic that puts a test button on
  WhatsApp Web. Proves install, update and the developer-mode warning on her real PC.
- [~] 2. WhatsApp Web media → her app. Built (variant C: round blue icon beside each photo,
  video and voice bubble; picker each time with her last folder preselected). Not yet
  verified on her PC. See extension/README.md "Step 2".
- [ ] 3. YouTube → her app (server-side download by link)
- [ ] Later: more QOL features

## Open
- If taking the bytes from WhatsApp's page (DOM blob URLs) proves unreliable on her PC: one
  shell change that adds a page-world bridge (the WhatSave / wa-js route, `msg.downloadMedia()`).
  Needs one manual reinstall.
