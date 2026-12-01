ObjC.import('Foundation');
function setEditorDisplayName() {
    var name=$('Метка');
    $.NSProcessInfo.processInfo.processName=name;
    var bundle=$.NSBundle.mainBundle;
    // The script host may supply its own main-bundle metadata to AppKit.
    [bundle.infoDictionary,bundle.localizedInfoDictionary].forEach(function(info) {
        if (info && !info.isNil() && info.isKindOfClass($.NSMutableDictionary)) {
            info.setObjectForKey(name,'CFBundleName');
            info.setObjectForKey(name,'CFBundleDisplayName');
        }
    });
}
try { setEditorDisplayName(); } catch (_) {}
ObjC.import('Cocoa');
ObjC.import('WebKit');

var application, mainWindow, browser, controller, mainMenu;
var dirty = false, typing = false;
var resources, launchDirectory, preferences, editorReady = false;

function markLaunch(name) {
    return $.NSFileManager.defaultManager.createFileAtPathContentsAttributes($(launchDirectory+'/'+name),$(),$());
}

function showWindow() {
    if (!mainWindow || mainWindow.isNil()) return;
    if (mainWindow.isMiniaturized) mainWindow.deminiaturize($());
    application.unhide($());
    mainWindow.makeKeyAndOrderFront($());
    application.activateIgnoringOtherApps(true);
}
function startupError(stage, error) {
    console.log('Pometki startup [' + stage + '] ' + String(error));
    markLaunch('failed');
    application.terminate($());
}


var commands = [], commandNumber = 0, waiting = null;
var probeSent = false, probeURL;

// WebKit reads command and image resources through its URL scheme handler.
// The editor acknowledges a batch with the cursor in its next request.
function respond(task, data, mime) {
    var encoding = mime.indexOf('text/') === 0 || mime === 'application/javascript' ? $('utf-8') : $();
    var reply = $.NSURLResponse.alloc.initWithURLMIMETypeExpectedContentLengthTextEncodingName(
        task.request.URL, $(mime), Number(data.length), encoding);
    task.didReceiveResponse(reply);
    task.didReceiveData(data);
    task.didFinish;
}
function textData(value) { return $(value).dataUsingEncoding($.NSUTF8StringEncoding); }
function flushCommands() {
    if (!waiting || !commands.length) return;
    var task = waiting;
    waiting = null;
    var script = 'window.metkaDeliver(' + JSON.stringify(commands) + ');';
    respond(task, textData(script), 'application/javascript');
}
function page(method, args) {
    commands.push({id:++commandNumber, method:method, args:args});
    flushCommands();
}
function imageURL(data, mime) {
    if (!hasData(data)) return '';
    return 'data:' + mime + ';base64,' + ObjC.unwrap(data.base64EncodedStringWithOptions(0));
}
var bundleFiles = {
    '/index.html':['MetkaNative.html','text/html'],
    '/editor.js':['editor.js','application/javascript'],
    '/channel.js':['channel.js','application/javascript'],
    '/editor.css':['editor.css','text/css'],
    '/AppIcon.png':['AppIcon.png','image/png']
};
function failTask(task) {
    task.didFailWithError($.NSError.errorWithDomainCodeUserInfo($('NSURLErrorDomain'),-1100,$()));
}
function serve(task) {
    var url=task.request.URL, path=ObjC.unwrap(url.path);
    if (ObjC.unwrap(url.host) !== 'editor') { failTask(task); return; }
    if (Object.prototype.hasOwnProperty.call(bundleFiles,path)) {
        var entry=bundleFiles[path];
        var data=$.NSData.dataWithContentsOfURL(resources.URLByAppendingPathComponent(entry[0]));
        if (hasData(data)) respond(task,data,entry[1]); else failTask(task);
        return;
    }
    var poll=/^\/events\/(\d+)\/[a-z0-9]+-\d+\.js$/.exec(path);
    if (poll) {
        var seen=Number(poll[1]);
        while (commands.length && commands[0].id<=seen) commands.shift();
        if (waiting) {
            var previous=waiting;
            waiting=null;
            respond(previous,textData(''), 'application/javascript');
        }
        waiting=task;
        flushCommands();
        return;
    }
    failTask(task);
}
function notice(message) { page('notice', [message]); }
function askBeforeClosing() {
    if (!dirty) return true;
    var alert = $.NSAlert.alloc.init;
    alert.messageText = 'Закрыть редактор без сохранения?';
    alert.informativeText = 'В открытых вкладках есть несохранённые пометки.';
    alert.addButtonWithTitle('Остаться');
    alert.addButtonWithTitle('Закрыть без сохранения');
    return Number(alert.runModal) === 1001;
}
function presentOpen() {
    var panel = $.NSOpenPanel.openPanel;
    panel.canChooseFiles = true;
    panel.canChooseDirectories = false;
    panel.allowsMultipleSelection = true;
    panel.allowedFileTypes = $(['png','jpg','jpeg','webp']);
    panel.prompt = 'Открыть';
    if (Number(panel.runModal) !== 1) return;
    page('loadBatch',[imageFiles(panel.URLs)]);
}
function imageFiles(urls) {
    var batch = [];
    for (var i = 0; i < Number(urls.count); i++) {
        var url = urls.objectAtIndex(i);
        var name = ObjC.unwrap(url.lastPathComponent);
        if (!/\.(png|jpe?g|webp)$/i.test(name)) continue;
        var data = $.NSData.dataWithContentsOfURL(url);
        var type = /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg';
        var src = imageURL(data,type);
        batch.push({src:src,name:name});
    }
    return batch;
}
function hasData(value) { return value && !value.isNil() && Number(value.length) > 0; }
function pasteImage() {
    var board = $.NSPasteboard.generalPasteboard;
    if (board.types.containsObject($('public.file-url'))) {
        var urls=board.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL),$.NSDictionary.dictionary);
        if (urls && !urls.isNil()) {
            var files=imageFiles(urls);
            if (files.length) { page('loadBatch',[files]); return; }
        }
    }
    var types=[['public.png','image/png'],['public.jpeg','image/jpeg'],['org.webmproject.webp','image/webp']];
    for (var i=0;i<types.length;i++) {
        var data=board.dataForType($(types[i][0]));
        if (hasData(data)) { page('load',[imageURL(data,types[i][1]),'Скриншот']); return; }
    }
    var tiff=board.dataForType($('public.tiff'));
    if (hasData(tiff)) {
        var bitmap=$.NSBitmapImageRep.imageRepWithData(tiff);
        if (bitmap && !bitmap.isNil()) {
            var png=bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG,$.NSDictionary.dictionary);
            if (hasData(png)) { page('load',[imageURL(png,'image/png'),'Скриншот']); return; }
        }
    }
    notice('В буфере нет изображения. Скопируй скриншот и нажми ⌘V.');
}
function savePNG(message) {
    var panel = $.NSSavePanel.savePanel;
    panel.allowedFileTypes = ['png'];
    panel.canCreateDirectories = true;
    panel.nameFieldStringValue = $(message.name);
    panel.prompt = 'Сохранить';
    if (Number(panel.runModal) !== 1) { page('saved',[message.id,false,'']);return; }
    var bytes = $.NSData.alloc.initWithBase64EncodedStringOptions($(message.data),0);
    var ok = bytes.length > 0 && Boolean(bytes.writeToURLAtomically(panel.URL,true));
    page('saved',[message.id,ok,ok ? '' : 'Не удалось записать PNG. Выбери другую папку.']);
}
function receive(message) {
    var m;
    try {
        m = JSON.parse(ObjC.unwrap(message.body));
        if (m.action === 'state') {
            dirty = Boolean(m.dirty); typing = Boolean(m.typing);
            mainWindow.title = $(m.title);
            if (!probeSent) {
                probeSent=true;
                var png=$.NSData.dataWithContentsOfURL(resources.URLByAppendingPathComponent('AppIcon.png'));
                probeURL=imageURL(png,'image/png');
                page('probe',[probeURL]);
            }
        } else if (m.action === 'ready' && m.src === probeURL && !editorReady) {
            showWindow();
            editorReady=Boolean(markLaunch('ready'));
        } else if (m.action === 'probeFailed' && m.src === probeURL) {
            startupError('image', 'Редактор не смог загрузить проверочное изображение.');
        } else if (m.action === 'appearance' && ['light','dark','system'].indexOf(m.value)>=0) {
            if(preferences)preferences.setObjectForKey($(m.value),'appearance');
            applyAppearance(m.value);
        } else if (m.action === 'background') {
            if (preferences && (m.value === 'system' || /^#[0-9a-f]{6}$/i.test(m.value)))
                preferences.setObjectForKey($(m.value),'workspaceBackground');
        } else if (m.action === 'open') controller.performSelectorWithObjectAfterDelay('openImage:',$(),0);
        else if (m.action === 'paste') pasteImage();
        else if (m.action === 'save') savePNG(m);
    } catch (err) {
        if (m && m.action === 'save') page('saved',[m.id,false,'Не удалось сохранить PNG.']);
        else notice('Не удалось выполнить действие: '+String(err));
    }
}
ObjC.registerSubclass({
    name:'PometkiController', superclass:'NSObject',
    // Declare the selectors directly so startup does not depend on JXA's protocol metadata.
    methods:{
        'launchEditor:':{types:['void',['id']],implementation:function () {
            try { createWindow(); } catch (err) { startupError('window', err); }
        }},
        'applicationShouldHandleReopen:hasVisibleWindows:':{
            types:['bool',['id','bool']],
            implementation:function () { showWindow(); return true; }
        },
        'userContentController:didReceiveScriptMessage:':{
            types:['void',['id','id']],
            implementation:function (_,message) { receive(message); }
        },
        'windowShouldClose:':{
            types:['bool',['id']],
            implementation:function () {
                var close = askBeforeClosing();
                if (close) dirty = false;
                return close;
            }
        },
        'windowWillClose:':{
            types:['void',['id']],
            implementation:function () {
                if (!editorReady) markLaunch('closed');
                application.terminate($());
            }
        },
        'applicationShouldTerminate:':{
            types:['unsigned long',['id']],
            implementation:function () { return askBeforeClosing() ? 1 : 0; }
        },
        'webView:startURLSchemeTask:':{
            types:['void',['id','id']],
            implementation:function (_,task) { serve(task); }
        },
        'webView:stopURLSchemeTask:':{
            types:['void',['id','id']],
            implementation:function (_,task) { if (waiting && task.isEqual(waiting)) waiting=null; }
        },
        'openImage:':{types:['void',['id']],implementation:function () {
            try { presentOpen(); } catch(err) { notice('Не удалось открыть файл: '+String(err)); }
        }},
        'showSettings:':{types:['void',['id']],implementation:function () { page('action',['settings']); }},
        'saveImage:':{types:['void',['id']],implementation:function () { page('action',['save']); }},
        'undoMark:':{types:['void',['id']],implementation:function () { if(typing)application.sendActionToFrom('undo:',null,null);else page('action',['undo']); }},
        'redoMark:':{types:['void',['id']],implementation:function () { if(typing)application.sendActionToFrom('redo:',null,null);else page('action',['redo']); }},
        'pasteContent:':{types:['void',['id']],implementation:function () { try { if(typing)application.sendActionToFrom('paste:',$(),$());else pasteImage(); } catch(err) { notice('Не удалось вставить изображение: '+String(err)); } }},
        'closeFile:':{types:['void',['id']],implementation:function () { page('action',['close']); }},
        'closeEditor:':{types:['void',['id']],implementation:function () { mainWindow.performClose(null); }}
    }
});
function group(title) {
    var root = $.NSMenuItem.alloc.init;
    root.title = $(title);
    var m = $.NSMenu.alloc.initWithTitle($(title));
    mainMenu.addItem(root);root.submenu=m;
    return m;
}
function item(menu,title,selector,key,target,shift) {
    var m=$.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($(title),selector,$(key));
    if(target)m.target=target;
    if(shift)m.keyEquivalentModifierMask=(1<<20)|(1<<17);
    menu.addItem(m);
}
function installMenus() {
    mainMenu=$.NSMenu.alloc.init;
    var appMenu=group('Метка');
    item(appMenu,'Настройки…','showSettings:',',',controller);
    appMenu.addItem($.NSMenuItem.separatorItem);
    item(appMenu,'Завершить «Метку»','closeEditor:','q',controller);
    var file=group('Файл');
    item(file,'Открыть…','openImage:','o',controller);
    item(file,'Сохранить PNG…','saveImage:','s',controller);
    item(file,'Закрыть вкладку','closeFile:','w',controller);
    var edit=group('Правка');
    item(edit,'Отменить','undoMark:','z',controller);
    item(edit,'Повторить','redoMark:','z',controller,true);
    edit.addItem($.NSMenuItem.separatorItem);
    item(edit,'Вырезать','cut:','x');item(edit,'Скопировать','copy:','c');
    item(edit,'Вставить','pasteContent:','v',controller);item(edit,'Выделить всё','selectAll:','a');
    application.mainMenu=mainMenu;
}

function applyAppearance(value) {
    var name=value==='dark' ? 'NSAppearanceNameDarkAqua' : 'NSAppearanceNameAqua';
    application.appearance=value==='system' ? $() : $.NSAppearance.appearanceNamed($(name));
}
function createWindow() {
    if (mainWindow && !mainWindow.isNil()) {showWindow();return;}
    console.log('Открытие окна');
    var frame=$.NSScreen.mainScreen.visibleFrame;
    var rect=$.NSMakeRect(0,0,Math.min(1120,frame.size.width-36),Math.min(760,frame.size.height-54));
    mainWindow=$.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(rect,15,$.NSBackingStoreBuffered,false);
    mainWindow.title='Метка';
    mainWindow.minSize=$.NSMakeSize(640,410);
    mainWindow.releasedWhenClosed=false;
    mainWindow.delegate=controller;
    var config=$.WKWebViewConfiguration.alloc.init;
    try {
        preferences=$.NSUserDefaults.alloc.initWithSuiteName('app.pometki.screenshoteditor');
        var setting=preferences.stringForKey('workspaceBackground');
        var stored=setting && !setting.isNil() && ObjC.unwrap(setting);
        var appearance=preferences.stringForKey('appearance');
        var theme=appearance && !appearance.isNil() && ObjC.unwrap(appearance);
        if (['dark','light','system'].indexOf(theme)<0) theme='system';
        applyAppearance(theme);
        var setup='window.metkaAppearance='+JSON.stringify(theme)+';';
        if (stored === 'system' || /^#[0-9a-f]{6}$/i.test(stored))
            setup+='window.metkaBackground='+JSON.stringify(stored)+';';
        var script=$.WKUserScript.alloc.initWithSourceInjectionTimeForMainFrameOnly($(setup),0,true);
        config.userContentController.addUserScript(script);
    } catch (err) { console.log('Метка: '+String(err)); }
    config.userContentController.addScriptMessageHandlerName(controller,'editor');
    config.setURLSchemeHandlerForURLScheme(controller,'metka');
    browser=$.WKWebView.alloc.initWithFrameConfiguration(rect,config);
    mainWindow.contentView=browser;
    browser.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString('metka://editor/index.html')));
    mainWindow.center;
    showWindow();
    try { installMenus(); } catch (err) { console.log('Pometki menu: '+String(err)); }
    try {
        var icon=$.NSImage.alloc.initWithContentsOfURL(resources.URLByAppendingPathComponent('AppIcon.icns'));
        if(icon && !icon.isNil()) application.applicationIconImage=icon;
    } catch (err) { console.log('Pometki appearance: '+String(err)); }
}

function run(argv) {
    launchDirectory=argv[1];
    console.log('Метка 1.7.0 · '+ObjC.unwrap($.NSProcessInfo.processInfo.operatingSystemVersionString));
    resources=$.NSURL.fileURLWithPathIsDirectory($(argv[0]),true).URLByStandardizingPath;
    application=$.NSApplication.sharedApplication;
    application.setActivationPolicy($.NSApplicationActivationPolicyRegular);
    controller=$.PometkiController.alloc.init;
    application.delegate=controller;
    controller.performSelectorWithObjectAfterDelay('launchEditor:',$(),0);
    application.run;
}
