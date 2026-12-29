; SpotLootWin installer look: one borderless dark card instead of the old grey wizard window.
; electron-builder includes this file before its own installer script (see "nsis.include" in package.json).
;
; Installer:   Welcome card (Install) -> progress card -> "You're all set" card (Open SpotLootWin / Close)
; Uninstaller: "Remove SpotLootWin?" card (Remove / Keep it) -> progress card -> "was removed" card (Close)
;
; Every card is a picture drawn in desktop/art/installer-art.html (fonts, gradients, buttons), unpacked at the
; size that matches the screen's display scale so Windows never stretches it. The buttons are cut-outs of the
; same picture that react to a click; the progress bar is Windows' own, recoloured and laid over the drawn track.
; Always installs for the current user only: no "for all users?" question, no admin prompt, no folder question.
; Silent runs (/S, used by auto-update) show none of this.

!include LogicLib.nsh
!include WinMessages.nsh
!include nsDialogs.nsh
!include "${BUILD_RESOURCES_DIR}\installer\slw-art.nsh" ; backslashes: makensis on Windows needs them, on Linux it converts them

!ifdef BUILD_UNINSTALLER
  !define SLW_UN "un."
  !define SLW_PAGE "un"
!else
  !define SLW_UN ""
  !define SLW_PAGE ""
!endif

Var slwScale   ; 100, 125, 150 or 200: which picture set is in use
Var slwW       ; card size in screen pixels
Var slwH
Var slwDlg     ; the current card's page window
!ifndef BUILD_UNINSTALLER
  Var slwLaunch
!endif

!macro customHeader
  ; Draw at the screen's real resolution (otherwise Windows blows up a 96-dpi window and everything looks soft).
  ManifestDPIAware true
  ; Move on from the progress card by itself when the files are in.
  AutoCloseWindow true
!macroend

!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.slwGuiInit
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT slwGuiInit
!endif

; $R0 = $R0 * scale / 100 (picture coordinates are in 100% pixels).
!macro slwScaled VALUE
  IntOp $R0 ${VALUE} * $slwScale
  IntOp $R0 $R0 / 100
!macroend

; Pushes a picture control: FILE from $PLUGINSDIR at 100% place X Y W H inside PARENT. Result in $R5.
; nsDialogs pages use nsDialogs::CreateControl so clicks reach nsDialogs::OnClick.
!macro slwPicture PARENT FILE X Y W H NSD
  !insertmacro slwScaled ${X}
  StrCpy $R1 $R0
  !insertmacro slwScaled ${Y}
  StrCpy $R2 $R0
  !insertmacro slwScaled ${W}
  StrCpy $R3 $R0
  !insertmacro slwScaled ${H}
  StrCpy $R4 $R0
  ; WS_CHILD|WS_VISIBLE|WS_CLIPSIBLINGS|SS_BITMAP|SS_NOTIFY
  !if ${NSD} == 1
    nsDialogs::CreateControl STATIC 0x5400010E 0 $R1 $R2 $R3 $R4 ""
    Pop $R5
  !else
    System::Call 'user32::CreateWindowEx(i 0, w "STATIC", w "", i 0x5400010E, i R1, i R2, i R3, i R4, p ${PARENT}, p 0, p 0, p 0) p .R5'
  !endif
  System::Call 'user32::LoadImage(p 0, w "$PLUGINSDIR\${FILE}.bmp", i 0, i 0, i 0, i 0x10) p .R6' ; LR_LOADFROMFILE
  SendMessage $R5 0x172 0 $R6 ; STM_SETIMAGE, IMAGE_BITMAP
  System::Call 'user32::SetWindowPos(p R5, p 0, i R1, i R2, i R3, i R4, i 0x14)'
!macroend

; A clickable picture cut out of a card, calling FUNC when clicked.
!macro slwButton FILE X Y W H FUNC
  !insertmacro slwPicture $slwDlg "${FILE}" ${X} ${Y} ${W} ${H} 1
  ${NSD_OnClick} $R5 ${FUNC}
!macroend

; The whole card behind everything else on the page.
!macro slwBackground PARENT FILE NSD
  !insertmacro slwPicture ${PARENT} "${FILE}" 0 0 ${SLW_W} ${SLW_H} ${NSD}
  System::Call 'user32::SetWindowPos(p R5, p 1, i 0, i 0, i 0, i 0, i 0x13)' ; HWND_BOTTOM, no move/size/activate
!macroend

; Moves window HWND to X Y W H (100% pixels) on the card.
!macro slwPlaceBar HWND X Y W H
  !insertmacro slwScaled ${X}
  StrCpy $R1 $R0
  !insertmacro slwScaled ${Y}
  StrCpy $R2 $R0
  !insertmacro slwScaled ${W}
  StrCpy $R3 $R0
  !insertmacro slwScaled ${H}
  StrCpy $R4 $R0
  System::Call 'user32::SetWindowPos(p ${HWND}, p 0, i R1, i R2, i R3, i R4, i 0x34)'
!macroend

!macro slwHide ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

; Window set-up, once, before it first shows.
Function ${SLW_UN}slwGuiInit
  Push $0
  Push $1
  Push $2
  Push $3
  Push $R0

  ; Display scale -> nearest picture set (175% gets the 150% set: a little smaller, still sharp).
  StrCpy $0 0
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r0' ; Windows 10 1607 and later
  ${If} $0 <= 0
    System::Call 'user32::GetDC(p 0) p .r1'
    System::Call 'gdi32::GetDeviceCaps(p r1, i 88) i .r0' ; LOGPIXELSX
    System::Call 'user32::ReleaseDC(p 0, p r1)'
  ${EndIf}
  ${If} $0 <= 0
    StrCpy $0 96
  ${EndIf}
  IntOp $0 $0 * 100
  IntOp $0 $0 / 96
  ${If} $0 < 113
    StrCpy $slwScale 100
  ${ElseIf} $0 < 138
    StrCpy $slwScale 125
  ${ElseIf} $0 < 188
    StrCpy $slwScale 150
  ${Else}
    StrCpy $slwScale 200
  ${EndIf}
  !insertmacro slwScaled ${SLW_W}
  StrCpy $slwW $R0
  !insertmacro slwScaled ${SLW_H}
  StrCpy $slwH $R0

  InitPluginsDir
  !insertmacro slwUnpackArt

  ; No title bar or frame: just the card. Keep the system menu so Alt+F4 and the taskbar still work.
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i -16) i .r0'
  IntOp $1 0x00C50080 ~ ; WS_CAPTION | WS_THICKFRAME | WS_MAXIMIZEBOX | DS_MODALFRAME
  IntOp $0 $0 & $1
  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -16, i r0)'
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i -20) i .r0'
  IntOp $1 0x00020301 ~ ; WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE
  IntOp $0 $0 & $1
  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -20, i r0)'

  ; Same centre as before, card size.
  System::Call '*(i, i, i, i) p .r1'
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r1)'
  System::Call '*$1(i .r0, i .r2, i .r3, i .R0)'
  System::Free $1
  IntOp $0 $0 + $3
  IntOp $0 $0 - $slwW
  IntOp $0 $0 / 2
  IntOp $2 $2 + $R0
  IntOp $2 $2 - $slwH
  IntOp $2 $2 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r0, i r2, i $slwW, i $slwH, i 0x34)' ; NOZORDER|NOACTIVATE|FRAMECHANGED
  SetCtlColors $HWNDPARENT "F1F4F9" "0D1017"

  ; Windows 11: rounded corners and a quiet border (ignored on Windows 10).
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'          ; DWMWA_WINDOW_CORNER_PREFERENCE = round
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i 0x00473A30, i 4)' ; DWMWA_BORDER_COLOR = #303A47

  Call ${SLW_UN}slwHideChrome
  Pop $R0
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; The wizard's own buttons, header, lines and branding text stay hidden: the card draws everything.
; (NSIS shows Back/Next again on each page, so every card calls this.)
Function ${SLW_UN}slwHideChrome
  Push $0
  !insertmacro slwHide 1
  !insertmacro slwHide 2
  !insertmacro slwHide 3
  !insertmacro slwHide 1028
  !insertmacro slwHide 1256
  !insertmacro slwHide 1034
  !insertmacro slwHide 1035
  !insertmacro slwHide 1036
  !insertmacro slwHide 1037
  !insertmacro slwHide 1038
  !insertmacro slwHide 1039
  !insertmacro slwHide 1045
  !insertmacro slwHide 1046
  Pop $0
FunctionEnd

; Stretch the page ($slwDlg) over the whole card.
Function ${SLW_UN}slwFitPage
  System::Call 'user32::SetWindowPos(p $slwDlg, p 0, i 0, i 0, i $slwW, i $slwH, i 0x14)'
  SetCtlColors $slwDlg "F1F4F9" "0D1017"
  Call ${SLW_UN}slwHideChrome
FunctionEnd

; Starts a card page. Leaves $slwDlg set.
!macro slwCardStart
  nsDialogs::Create 1018
  Pop $slwDlg
  ${If} $slwDlg == error
    Abort
  ${EndIf}
  Call ${SLW_UN}slwFitPage
!macroend

; Click handlers: go on (like Next) or close (like Cancel).
Function ${SLW_UN}slwNext
  Pop $0
  SendMessage $HWNDPARENT ${WM_COMMAND} 1 0
FunctionEnd
Function ${SLW_UN}slwCancel
  Pop $0
  SendMessage $HWNDPARENT ${WM_COMMAND} 2 0
FunctionEnd

; Progress card: the install/uninstall file page, with the card behind Windows' own progress bar.
Function ${SLW_UN}slwProgressShow
  Push $0
  Push $1
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  FindWindow $slwDlg "#32770" "" $HWNDPARENT
  Call ${SLW_UN}slwFitPage
  ; Hide the status line, the file list and "Show details".
  GetDlgItem $1 $slwDlg 1006
  ShowWindow $1 ${SW_HIDE}
  GetDlgItem $1 $slwDlg 1016
  ShowWindow $1 ${SW_HIDE}
  GetDlgItem $1 $slwDlg 1027
  ShowWindow $1 ${SW_HIDE}
  ; The bar: flat (no theme, no border), orange on the drawn track.
  GetDlgItem $1 $slwDlg 1004
  System::Call 'UXTHEME::SetWindowTheme(p r1, w " ", w " ")'
  System::Call 'user32::GetWindowLong(p r1, i -16) i .r0'
  IntOp $0 $0 & 0xFF7FFFFF ; no WS_BORDER
  System::Call 'user32::SetWindowLong(p r1, i -16, i r0)'
  System::Call 'user32::SetWindowLong(p r1, i -20, i 0)'
  SendMessage $1 0x0409 0 0x002C5AFF ; PBM_SETBARCOLOR (0x00BBGGRR) #FF5A2C
  SendMessage $1 0x2001 0 0x0030221C ; PBM_SETBKCOLOR #1C2230
  !insertmacro slwPlaceBar $1 ${SLW_progress_bar} ; same place on the uninstaller's card
  !insertmacro slwBackground $slwDlg "${SLW_PAGE}progress" 0
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  Pop $1
  Pop $0
FunctionEnd

!ifndef BUILD_UNINSTALLER
; ---------------------------------------------------------------- installer cards

!macro customWelcomePage
  Page custom slwWelcomeCreate
!macroend

Function slwWelcomeCreate
  !insertmacro slwCardStart
  !insertmacro slwButton "welcome-install" ${SLW_welcome_install} slwNext
  !insertmacro slwButton "welcome-close" ${SLW_welcome_close} slwCancel
  !insertmacro slwBackground $slwDlg "welcome" 1
  nsDialogs::Show
FunctionEnd

; Comes right before electron-builder's install-progress page.
!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW slwProgressShow
!macroend

; Per-user install, never ask.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customFinishPage
  ; Defined here, not above: $launchLink is declared after this file is included.
  Function slwFinishLeave
    ${If} $slwLaunch == 1
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
    ${EndIf}
  FunctionEnd
  Page custom slwFinishCreate slwFinishLeave
!macroend

Function slwFinishCreate
  StrCpy $slwLaunch 0
  !insertmacro slwCardStart
  !insertmacro slwButton "finish-open" ${SLW_finish_open} slwOpenApp
  !insertmacro slwButton "finish-done" ${SLW_finish_done} slwNext
  !insertmacro slwBackground $slwDlg "finish" 1
  nsDialogs::Show
FunctionEnd

Function slwOpenApp
  Pop $0
  StrCpy $slwLaunch 1
  SendMessage $HWNDPARENT ${WM_COMMAND} 1 0
FunctionEnd


!else
; ---------------------------------------------------------------- uninstaller cards

!macro customUnWelcomePage
  UninstPage custom un.slwUnWelcomeCreate
  ; For the uninstall-progress page that follows.
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.slwProgressShow
!macroend

Function un.slwUnWelcomeCreate
  !insertmacro slwCardStart
  !insertmacro slwButton "unwelcome-remove" ${SLW_unwelcome_remove} un.slwNext
  !insertmacro slwButton "unwelcome-keep" ${SLW_unwelcome_keep} un.slwCancel
  !insertmacro slwButton "unwelcome-close" ${SLW_unwelcome_close} un.slwCancel
  !insertmacro slwBackground $slwDlg "unwelcome" 1
  nsDialogs::Show
FunctionEnd

; Our own "was removed" card, then skip the stock finish page that electron-builder adds after it.
!macro customUninstallPage
  UninstPage custom un.slwUnFinishCreate
  !define MUI_PAGE_CUSTOMFUNCTION_PRE un.slwSkipPage
!macroend

Function un.slwUnFinishCreate
  !insertmacro slwCardStart
  !insertmacro slwButton "unfinish-done" ${SLW_unfinish_done} un.slwNext
  !insertmacro slwBackground $slwDlg "unfinish" 1
  nsDialogs::Show
FunctionEnd

Function un.slwSkipPage
  Abort
FunctionEnd
!endif

; Closing a running SpotLootWin before its files are replaced. Used by the installer and the uninstaller instead of
; electron-builder's own check, which counts processes in a way that misses the last one: when a single SpotLootWin.exe
; was left (an app slow to finish quitting), it went on, could not replace the files, and said "SpotLootWin cannot be
; closed" without ever having tried to close it.
; Here the question is the one that matters: can SpotLootWin.exe and app.asar be written to? Windows refuses that while any
; copy of the app runs, and while a virus scanner holds it. An app that is updating itself gets 5 seconds to quit on its own, then
; it is ended, again and again for about 30 seconds. Only after that is the user asked.
; No /T on taskkill: this installer was started by the app, so ending the app's whole tree would end the installer too.
!macro slwFileFree RESULT FILE
  ${If} ${FileExists} "${FILE}"
    Push $R9
    ClearErrors
    FileOpen $R9 "${FILE}" a ; opens without changing anything
    ${If} ${Errors}
      StrCpy ${RESULT} 0
    ${Else}
      FileClose $R9
    ${EndIf}
    ClearErrors
    Pop $R9
  ${EndIf}
!macroend
!macro slwExeFree RESULT
  StrCpy ${RESULT} 1
  !insertmacro slwFileFree ${RESULT} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !insertmacro slwFileFree ${RESULT} "$INSTDIR\resources\app.asar"
!macroend

!macro customCheckAppRunning
  Push $R6
  Push $R7
  Push $R8
  !insertmacro slwExeFree $R7
  ${If} $R7 == 0
  ${AndIf} ${isUpdated}
    StrCpy $R6 0
    ${DoWhile} $R7 == 0
      ${If} $R6 >= 20
        ${ExitDo}
      ${EndIf}
      IntOp $R6 $R6 + 1
      Sleep 250
      !insertmacro slwExeFree $R7
    ${Loop}
  ${EndIf}
  StrCpy $R6 0
  ${DoWhile} $R7 == 0
    ${If} $R6 >= 30
      StrCpy $R6 0
      ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDCANCEL`
        SetErrorLevel 2
        Quit
      ${EndIf}
    ${EndIf}
    IntOp $R6 $R6 + 1
    nsExec::Exec /TIMEOUT=10000 '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"'
    Pop $R8
    Sleep 1000
    !insertmacro slwExeFree $R7
  ${Loop}
  Pop $R8
  Pop $R7
  Pop $R6
!macroend

; After the files and shortcuts are in place: tell Windows the icons changed, so a taskbar pin or Start menu
; tile left from an earlier install does not keep a blank cached icon. ie4uinit -show rebuilds the icon cache
; for this user (Windows 10 and 11); the installer is 32-bit, so the 64-bit copy is reached through Sysnative.
!macro customInstall
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
  ${If} ${FileExists} "$WINDIR\Sysnative\ie4uinit.exe"
    nsExec::Exec '"$WINDIR\Sysnative\ie4uinit.exe" -show'
    Pop $0
  ${ElseIf} ${FileExists} "$SYSDIR\ie4uinit.exe"
    nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
    Pop $0
  ${EndIf}
!macroend
