# EDD2k - ed2k Link Grabber

A Chrome extension that grabs every ed2k link from **all the tabs you have open**, keeps them in a
collection while you browse, and hands them to your eMule/aMule client with one click.

If you use it, don't forget to add a ⭐

## How it works

1. Open the threads or pages that contain ed2k links.
2. Click the EDD2k icon. The popup scans every tab in the current window and lists what it found,
   grouped by tab, with file name and size.
3. Add a whole tab or single files to **Collected**. The collection survives navigation and browser
   restarts; the badge on the icon shows how many links you have.
4. **Send** links straight to aMule, from a single tab, from all open tabs or from **Collected**.
   This uses the REST API of aMule Web (`amuleapi`). You can also **Copy** the collection or export
   it as an `.emulecollection` file.

Links are found both in `<a href="ed2k://...">` anchors and in plain text, and are deduplicated by
hash and size, so the same file linked with two names is collected once.

## Settings (⚙ in the popup)

- **Close tabs after adding or sending their links**: tidy up once a tab has been grabbed.
- **Click the "thanks" button on forum pages with no visible links**: some forums hide ed2k links
  until you thank the author. When enabled, EDD2k clicks that button for you and the page reloads;
  rescan with ⟳ afterwards. Off by default.
- **aMule Web address**: where your aMule Web is served, for example `http://emule.lan`. A path
  prefix is accepted.
- **aMule Web password**: the admin password. Leave it blank to use this browser's aMule Web session.

## Installation

From source: download or clone the repository, open `chrome://extensions`, enable **Developer mode**
and choose **Load unpacked** pointing at the repository folder.

From a zip: run `npm run pack`, then drag `dist/edd2k-<version>.zip` onto `chrome://extensions`.

## Permissions

| Permission | Why |
|------------|-----|
| `tabs` | Read the title and URL of open tabs to group links by page |
| `scripting` + host permissions on `http://` and `https://` | Inject the scanner into every open tab, not only the active one |
| `storage` | Keep the collection and settings between sessions |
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
