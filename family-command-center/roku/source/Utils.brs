function FccOrigin(raw as string) as string
    value = raw.Trim()
    if value = "" then return ""
    hasScheme = CreateObject("roRegex", "^https?://", "i").IsMatch(value)
    if not hasScheme
        if CreateObject("roRegex", "^(\d+\.|localhost|\[)", "i").IsMatch(value)
            value = "http://" + value
        else
            value = "https://" + value
        end if
    end if
    match = CreateObject("roRegex", "^(https?)://([a-z0-9][a-z0-9.-]*|\[[a-f0-9:]+\])(:([0-9]{1,5}))?/?$", "i").Match(value)
    if match.Count() < 5 then return ""
    scheme = LCase(match[1])
    host = LCase(match[2])
    port = match[4]
    if port <> "" and (Val(port) < 1 or Val(port) > 65535) then return ""
    if port = "" and scheme = "http" and not hasScheme then port = "8123"
    if scheme = "https" and port = "443" then port = ""
    if scheme = "http" and port = "80" then port = ""
    result = scheme + "://" + host
    if port <> "" then result += ":" + port
    return result
end function

function FccCookieDomain(origin as string) as string
    value = CreateObject("roRegex", "^https?://", "i").Replace(origin, "")
    return CreateObject("roRegex", ":[0-9]+$", "").Replace(value, "")
end function

function FccColor(value as dynamic, fallback as string) as string
    if type(value) <> "String" and type(value) <> "roString" then return fallback
    if not CreateObject("roRegex", "^#[0-9a-f]{6}$", "i").IsMatch(value) then return fallback
    return "0x" + Mid(value, 2) + "ff"
end function
