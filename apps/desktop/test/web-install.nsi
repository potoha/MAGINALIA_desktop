; A silent installer that only runs the download macros of packaging/web-install.nsh.
; Built and run by web-install-smoke.mjs; it touches nothing outside its own folder.
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"
!define VERSION "0.0.0"
!define MAGINALIA_COMPONENTS_DIR "$EXEDIR\components"
Var MAGINALIA_NDLOCR_STATE
Var STATE
!include "${PROJECT_DIR}\packaging\web-install.nsh"
Name "MAGINALIA download test"
InstallDir "$EXEDIR\app"
RequestExecutionLevel user
SilentInstall silent
ShowInstDetails show
Page instfiles
Section
  InitPluginsDir
  ${GetParameters} $R0
  ${GetOptions} $R0 "/ndlocr=" $STATE
  ${If} $STATE == "on"
    StrCpy $MAGINALIA_NDLOCR_STATE ${BST_CHECKED}
  ${ElseIf} $STATE == "off"
    StrCpy $MAGINALIA_NDLOCR_STATE ${BST_UNCHECKED}
  ${EndIf}
  !insertmacro MAGINALIA_Fetch App "app" "app.7z" "${TEST_URL}/app.7z" "${TEST_SHA512}" $MAGINALIA_APP_PACKAGE_FILE
  !insertmacro MAGINALIA_CheckNdlocr
  ${If} $MAGINALIA_NDLOCR_STATE == ${BST_CHECKED}
  ${AndIf} $MAGINALIA_NDLOCR_READY == "0"
    !insertmacro MAGINALIA_Fetch Ndlocr "ndlocr" "${MAGINALIA_NDLOCR_PACK}" "${TEST_URL}/${MAGINALIA_NDLOCR_PACK}" "${MAGINALIA_NDLOCR_SHA512}" $MAGINALIA_NDLOCR_PACK_FILE
  ${EndIf}
  !insertmacro MAGINALIA_InstallNdlocr
  FileOpen $0 "$EXEDIR\result.txt" w
  FileWrite $0 "$MAGINALIA_APP_PACKAGE_FILE|$MAGINALIA_NDLOCR_PACK_FILE|$MAGINALIA_NDLOCR_READY"
  FileClose $0
SectionEnd
