on run arguments
    set editorPath to item 1 of arguments
    set logPath to item 2 of arguments
    activate
    set choice to button returned of (display dialog "Окно «Метки» не открылось. Можно посмотреть сообщение запуска или открыть редактор в Safari." with title "Метка" buttons {"Закрыть", "Показать ошибку", "Открыть в Safari"} default button "Открыть в Safari")
    if choice is "Открыть в Safari" then
        do shell script "/usr/bin/open -b com.apple.Safari " & quoted form of editorPath
    else if choice is "Показать ошибку" then
        do shell script "/usr/bin/open -b com.apple.TextEdit " & quoted form of logPath
    end if
end run
