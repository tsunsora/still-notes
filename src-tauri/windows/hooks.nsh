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
Var StillDesktopChoice

; Only the WinUI setup passes /GATE. Wait until prerequisites are ready,
; then let the window recheck the destination and honor Cancel before we
; remove an old install or change any files. A lost window fails closed.
Function StillConfirmSetup
  ${GetOptions} $CMDLINE "/GATE=" $R0
  ${IfNot} ${Errors}
    System::Call 'kernel32::CallNamedPipeW(w "\\.\pipe\$R0", *i 1, i 4, *i .r1, i 4, *i .r2, i 5000) i .r0'
    ${If} $0 = 0
    ${OrIf} $2 != 4
    ${OrIf} $1 < 1
    ${OrIf} $1 > 2
      Abort
    ${EndIf}
    StrCpy $StillDesktopChoice $1
  ${EndIf}
FunctionEnd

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
  Call StillConfirmSetup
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

; Tauri's /UPDATE only migrates links targeting a binary in $INSTDIR. A
; previous install can instead be under a Windows package's LocalCache.
; Edit the existing link in place to keep its arguments and AppUserModelID.
; Use a macro because Tauri defines MAINBINARYNAME after including this file.
!macro StillRepairShortcut link
  ${If} ${FileExists} "${link}"
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}", .r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("${link}", ${STGM_READWRITE}).r3'
        ${If} $3 = 0
          ${IShellLink::GetPath} $0 '(.r2, ${NSIS_MAX_STRLEN}, 0, ${SLGP_RAWPATH}).r3'
          ${GetFileName} "$2" $4
          ${If} $3 = 0
          ${AndIf} $4 == "${MAINBINARYNAME}.exe"
          ${AndIf} $2 != "$INSTDIR\${MAINBINARYNAME}.exe"
            ${IShellLink::GetIconLocation} $0 '(.r4, ${NSIS_MAX_STRLEN}, .r5)'
            ${IShellLink::SetPath} $0 '(w "$INSTDIR\${MAINBINARYNAME}.exe").r3'
            ${If} $3 = 0
              ${IShellLink::SetWorkingDirectory} $0 '(w "$INSTDIR")'
              ${If} $4 == $2
                ${IShellLink::SetIconLocation} $0 '(w "$INSTDIR\${MAINBINARYNAME}.exe", $5)'
              ${EndIf}
              ${IPersistFile::Save} $1 '("${link}", 1).r3'
              ${If} $3 != 0
                DetailPrint "Could not save the updated shortcut ${link}"
              ${EndIf}
            ${EndIf}
          ${EndIf}
        ${EndIf}
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

; The setup window uses /NS to suppress Tauri's default pair of links.
; Keep custom arguments and icons. Never replace another app's shortcut.
!macro StillEnsureShortcut link
  !insertmacro StillRepairShortcut "${link}"
  ${IfNot} ${FileExists} "${link}"
    CreateShortcut "${link}" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "${link}"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $UpdateMode = 1
  ${AndIf} $NoShortcutMode != 1
    !insertmacro StillRepairShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro StillRepairShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}
  ${If} $StillDesktopChoice != ""
    !insertmacro StillEnsureShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${If} $StillDesktopChoice = 1
      !insertmacro StillEnsureShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
    ${ElseIf} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      !insertmacro StillRepairShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
      !insertmacro IsShortcutTarget "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      Pop $0
      ${If} $0 = 1
        Delete "$DESKTOP\${PRODUCTNAME}.lnk"
      ${EndIf}
    ${EndIf}
  ${ElseIf} $StillElectronRemoved = 1
    ; Automatic migration keeps the shortcuts the Electron user chose.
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
