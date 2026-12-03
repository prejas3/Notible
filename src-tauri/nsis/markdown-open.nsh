; CCS/1 RULE:Open with registration only | SEC:leave extension defaults and UserChoice untouched
!macro NSIS_HOOK_POSTINSTALL
  !if "${BUNDLEID}" == "com.notible.app"
    WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "Notible.Markdown" ""
    WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "Notible.Markdown" ""
    WriteRegStr SHCTX "Software\Classes\Notible.Markdown" "" "Notible Markdown"
    WriteRegStr SHCTX "Software\Classes\Notible.Markdown\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
    WriteRegStr SHCTX "Software\Classes\Notible.Markdown\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  !endif
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !if "${BUNDLEID}" == "com.notible.app"
    DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "Notible.Markdown"
    DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "Notible.Markdown"
    DeleteRegKey SHCTX "Software\Classes\Notible.Markdown"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  !endif
!macroend
