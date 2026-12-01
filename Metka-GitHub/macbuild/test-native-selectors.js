const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const file = process.argv[2] || 'macbuild/Pometki.app/Contents/Resources/mac.js';
let methods;
const bridge = {
    import() {},
    unwrap(value) { return value; },
    registerSubclass(spec) {
        if (spec.protocols?.length) throw new Error('protocol does not exist');
        for (const [selector, method] of Object.entries(spec.methods)) {
            assert.equal(typeof method.implementation, 'function', selector);
            assert.equal(method.types[1].length, selector.split(':').length - 1, selector);
        }
        methods = spec.methods;
    }
};

const context = vm.createContext({ ObjC: bridge, $: value => value });
vm.runInContext(fs.readFileSync(file, 'utf8'), context);
const events = [];
context.launchDirectory = '/test';
context.resources={URLByAppendingPathComponent:n=>n};
context.$.NSData={dataWithContentsOfURL:()=>({isNil:()=>false,length:3,base64EncodedStringWithOptions:()=>'AQID'})};
context.$.NSFileManager = { defaultManager: {
    createFileAtPathContentsAttributes(path) { events.push(path); return true; }
}};
context.application = { unhide() {}, activateIgnoringOtherApps() {}, terminate() { events.push('quit'); } };
context.mainWindow = { isNil() { return false; }, makeKeyAndOrderFront() { events.push('show'); } };
methods['userContentController:didReceiveScriptMessage:'].implementation(null, {
    body: JSON.stringify({ action:'state', title:'Скриншот', dirty:false, typing:false })
});
assert.equal(context.mainWindow.title, 'Скриншот');
assert.equal(context.editorReady, false);
assert.equal(context.commands[0].method, 'probe');
context.receive({body:JSON.stringify({action:'ready',src:context.commands[0].args[0]})});
assert.equal(context.editorReady, true);
assert.equal(methods['applicationShouldHandleReopen:hasVisibleWindows:'].implementation(null, false), true);
assert.equal(methods['windowShouldClose:'].implementation(null), true);
assert.equal(methods['applicationShouldTerminate:'].implementation(null), 1);
methods['windowWillClose:'].implementation(null);
assert.deepEqual(events, ['show','/test/ready','show','quit']);
console.log('Verified selector registration, initial state, reopen and close with a simulated bridge.');

const preferences = new Map();
context.preferences = {setObjectForKey(value,key) { preferences.set(key,value); }};
methods['showSettings:'].implementation(null);
assert.equal(context.commands.at(-1).args[0], 'settings');
for (const color of ['#193a69','invalid']) {
    context.receive({body:JSON.stringify({action:'background',value:color})});
}
assert.equal(preferences.get('workspaceBackground'),'#193a69');
context.receive({body:JSON.stringify({action:'background',value:'system'})});
assert.equal(preferences.get('workspaceBackground'),'system');
context.$.NSAppearance={appearanceNamed:value=>value};
for(const [theme,expected] of [['dark','NSAppearanceNameDarkAqua'],['light','NSAppearanceNameAqua'],['system',undefined]]) {
    context.receive({body:JSON.stringify({action:'appearance',value:theme})});
    assert.equal(context.application.appearance,expected);
    assert.equal(preferences.get('appearance'),theme);
}
