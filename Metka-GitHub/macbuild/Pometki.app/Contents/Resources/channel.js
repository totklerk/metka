'use strict';
(() => {
  const editor = window.editorHost;
  const host = window.webkit.messageHandlers.editor;
  const send = (action, data={}) => host.postMessage(JSON.stringify({ action, ...data }));
  let last = 0, request = 0;
  const session = Math.random().toString(36).slice(2);
  const handlers = {
    ...editor,
    probe(src) {
      const picture = new Image();
      picture.onload = () => send('ready',{src});
      picture.onerror = () => send('probeFailed',{src});
      picture.src = src;
    }
  };
  window.metkaDeliver = commands => {
    for (const {id, method, args} of commands) {
      if (id <= last) continue;
      last = id;
      try { handlers[method](...args); }
      catch (_) { editor.notice('Не удалось выполнить команду редактора.'); }
    }
  };
  function listen() {
    const script = document.createElement('script');
    script.src = '/events/' + last + '/' + session + '-' + (++request) + '.js';
    script.onload = () => { script.remove(); setTimeout(listen, 0); };
    script.onerror = () => {
      script.remove();
      editor.notice('Восстанавливаю связь с окном приложения…');
      setTimeout(listen, 500);
    };
    document.head.appendChild(script);
  }
  window.addEventListener('load', listen, {once:true});
})();
