!macro customHeader
  ; Request administrator privileges so the installer can write to Program Files
  ; and register the application properly. The installed app itself runs normally
  ; without admin rights and only requests access through Windows file dialogs.
  RequestExecutionLevel admin
!macroend

!macro preInit
  SetRegView 64
!macroend
