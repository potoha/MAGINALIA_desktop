!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "${PROJECT_DIR}\packaging\web-install.nsh"
!include "${PROJECT_DIR}\\packaging\\collector-install.nsh"

# Names of earlier releases, which were also their exe names. Only used to
# retire the optional Desktop shortcut of that release on upgrade.
!define MAGINALIA_ALPHA1_NAME "MAGINALIA desktop α1"
!define MAGINALIA_PRERELEASE_NAME "MAGINALIA α2 wild berry"
!define MAGINALIA_ALPHA2_NAME "MAGINALIA Alpha2 Wild Berry"

!ifndef BUILD_UNINSTALLER
Var MAGINALIA_OLD_LINK_REMOVED
Var MAGINALIA_DESKTOP_SHORTCUT_CHECKBOX
Var MAGINALIA_DESKTOP_SHORTCUT_STATE
Var MAGINALIA_NDLOCR_CHECKBOX
Var MAGINALIA_NDLOCR_STATE

!macro customPageAfterChangeDir
  !define MUI_PAGE_HEADER_TEXT "追加コンポーネント"
  !define MUI_PAGE_HEADER_SUBTEXT "必要な機能を選べます。あとからインストールし直して変更できます。"
  Page custom MAGINALIA_NdlocrPageCreate MAGINALIA_NdlocrPageLeave
  !undef MUI_PAGE_HEADER_TEXT
  !undef MUI_PAGE_HEADER_SUBTEXT
  !define MUI_PAGE_HEADER_TEXT "ショートカットを選ぶ"
  !define MUI_PAGE_HEADER_SUBTEXT "デスクトップにもアイコンを置くか選べます。"
  Page custom MAGINALIA_DesktopShortcutPageCreate MAGINALIA_DesktopShortcutPageLeave
  !undef MUI_PAGE_HEADER_TEXT
  !undef MUI_PAGE_HEADER_SUBTEXT
!macroend

Function MAGINALIA_DesktopShortcutPageCreate
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckbox} 0 0 100% 12u "デスクトップにもショートカットを作る"
  Pop $MAGINALIA_DESKTOP_SHORTCUT_CHECKBOX
  ${NSD_Uncheck} $MAGINALIA_DESKTOP_SHORTCUT_CHECKBOX
  nsDialogs::Show
FunctionEnd

Function MAGINALIA_DesktopShortcutPageLeave
  ${NSD_GetState} $MAGINALIA_DESKTOP_SHORTCUT_CHECKBOX $MAGINALIA_DESKTOP_SHORTCUT_STATE
FunctionEnd

Function MAGINALIA_NdlocrPageCreate
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckbox} 0 0 100% 14u "NDLOCR-Lite 1.3.1（文字認識機能）"
  Pop $MAGINALIA_NDLOCR_CHECKBOX
  IfFileExists "${MAGINALIA_COMPONENTS_DIR}\ndlocr\ndlocr-lite\ndlocr-lite.exe" MAGINALIA_NdlocrAlreadyInstalled
  # Up to 0.2.x it was inside the installation folder.
  IfFileExists "$INSTDIR\resources\ndlocr\ndlocr-lite\ndlocr-lite.exe" MAGINALIA_NdlocrAlreadyInstalled
  ${NSD_Uncheck} $MAGINALIA_NDLOCR_CHECKBOX
  Goto MAGINALIA_NdlocrCheckboxReady
  MAGINALIA_NdlocrAlreadyInstalled:
    ${NSD_Check} $MAGINALIA_NDLOCR_CHECKBOX
  MAGINALIA_NdlocrCheckboxReady:
  ${NSD_CreateLabel} 0 22u 100% 60u "書籍や資料の画像から文字を読み取り、引用の確認・修正を支援します。画像はこのPC内で処理され、インターネットへ送信しません。$\r$\n選ぶと、インストール中に約 ${MAGINALIA_NDLOCR_DOWNLOAD_MB} MB をダウンロードします（入れたあとの大きさは約 ${MAGINALIA_NDLOCR_SIZE_MB} MB）。一度入れると、更新のときはダウンロードしません。$\r$\n開発：国立国会図書館（MAGINALIAへの推奨を意味するものではありません）"
  Pop $0
  ${NSD_CreateButton} 0 84u 58% 16u "ライセンスと開発元を確認"
  Pop $0
  ${NSD_OnClick} $0 MAGINALIA_ShowNdlocrLicenses
  ${NSD_CreateLabel} 0 106u 100% 26u "選ばなくてもMAGINALIAの基本機能は使えます。"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function MAGINALIA_NdlocrPageLeave
  ${NSD_GetState} $MAGINALIA_NDLOCR_CHECKBOX $MAGINALIA_NDLOCR_STATE
FunctionEnd

Function MAGINALIA_ShowNdlocrLicenses
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\MAGINALIA-NDLOCR-Licenses"
  File /r "${PROJECT_DIR}\packaging\runtime\ndlocr\licenses\*.*"
  ExecShell "open" "$PLUGINSDIR\MAGINALIA-NDLOCR-Licenses\LICENSES.txt"
FunctionEnd
!endif

# An earlier release's uninstaller never removes the optional Desktop shortcut,
# so it would dangle at the removed old-named executable. Delete it only when it
# points at that executable inside this install directory, and carry the user's
# choice over to the new name. RELEASE is ALPHA1, PRERELEASE or ALPHA2.
!macro MAGINALIA_RetireOldDesktopShortcut RELEASE
  IfFileExists "$DESKTOP\${MAGINALIA_${RELEASE}_NAME}.lnk" 0 MAGINALIA_${RELEASE}_ShortcutDone
    System::Call 'Kernel32::SetEnvironmentVariable(t "MAGINALIA_OLD_LNK", t "$DESKTOP\${MAGINALIA_${RELEASE}_NAME}.lnk")i'
    System::Call 'Kernel32::SetEnvironmentVariable(t "MAGINALIA_OLD_EXE", t "$INSTDIR\${MAGINALIA_${RELEASE}_NAME}.exe")i'
    nsExec::Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$l=(New-Object -ComObject WScript.Shell).CreateShortcut($$env:MAGINALIA_OLD_LNK);if($$l.TargetPath -ieq $$env:MAGINALIA_OLD_EXE){Remove-Item -LiteralPath $$env:MAGINALIA_OLD_LNK;exit 0}else{exit 3}"'
    Pop $0
    ${If} $0 == 0
      StrCpy $MAGINALIA_OLD_LINK_REMOVED "1"
    ${EndIf}
  MAGINALIA_${RELEASE}_ShortcutDone:
!macroend

!macro customInstall
  !insertmacro MAGINALIA_InstallNdlocr
  StrCpy $MAGINALIA_OLD_LINK_REMOVED "0"
  !insertmacro MAGINALIA_RetireOldDesktopShortcut ALPHA1
  !insertmacro MAGINALIA_RetireOldDesktopShortcut PRERELEASE
  !insertmacro MAGINALIA_RetireOldDesktopShortcut ALPHA2
  ${If} $MAGINALIA_DESKTOP_SHORTCUT_STATE == ${BST_CHECKED}
  ${OrIf} $MAGINALIA_OLD_LINK_REMOVED == "1"
    IfFileExists "$DESKTOP\MAGINALIA.lnk" MAGINALIA_DesktopShortcutConflict
    CreateShortCut "$DESKTOP\MAGINALIA.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    Goto MAGINALIA_DesktopShortcutDone
    MAGINALIA_DesktopShortcutConflict:
      MessageBox MB_ICONEXCLAMATION|MB_OK "同じ名前のショートカットがあるため、デスクトップには追加しませんでした。"
    MAGINALIA_DesktopShortcutDone:
  ${EndIf}
  !insertmacro MAGINALIA_RegisterCollectorHost
!macroend
