# The installer carries no third-party software: it downloads the app package (Electron, Pandoc,
# Reviewer, Collector Host and the app itself) and, when chosen, the NDLOCR-Lite pack, from the
# GitHub Release of this version. PO decision, 2026-12-29 (specs/installer.md INS-08, INS-09).
#
#  - Everything is downloaded and its SHA-512 checked BEFORE the installed version is touched
#    (customCheckAppRunning runs ahead of electron-builder's uninstallOldVersion), so a lost
#    connection leaves the previous version as it was.
#  - A file of the same name beside the installer is used instead of a download when its hash
#    matches. That is the offline install.
#  - NDLOCR-Lite lives outside $INSTDIR, which every update deletes, so it is downloaded once.
# Checked by src/web-install.test.ts and, on Windows, test/web-install-smoke.mjs.

!include "LogicLib.nsh"
!include "StdUtils.nsh"
# MAGINALIA_NDLOCR_PACK, _URL, _SHA512, _DOWNLOAD_MB, _SIZE_MB and _MANIFEST_SHA256, from ndlocr-pack.json.
!include "${PROJECT_DIR}\packaging\runtime\ndlocr-pack.nsh"

!define MAGINALIA_RELEASE_URL "https://github.com/potoha/MAGINALIA_desktop/releases/download/v${VERSION}"
# scripts/finish-installer.mjs gives electron-builder's archive this name.
!define MAGINALIA_APP_PACKAGE "MAGINALIA-desktop-${VERSION}-app.7z"
# Same folder as resolveComponentsDirectory (src/packaged-runtime-paths.ts).
!ifndef MAGINALIA_COMPONENTS_DIR # test/web-install.nsi uses its own folder
  !define MAGINALIA_COMPONENTS_DIR "$LOCALAPPDATA\MAGINALIA-components"
!endif

!ifndef BUILD_UNINSTALLER
Var MAGINALIA_APP_PACKAGE_FILE
Var MAGINALIA_NDLOCR_PACK_FILE
Var MAGINALIA_NDLOCR_READY

# Sets OUT to a checked local copy of NAME, or stops the installation.
!macro MAGINALIA_Fetch ID LABEL NAME URL SHA512 OUT
  Push $0
  StrCpy ${OUT} "$EXEDIR\${NAME}"
  ${If} ${FileExists} "${OUT}"
    ${StdUtils.HashFile} $0 "SHA2-512" "${OUT}"
    StrCmp $0 "${SHA512}" MAGINALIA_${ID}_Ready
  ${EndIf}
  StrCpy ${OUT} "$PLUGINSDIR\${NAME}"
  MAGINALIA_${ID}_Download:
    DetailPrint "${LABEL}をダウンロードしています…"
    inetc::get /CAPTION "${LABEL}をダウンロードしています" /USERAGENT "MAGINALIA Setup" /RESUME "通信が切れました。インターネットの接続を確かめて、「再試行」を押してください。" /TRANSLATE "%s をダウンロードしています" "接続しています…" "秒" "分" "時間" "" "%d KB（%d%%）／%d KB　%d.%01d KB/秒" "　残り %d %s%s" "${URL}" "${OUT}" /END
    Pop $0
    StrCmp $0 "Cancelled" MAGINALIA_${ID}_Stop
    ${If} $0 == "OK"
      ${StdUtils.HashFile} $0 "SHA2-512" "${OUT}"
      StrCmp $0 "${SHA512}" MAGINALIA_${ID}_Ready
      Delete "${OUT}"
      StrCpy $0 "ファイルの中身が違います"
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${LABEL}をダウンロードできませんでした（$0）。$\r$\n$\r$\nインターネットの接続を確かめて、「再試行」を押してください。" /SD IDCANCEL IDRETRY MAGINALIA_${ID}_Download
  MAGINALIA_${ID}_Stop:
    SetErrorLevel 2
    Abort "インストールを中止しました。PC にある MAGINALIA は変えていません。"
  MAGINALIA_${ID}_Ready:
  Pop $0
!macroend

# READY becomes "1" when this version's NDLOCR-Lite is already in the components folder.
!macro MAGINALIA_CheckNdlocr
  Push $0
  StrCpy $MAGINALIA_NDLOCR_READY "0"
  ${If} ${FileExists} "${MAGINALIA_COMPONENTS_DIR}\ndlocr\ndlocr-lite\ndlocr-lite.exe"
  ${AndIf} ${FileExists} "${MAGINALIA_COMPONENTS_DIR}\ndlocr\runtime-manifest.json"
    ${StdUtils.HashFile} $0 "SHA2-256" "${MAGINALIA_COMPONENTS_DIR}\ndlocr\runtime-manifest.json"
    ${If} $0 == "${MAGINALIA_NDLOCR_MANIFEST_SHA256}"
      StrCpy $MAGINALIA_NDLOCR_READY "1"
    ${EndIf}
  ${EndIf}
  Pop $0
!macroend

# Called first in customCheckAppRunning (collector-install.nsh).
!macro MAGINALIA_FetchPackages
  # installSection.nsh has included electron-builder's definition by now; replace it.
  !include "${PROJECT_DIR}\packaging\web-install-files.nsh"
  !insertmacro MAGINALIA_Fetch App "MAGINALIA の部品" "${MAGINALIA_APP_PACKAGE}" "${MAGINALIA_RELEASE_URL}/${MAGINALIA_APP_PACKAGE}" "${APP_64_HASH}" $MAGINALIA_APP_PACKAGE_FILE
  !insertmacro MAGINALIA_CheckNdlocr
  ${If} $MAGINALIA_NDLOCR_STATE == ${BST_CHECKED}
  ${AndIf} $MAGINALIA_NDLOCR_READY == "0"
    !insertmacro MAGINALIA_Fetch Ndlocr "文字認識（NDLOCR-Lite）" "${MAGINALIA_NDLOCR_PACK}" "${MAGINALIA_NDLOCR_URL}" "${MAGINALIA_NDLOCR_SHA512}" $MAGINALIA_NDLOCR_PACK_FILE
  ${EndIf}
!macroend

# Called from customInstall (installer-shortcut.nsh). An empty state means that the page was never
# shown (silent install): NDLOCR-Lite then stays as it is.
!macro MAGINALIA_InstallNdlocr
  ${If} $MAGINALIA_NDLOCR_STATE == ${BST_CHECKED}
    ${If} $MAGINALIA_NDLOCR_READY == "0"
      DetailPrint "文字認識（NDLOCR-Lite）を入れています…"
      RMDir /r "${MAGINALIA_COMPONENTS_DIR}\ndlocr"
      SetOutPath "${MAGINALIA_COMPONENTS_DIR}\ndlocr"
      Nsis7z::Extract "$MAGINALIA_NDLOCR_PACK_FILE"
      SetOutPath "$INSTDIR"
      !insertmacro MAGINALIA_CheckNdlocr
      ${If} $MAGINALIA_NDLOCR_READY == "0"
        RMDir /r "${MAGINALIA_COMPONENTS_DIR}\ndlocr"
        MessageBox MB_OK|MB_ICONEXCLAMATION "文字認識（NDLOCR-Lite）を入れられませんでした。MAGINALIA は使えます。$\r$\n空き容量を確かめてから、インストーラーをもう一度実行してください。" /SD IDOK
      ${EndIf}
    ${EndIf}
  ${ElseIf} $MAGINALIA_NDLOCR_STATE != ""
    RMDir /r "${MAGINALIA_COMPONENTS_DIR}\ndlocr"
  ${EndIf}
!macroend
!endif

# Called from customUnInstall (collector-install.nsh), on a real uninstall only.
!macro MAGINALIA_RemoveComponents
  RMDir /r "${MAGINALIA_COMPONENTS_DIR}"
!macroend
