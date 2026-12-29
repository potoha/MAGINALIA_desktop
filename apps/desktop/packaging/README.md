# Windows packaging notes

The application release version is read from `apps/desktop/package.json`. The staged manifest and NSIS product metadata use that version; the installer artifact name includes it. The installed name (Start Menu, shortcuts, exe) is `MAGINALIA` since 0.3.0, without a codename; the name shown inside the app follows the release codename and is separate (`src/branding.ts`). The `appId` (`org.maginalia.desktop.alpha1`), the staged manifest name and the userData location are intentionally unchanged from α1 so that an upgrade keeps its install identity and data.

## Optional Desktop shortcut

The Desktop shortcut is unchecked by default. If `MAGINALIA.lnk` already exists when the installer runs, including during an upgrade or reinstall, the installer preserves it and reports that it did not add another shortcut.

The installer cannot reliably tell whether a same-name shortcut was replaced after installation. It therefore does not delete the optional Desktop shortcut during uninstall. A shortcut created by MAGINALIA can remain and may be stale after uninstall; the user can remove it from the Desktop. The Start Menu shortcut remains installer-managed.

When upgrading over 0.1.0 or 0.2.x, the installer removes `MAGINALIA desktop α1.lnk` or `MAGINALIA Alpha2 Wild Berry.lnk` from the Desktop only if it points to that release's executable in the install directory, and then creates `MAGINALIA.lnk`. A stale `MAGINALIA α2 wild berry.lnk` from a pre-release build is retired under the same target-equality rule. See `docs/desktop-alpha2-packaging.md` for the install-directory analysis.

## Downloads

Since 0.3.0 the installer (`nsis-web` target, about 1 MB) carries no third-party software. It downloads from the GitHub Release of its version, checks SHA-512, and only then touches the installed version (`web-install.nsh`, specs/installer.md INS-08 and INS-09). `dist:windows` leaves these files in `release/upload/`, with `release/SHA256SUMS.txt` beside it. **Upload all of them to the Release `v<version>`; the installer does not work until they are public.** To try an installer before that, keep the files in one folder: a matching file beside the installer is used instead of a download.

| File | Contents |
| --- | --- |
| `MAGINALIA-desktop-<version>-Setup.exe` | the installer |
| `MAGINALIA-desktop-<version>-app.7z` | Electron, the app, Reviewer, Pandoc, Collector |
| `MAGINALIA-NDLOCR-Lite-1.3.1.7z` | NDLOCR-Lite, only for people who choose it |

The NDLOCR-Lite pack is pinned in `ndlocr-pack.json` and is not rebuilt with the app, so an update does not download it again. Later releases keep using the URL in the pin, so do not delete it from the Release it points to. `package:windows:ndlocr` makes a new pack when NDLOCR-Lite itself changes.

`node test/web-install-smoke.mjs` (Windows, after `package:windows:runtime`) runs the download macros against a local server.
