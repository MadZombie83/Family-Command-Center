sub init()
    m.top.functionName = "execute"
end sub

sub execute()
    job = m.top.request
    origin = FccOrigin(job.origin)
    result = {id: job.id, action: job.action, ok: false, status: 0, data: {}, session: "", message: "Cannot reach FCC. Check the network and server, then retry."}
    if origin = "" or Left(job.path, 5) <> "/api/"
        result.message = "Invalid FCC server address."
        m.top.result = result
        return
    end if
    port = CreateObject("roMessagePort")
    http = CreateObject("roUrlTransfer")
    http.SetPort(port)
    http.SetUrl(origin + job.path)
    http.SetCertificatesFile("common:/certs/ca-bundle.crt")
    http.EnableHostVerification(true)
    http.EnablePeerVerification(true)
    http.EnableCookies()
    http.AddHeader("Accept", "application/json")
    http.AddHeader("Origin", origin)
    ' Domain-scoped cookies keep the session out of a different host's redirect.
    if job.session <> ""
        http.AddCookies([{Version: 0, Domain: FccCookieDomain(origin), Path: "/", Name: "fcc_session", Value: job.session, Secure: Left(origin, 8) = "https://"}])
    end if
    if job.method = "POST"
        http.AddHeader("Content-Type", "application/json")
        started = http.AsyncPostFromString(FormatJson(job.body))
    else
        started = http.AsyncGetToString()
    end if
    if started
        event = wait(12000, port)
        if type(event) = "roUrlEvent"
            result.status = event.GetResponseCode()
            text = event.GetString()
            if Len(text) <= 2500000
                body = ParseJson(text)
                if type(body) = "roAssociativeArray" then result.data = body
                result.ok = result.status >= 200 and result.status < 300 and type(body) = "roAssociativeArray"
                if result.ok
                    result.message = ""
                else if result.data.message <> invalid
                    result.message = result.data.message
                end if
                for each cookie in http.GetCookies("", "/", Left(origin, 8) = "https://")
                    if cookie.Name = "fcc_session" then result.session = cookie.Value
                end for
                if result.ok and job.action = "pair-start"
                    encoded = result.data.qrPng
                    if type(encoded) = "String" or type(encoded) = "roString"
                        comma = Instr(1, encoded, ",")
                        if comma > 0
                            bytes = CreateObject("roByteArray")
                            bytes.FromBase64String(Mid(encoded, comma + 1))
                            qrPath = "tmp:/fcc-pairing-" + job.id.ToStr() + ".png"
                            if bytes.WriteFile(qrPath) then result.qrPath = qrPath
                        end if
                    end if
                end if
            end if
        else
            http.AsyncCancel()
        end if
    end if
    m.top.result = result
end sub
