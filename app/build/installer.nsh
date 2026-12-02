!include "MUI2.nsh"

!macro customCheckAppRunning
  InitPluginsDir
  StrCpy $PowerShellPath "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $PowerShellPath "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  File /oname=$PLUGINSDIR\aw-close-installed.ps1 "${BUILD_RESOURCES_DIR}\close-installed-app.ps1"
  nsExec::ExecToLog '"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\aw-close-installed.ps1" -InstallRoot "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    SetErrorLevel 1
    Abort "Could not close the installed Achievement Watcher processes."
  ${EndIf}
  # An upgrade can choose a new destination. Stop the previous installation
  # before electron-builder invokes its uninstaller.
  ReadRegStr $1 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${If} $1 != ""
  ${AndIf} $1 != $INSTDIR
    nsExec::ExecToLog '"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\aw-close-installed.ps1" -InstallRoot "$1"'
    Pop $0
    ${If} $0 != 0
      SetErrorLevel 1
      Abort "Could not close the previous Achievement Watcher installation."
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  ${If} ${FileExists} "$newStartMenuLink"
    nsExec::ExecToLog '"$INSTDIR\watchdog\native\WindowsToast.exe" --register-shortcut "$newStartMenuLink"'
    Pop $0
    ${If} $0 != 0
      DetailPrint "The Start menu shortcut could not be registered for notification history."
    ${EndIf}
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "Software\Classes\AppUserModelId\${APP_ID}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\AppUserModelId\${APP_ID}" "IconUri" "$INSTDIR\watchdog\notification\icon\icon.ico"
  WriteRegDWORD SHELL_CONTEXT "Software\Classes\AppUserModelId\${APP_ID}" "ShowInSettings" 1
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegKey SHELL_CONTEXT "Software\Classes\AppUserModelId\${APP_ID}"
  InitPluginsDir
  File /oname=$PLUGINSDIR\aw-remove-login.ps1 "${BUILD_RESOURCES_DIR}\close-installed-app.ps1"
  StrCpy $0 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $0 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  nsExec::ExecToLog '"$0" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\aw-remove-login.ps1" -InstallRoot "$INSTDIR" -RemoveStartupOnly'
  Pop $0
  ${If} $0 != 0
    SetErrorLevel 1
    Abort "Could not remove the installed watchdog startup entry."
  ${EndIf}
  ${EndIf}
!macroend
