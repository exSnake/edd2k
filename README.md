# EDD2k - ed2k Link Grabber

A Chrome extension that finds every ed2k link in **all the tabs you have open** and sends the files
you choose to aMule.

If you use it, don't forget to add a ⭐

## How it works

1. Open the threads or pages that contain ed2k links.
2. Click the EDD2k icon. The popup scans every tab in the current window and lists the tabs that
   have links, with the number of files and their total size. Click a tab to see its files.
3. Every file starts selected. Uncheck the files or tabs you want to leave out.
4. Press **Send** to queue the selected files in aMule through the REST API of aMule Web
   (`amuleapi`), or **Copy** to put their links on the clipboard, one per line.

Files you have sent are marked `sent` until you close the browser. After opening more pages, press
the rescan button at the top of the popup.

Links are found both in `<a href="ed2k://...">` anchors and in plain text, and are deduplicated by
hash and size, so a file linked in two tabs or with two names is sent once.

## Settings

Open them with the settings button at the top of the popup. Changes are saved as you make them.

- **aMule Web address**: where your aMule Web is served, for example `http://emule.lan`. A path
  prefix is accepted.
- **aMule Web password**: the admin password. Leave it blank to use this browser's aMule Web session.
- **Close tabs after sending their links**: closes a tab once all its files have been sent.
- **Thank the author when sending links from a forum thread**: presses the thread's "thanks" button
  (phpBB forums) once its links are sent, before the tab is closed. Tabs that stay open are reloaded.
  If a page shows no links until you thank the author, scanning presses the button and reads the page
  again. Each thread is thanked once per browser session. Off by default.

## Installation

From source: download or clone the repository, open `chrome://extensions`, enable **Developer mode**
and choose **Load unpacked** pointing at the repository folder.

From a zip: run `npm run pack`, then drag `dist/edd2k-<version>.zip` onto `chrome://extensions`.

## Permissions

| Permission | Why |
|------------|-----|
| `tabs` | Read the title and URL of open tabs to group links by tab |
| `scripting` + host permissions on `http://` and `https://` | Inject the scanner into every open tab, not only the active one |
| `storage` | Keep the settings, and the list of sent files until the browser closes |
| `cookies` | Read the aMule Web session cookie of the address you configure |

EDD2k sends data only to the aMule Web address you configure: the links you send and, if you set
one, your password. The password is stored unencrypted in the extension's local storage.

## Development

```
npm test        # parser and aMule client tests (node --test)
npm run pack    # builds dist/edd2k-<version>.zip
```

`lib/ed2k.js` holds the link parser and `lib/amule.js` the aMule Web API client; both are shared by
the popup and the tests. `popup.js` contains the injected scanner (`scanPage`) and the UI. Design
sketches live in `.planning/sketches/`.

## Authors

- [@exSnake](https://www.github.com/exSnake)

## Licenses

This work is licensed under a
[Creative Commons Attribution 4.0 International License][cc-by].
[![CC BY 4.0][cc-by-shield]][cc-by]

[cc-by]: http://creativecommons.org/licenses/by/4.0/
[cc-by-shield]: https://img.shields.io/badge/License-CC%20BY%204.0-lightgrey.svg

## Donations

Donations are always welcome!

[Link for donations][paypal-dona].
[![GitHub Sponsors][paypal-dona-shield]][paypal-dona]

[paypal-dona]: http://paypal.me/exSnake
[paypal-dona-shield]: https://img.shields.io/github/sponsors/exSnake
