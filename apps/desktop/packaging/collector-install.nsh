# Collector integration in the Desktop installer (Collector shrink K1 / C4, 2026-12-09).
#
# The installer, not the app, registers the Collector Native Messaging Host, the same way other
# Windows programs do it:
#  - The Host and a static manifest ship in $INSTDIR\resources\collector-host\. The manifest's
#    `path` is relative ("MAGINALIA-Collector-Host.exe"), which Chrome and Edge resolve against the
#    manifest's own folder, so nothing is generated at install time.
#  - customInstall writes the default value of the two HKCU keys (Chrome, Edge) to that manifest.
#    Vivaldi and other Chromium browsers read the Chrome key. An older registration (the A/B folder
#    under %LOCALAPPDATA%\Programs\MAGINALIA Collector written by the app before K1) is simply
#    overwritten; that old folder is left on disk and the app tells the user it may be deleted.
#  - customUnInstall (a real uninstall only, never an update) deletes each key only when its value
#    is ours (this install's manifest, or the pre-K1 manifest path). A foreign value stays.
#  - Install is per user only (customInstallMode), so HKCU is always the installing user's.
#  - customCheckAppRunning first downloads what this version needs (web-install.nsh), then ends Collector Host processes that run from THIS install folder
#    (a browser starts them; they hold the exe open), silently, then runs electron-builder's normal
#    "app is running" check. The extension keeps unsent quotes and sends them again.
# Checked by src/collector-install.test.ts.

!include "LogicLib.nsh"

!define MAGINALIA_COLLECTOR_HOST_KEY_CHROME "Software\Google\Chrome\NativeMessagingHosts\org.maginalia.collector"
!define MAGINALIA_COLLECTOR_HOST_KEY_EDGE "Software\Microsoft\Edge\NativeMessagingHosts\org.maginalia.collector"
!define MAGINALIA_COLLECTOR_HOST_DIR "resources\collector-host"
!define MAGINALIA_COLLECTOR_HOST_EXE "MAGINALIA-Collector-Host.exe"
!define MAGINALIA_COLLECTOR_MANIFEST_NAME "org.maginalia.collector.json"
!define MAGINALIA_COLLECTOR_LEGACY_PROGRAM_SUBPATH "Programs\MAGINALIA Collector"

# Per-user install only: skips electron-builder's "only me / all users" page and always installs
# for the current user (multiUserUi.nsh). The custom component pages stay.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

# With the "only me / all users" page skipped, the first page would be the "additional components"
# page and the installer seemed to start in the middle (PO, 2026-12-13). Start with the standard
# welcome page instead.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TEXT "$(^NameDA) をこの PC に入れます。$\r$\n$\r$\nインストール中に、必要な部品（約 200 MB）を GitHub からダウンロードします。インターネットにつないでおいてください。$\r$\n$\r$\n続けるには「次へ」を押してください。"
  !insertmacro MUI_PAGE_WELCOME
!macroend

# customCheckAppRunning replaces electron-builder's check, which then no longer includes these two.
!include "getProcessInfo.nsh"
Var pid

!macro MAGINALIA_StopCollectorHost
  Push $0
  System::Call 'Kernel32::SetEnvironmentVariable(t "MAGINALIA_COLLECTOR_HOST_DIR", t "$INSTDIR\${MAGINALIA_COLLECTOR_HOST_DIR}\")i'
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$d = $$env:MAGINALIA_COLLECTOR_HOST_DIR; Get-Process -Name 'MAGINALIA-Collector-Host' -ErrorAction SilentlyContinue | Where-Object { $$_.Path -and $$_.Path.StartsWith($$d, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue; exit 0"`
  Pop $0
  System::Call 'Kernel32::SetEnvironmentVariable(t "MAGINALIA_COLLECTOR_HOST_DIR", t "")i'
  Sleep 300
  Pop $0
!macroend

!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    !insertmacro MAGINALIA_FetchPackages
  !endif
  !insertmacro MAGINALIA_StopCollectorHost
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

# Called from customInstall (installer-shortcut.nsh).
!macro MAGINALIA_RegisterCollectorHost
  ${If} $installMode == "CurrentUser"
    WriteRegStr HKCU "${MAGINALIA_COLLECTOR_HOST_KEY_CHROME}" "" "$INSTDIR\${MAGINALIA_COLLECTOR_HOST_DIR}\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"
    WriteRegStr HKCU "${MAGINALIA_COLLECTOR_HOST_KEY_EDGE}" "" "$INSTDIR\${MAGINALIA_COLLECTOR_HOST_DIR}\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"
  ${EndIf}
!macroend

# One key: removed only when its default value is `expected` (case-insensitive, as Windows paths
# are). The key itself goes only when it is then empty. Parent keys are never touched.
!macro MAGINALIA_UnregisterIfOurs hostKey expected
  ClearErrors
  ReadRegStr $R0 HKCU "${hostKey}" ""
  ${IfNot} ${Errors}
  ${AndIf} $R0 == "${expected}"
    DeleteRegValue HKCU "${hostKey}" ""
    DeleteRegKey /ifempty HKCU "${hostKey}"
  ${EndIf}
!macroend

# electron-builder's update path runs the previous uninstaller with --updated: the registration
# must survive it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ${if} $installMode == "CurrentUser"
      Push $R0
      !insertmacro MAGINALIA_UnregisterIfOurs "${MAGINALIA_COLLECTOR_HOST_KEY_CHROME}" "$INSTDIR\${MAGINALIA_COLLECTOR_HOST_DIR}\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"
      !insertmacro MAGINALIA_UnregisterIfOurs "${MAGINALIA_COLLECTOR_HOST_KEY_EDGE}" "$INSTDIR\${MAGINALIA_COLLECTOR_HOST_DIR}\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"
      !insertmacro MAGINALIA_UnregisterIfOurs "${MAGINALIA_COLLECTOR_HOST_KEY_CHROME}" "$LOCALAPPDATA\${MAGINALIA_COLLECTOR_LEGACY_PROGRAM_SUBPATH}\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"
      !insertmacro MAGINALIA_UnregisterIfOurs "${MAGINALIA_COLLECTOR_HOST_KEY_EDGE}" "$LOCALAPPDATA\${MAGINALIA_COLLECTOR_LEGACY_PROGRAM_SUBPATH}\${MAGINALIA_COLLECTOR_MANIFEST_NAME}"
      Pop $R0
      !insertmacro MAGINALIA_RemoveComponents
    ${endIf}
  ${endIf}
!macroend
