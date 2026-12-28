import Cocoa
@preconcurrency import WebKit
import UniformTypeIdentifiers

let title = "Моя доска"
let customClip = NSPasteboard.PasteboardType("local.myboard.objects-token")

final class Disk {
    private let fm = FileManager.default
    private let root: URL
    private var store: URL { root.appendingPathComponent("Boards.json") }
    private var copy: URL { root.appendingPathComponent("Previous.json") }
    private var images: URL { root.appendingPathComponent("Images", isDirectory: true) }
    private var lastCopy: Date = .distantPast
    init() {
        root = fm.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("MyPrivateBoard", isDirectory:true)
    }
    private func asset(_ key:String) throws -> URL {
        guard !key.isEmpty, key.count<=64, key.range(of:"^[a-zA-Z0-9-]+$",options:.regularExpression) != nil else { throw CocoaError(.fileReadInvalidFileName) }
        return images.appendingPathComponent(key+".image")
    }
    func perform(_ op: String, _ body: [String:Any]) throws -> Any? {
        try fm.createDirectory(at: images,withIntermediateDirectories:true)
        switch op {
        case "load":
            guard fm.fileExists(atPath:store.path) else { return nil }
            return try String(contentsOf: store,encoding:.utf8)
        case "save":
            guard let value=body["value"] as? String, !value.isEmpty else {throw CocoaError(.fileWriteUnknown)}
            if fm.fileExists(atPath:store.path), Date().timeIntervalSince(lastCopy)>180 {
                try Data(contentsOf:store).write(to:copy,options:.atomic)
                lastCopy=Date()
            }
            try Data(value.utf8).write(to:store,options:.atomic)
            return true
        case "read":
            return try String(contentsOf:asset(body["key"] as? String ?? ""),encoding:.utf8)
        case "write":
            guard let value=body["value"] as? String, value.hasPrefix("data:image/") else { throw CocoaError(.fileWriteUnknown) }
            try Data(value.utf8).write(to:asset(body["key"] as? String ?? ""),options:[.withoutOverwriting])
            return true
        default: throw CocoaError(.featureUnsupported)
        }
    }
}

final class BoardWindow: NSWindow {
    weak var boardView: WKWebView?
    override func sendEvent(_ event: NSEvent) {
        if let web=boardView {
            var phase = ""
            switch event.type {
            case .rightMouseDown,.otherMouseDown: phase="down"
            case .rightMouseDragged,.otherMouseDragged: phase="move"
            case .rightMouseUp,.otherMouseUp: phase="up"
            default:break
            }
            if !phase.isEmpty && (event.buttonNumber==1 || event.buttonNumber==2) {
                let p=web.convert(event.locationInWindow,from:nil)
                if phase != "down" || web.bounds.contains(p) {
                    let y=web.isFlipped ? p.y : web.bounds.height-p.y
                    web.evaluateJavaScript("window.nativePan?.('\(phase)',\(p.x),\(y))",completionHandler:nil)
                    return
                }
            }
        }
        super.sendEvent(event)
    }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    var window:BoardWindow!
    var web:WKWebView!
    let disk=Disk()
    var clipboard:NSPasteboard { NSPasteboard.general }
    let queue=DispatchQueue(label:"MyPrivateBoard.io")
    var closing=false
    var allowQuit=false
    func applicationDidFinishLaunching(_ note:Notification) {
        installMenu()
        let frame=NSScreen.main?.visibleFrame ?? NSRect(x:0,y:0,width:1280,height:800)
        window=BoardWindow(contentRect:NSRect(x:0,y:0,width:min(1320,frame.width*0.93),height:min(870,frame.height*0.90)),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        window.title=title
        window.isReleasedWhenClosed=false
        window.minSize=NSSize(width:760,height:540)
        window.center()
        window.setFrameAutosaveName("MyPrivateBoardWorkspace")
        window.delegate=self
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"board")
        web=WKWebView(frame:window.contentView!.bounds,configuration:config)
        web.uiDelegate=self
        web.navigationDelegate=self
        web.allowsMagnification=false
        web.allowsBackForwardNavigationGestures=false
        window.contentView=web
        window.boardView=web
        let url=Bundle.main.resourceURL!.appendingPathComponent("web/index.html")
        web.loadFileURL(url,allowingReadAccessTo:url.deletingLastPathComponent())
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps:true)
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        let index=Bundle.main.resourceURL!.appendingPathComponent("web/index.html")
        decisionHandler(action.request.url?.standardizedFileURL == index.standardizedFileURL ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView){webView.reload()}
    func webView(_ webView:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping ([URL]?)->Void) {
        let p=NSOpenPanel()
        p.canChooseDirectories=false
        p.allowsMultipleSelection=parameters.allowsMultipleSelection
        p.allowedContentTypes=parameters.allowsMultipleSelection ? [.jpeg,.png,.gif,.webP] : [.json]
        p.beginSheetModal(for:window){ response in completionHandler(response == .OK ? p.urls : nil) }
    }
    func windowShouldClose(_ sender:NSWindow)->Bool {
        if allowQuit {return true}
        NSApp.terminate(nil)
        return false
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        if allowQuit || web == nil {return .terminateNow}
        if !closing {
            closing=true
            web.callAsyncJavaScript("return window.finishBoard ? await window.finishBoard() : true",arguments:[:],in:nil,in:.page){ result in
                self.closing=false
                if case .success(let ok)=result,ok as? Bool == true {
                    self.allowQuit=true
                } else {
                    let a=NSAlert()
                    a.messageText="Последние изменения не удалось сохранить"
                    a.informativeText="Останьтесь в приложении, чтобы сохранить копию через «Экспорт», или выйдите без последних изменений."
                    a.addButton(withTitle:"Остаться")
                    a.addButton(withTitle:"Выйти без сохранения")
                    self.allowQuit=a.runModal() == .alertSecondButtonReturn
                }
                NSApp.reply(toApplicationShouldTerminate:self.allowQuit)
            }
        }
        return .terminateLater
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool{
        window.makeKeyAndOrderFront(nil);return true
    }
    func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage,replyHandler:@escaping (Any?,String?)->Void){
        guard message.frameInfo.isMainFrame,let b=message.body as? [String:Any],let op=b["op"] as? String else{replyHandler(nil,"Неверная команда");return}
        switch op {
        case "export":
            guard let name=b["name"] as? String,let value=b["value"] as? String else {replyHandler(nil,"Неверный файл");return}
            let png=(b["png"] as? Bool)==true
            let save=NSSavePanel()
            save.nameFieldStringValue=name
            save.allowedContentTypes=png ? [.png]:[.json]
            save.beginSheetModal(for:window){result in
                guard result == .OK, let file=save.url else {replyHandler(false,nil);return}
                do {
                    guard let data=png ? Data(base64Encoded:value) : value.data(using:.utf8) else {throw CocoaError(.fileWriteUnknown)}
                    try data.write(to:file,options:.atomic);replyHandler(true,nil)
                }catch{replyHandler(nil,error.localizedDescription)}
            }
        case "copy":
            let p=clipboard
            p.clearContents()
            p.setString(b["token"] as? String ?? "",forType:customClip)
            if let s=b["text"] as? String,!s.isEmpty {p.setString(s,forType:.string)}
            replyHandler(true,nil)
        default:
            queue.async {
                do {
                    let result=try self.disk.perform(op,b)
                    DispatchQueue.main.async {replyHandler(result,nil)}
                } catch {
                    DispatchQueue.main.async {replyHandler(nil,error.localizedDescription)}
                }
            }
        }
    }
    func paste(){
        let p=clipboard
        var data=[String:String]()
        if let token=p.string(forType:customClip){data["token"]=token}
        else if let png=p.data(forType:.png){data["src"]="data:image/png;base64,"+png.base64EncodedString()}
        else if let picture=NSImage(pasteboard:p),let tiff=picture.tiffRepresentation,let bmp=NSBitmapImageRep(data:tiff),let png=bmp.representation(using:.png,properties:[:]){
            data["src"]="data:image/png;base64,"+png.base64EncodedString()
        }else if let str=p.string(forType:.string){data["text"]=str}
        web.callAsyncJavaScript("window.receivePaste(data)",arguments:["data":data],in:nil,in:.page,completionHandler:nil)
    }
    @objc func execute(_ sender:NSMenuItem){
        guard let id=sender.representedObject as? String else{return}
        if ["undo","redo","cut","copy","paste","all"].contains(id){
            web.evaluateJavaScript("window.hasTextFocus?.()"){value,_ in
                if value as? Bool == true {
                    if id=="undo" || id=="redo" { self.web.evaluateJavaScript("document.execCommand('\(id)')",completionHandler:nil) }
                    else {NSApp.sendAction(Selector((id=="all" ? "selectAll" : id)+":"),to:nil,from:sender)}
                }else if id=="paste"{self.paste()}
                else{self.web.evaluateJavaScript("window.nativeAction?.('\(id)')",completionHandler:nil)}
            }
        }else{web.evaluateJavaScript("window.nativeAction?.('\(id)')",completionHandler:nil)}
    }
    func installMenu(){
        let root=NSMenu()
        func submenu(_ title:String)->NSMenu{
            let item=NSMenuItem();root.addItem(item)
            let m=NSMenu(title:title);item.submenu=m;return m
        }
        func add(_ menu:NSMenu,_ text:String,_ id:String,_ key:String="",_ mods:NSEvent.ModifierFlags = [.command]){
            let item=menu.addItem(withTitle:text,action:#selector(execute(_:)),keyEquivalent:key)
            item.representedObject=id;item.target=self;item.keyEquivalentModifierMask=mods
        }
        let app=submenu(title)
        app.addItem(withTitle:"Об этой программе",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"Скрыть «Моя доска»",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"Завершить «Моя доска»",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let file=submenu("Доска")
        add(file,"Новая доска","new","n");add(file,"Переименовать","rename")
        add(file,"Сохранить","save","s");file.addItem(.separator())
        add(file,"Вставить картинку…","tool:image","i",[.command,.shift])
        add(file,"Открыть копию…","restore","o")
        add(file,"Экспорт в PNG…","file:png","e",[.command,.shift])
        add(file,"Сохранить копию…","file:backup","s",[.command,.shift])
        file.addItem(.separator())
        file.addItem(withTitle:"Закрыть",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        let edit=submenu("Правка")
        add(edit,"Отменить","undo","z");add(edit,"Повторить","redo","z",[.command,.shift]);edit.addItem(.separator())
        add(edit,"Вырезать","cut","x");add(edit,"Скопировать","copy","c");add(edit,"Вставить","paste","v")
        add(edit,"Выделить всё","all","a");add(edit,"Дублировать","duplicate","d")
        let view=submenu("Вид")
        add(view,"Увеличить","in","=");add(view,"Уменьшить","out","-");add(view,"Масштаб 100%","reset","0")
        add(view,"Показать всю доску","fit");add(view,"Показать или скрыть точки","pref:dots")
        view.addItem(withTitle:"Полноэкранный режим",action:#selector(NSWindow.toggleFullScreen(_:)),keyEquivalent:"f").keyEquivalentModifierMask=[.command,.control]
        let win=submenu("Окно");NSApp.windowsMenu=win
        win.addItem(withTitle:"Свернуть",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        win.addItem(withTitle:"Масштаб окна",action:#selector(NSWindow.performZoom(_:)),keyEquivalent:"")
        let help=submenu("Справка");add(help,"Как пользоваться","help")
        NSApp.mainMenu=root
    }
}
let app=NSApplication.shared
let controller=App()
app.setActivationPolicy(.regular)
app.delegate=controller
app.run()
