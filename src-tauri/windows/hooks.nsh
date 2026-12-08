; Still Notes installer hooks.
;
; Upgrading from the Electron versions (1.x): electron-builder registered a
; per-user uninstall entry under a GUID derived from the app id com.still.notes
; (UUID v5 in electron-builder's namespace), plus its install-location key
; Software\<GUID>. The entry's DisplayName carries the version
; ("Still Notes 1.9.0") and InstallLocation is empty, so the entry is found by
; that GUID and the uninstaller path is read from UninstallString. Before
; installing, that copy is removed silently so only one Still Notes remains.
; Notes and settings (%APPDATA%\Still) are never touched.
;
; The Electron keys are deleted whether or not the old uninstaller could run:
; an entry whose uninstaller is already gone only shows a dead "Still Notes
; 1.x" item in Installed apps. This also repairs machines that reached 2.0
; with that dead entry left behind: the next update runs this hook again, and
; Tauri then writes its own "Still Notes" uninstall entry.
;
; Electron's updater starts the new installer with "--updated /S --force-run";
; --force-run asks for the app to be started once installation finishes.

!define STILL_ELECTRON_GUID "0919755d-35fc-5c3e-b89b-f67f447c0c73"
!define STILL_UNINSTALL_ROOT "Software\Microsoft\Windows\CurrentVersion\Uninstall"

; Shortcuts the Electron install had, so the upgrade keeps the user's choice.
Var StillElectronRemoved
Var StillHadDesktop
Var StillHadStartMenu

; Stack in: the uninstall key name. Removes the Electron install registered
; there, then the key itself.
Function StillRemoveElectronKey
  Exch $4
  Push $0
  Push $1
  Push $2
  Push $3
  ReadRegStr $0 HKCU "${STILL_UNINSTALL_ROOT}\$4" "UninstallString"
  ReadRegStr $1 HKCU "${STILL_UNINSTALL_ROOT}\$4" "DisplayName"
  ; Nothing registered under this name.
  ${If} $0 == ""
  ${AndIf} $1 == ""
    Goto done
  ${EndIf}
  ; The GUID is this app's, but only clean up an entry that says so.
  StrCpy $2 $1 11
  StrCmp $2 "Still Notes" 0 done
  ; UninstallString is "C:\...\Uninstall Still Notes.exe" /currentuser
  StrCpy $1 $0 1
  StrCmp $1 '"' 0 forget
  StrCpy $0 $0 "" 1
  StrCpy $2 0
  scan:
    StrCpy $1 $0 1 $2
    StrCmp $1 "" forget
    StrCmp $1 '"' found
    IntOp $2 $2 + 1
    Goto scan
  found:
  StrCpy $0 $0 $2
  ; Only run an electron-builder uninstaller for this app.
  StrCpy $1 $0 "" -26
  StrCmp $1 "\Uninstall Still Notes.exe" run
  StrCpy $1 $0 "" -20
  StrCmp $1 "\Uninstall Still.exe" run forget
  run:
  ; Already gone: only the registration is left.
  IfFileExists "$0" 0 forget
  ${GetParent} "$0" $3
  ; Never touch the folder this installer is writing to.
  StrCmp $3 $INSTDIR forget
  StrCpy $StillElectronRemoved 1
  StrCpy $StillHadDesktop 0
  StrCpy $StillHadStartMenu 0
  IfFileExists "$DESKTOP\Still Notes.lnk" 0 +2
    StrCpy $StillHadDesktop 1
  IfFileExists "$SMPROGRAMS\Still Notes.lnk" 0 +2
    StrCpy $StillHadStartMenu 1
  DetailPrint "Removing the previous Still Notes installation from $3"
  ; Run a copy, as electron-builder does when it replaces an install: the
  ; uninstaller then isn't inside the folder it deletes, and _?= still makes
  ; it uninstall $3 and lets ExecWait wait for it.
  InitPluginsDir
  ClearErrors
  CopyFiles /SILENT "$0" "$PLUGINSDIR\still-electron-uninstaller.exe"
  ${If} ${Errors}
    ExecWait '"$0" /S /currentuser _?=$3'
  ${Else}
    ExecWait '"$PLUGINSDIR\still-electron-uninstaller.exe" /S /currentuser _?=$3'
    Delete "$PLUGINSDIR\still-electron-uninstaller.exe"
  ${EndIf}
  Delete "$0"
  RMDir "$3"
  forget:
  DeleteRegKey HKCU "${STILL_UNINSTALL_ROOT}\$4"
  done:
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  Pop $4
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Push "${STILL_ELECTRON_GUID}"
  Call StillRemoveElectronKey
  Push "{${STILL_ELECTRON_GUID}}"
  Call StillRemoveElectronKey
  Call StillForgetElectronLocation
!macroend

; electron-builder's install-location key. Deleted once no Electron copy is
; left at the location it records.
Function StillForgetElectronLocation
  Push $0
  ReadRegStr $0 HKCU "Software\${STILL_ELECTRON_GUID}" "InstallLocation"
  ${If} $0 == ""
  ${OrIfNot} ${FileExists} "$0\Uninstall Still Notes.exe"
    DeleteRegKey HKCU "Software\${STILL_ELECTRON_GUID}"
  ${EndIf}
  Pop $0
FunctionEnd

!macro NSIS_HOOK_POSTINSTALL
  ; Don't add shortcuts the user had removed from the Electron install.
  ${If} $StillElectronRemoved = 1
    ${If} $StillHadDesktop = 0
      Delete "$DESKTOP\Still Notes.lnk"
    ${EndIf}
    ${If} $StillHadStartMenu = 0
      Delete "$SMPROGRAMS\Still Notes.lnk"
    ${EndIf}
  ${EndIf}
  ${GetOptions} $CMDLINE "--force-run" $R0
  ${IfNot} ${Errors}
    nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
  ${EndIf}
!macroend
