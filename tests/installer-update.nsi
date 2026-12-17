; Exercise the generated Tauri shortcut functions and the real postinstall hook.
; The test driver redirects the shell folders in the includes to this EXE's folder.
Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "check.exe"
!addplugindir "${TAURI_PLUGINS}"
!include MUI2.nsh
!include FileFunc.nsh
!include Win\COM.nsh
!include Win\Propkey.nsh
!include "hooks.nsh"

!define BUNDLEID "com.still.notes"
!define MAINBINARYNAME "Still Notes"
!define PRODUCTNAME "Still Notes"
!define STARTMENUFOLDER ""
Var AppStartMenuFolder
Var OldMainBinaryName
Var UpdateMode
Var NoShortcutMode
Var WixUninstallKey
!include "shell.nsh"
!include "shortcuts.nsh"

Section
  StrCpy $INSTDIR "$EXEDIR\Installed"
  SetOutPath "$INSTDIR"
  ; Give the test link the same shell identity as a previous Tauri install.
  ${If} ${FileExists} "$EXEDIR\Programs\Still Notes.lnk"
    !insertmacro SetLnkAppUserModelId "$EXEDIR\Programs\Still Notes.lnk"
  ${EndIf}
  StrCpy $OldMainBinaryName "Still Notes.exe"
  StrCpy $UpdateMode 1
  ${GetOptions} $CMDLINE "/NS" $NoShortcutMode
  ${IfNot} ${Errors}
    StrCpy $NoShortcutMode 1
  ${EndIf}
  Call CreateOrUpdateStartMenuShortcut
  Call CreateOrUpdateDesktopShortcut
  !insertmacro NSIS_HOOK_POSTINSTALL
SectionEnd
