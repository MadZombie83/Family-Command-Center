sub init()
    m.title = m.top.FindNode("title")
    m.status = m.top.FindNode("status")
    m.list = m.top.FindNode("list")
    m.qr = m.top.FindNode("qr")
    m.timer = m.top.FindNode("timer")
    m.list.ObserveField("itemSelected", "onSelected")
    m.timer.ObserveField("fire", "onTick")
    m.registry = CreateObject("roRegistrySection", "fcc")
    m.server = FccOrigin(m.registry.Read("server"))
    m.session = m.registry.Read("session")
    m.state = "setup"
    m.task = invalid
    m.seq = 0
    m.pendingPair = invalid
    m.rows = []
    m.viewer = invalid
    m.errors = 0
    m.display = invalid
    m.retryAction = ""
    m.top.SetFocus(true)
    if m.server = ""
        showSetup("Connect this Roku to your household server.")
    else
        probeServer(m.server)
    end if
end sub

sub setRows(rows as object)
    m.rows = rows
    content = CreateObject("roSGNode", "ContentNode")
    for each row in rows
        child = content.CreateChild("ContentNode")
        child.title = row.title
    end for
    m.list.content = content
    m.list.visible = true
    m.list.SetFocus(true)
end sub

sub showSetup(message as string)
    cancelRequest()
    m.timer.control = "stop"
    m.qr.visible = false
    m.list.itemSize = [1120,60]
    m.state = "setup"
    m.title.text = "Connect Family Command Center"
    m.status.text = message
    setRows([{title:"Enter server address",action:"address"},{title:"Retry saved server",action:"retry"},{title:"Exit",action:"exit"}])
end sub

sub probeServer(origin as string)
    m.checkServer = origin
    m.state = "checking"
    m.status.text = "Checking household server..."
    request("probe", "/api/health", "GET", {})
end sub

sub request(action as string, path as string, method as string, body as object)
    if m.task <> invalid then return
    m.seq++
    origin = m.server
    session = m.session
    if action = "probe"
        origin = m.checkServer
        session = ""
    end if
    task = CreateObject("roSGNode", "FccRequest")
    task.request = {action:action,path:path,method:method,body:body,origin:origin,session:session,id:m.seq}
    task.ObserveField("result", "onResult")
    m.task = task
    task.control = "RUN"
end sub

sub cancelRequest()
    m.seq++
    if m.task <> invalid then m.task.control = "STOP"
    m.task = invalid
end sub

sub onResult(event as object)
    result = event.GetData()
    if result.id <> m.seq then return
    m.task = invalid
    if not result.ok
        if result.action = "choose" and result.data.error = "viewer_credentials"
            m.status.text = result.message
            m.state = "profiles"
            return
        end if
        if result.status = 401 and m.session <> ""
            forgetApproval()
            startPairing()
            return
        end if
        if result.action = "pair-status" and result.status = 410
            m.timer.control = "stop"
            m.qr.visible = false
            m.pendingPair = invalid
            m.state = "pair-expired"
            m.status.text = "That QR code expired. Show a new QR code and scan again."
            setRows([{title:"Show new QR code",action:"pair"},{title:"Change server",action:"address"}])
            return
        end if
        if result.action = "choose"
            m.status.text = result.message
            m.state = "profiles"
            return
        end if
        if result.action = "display" and (result.status = 409 or result.status = 403)
            showProfiles()
            return
        end if
        if result.action = "display" or result.action = "pair-status"
            m.errors++
            m.status.text = "Connection interrupted. Retrying automatically. Options opens connection controls."
            return
        end if
        m.retryAction = result.action
        m.state = "error"
        m.qr.visible = false
        m.status.text = result.message
        setRows([{title:"Try again",action:"retry-action"},{title:"Change server",action:"address"},{title:"Exit",action:"exit"}])
        return
    end if
    m.errors = 0
    data = result.data
    if result.action = "probe"
        if data.ok <> true
            showSetup("That address did not answer as FCC.")
            return
        end if
        if m.server <> m.checkServer then forgetApproval()
        m.server = m.checkServer
        m.registry.Write("server", m.server)
        if not m.registry.Flush()
            showSetup("The server address could not be saved. Check Roku storage.")
            return
        end if
        if m.session = "" then startPairing() else showProfiles()
    else if result.action = "pair-start"
        if result.qrPath = invalid
            showSetup("This FCC server needs an update for Roku's pairing QR. Update the server and retry.")
            return
        end if
        m.pendingPair = data
        m.state = "pairing"
        m.title.text = "Approve this TV with your phone"
        m.status.text = "Open FCC on your signed-in phone, scan this QR and approve the matching code: " + data.displayCode
        if result.qrPath <> invalid then m.qr.uri = result.qrPath
        m.qr.visible = result.qrPath <> invalid
        m.list.itemSize = [760,60]
        setRows([{title:"I approved it - check now",action:"check-pair"},{title:"Show a new QR code",action:"pair"},{title:"Change server",action:"address"}])
        m.timer.duration = 4
        m.timer.control = "start"
    else if result.action = "pair-status"
        if data.status = "approved" then request("redeem", "/api/device-connect/redeem", "POST", {token:m.pendingPair.token})
    else if result.action = "redeem"
        if result.session = ""
            showSetup("TV approval could not be saved. Try pairing again.")
            return
        end if
        m.session = result.session
        m.registry.Write("session",m.session)
        if not m.registry.Flush()
            forgetApproval()
            showSetup("TV approval could not be saved. Check Roku storage and pair again.")
            return
        end if
        m.pendingPair = invalid
        showProfiles()
    else if result.action = "lock"
        request("profiles", "/api/tv/profiles", "GET", {})
    else if result.action = "profiles"
        m.state = "profiles"
        m.title.text = "Who's here?"
        m.status.text = "Choose a profile. Protected profiles need their PIN or password; the Family overview opens without one."
        rows = []
        for each profile in data.profiles
            rows.Push({title:profile.avatar + " " + profile.displayName,action:"profile",profile:profile})
        end for
        rows.Push({title:"Family overview",action:"family"})
        rows.Push({title:"Change server",action:"address"})
        setRows(rows)
    else if result.action = "choose"
        m.state = "display"
        request("display", "/api/tv/display", "GET", {})
        m.timer.duration = 30
        m.timer.control = "start"
    else if result.action = "display"
        renderDisplay(data)
    end if
end sub

sub startPairing()
    cancelRequest()
    m.timer.control = "stop"
    m.qr.visible = false
    m.state = "pair-start"
    m.display = invalid
    setRows([])
    m.status.text = "Creating a private TV approval QR code..."
    request("pair-start", "/api/device-connect/start", "POST", {})
end sub

sub showProfiles()
    cancelRequest()
    m.timer.control = "stop"
    m.qr.visible = false
    m.list.itemSize = [1120,60]
    m.state = "locking"
    m.display = invalid
    ' Remove the old adult/personal view before the server lock can complete.
    setRows([])
    m.title.text = "Choose a TV profile"
    m.status.text = "Locking the previous view..."
    request("lock", "/api/tv/lock", "POST", {})
end sub

sub forgetApproval()
    m.session = ""
    m.display = invalid
    setRows([])
    m.registry.Delete("session")
    m.registry.Flush()
end sub

sub renderDisplay(data as object)
    m.display = data
    m.state = "display"
    m.title.text = data.title + " - " + data.today
    m.status.text = "Live household display. Options switches profiles or changes the server."
    palette = data.palette
    m.top.FindNode("background").color = FccColor(palette.background,"0x202832ff")
    m.title.color = FccColor(palette.accent,"0x46ada7ff")
    m.status.color = FccColor(palette.text,"0xdde7e8ff")
    m.top.FindNode("footer").color = FccColor(palette.text,"0xdde7e8ff")
    m.list.color = FccColor(palette.text,"0xdde7e8ff")
    m.list.focusedColor = FccColor(palette.accent,"0x46ada7ff")
    rows = []
    for each section in data.sections
        rows.Push({title:"--- " + section.title + " ---",action:"none"})
        if section.items.Count() = 0 then rows.Push({title:"Nothing here today",action:"none"})
        for each item in section.items
            rows.Push({title:item.title + "  |  " + item.detail,action:"detail",detail:item})
        end for
    end for
    setRows(rows)
end sub

sub onTick()
    if m.task <> invalid then return
    if m.top.dialog <> invalid then return
    if m.state = "pairing" and m.pendingPair <> invalid
        request("pair-status", "/api/device-connect/status", "POST", {token:m.pendingPair.token})
    else if m.state = "display"
        request("display", "/api/tv/display", "GET", {})
    end if
end sub

sub onSelected()
    index = m.list.itemSelected
    if index < 0 or index >= m.rows.Count() then return
    row = m.rows[index]
    if row.action = "address"
        openAddress()
    else if row.action = "retry"
        if m.server <> "" then probeServer(m.server) else openAddress()
    else if row.action = "retry-action"
        if m.retryAction = "lock" or m.retryAction = "profiles"
            showProfiles()
        else if m.retryAction = "pair-start" or m.retryAction = "redeem"
            startPairing()
        else if m.checkServer <> invalid and m.checkServer <> ""
            probeServer(m.checkServer)
        else
            openAddress()
        end if
    else if row.action = "pair"
        startPairing()
    else if row.action = "check-pair"
        onTick()
    else if row.action = "profile"
        m.viewer = row.profile
        if row.profile.needsSecret then openCredentialChoice() else chooseProfile("")
    else if row.action = "family"
        ' The family overview is shared and read-only, so it never asks for a PIN.
        m.viewer = invalid
        chooseProfile("")
    else if row.action = "exit"
        m.top.exitRequested = true
    else if row.action = "detail"
        dialog = CreateObject("roSGNode","Dialog")
        dialog.title = row.detail.title
        dialog.message = row.detail.detail
        dialog.buttons = ["Close"]
        dialog.ObserveField("buttonSelected","closeDialog")
        m.top.dialog = dialog
    end if
end sub

sub openAddress()
    cancelRequest()
    m.timer.control = "stop"
    dialog = CreateObject("roSGNode", "StandardKeyboardDialog")
    dialog.title = "FCC server address"
    dialog.text = m.server
    dialog.buttons = ["Connect", "Cancel"]
    dialog.ObserveField("buttonSelected", "addressSelected")
    m.top.dialog = dialog
end sub

sub addressSelected(event as object)
    dialog = m.top.dialog
    if event.GetData() = 0
        origin = FccOrigin(dialog.text)
        dialog.close = true
        if origin = "" then showSetup("Use a full HTTP or HTTPS address, without an invitation token.") else probeServer(origin)
    else
        dialog.close = true
        if m.display <> invalid
            renderDisplay(m.display)
            m.timer.duration = 30
            m.timer.control = "start"
        else
            showSetup("Enter your household server address.")
        end if
    end if
end sub

sub openPin()
    dialog = CreateObject("roSGNode", "StandardPinPadDialog")
    dialog.title = "Profile PIN"
    dialog.textEditBox.maxTextLength = 8
    dialog.buttons = ["Continue", "Cancel"]
    dialog.ObserveField("buttonSelected", "pinSelected")
    m.top.dialog = dialog
end sub

sub openCredentialChoice()
    dialog = CreateObject("roSGNode", "Dialog")
    dialog.title = "Profile sign-in"
    dialog.buttons = ["Enter PIN", "Enter password", "Cancel"]
    dialog.ObserveField("buttonSelected", "credentialSelected")
    m.top.dialog = dialog
end sub

sub credentialSelected(event as object)
    closeDialog()
    if event.GetData() = 0 then openPin()
    if event.GetData() = 1
        dialog = CreateObject("roSGNode", "StandardKeyboardDialog")
        dialog.title = "Profile password"
        dialog.keyboardDomain = "password"
        dialog.textEditBox.secureMode = true
        dialog.textEditBox.maxTextLength = 200
        dialog.buttons = ["Continue", "Cancel"]
        dialog.ObserveField("buttonSelected", "passwordSelected")
        m.top.dialog = dialog
    end if
end sub

sub passwordSelected(event as object)
    dialog = m.top.dialog
    secret = dialog.text
    dialog.text = ""
    dialog.close = true
    if event.GetData() = 0 then chooseProfile(secret)
end sub

sub pinSelected(event as object)
    dialog = m.top.dialog
    secret = dialog.pin
    dialog.pin = ""
    dialog.close = true
    if event.GetData() = 0 then chooseProfile(secret)
end sub

sub chooseProfile(secret as string)
    if m.task <> invalid then return
    body = {profileId:invalid}
    if m.viewer <> invalid then body.profileId = m.viewer.id
    if secret <> "" then body.secret = secret
    m.status.text = "Opening the selected profile..."
    request("choose", "/api/tv/profile", "POST", body)
end sub

sub closeDialog()
    if m.top.dialog <> invalid then m.top.dialog.close = true
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "options"
        dialog = CreateObject("roSGNode", "Dialog")
        dialog.title = "Family Command Center"
        dialog.buttons = ["Switch profile", "Change server", "Cancel"]
        dialog.ObserveField("buttonSelected", "optionSelected")
        m.top.dialog = dialog
        return true
    end if
    if key = "back"
        if m.top.dialog <> invalid
            m.top.dialog.close = true
        else if m.state = "display"
            showProfiles()
        else
            dialog = CreateObject("roSGNode", "Dialog")
            dialog.title = "Exit Family Command Center?"
            dialog.buttons = ["Exit", "Stay"]
            dialog.ObserveField("buttonSelected", "exitSelected")
            m.top.dialog = dialog
        end if
        return true
    end if
    return false
end function

sub exitSelected(event as object)
    closeDialog()
    if event.GetData() = 0 then m.top.exitRequested = true
end sub

sub optionSelected(event as object)
    closeDialog()
    choice = event.GetData()
    if choice = 0 and m.session <> "" then showProfiles()
    if choice = 1 then openAddress()
end sub
