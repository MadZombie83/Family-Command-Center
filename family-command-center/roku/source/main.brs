sub Main()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.SetMessagePort(port)
    scene = screen.CreateScene("FccScene")
    scene.ObserveField("exitRequested", port)
    screen.Show()
    while true
        event = wait(0, port)
        if type(event) = "roSGScreenEvent"
            if event.IsScreenClosed() then return
        end if
        if type(event) = "roSGNodeEvent"
          if event.GetField() = "exitRequested"
            screen.Close()
            return
          end if
        end if
    end while
end sub
