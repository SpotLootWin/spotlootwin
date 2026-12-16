; SpotLootWin installer look: dark, on-brand pages instead of the stock white wizard.
; electron-builder includes this file before its own installer script (see "nsis.include" in package.json).
; Flow: Welcome (Install) -> progress -> Finish (Open SpotLootWin). Always installs for the current user only,
; so there is no "for all users?" question, no admin prompt and no folder question.

!include LogicLib.nsh
!include WinMessages.nsh

; Page colours (the welcome, finish and header areas use these).
!define MUI_BGCOLOR "11141C"
!define MUI_TEXTCOLOR "EEF1F6"
!define MUI_FINISHPAGE_LINK_COLOR "6FD6FF"
; Plain checkbox so its label can be light on dark (Windows' themed checkbox ignores text colours).
!define MUI_FORCECLASSICCONTROLS
; The progress list stays readable on dark.
!define MUI_INSTFILESPAGE_COLORS "C9D0DC 0B0D13"
!define MUI_INSTFILESPAGE_PROGRESSBAR "colored"

!define MUI_CUSTOMFUNCTION_GUIINIT slwGuiInit
!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.slwGuiInit
!endif

; Paint the whole window dark: the button bar, the branding line and the separators.
!macro slwPaintWindow
  SetCtlColors $HWNDPARENT "EEF1F6" "11141C"
  GetDlgItem $0 $HWNDPARENT 1028
  SetCtlColors $0 "5B6578" "11141C"
  GetDlgItem $0 $HWNDPARENT 1256
  SetCtlColors $0 "5B6578" "11141C"
  !insertmacro slwHideLines
!macroend

; The thin white separator lines look wrong on dark. MUI shows them again on every page, so each page hides them.
!macro slwHideLines
  GetDlgItem $0 $HWNDPARENT 1035
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1045
  ShowWindow $0 0
!macroend

; Paint the current inner page (the part between the header and the buttons) dark, and the progress bar orange.
!macro slwPaintPage
  FindWindow $0 "#32770" "" $HWNDPARENT
  SetCtlColors $0 "EEF1F6" "11141C"
  GetDlgItem $1 $0 1006
  SetCtlColors $1 "EEF1F6" "11141C"
  GetDlgItem $1 $0 1004
  ${If} $1 != 0
    System::Call 'UXTHEME::SetWindowTheme(p$1,w" ",w" ")'
    SendMessage $1 0x0409 0 0x002C5AFF ; PBM_SETBARCOLOR takes 0x00BBGGRR: #FF5A2C
    SendMessage $1 0x2001 0 0x00251D18 ; PBM_SETBKCOLOR #181D25
  ${EndIf}
  GetDlgItem $1 $0 1027
  ShowWindow $1 0
  Push $0
  !insertmacro slwHideLines
  Pop $0
!macroend

Function slwGuiInit
  Push $0
  !insertmacro slwPaintWindow
  Pop $0
FunctionEnd
!ifdef BUILD_UNINSTALLER
Function un.slwGuiInit
  Push $0
  !insertmacro slwPaintWindow
  Pop $0
FunctionEnd
!endif

!ifndef BUILD_UNINSTALLER
Function slwInstFilesShow
  Push $0
  Push $1
  !insertmacro slwPaintPage
  ; Show the progress list straight away, as a quiet dark log.
  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $0 1016
  ShowWindow $1 5
  GetDlgItem $1 $HWNDPARENT 3 ; Back does nothing while installing
  ShowWindow $1 0
  Pop $1
  Pop $0
FunctionEnd
!endif
!ifdef BUILD_UNINSTALLER
Function un.slwInstFilesShow
  Push $0
  Push $1
  !insertmacro slwPaintPage
  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $0 1016
  ShowWindow $1 5
  GetDlgItem $1 $HWNDPARENT 3 ; Back does nothing while installing
  ShowWindow $1 0
  Pop $1
  Pop $0
FunctionEnd
!endif

; Words on the pages.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to SpotLootWin"
  !define MUI_WELCOMEPAGE_TEXT "Spot it, Loot it, Win it!$\r$\n$\r$\nSpotLootWin finds games that are free to keep right now, helps you add them to your store accounts, and puts every game you own in one library.$\r$\n$\r$\nIt installs just for you, takes about a minute and needs no admin rights.$\r$\n$\r$\nClick Install to start."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW slwWelcomeShow
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Comes right before electron-builder's install-progress page: colour it when it opens.
!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW slwInstFilesShow
  !define MUI_PAGE_HEADER_TEXT "Installing SpotLootWin"
  !define MUI_PAGE_HEADER_SUBTEXT "Copying the app to your user folder. This takes about a minute."
!macroend

!ifndef BUILD_UNINSTALLER
Function slwWelcomeShow
  Push $0
  ; The Next button installs straight away (there are no other questions).
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:&Install"
  !insertmacro slwHideLines
  Pop $0
FunctionEnd
!endif

; Per-user install, never ask.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customFinishPage
  Function slwStartApp
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  FunctionEnd
  !define MUI_FINISHPAGE_TITLE "SpotLootWin is ready"
  !define MUI_FINISHPAGE_TEXT "It is in your Start menu and on your desktop.$\r$\n$\r$\nWhen you close the window, SpotLootWin keeps running next to the clock so it can tell you when a new game is free. Right-click its icon there to quit."
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Open SpotLootWin now"
  !define MUI_FINISHPAGE_RUN_FUNCTION "slwStartApp"
  !define MUI_FINISHPAGE_BUTTON "&Done"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW slwFinishShow
  !insertmacro MUI_PAGE_FINISH
!macroend

!ifndef BUILD_UNINSTALLER
Function slwFinishShow
  Push $0
  !insertmacro slwHideLines
  GetDlgItem $0 $HWNDPARENT 3 ; Back: nothing to go back to
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 2 ; Cancel: the install is already done
  ShowWindow $0 0
  Pop $0
FunctionEnd
!endif

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Remove SpotLootWin"
  !define MUI_WELCOMEPAGE_TEXT "This removes the SpotLootWin app from this PC.$\r$\n$\r$\nYour library, settings and store sign-ins stay in your user folder, so reinstalling later picks up where you left off.$\r$\n$\r$\nClick Remove to continue."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.slwUnWelcomeShow
  !insertmacro MUI_UNPAGE_WELCOME
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.slwInstFilesShow
!macroend

!ifdef BUILD_UNINSTALLER
Function un.slwUnWelcomeShow
  Push $0
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:&Remove"
  !insertmacro slwHideLines
  Pop $0
FunctionEnd
!endif
