# Included from inside MAGINALIA_FetchPackages (web-install.nsh): electron-builder's own version
# downloads without a hash check, after the previous version is already gone.
!macroundef installApplicationFiles
!macro installApplicationFiles
  !insertmacro extractUsing7za "$MAGINALIA_APP_PACKAGE_FILE"
  File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
!macroend
