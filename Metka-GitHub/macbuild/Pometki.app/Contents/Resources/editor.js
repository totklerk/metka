'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const canvas = $('canvas'), ctx = canvas.getContext('2d');
  const entry = $('entry'), area = $('area'), sheet = $('sheet');
  const bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.editor;
  const send = (action, payload = {}) => { if (bridge) bridge.postMessage(JSON.stringify({action, ...payload})); };
  const say = msg => { $('status').textContent = msg; };
  const settings = $('settings'), background = $('background'), colorPicker = $('backgroundColor');
  const swatches = [...background.querySelectorAll('input[type=radio]')];
  const themes = [...$('appearance').querySelectorAll('input')];
  const isColor = value => /^#[0-9a-f]{6}$/i.test(value);
  function readPreference(key, nativeValue) {
    if (nativeValue) return nativeValue;
    try { return localStorage.getItem('metka.'+key); } catch (_) { return null; }
  }
  function writePreference(key, action, value) {
    try { localStorage.setItem('metka.'+key,value); } catch (_) {}
    send(action,{value});
  }
  function showBackground(value) {
    if (!isColor(value)) {
      area.style.removeProperty('--workspace-bg');
      area.style.removeProperty('--workspace-ink');
      return;
    }
    const [r,g,b] = value.slice(1).match(/../g).map(byte => {
      const s = parseInt(byte,16)/255;
      return s <= 0.04045 ? s/12.92 : Math.pow((s+0.055)/1.055,2.4);
    });
    area.style.setProperty('--workspace-bg',value);
    area.style.setProperty('--workspace-ink',0.2126*r+0.7152*g+0.0722*b > 0.179 ? '#101010' : '#ffffff');
  }
  let selectedBackground = readPreference('workspaceBackground',window.metkaBackground);
  if (!isColor(selectedBackground)) selectedBackground='system';
  function selectBackground(value) {
    selectedBackground=value;
    for (const radio of swatches) radio.checked=radio.value===value;
    background.toggleAttribute('data-custom',!swatches.some(radio=>radio.checked));
    if (isColor(value)) colorPicker.value=value;
    showBackground(value);
  }
  selectBackground(selectedBackground);
  for (const radio of swatches) {
    radio.onchange=()=>{ selectBackground(radio.value);writePreference('workspaceBackground','background',radio.value); };
    const label=radio.parentElement;
    label.onpointerenter=e=>{ if(e.pointerType==='mouse')showBackground(radio.value); };
    label.onpointerleave=()=>showBackground(selectedBackground);
  }
  colorPicker.oninput=()=>showBackground(colorPicker.value);
  colorPicker.onchange=()=>{selectBackground(colorPicker.value);writePreference('workspaceBackground','background',colorPicker.value);};
  settings.addEventListener('toggle',()=>{if(!settings.open)showBackground(selectedBackground);});
  let theme = readPreference('appearance',window.metkaAppearance);
  if (!themes.some(radio=>radio.value===theme)) theme='system';
  const systemDark=matchMedia('(prefers-color-scheme: dark)');
  function showTheme(){
    document.documentElement.dataset.theme=theme==='system' ? (systemDark.matches?'dark':'light') : theme;
  }
  for(const radio of themes){
    radio.checked=radio.value===theme;
    radio.onchange=()=>{theme=radio.value;showTheme();writePreference('appearance','appearance',theme);};
  }
  systemDark.addEventListener('change',showTheme);
  showTheme();
  document.addEventListener('pointerdown',e => { if (!settings.contains(e.target)) settings.open=false; });
  settings.addEventListener('focusout',e => {
    if (e.relatedTarget && !settings.contains(e.relatedTarget)) settings.open=false;
  });
  function openSettings() {
    settings.open=true;
    $('appearance').querySelector(':checked').focus();
  }
  const toolMenus=Array.from(document.querySelectorAll('details.tool-menu'));
  function positionMenu(menu) {
    const panel=menu.querySelector('.tool-panel'),anchor=menu.querySelector('summary').getBoundingClientRect();
    panel.style.left=Math.max(8,Math.min(anchor.left,window.innerWidth-panel.offsetWidth-8))+'px';
    panel.style.top=anchor.bottom+6+'px';
    panel.style.maxHeight=Math.max(64,window.innerHeight-anchor.bottom-16)+'px';
  }
  function closeMenus(except) {
    for(const menu of toolMenus)if(menu!==except)menu.open=false;
  }
  for(const menu of toolMenus){
    menu.querySelector('summary').onclick=()=>closeMenus(menu);
    menu.ontoggle=()=>{if(menu.open)positionMenu(menu);};
    menu.addEventListener('focusout',e=>{
      if(e.relatedTarget && !menu.contains(e.relatedTarget))menu.open=false;
    });
  }
  document.addEventListener('pointerdown',e=>closeMenus(e.target.closest('.tool-menu')));
  document.querySelector('.options-bar').addEventListener('scroll',()=>{
    for(const menu of toolMenus)if(menu.open)positionMenu(menu);
  });
  window.addEventListener('resize',()=>{for(const menu of toolMenus)if(menu.open)positionMenu(menu);});
  function returnToText() {
    if(!toolMenus.some(menu=>menu.open && menu.contains(document.activeElement)))entry.focus({preventScroll:true});
  }
  const helpPanel=$('helpPanel');
  let beforeHelp=null;
  function openHelp() {
    closeMenus();settings.open=false;beforeHelp=document.activeElement;
    helpPanel.hidden=false;$('closeHelp').focus({preventScroll:true});
  }
  function closeHelp() {
    helpPanel.hidden=true;
    if(beforeHelp?.isConnected)beforeHelp.focus({preventScroll:true});
  }
  $('help').onclick=openHelp;$('closeHelp').onclick=closeHelp;
  helpPanel.onpointerdown=e=>{if(e.target===helpPanel)closeHelp();};
  const fontPicker = $('font');
  const defaultFont = fontPicker.value;
  const lineSizes = [2,4,8,12,20,32];
  const sizes = {brush:lineSizes, arrow:lineSizes, text:[14,18,24,32,40,48,64,96]};
  const chosenSize = {brush:8,arrow:8,text:32};
  const files = [];
  let active = null, nextId = 1, importQueue = Promise.resolve();
  let tool = 'brush', scale = 1, draft = null, gesture = null, paintQueued = false;
  let lastNotice = '', closeTarget = null;
  const marks = () => active ? active.timeline[active.cursor] : [];
  function textChanged(d, value) {
    if (!d.original) return Boolean(value.trim());
    if(d.kind==='text' && ((d.frame||'')!==(d.original.frame||'') || (d.fill||'')!==(d.original.fill||'')))return true;
    return value !== d.original.value || d.size !== d.original.size ||
      d.color !== d.original.color || d.font !== (d.original.font || defaultFont);
  }
  function dirty(file) {
    if (!file) return false;
    if (file.timeline[file.cursor] !== file.saved) return true;
    return file === active && Boolean((gesture && (gesture.mark || gesture.moved)) ||
      (draft && textChanged(draft, entry.value)));
  }
  const hints = {
    edit:'Выбери пометку. Потяни, чтобы передвинуть, или нажми Delete, чтобы удалить.',
    brush:'Рисуй мышью или трекпадом.',
    text:'Нажми, чтобы написать. Потяни за надпись, чтобы переместить.',
    arrow:'Щёлкни для готовой стрелки или потяни от начала к острию.'
  };
  function hint() {
    if(tool==='arrow')return arrowHint();
    const m=marks()[selectedIndex];
    if(tool!=='edit' || !m)return hints[tool];
    const target=bubbleSelected && m.bubble?'облачко':({arrow:'стрелку',text:'текст',stroke:'штрих'})[m.kind];
    const edit=m.bubble || m.kind==='text'?' · Enter — изменить текст':'';
    return 'Потяни, чтобы передвинуть'+edit+' · ⌫ — удалить '+target+' · Esc — снять выделение.';
  }
  function sync() {
    $('undo').disabled = !active || active.cursor === 0;
    $('redo').disabled = !active || active.cursor + 1 >= active.timeline.length;
    $('save').disabled = !active || Boolean(active.exportRevision);
    $('fileTabs').hidden = !files.length;
    for (const file of files) {
      const selected = file === active, changed = dirty(file);
      file.tab.classList.toggle('active',selected);
      file.tab.dataset.dirty = String(changed);
      file.button.setAttribute('aria-selected',String(selected));
      file.button.setAttribute('aria-label',file.name+(changed?' — есть несохранённые пометки':''));
      file.button.tabIndex = selected ? 0 : -1;
      file.close.disabled = Boolean(file.exportRevision);
    }
    const title = (dirty(active) ? '• ' : '') + (active ? active.name+' — ' : '') + 'Метка';
    document.title = title;
    const unsaved = files.some(dirty);
    const state = JSON.stringify([title,unsaved,Boolean(draft)]);
    if (lastNotice !== state) {
      lastNotice=state;
      send('state',{title,dirty:unsaved,typing:Boolean(draft)});
    }
  }
  function commit(next) {
    active.timeline.splice(active.cursor+1);
    active.timeline.push(next);
    if (active.timeline.length > 100) active.timeline.shift();
    active.cursor=active.timeline.length-1;
    refresh();
  }
  let selectedIndex = -1;
  let bubbleSelected = false;
  const handleLayer = $('handles');
  const handles = Array.from(handleLayer.querySelectorAll('[data-point]'));
  const styleFields = ['shape','line','head'];
  const arrowOutline = $('arrowOutline');
  const clamp = (v, min, max) => Math.max(min,Math.min(max,v));
  const gap = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  function inImage(p) {
    return {x:clamp(p.x,0,canvas.width),y:clamp(p.y,0,canvas.height)};
  }
  function defaultControls(a,b) {
    const dx=b.x-a.x, dy=b.y-a.y;
    const bend=Math.min(.30,100/Math.max(1,gap(a,b)));
    function point(t) {return inImage({x:a.x+t*dx+bend*dy,y:a.y+t*dy-bend*dx});}
    return {c1:point(1/3),c2:point(2/3)};
  }
  const captionInk='#20232a';
  const bubbleToggle=$('bubble'), captionSize=$('captionSize');
  const captionSizes=[...sizes.text.filter(n=>n<96),80,96,128,160];
  for(const size of captionSizes) captionSize.add(new Option(size+' px',String(size)));
  let preferredCaptionSize=null;
  function newCaptionSize() {
    if(preferredCaptionSize)return preferredCaptionSize;
    const target=clamp(Math.max(canvas.width,canvas.height)*.035,40,160);
    return captionSizes.reduce((best,n)=>Math.abs(n-target)<Math.abs(best-target)?n:best);
  }
  function freshCaption() {
    return {value:'',font:fontPicker.value,size:newCaptionSize()};
  }
  // Measure editing and export in the same font and coordinate system. Scaling the
  // result preserves native word wrapping even at fractional zoom or tiny sizes.
  const captionUnit=64, captionLeading=80;
  const mirror=document.createElement('div');
  mirror.id='captionMeasure';
  mirror.setAttribute('aria-hidden','true');
  const mirrorText=document.createTextNode('');
  mirror.appendChild(mirrorText);document.body.appendChild(mirror);
  const layoutCache=new WeakMap();

  function visualLines(value) {
    const result=[], range=document.createRange();
    function rowAt(offset) {
      range.setStart(mirrorText,offset);range.setEnd(mirrorText,offset+1);
      return range.getBoundingClientRect().top;
    }
    let offset=0;
    for(const paragraph of value.split('\n')) {
      const end=offset+paragraph.length;
      if(offset===end)result.push('');
      while(offset<end) {
        const top=rowAt(offset);
        let low=offset+1,high=end;
        // Find the first character on the next visual line.
        while(low<high) {
          const mid=Math.floor((low+high)/2);
          if(rowAt(mid)<top+captionLeading/2)low=mid+1;else high=mid;
        }
        result.push(value.slice(offset,low));offset=low;
      }
      offset=end+1;
    }
    return result;
  }
  function captionLayout(caption,value) {
    const W=canvas.width,H=canvas.height, cached=layoutCache.get(caption);
    if(cached && cached.value===value && cached.font===caption.font && cached.requested===caption.size &&
       cached.W===W && cached.H===H)return cached;
    const font='600 '+captionUnit+'px/'+captionLeading+'px '+caption.font;
    mirror.style.font=font;
    mirrorText.data=value+'\u200b'; // Include the caret line after a final newline.
    ctx.save();ctx.font='600 '+captionUnit+'px '+caption.font;
    let longest=captionUnit*.4, ems=0;
    const paragraphs=value.split('\n');
    for(const paragraph of paragraphs) {
      const advance=ctx.measureText(paragraph.replace(/\t/g,'    ')).width;
      longest=Math.max(longest,advance);
      ems+=advance/captionUnit;
    }
    ctx.restore();
    const load=ems+8*(paragraphs.length-1);
    const edge=Math.min(3,W/12,H/12), maxW=W-2*edge,maxH=H-2*edge;
    const preferred=caption.size;
    // Start at the chosen size. Longer captions gradually get more horizontal
    // space and a smaller font, without discrete jumps between preset sizes.
    let size=preferred/Math.pow(Math.max(1,load/52),.18);
    size=Math.min(size,maxH/1.3,maxW/2);
    const idealWidth=preferred*Math.max(14,Math.sqrt(load*3.4));
    function measure(size,outerWidth) {
      const ratio=size/captionUnit,pad=Math.min(size*.46,maxW/12,maxH/12);
      const textWidth=Math.max(1,Math.min(Math.ceil(longest+4),Math.floor((outerWidth-2*pad)/ratio)));
      mirror.style.width=textWidth+'px';
      const textHeight=mirror.offsetHeight+2;
      return {fontStyle:font,size,pad,textWidth,textHeight,width:textWidth*ratio+2*pad,height:textHeight*ratio+2*pad};
    }
    let b=measure(size,Math.min(maxW,idealWidth));
    if(b.height>maxH && idealWidth<maxW)b=measure(size,maxW);
    if(b.height>maxH) {
      let high=size,low=size*maxH/b.height*.95;
      b=measure(low,maxW);
      while(b.height>maxH){low/=2;b=measure(low,maxW);}
      for(let i=0;i<10;i++){
        const mid=(low+high)/2,test=measure(mid,maxW);
        if(test.height<=maxH)low=mid;else high=mid;
      }
      b=measure(low,maxW);
    }
    b.lines=visualLines(value);
    Object.assign(b,{value,font:caption.font,requested:caption.size,W,H});
    layoutCache.set(caption,b);return b;
  }
  function bubbleBox(m,caption=m.caption,value=caption.value) {
    const b=captionLayout(caption,value);
    const {width,height,W,H}=b,atTip=m.bubbleSide==='end';
    const p=atTip?m.end:m.start,t=atTip?m.start:m.end;
    const edge=Math.min(3,W/12,H/12);
    const dx=t.x-p.x,dy=t.y-p.y,len=Math.hypot(dx,dy)||1;
    // Pick the anchor direction independently of text length, so typing keeps
    // the bubble on the same side of its arrow.
    const refW=Math.min(8*caption.size,W*.45),refH=Math.min(2*caption.size,H*.33);
    let sideX=0,sideY=0,bestScore=Infinity;
    for(const [sx,sy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const left=p.x-refW/2+sx*refW/2,top=p.y-refH/2+sy*refH/2;
      const x=clamp(left,edge,W-refW-edge),y=clamp(top,edge,H-refH-edge);
      const coversTip=t.x>=x && t.x<=x+refW && t.y>=y && t.y<=y+refH;
      const score=(sx*dx+sy*dy)/len+Math.abs(x-left)/refW+Math.abs(y-top)/refH+(coversTip?5:0);
      if(score<bestScore){sideX=sx;sideY=sy;bestScore=score;}
    }
    const overlap=atTip?0:edge;
    return {...b,x:clamp(p.x-width/2+sideX*(width/2-overlap),edge,W-width-edge),
      y:clamp(p.y-height/2+sideY*(height/2-overlap),edge,H-height-edge)};
  }
  function bubbleContains(m,p) {
    if(!m.bubble || !m.caption)return false;
    const b=bubbleBox(m);
    return p.x>=b.x && p.x<=b.x+b.width && p.y>=b.y && p.y<=b.y+b.height;
  }
  function drawBubble(m, editing) {
    const caption=editing?draft:m.caption;
    const b=bubbleBox(m,caption,editing?entry.value:caption.value);
    const x=b.x,y=b.y,right=x+b.width,bottom=y+b.height;
    const r=Math.min(b.size*.6,b.width/2,b.height/2);
    ctx.save();
    ctx.beginPath();ctx.moveTo(x+r,y);
    ctx.arcTo(right,y,right,bottom,r);ctx.arcTo(right,bottom,x,bottom,r);
    ctx.arcTo(x,bottom,x,y,r);ctx.arcTo(x,y,right,y,r);ctx.closePath();
    const stroke=Math.max(1.5,Math.min(4,m.size*.45));
    if(m.outline){ctx.lineWidth=stroke+3;ctx.strokeStyle='#fff';ctx.stroke();}
    ctx.fillStyle='#fff';ctx.fill();
    ctx.lineWidth=stroke;ctx.strokeStyle=m.color;ctx.stroke();
    if(!editing){
      ctx.translate(x+b.pad,y+b.pad);ctx.scale(b.size/captionUnit,b.size/captionUnit);
      ctx.fillStyle=captionInk;ctx.font='600 '+captionUnit+'px '+caption.font;
      ctx.textBaseline='alphabetic';
      b.lines.forEach((line,i)=>{
        const baseline=captionUnit*.96+i*captionLeading;
        if(!line.includes('\t')){ctx.fillText(line,0,baseline);return;}
        const parts=line.split('\t');
        const tab=ctx.measureText(' ').width*4;
        let advance=0;
        for(const part of parts){
          ctx.fillText(part,advance,baseline);
          advance=(Math.floor((advance+ctx.measureText(part).width)/tab)+1)*tab;
        }
      });
    }
    ctx.restore();
  }
  function captionControls() {
    const mark=marks()[selectedIndex];
    const showArrow=tool==='arrow' || (tool==='edit' && mark?.kind==='arrow');
    const on=showArrow && bubbleToggle.checked;
    $('arrowOptions').hidden=!showArrow;
    $('editHint').hidden=tool!=='edit' || Boolean(mark);
    const textEditing=tool==='text' || draft?.kind==='text';
    $('textDecor').hidden=!textEditing;
    $('size').parentElement.hidden=$('color').parentElement.hidden=tool==='edit' && !showArrow && !textEditing;
    $('deleteMark').hidden=tool!=='edit' || !mark;
    $('deleteMark').disabled=Boolean(draft);
    const names={arrow:'стрелку',stroke:'штрих',text:'текст'};
    if(mark)$('deleteMark').textContent='Удалить '+(bubbleSelected && mark.bubble?'облачко':names[mark.kind]);
    if(!mark?.bubble)captionSize.value=String(newCaptionSize());
    $('captionSmaller').disabled=captionSize.selectedIndex<=0;
    $('captionLarger').disabled=captionSize.selectedIndex===captionSizes.length-1;
    const fontSlot=showArrow?$('bubbleFontSlot'):$('textFontSlot');
    if($('fontLabel').parentElement!==fontSlot)fontSlot.appendChild($('fontLabel'));
    $('textFontSlot').hidden=!textEditing;
    $('bubbleFontSlot').hidden=!on;
    $('fontLabel').hidden=!textEditing && !on;
    $('captionSizeLabel').hidden=!on;
    $('bubbleSideLabel').hidden=!on;
  }
  function newArrow(start,end) {
    return {kind:'arrow', start,end,...defaultControls(start,end),shape:$('shape').value,line:$('line').value,
      head:$('head').value,size:chosenSize.arrow,color:$('color').value,outline:arrowOutline.checked,
      bubble:bubbleToggle.checked,bubbleSide:$('bubbleSide').value,caption:bubbleToggle.checked?freshCaption():null};
  }
  function arrowPath(m) {
    const a=m.start,b=m.end;
    if (m.shape==='straight') return [a,b];
    const u=m.c1,v=m.c2;
    const count=clamp(Math.ceil((gap(a,u)+gap(u,v)+gap(v,b))/6),16,500);
    const points=[];
    for (let i=0;i<=count;i++) {
      const t=i/count,s=1-t;
      points.push({x:s*s*s*a.x+3*s*s*t*u.x+3*s*t*t*v.x+t*t*t*b.x,
        y:s*s*s*a.y+3*s*s*t*u.y+3*s*t*t*v.y+t*t*t*b.y});
    }
    return points;
  }
  function arrowEnds(m,points) {
    const last=points.length-1;
    let length=0;
    for(let i=1;i<=last;i++)length+=gap(points[i-1],points[i]);
    const width=Math.min(m.size,length/5);
    const headSize=Math.min(length*.36,Math.max(10,width*(m.line==='double'?5:3.8)));
    function headPath(p,prev) {
      const angle=Math.atan2(p.y-prev.y,p.x-prev.x);
      const dx=Math.cos(angle)*headSize,dy=Math.sin(angle)*headSize;
      const path=new Path2D();
      path.moveTo(p.x-dx+dy*.5,p.y-dy-dx*.5);
      path.lineTo(p.x,p.y);path.lineTo(p.x-dx-dy*.5,p.y-dy+dx*.5);
      if (m.head==='filled') path.closePath();
      return path;
    }
    const heads=[];
    if (m.head!=='none') heads.push(headPath(points[last],points[last-1]));
    if (m.head==='both') heads.push(headPath(points[0],points[1]));
    return {heads,width};
  }
  function drawArrow(m) {
    const points=arrowPath(m),last=points.length-1;
    const {heads,width}=arrowEnds(m,points);
    if(!width)return;
    function railPath(offset) {
      const path=new Path2D();
      for (let i=0;i<=last;i++) {
        const p=points[i], prev=points[Math.max(0,i-1)],next=points[Math.min(last,i+1)];
        const d=gap(prev,next)||1;
        const x=p.x-offset*(next.y-prev.y)/d, y=p.y+offset*(next.x-prev.x)/d;
        if (!i) path.moveTo(x,y); else path.lineTo(x,y);
      }
      return path;
    }
    const rails=m.line==='double' ? [railPath(width*.70),railPath(-width*.70)] : [railPath(0)];
    const shaftWidth=m.line==='double' ? width*.64 : width;
    const dash=m.line==='dots' ? [.01,width*2.5] : m.line==='dashes' ? [width*2.9,width*2.2] : [];
    function paintArrow(color,border) {
      ctx.strokeStyle=ctx.fillStyle=color;
      ctx.setLineDash(dash);
      ctx.lineWidth=shaftWidth+2*border;
      for (const path of rails) ctx.stroke(path);
      ctx.setLineDash([]);
      if (m.head==='filled') {
        for (const path of heads) {
          ctx.fill(path);
          if (border) {ctx.lineWidth=2*border;ctx.stroke(path);}
        }
      } else {
        ctx.lineWidth=width+2*border;
        for (const path of heads) ctx.stroke(path);
      }
    }
    ctx.save();
    ctx.lineCap=ctx.lineJoin='round';
    if (m.outline) paintArrow('#fff',Math.min(Math.max(1,width*.25),width*.35));
    paintArrow(m.color,0);
    ctx.restore();
  }
  function nearPath(p,points,tolerance) {
    if(points.length===1)return gap(p,points[0])<=tolerance;
    for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
      const t=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
      if(Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)<=tolerance)return true;
    }
    return false;
  }
  function markAt(p,kind) {
    const list=marks();
    for(let i=list.length-1;i>=0;i--) {
      const m=list[i];
      if(kind && m.kind!==kind)continue;
      if(m.kind==='arrow'){
        if(bubbleContains(m,p))return i;
        const points=arrowPath(m),slop=7/scale;
        if(nearPath(p,points,m.size+slop))return i;
        const {heads,width}=arrowEnds(m,points);
        ctx.save();ctx.lineWidth=width+2*slop;ctx.lineCap=ctx.lineJoin='round';ctx.setLineDash([]);
        const hit=heads.some(path=>ctx.isPointInStroke(path,p.x,p.y) || (m.head==='filled' && ctx.isPointInPath(path,p.x,p.y)));
        ctx.restore();
        if(hit)return i;
      } else if(m.kind==='text'){
        const b=textBounds(m),pad=4/scale;
        if(p.x>=m.x-pad && p.x<=m.x+b.w+pad && p.y>=m.y-pad && p.y<=m.y+b.h+pad)return i;
      } else if(nearPath(p,m.points,m.size/2+5/scale))return i;
    }
    return -1;
  }
  function objectBounds(m) {
    if(m.kind==='text')return {x:m.x,y:m.y,...textBounds(m)};
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    for(const p of m.points){
      left=Math.min(left,p.x);top=Math.min(top,p.y);
      right=Math.max(right,p.x);bottom=Math.max(bottom,p.y);
    }
    return {x:left-m.size/2,y:top-m.size/2,w:right-left+m.size,h:bottom-top+m.size};
  }
  function drawHandles() {
    const m=gesture?.preview || marks()[selectedIndex];
    const box=$('selectionBox');
    box.hidden=tool!=='edit' || !m || m.kind==='arrow' || Boolean(draft);
    if(!box.hidden){
      const b=objectBounds(m);
      Object.assign(box.style,{left:b.x*scale+'px',top:b.y*scale+'px',width:b.w*scale+'px',height:b.h*scale+'px'});
    }
    handleLayer.hidden=!(tool==='arrow'||tool==='edit') || !m || m.kind!=='arrow' || Boolean(draft);
    if(handleLayer.hidden) return;
    function guide(id,a,b) {
      const line=$(id);
      line.hidden=m.shape!=='curve';
      line.style.left=a.x*scale+'px';line.style.top=a.y*scale+'px';
      line.style.width=gap(a,b)*scale+'px';
      line.style.transform='rotate('+Math.atan2(b.y-a.y,b.x-a.x)+'rad)';
    }
    guide('guide1',m.start,m.c1);guide('guide2',m.end,m.c2);
    for(const h of handles) {
      const key=h.dataset.point, point=m[key];
      h.hidden=key[0]==='c' && m.shape!=='curve';
      h.style.left=point.x*scale+'px';h.style.top=point.y*scale+'px';
    }
  }
  function selectArrow(index) {
    selectedIndex=index;
    bubbleSelected=false;
    const m=marks()[index];
    if (!m) return;
    for (const field of styleFields) $(field).value=m[field];
    arrowOutline.checked=Boolean(m.outline);
    bubbleToggle.checked=Boolean(m.bubble);
    $('bubbleSide').value=m.bubbleSide || 'start';
    if(m.bubble && m.caption){fontPicker.value=m.caption.font;captionSize.value=m.caption.size;}
    captionControls();
    chosenSize.arrow=m.size;$('size').value=m.size;$('color').value=m.color;
  }
  function replaceArrow(index,arrow) {
    const next=marks().slice();
    next[index]=arrow;
    commit(next);
  }
  function applyArrowStyle() {
    if(!['arrow','edit'].includes(tool)||marks()[selectedIndex]?.kind!=='arrow'||gesture)return;
    const m=marks()[selectedIndex], fields={size:chosenSize.arrow,color:$('color').value,outline:arrowOutline.checked};
    for(const key of styleFields)fields[key]=$(key).value;
    if(Object.keys(fields).some(key=>m[key]!==fields[key])) replaceArrow(selectedIndex,{...m,...fields});
    say(arrowHint());
  }
  function arrowHint() {
    if(selectedIndex<0) return bubbleToggle.checked ? 'Нарисуй стрелку и введи текст в облачко.' : hints.arrow;
    if(marks()[selectedIndex] && marks()[selectedIndex].bubble) return 'Щёлкни по облачку, чтобы изменить подпись, или потяни его, чтобы передвинуть.';
    return $('shape').value==='curve' ? 'Тяни синие точки, чтобы менять изгиб. Esc — снять выделение.' :
      'Тяни за концы, чтобы менять направление и длину. Esc — снять выделение.';
  }
  function editedArrow(original,part,start,p) {
    const result={...original};
    if(part==='caption') {
      const side=original.bubbleSide==='end'?'end':'start', anchor=original[side];
      return editedArrow(original,side,anchor,{x:anchor.x+p.x-start.x,y:anchor.y+p.y-start.y});
    }
    if(part==='body') {
      const keys=['start','end','c1','c2'];
      const xs=keys.map(k=>original[k].x),ys=keys.map(k=>original[k].y);
      const dx=clamp(p.x-start.x,-Math.min(...xs),canvas.width-Math.max(...xs));
      const dy=clamp(p.y-start.y,-Math.min(...ys),canvas.height-Math.max(...ys));
      for(const k of keys) result[k]={x:original[k].x+dx,y:original[k].y+dy};
    } else {
      const point=inImage(p);
      result[part]=point;
      if(part==='start'||part==='end') {
        const ctrl=part==='start'?'c1':'c2';
        result[ctrl]=inImage({x:original[ctrl].x+point.x-original[part].x,
          y:original[ctrl].y+point.y-original[part].y});
      }
    }
    return result;
  }
  function beginArrowEdit(e,index,part) {
    finishText(true);selectArrow(index);
    gesture={kind:'editArrow',index,id:e.pointerId,start:at(e),part,preview:marks()[index],moved:false};
    canvas.setPointerCapture(e.pointerId);
    drawHandles(); say(hint());
  }
  for(const h of handles) {
    h.onpointerdown=e=>{
      if(gesture || e.button!==0 || selectedIndex<0) return;
      e.preventDefault();beginArrowEdit(e,selectedIndex,h.dataset.point);
    };
    h.onkeydown=e=>{
      const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const d=directions[e.key];
      if(!d||selectedIndex<0)return;
      e.preventDefault();const m=marks()[selectedIndex],key=h.dataset.point,old=m[key],step=e.shiftKey?10:1;
      replaceArrow(selectedIndex,editedArrow(m,key,old,{x:old.x+d[0]*step,y:old.y+d[1]*step}));
    };
  }
  for(const key of styleFields) $(key).onchange=applyArrowStyle;
  arrowOutline.onchange=applyArrowStyle;
  $('bubbleSide').onchange=()=>{
    const m=marks()[selectedIndex];
    if(!m || !m.bubble)return;
    replaceArrow(selectedIndex,{...m,bubbleSide:$('bubbleSide').value});
    if(draft && draft.kind==='caption'){updateEntry();returnToText();}
  };
  bubbleToggle.onchange=()=>{
    finishText(true);captionControls();
    const m=marks()[selectedIndex];
    if(!m || m.kind!=='arrow'){if(active)say(hint());return;}
    replaceArrow(selectedIndex,{...m,bubble:bubbleToggle.checked,caption:m.caption || freshCaption()});
    if(bubbleToggle.checked) editCaption(selectedIndex);
    else say(hint());
  };
  function drawMark(mark,editingCaption=false) {
    if (mark.kind === 'arrow') {
      drawArrow(mark);
      if(mark.bubble && mark.caption)drawBubble(mark,editingCaption);
      return;
    }
    if (mark.kind === 'text') {
      const pad=drawTextBox(mark);
      ctx.fillStyle = mark.color;
      ctx.font = '600 ' + mark.size + 'px ' + (mark.font || defaultFont);
      ctx.textBaseline = 'alphabetic';
      mark.value.split('\n').forEach((line,i) => ctx.fillText(line,mark.x+pad,mark.y+pad+mark.size*(0.96+i*1.25)));
      return;
    }
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = mark.size;
    ctx.strokeStyle = ctx.fillStyle = mark.color;
    const points = mark.points;
    ctx.beginPath();
    if (points.length === 1) {
      ctx.arc(points[0].x, points[0].y, mark.size/2, 0, 2*Math.PI);
      ctx.fill();
    } else {
      ctx.moveTo(points[0].x,points[0].y);
      for (let i=1;i<points.length;i++) ctx.lineTo(points[i].x,points[i].y);
      ctx.stroke();
    }
  }
  function paint() {
    if (!active) return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(active.image,0,0);
    marks().forEach((m,i) => {
      const editing=Boolean(draft && draft.index===i);
      if (editing && draft.kind==='text'){ drawTextBox({...draft,value:entry.value});return; }
      drawMark(gesture && gesture.preview && gesture.index === i ? gesture.preview : m,editing);
    });
    if(draft && draft.kind==='text' && draft.index<0)drawTextBox({...draft,value:entry.value});
    if (gesture && gesture.mark) drawMark(gesture.mark);
    drawHandles();
  }
  function queuePaint() {
    if (!paintQueued) {
      paintQueued = true;
      requestAnimationFrame(() => { paintQueued = false; paint(); });
    }
  }
  function refresh() { captionControls();paint();sync(); }
  function textBounds(m) {
    ctx.font = '600 ' + m.size + 'px ' + (m.font || defaultFont);
    const lines = m.value.split('\n');
    const pad=m.frame || m.fill ? Math.max(3,Math.round(m.size*.22)) : 0;
    return {pad,w:Math.max(m.size/2,...lines.map(l=>ctx.measureText(l).width))+2*pad,h:lines.length*m.size*1.25+2*pad};
  }
  function drawTextBox(m) {
    if(!m.frame && !m.fill)return 0;
    const {w,h,pad}=textBounds(m);
    if(m.fill){ctx.fillStyle=m.fill;ctx.fillRect(m.x,m.y,w,h);}
    if(m.frame){
      ctx.save();
      const line=Math.max(1,Math.round(m.size/14));
      ctx.lineWidth=line;ctx.strokeStyle=m.frame;ctx.lineJoin='round';ctx.setLineDash([]);
      ctx.strokeRect(m.x+line/2,m.y+line/2,w-line,h-line);
      ctx.restore();
    }
    return pad;
  }
  function updateEntry() {
    if (!draft) return;
    if(draft.kind==='caption'){
      const b=bubbleBox(marks()[draft.index],draft,entry.value);
      entry.style.left=(b.x+b.pad)*scale+'px';entry.style.top=(b.y+b.pad)*scale+'px';
      entry.style.width=b.textWidth+'px';entry.style.height=b.textHeight+'px';
      entry.style.font=b.fontStyle;
      entry.style.transform='scale('+(scale*b.size/captionUnit)+')';
      entry.scrollLeft=0;entry.scrollTop=0;
      entry.style.color=captionInk;
      return;
    }
    const b = textBounds({...draft,value:entry.value || 'А'});
    entry.classList.toggle('with-decor',Boolean(b.pad));
    entry.style.left = (draft.x+b.pad)*scale + 'px';
    entry.style.top = (draft.y+b.pad)*scale + 'px';
    entry.style.font = '600 ' + draft.size*scale + 'px/' + draft.size*scale*1.25 + 'px ' + draft.font;
    entry.style.color = draft.color;
    entry.style.width = Math.max(20,Math.min((canvas.width-draft.x-b.pad)*scale,Math.max(120,(b.w-2*b.pad)*scale+12)))+'px';
    entry.style.height = Math.max(draft.size*scale*1.25,Math.min((canvas.height-draft.y-b.pad)*scale,(b.h-2*b.pad)*scale+3))+'px';
  }
  function layout() {
    if (!active) return;
    const width = area.clientWidth, height = area.clientHeight;
    scale = active.fit ? Math.max(.001,Math.min(1,(width-42)/canvas.width,(height-42)/canvas.height)) : 1;
    sheet.style.width = canvas.width*scale+'px';
    sheet.style.height = canvas.height*scale+'px';
    $('zoom').textContent = Math.round(scale*100)+'% · '+(active.fit ? 'К 100%' : 'Вписать');
    updateEntry(); drawHandles();
  }
  const resize = new ResizeObserver(layout);
  resize.observe(area);
  function toolUI() {
    ['edit','brush','text','arrow'].forEach(t => $(t).setAttribute('aria-pressed',String(t === tool)));
    captionControls();
    const sizeTool=tool==='edit' ? (draft?.kind==='text'?'text':'arrow') : tool;
    $('sizeLabel').textContent = sizeTool === 'text' ? 'Размер' : 'Толщина';
    $('size').textContent = '';
    sizes[sizeTool].forEach(n => $('size').add(new Option(n + ' px',String(n))));
    $('size').value = chosenSize[sizeTool];
    canvas.style.cursor=tool==='edit'?'default':tool==='text'?'text':'crosshair';
  }
  function choose(t) {
    closeMenus();
    if (t !== tool) {
      finishGesture(false);finishText(true);
      selectedIndex=-1;
      if (t==='arrow') {
        $('shape').value='curve';
        $('line').value='dashes';
        arrowOutline.checked=true;
      }
    }
    tool=t;toolUI();drawHandles();
    if (active) say(hint());
  }
  function editCaption(index) {
    const m=marks()[index];
    if(!m || !m.bubble)return;
    selectArrow(index);
    const original={...m.caption,color:captionInk};
    draft={...original,kind:'caption',index,original};
    entry.value=original.value;
    entry.classList.add('caption-entry');entry.wrap='soft';
    entry.placeholder='';entry.setAttribute('aria-label','Подпись в облачке');
    entry.hidden=false;updateEntry();refresh();entry.focus({preventScroll:true});
    entry.setSelectionRange(entry.value.length,entry.value.length);
    say('Введи подпись. А− и А+ меняют размер. Enter — готово, Shift+Enter — новая строка.');
  }
  function textDecorations() {
    return {frame:$('textFrame').checked ? $('frameColor').value : '',fill:$('textFill').checked ? $('fillColor').value : ''};
  }
  function syncDecorControls(){
    $('frameColor').hidden=!$('textFrame').checked;
    $('fillColor').hidden=!$('textFill').checked;
  }
  function changeDecoration(){
    syncDecorControls();
    if(!draft || draft.kind!=='text')return;
    Object.assign(draft,textDecorations());
    updateEntry();refresh();
  }
  for(const id of ['textFrame','textFill'])$(id).onchange=()=>{changeDecoration();if(draft)returnToText();};
  for(const id of ['frameColor','fillColor'])$(id).oninput=changeDecoration;
  function editText(p, index) {
    const original = index < 0 ? null : marks()[index];
    draft = original ? {...original,index,original,font:original.font || defaultFont} :
      {kind:'text',...textDecorations(),index,original:null,x:p.x,y:p.y,size:chosenSize.text,color:$('color').value,font:fontPicker.value};
    if (!original) {
      draft.x = Math.max(0,Math.min(draft.x,canvas.width - Math.min(64/scale,canvas.width/2)));
      draft.y = Math.max(0,Math.min(draft.y,canvas.height-draft.size*1.25));
    } else {
      $('color').value = draft.color; chosenSize.text = draft.size; $('size').value = draft.size;
      fontPicker.value = draft.font;
      $('textFrame').checked=Boolean(draft.frame);$('textFill').checked=Boolean(draft.fill);
      if(draft.frame)$('frameColor').value=draft.frame;
      if(draft.fill)$('fillColor').value=draft.fill;
      syncDecorControls();
    }
    if(tool==='edit')toolUI();
    entry.value = original ? original.value : '';
    entry.hidden = false; updateEntry(); refresh(); entry.focus({preventScroll:true});
    entry.setSelectionRange(entry.value.length,entry.value.length);
    say('⌘↩ — применить текст, Esc — отменить.');
  }
  function finishText(keep) {
    if (!draft) return;
    const d=draft, value=entry.value;
    draft=null; entry.hidden=true; entry.blur();entry.classList.remove('with-decor');
    if(d.kind==='caption'){
      entry.classList.remove('caption-entry');entry.style.transform='';entry.wrap='off';entry.placeholder='';
      entry.setAttribute('aria-label','Текст на скриншоте');
      if(keep && textChanged(d,value)){
        replaceArrow(d.index,{...marks()[d.index],caption:{value,font:d.font,size:d.size}});
      } else {
        fontPicker.value=d.original.font;captionSize.value=d.original.size;
      }
      refresh();say(hint());return;
    }
    if (keep && textChanged(d,value)) {
      const next=marks().slice();
      const m={kind:'text',x:d.x,y:d.y,size:d.size,color:d.color,font:d.font,frame:d.frame||'',fill:d.fill||'',value};
      if (d.index<0 && value.trim()) next.push(m);
      else if (d.index>=0 && value.trim()) next[d.index]=m;
      else if (d.index>=0) {
        next.splice(d.index,1);
        selectedIndex=-1;
      }
      if (d.index>=0 || value.trim()) commit(next);
    }
    if(tool==='edit')toolUI();
    say(hint()); refresh();
  }
  function at(e,rect=canvas.getBoundingClientRect()) {
    return {x:(e.clientX-rect.left)*canvas.width/rect.width,y:(e.clientY-rect.top)*canvas.height/rect.height};
  }
  function editSelectedWords() {
    const m=marks()[selectedIndex];
    if(draft){entry.focus({preventScroll:true});return;}
    if(m?.kind==='text'){
      editText(m,selectedIndex);
    } else if(m?.bubble)editCaption(selectedIndex);
  }
  function deleteSelected() {
    if(tool!=='edit' || gesture || draft || selectedIndex<0)return;
    const next=marks().slice();
    const mark=next[selectedIndex];
    if(bubbleSelected && mark.bubble){
      next[selectedIndex]={...mark,bubble:false,caption:null};
      bubbleSelected=false;
      bubbleToggle.checked=false;
    } else {
      next.splice(selectedIndex,1);
      selectedIndex=-1;
    }
    commit(next);say('Удалено. ⌘Z — вернуть.');
  }
  $('deleteMark').onclick=deleteSelected;
  canvas.ondblclick=e=>{
    if(tool==='edit' && selectedIndex>=0 && markAt(at(e))===selectedIndex)editSelectedWords();
  };
  canvas.onpointerdown = e => {
    if (!active || e.button!==0 || gesture) return;
    e.preventDefault();
    const frame=canvas.getBoundingClientRect(),p=at(e,frame);
    finishText(true);
    if(tool==='edit'){
      canvas.focus({preventScroll:true});
      selectedIndex=markAt(p);
      const m=marks()[selectedIndex];
      if(!m){refresh();say(hint());return;}
      if(m.kind==='arrow')beginArrowEdit(e,selectedIndex,'body');
      else gesture={kind:'moveObject',id:e.pointerId,index:selectedIndex,start:p,preview:m,moved:false};
      bubbleSelected=Boolean(m.bubble && bubbleContains(m,p));
      gesture.start=p;gesture.frame=frame;
      canvas.setPointerCapture(e.pointerId);canvas.style.cursor='grabbing';
      refresh();say(hint());return;
    }
    if (tool==='text') {
      const index=markAt(p,'text');
      if (index<0) {
        const arrow=markAt(p,'arrow');
        if(arrow>=0 && bubbleContains(marks()[arrow],p)){choose('arrow');editCaption(arrow);}
        else editText(p,-1);
        return;
      }
      gesture={kind:'move',id:e.pointerId,start:p,index,preview:marks()[index],moved:false};
    } else if (tool==='arrow') {
      const existing=markAt(p,'arrow');
      if(existing>=0){beginArrowEdit(e,existing,bubbleContains(marks()[existing],p)?'caption':'body');return;}
      selectedIndex=-1;
      const length = Math.min(110/scale, canvas.width*.45);
      const end = {x:p.x + (p.x+length<=canvas.width ? length : -length), y:p.y};
      gesture={kind:'arrow',id:e.pointerId,moved:false,
        mark:newArrow(p,end)};
    } else {
      gesture={kind:'stroke',id:e.pointerId,mark:{kind:'stroke',size:chosenSize.brush,color:$('color').value,points:[p]}};
    }
    canvas.setPointerCapture(e.pointerId); refresh();
  };
  function advance(e) {
    if(!gesture){
      if(tool==='edit')canvas.style.cursor=markAt(at(e))>=0?'grab':'default';
      return;
    }
    if(e.pointerId!==gesture.id)return;
    const p=at(e,gesture.frame);
    if (gesture.kind==='stroke') {
      const samples=gesture.mark.points, last=samples[samples.length-1];
      if (p.x!==last.x || p.y!==last.y) samples.push(p);
    } else if (gesture.kind==='arrow') {
      const mark = gesture.mark;
      if (!gesture.moved && Math.hypot(p.x-mark.start.x,p.y-mark.start.y)*scale < 3) return;
      gesture.moved=true;
      mark.end=inImage(p);Object.assign(mark,defaultControls(mark.start,mark.end));
    } else if (gesture.kind==='editArrow') {
      if(!gesture.moved && gap(p,gesture.start)*scale<2)return;
      gesture.moved=true;
      gesture.preview=editedArrow(marks()[gesture.index],gesture.part,gesture.start,p);
    } else {
      const dx=p.x-gesture.start.x, dy=p.y-gesture.start.y;
      if (!gesture.moved && Math.hypot(dx,dy)*scale<3) return;
      const original=marks()[gesture.index], b=objectBounds(original);
      const shiftX=clamp(dx,Math.min(0,-b.x),Math.max(0,canvas.width-b.x-b.w));
      const shiftY=clamp(dy,Math.min(0,-b.y),Math.max(0,canvas.height-b.y-b.h));
      gesture.moved=true;
      gesture.preview=original.kind==='stroke'
        ? {...original,points:original.points.map(p=>({x:p.x+shiftX,y:p.y+shiftY}))}
        : {...original,x:original.x+shiftX,y:original.y+shiftY};
    }
    queuePaint();
  }
  canvas.onpointermove=advance;
  canvas.onpointerup=e=>{
    if (!gesture || e.pointerId!==gesture.id) return;
    advance(e);finishGesture(true);
  };
  function finishGesture(editOnClick) {
    const g=gesture;
    if(!g)return;
    gesture=null;
    if(tool==='edit')canvas.style.cursor='grab';
    if(canvas.hasPointerCapture(g.id))canvas.releasePointerCapture(g.id);
    if (g.mark) {
      if(g.mark.kind==='arrow') selectedIndex=marks().length;
      commit([...marks(),g.mark]);say(hint());
      if(editOnClick && g.mark.bubble)editCaption(selectedIndex);
    }
    else if (g.moved) { const list=marks().slice();list[g.index]=g.preview;commit(list); }
    else if(editOnClick && g.kind==='move') editText(g.start,g.index);
    else if(editOnClick && g.part==='caption')editCaption(g.index);
    else {refresh();say(hint());}
  }
  canvas.onlostpointercapture=canvas.onpointercancel=e=>{
    if (gesture && e.pointerId===gesture.id) {gesture=null;if(tool==='edit')canvas.style.cursor='default';refresh();}
  };
  entry.oninput=()=>{updateEntry();queuePaint();sync();};
  function captionFormatChanged() {
    const m=marks()[selectedIndex];
    if(!m?.bubble || !['arrow','edit'].includes(tool))return;
    if(draft && draft.kind==='caption'){
      draft.font=fontPicker.value;draft.size=Number(captionSize.value);
      updateEntry();refresh();returnToText();
    } else {
      replaceArrow(selectedIndex,{...m,caption:{...m.caption,font:fontPicker.value,size:Number(captionSize.value)}});
    }
  }
  captionSize.onchange=()=>{
    preferredCaptionSize=Number(captionSize.value);
    captionFormatChanged();captionControls();
  };
  function stepCaptionSize(step){
    captionSize.selectedIndex=clamp(captionSize.selectedIndex+step,0,captionSizes.length-1);
    captionSize.onchange();
  }
  $('captionSmaller').onclick=()=>stepCaptionSize(-1);
  $('captionLarger').onclick=()=>stepCaptionSize(1);
  fontPicker.onchange = () => {
    if(tool==='arrow'||(tool==='edit' && draft?.kind!=='text')){captionFormatChanged();return;}
    if (!draft) return;
    draft.font = fontPicker.value;
    updateEntry(); refresh(); entry.focus({preventScroll:true});
  };
  entry.onkeydown=e=>{
    if (e.isComposing) return;
    const applyEnter=e.key==='Enter' && (e.metaKey || e.ctrlKey || (draft && draft.kind==='caption' && !e.shiftKey));
    if (e.key==='Escape'||applyEnter) {e.preventDefault();e.stopPropagation();finishText(e.key!=='Escape');}
  };
  $('color').oninput=()=>{if(draft && draft.kind==='text'){draft.color=$('color').value;updateEntry();sync();}};
  $('color').onchange=applyArrowStyle;
  $('size').onchange=()=>{chosenSize[tool==='edit' && draft?.kind==='text'?'text':tool==='edit'?'arrow':tool]=Number($('size').value);applyArrowStyle();if(draft && draft.kind==='text'){draft.size=chosenSize.text;updateEntry();refresh();}};
  for (const name of ['edit','brush','text','arrow']) $(name).onclick=()=>choose(name);
  $('zoom').onclick=()=>{active.fit=!active.fit;layout();};
  function step(n) {
    if (gesture || !active) return;
    finishText(true); const to=active.cursor+n;
    if(to>=0 && to<active.timeline.length){active.cursor=to;selectedIndex=-1;refresh();say(hint());}
  }
  $('undo').onclick=()=>step(-1);$('redo').onclick=()=>step(1);
  function activate(file) {
    if (file === active) return;
    if (active) {
      finishGesture(false);
      finishText(true);
      active.scrollX=area.scrollLeft; active.scrollY=area.scrollTop;
    }
    active=file;
    selectedIndex=-1;
    $('empty').hidden=Boolean(file);
    $('pad').hidden=$('zoom').hidden=!file;
    if (file) {
      canvas.width=file.image.naturalWidth;canvas.height=file.image.naturalHeight;
      $('pad').setAttribute('aria-labelledby',file.button.id);
      $('fileTabs').hidden=false;
      layout();
      area.scrollLeft=file.scrollX;area.scrollTop=file.scrollY;
      file.tab.scrollIntoView({block:'nearest',inline:'nearest'});
    } else {
      canvas.width=canvas.height=1;
      handleLayer.hidden=true;
      $('pad').removeAttribute('aria-labelledby');
    }
    refresh();say(file ? hint() : 'Открой скриншоты, чтобы начать.');
  }
  function uniqueName(original) {
    const dot=original.lastIndexOf('.');
    const base=dot>0?original.slice(0,dot):original, ext=dot>0?original.slice(dot):'';
    let label=original;
    for (let n=2;files.some(f=>f.name===label);n++) label=base+' ('+n+')'+ext;
    return label;
  }
  function addFile(image,name,show) {
    const initial=[];
    const tab=document.createElement('div'), button=document.createElement('button'), close=document.createElement('button');
    const file={id:nextId++,name:uniqueName(name || 'Скриншот'),image,timeline:[initial],cursor:0,saved:initial,
      exportRevision:null,fit:true,scrollX:0,scrollY:0,tab,button,close};
    tab.className='file-tab';tab.setAttribute('role','presentation');
    button.id='file-tab-'+file.id;button.type='button';button.setAttribute('role','tab');
    button.setAttribute('aria-controls','pad');button.textContent=file.name;button.title=file.name;
    button.onclick=()=>activate(file);
    button.onkeydown=e=>{
      const index=files.indexOf(file),count=files.length;
      const offsets={ArrowLeft:(index+count-1)%count,ArrowRight:(index+1)%count,Home:0,End:count-1};
      if(e.key==='Delete'){e.preventDefault();requestClose(file);return;}
      if(!Object.prototype.hasOwnProperty.call(offsets,e.key))return;
      e.preventDefault();const target=files[offsets[e.key]];activate(target);target.button.focus();
    };
    close.type='button';close.className='close-tab';close.textContent='×';close.title='Закрыть '+file.name;
    close.setAttribute('aria-label',close.title);close.onclick=()=>requestClose(file);
    tab.append(button,close);$('fileTabs').appendChild(tab);files.push(file);
    if(show || !active) activate(file);else sync();
  }
  function closeFile(file) {
    const index=files.indexOf(file);
    if(index<0 || file.exportRevision)return;
    if(active===file) activate(files[index+1] || files[index-1] || null);
    files.splice(index,1);file.tab.remove();sync();
    if(active) active.button.focus(); else $('emptyOpen').focus();
  }
  function requestClose(file) {
    if(!file || closeTarget || file.exportRevision)return;
    if(!dirty(file)){closeFile(file);return;}
    closeTarget=file;
    $('confirmTitle').textContent='Закрыть «'+file.name+'»?';
    $('confirm').hidden=false;$('stay').focus();
  }
  function answer(discard) {
    const file=closeTarget;
    if(!file)return;
    closeTarget=null;$('confirm').hidden=true;
    if(discard)closeFile(file);else file.close.focus();
  }
  $('stay').onclick=()=>answer(false);$('discard').onclick=()=>answer(true);

  async function openBatch(inputs) {
    let opened=0;
    const failed=[];
    for(const item of inputs) {
      const fromFile=item instanceof Blob;
      let url;
      try {
        url=fromFile?URL.createObjectURL(item):item.src;
        if(!url)throw Error('empty image');
        const image=new Image();
        await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
        addFile(image,item.name,opened===0);
        opened++;
      } catch (_) {failed.push(item.name || 'Скриншот');}
      finally {if(fromFile && url)URL.revokeObjectURL(url);}
    }
    if(failed.length)say('Не удалось открыть: '+failed.join(', ')+'.');
  }
  function loadBatch(inputs) {
    const items=Array.from(inputs);
    importQueue=importQueue.then(()=>openBatch(items));
    return importQueue;
  }
  function openFile() {
    if(bridge)send('open');else $('filePicker').click();
  }
  $('filePicker').onchange=e=>{
    loadBatch(e.target.files);
    e.target.value='';
  };
  $('open').onclick=$('emptyOpen').onclick=openFile;
  $('paste').onclick=async()=>{
    if(bridge){send('paste');return;}
    try {
      const items=await navigator.clipboard.read(), images=[];
      for(const item of items) {
        const type=item.types.find(t=>t.startsWith('image/'));
        if(type)images.push(new File([await item.getType(type)],'Скриншот',{type}));
      }
      if(images.length)await loadBatch(images);else say('В буфере нет изображения.');
    } catch (_) {say('Нажми ⌘V, чтобы вставить скриншот из буфера.');}
  };
  window.addEventListener('paste',e=>{
    if(closeTarget || (draft && document.activeElement===entry))return;
    const data=e.clipboardData;
    const images=Array.from(data?.files || []).filter(f=>f.type.startsWith('image/'));
    if(!images.length) {
      for(const item of Array.from(data?.items || [])) {
        if(item.kind==='file' && item.type.startsWith('image/')) {
          const file=item.getAsFile();
          if(file)images.push(file);
        }
      }
    }
    e.preventDefault();
    if(images.length)loadBatch(images);else if(bridge)send('paste');else say('В буфере нет изображения.');
  });
  window.addEventListener('dragover',e=>{
    if(!Array.from(e.dataTransfer.types).includes('Files'))return;
    e.preventDefault();if(!closeTarget)area.classList.add('drag');
  });
  window.addEventListener('dragleave',e=>{if(!e.relatedTarget)area.classList.remove('drag');});
  window.addEventListener('drop',e=>{
    if(!e.dataTransfer.files.length)return;
    e.preventDefault();area.classList.remove('drag');
    if(!closeTarget)loadBatch(e.dataTransfer.files);
  });
  function savedFile(id,ok,message) {
    const file=files.find(f=>f.id===id);
    if(!file || !file.exportRevision)return;
    if(ok)file.saved=file.exportRevision;
    file.exportRevision=null;sync();
    if(file===active || (!ok && message))say(message || (ok?'PNG сохранён.':hint()));
  }
  async function save() {
    const file=active;
    if(!file || file.exportRevision || gesture)return;
    finishText(true);paint();
    file.exportRevision=marks();sync();
    const filename=file.name.replace(/\.[^.]+$/,'')+' — пометки.png';
    try {
      if(bridge) {
        const data=canvas.toDataURL('image/png');
        if(!data.startsWith('data:image/png;base64,'))throw Error('PNG');
        send('save',{id:file.id,name:filename,data:data.slice(data.indexOf(',')+1)});
      } else {
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        if(!blob)throw Error('PNG');
        const url=URL.createObjectURL(blob),link=document.createElement('a');
        link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
        savedFile(file.id,true,'PNG отправлен в загрузки.');
      }
    } catch (_) {savedFile(file.id,false,'Не удалось сохранить «'+file.name+'».');}
  }
  $('save').onclick=save;
  function action(key) {
    if(closeTarget)return;
    if(key==='settings'){openSettings();return;}
    if(key==='open')openFile();
    if(key==='save')save();
    if(key==='undo')step(-1);
    if(key==='redo')step(1);
    if(key==='close')requestClose(active);
  }
  if(bridge)window.editorHost={load:(src,name)=>loadBatch([{src,name}]),loadBatch,notice:say,saved:savedFile,action};
  window.addEventListener('beforeunload',e=>{
    if(!bridge && files.some(dirty)){e.preventDefault();e.returnValue='';}
  });
  window.addEventListener('keydown',e=>{
    if(!helpPanel.hidden){
      if(e.key==='Escape'){e.preventDefault();closeHelp();}
      if(e.key==='Tab'){e.preventDefault();$('closeHelp').focus();}
      return;
    }
    if(!closeTarget && e.key==='?' && !e.metaKey && !e.ctrlKey && !e.altKey &&
       !['TEXTAREA','INPUT','SELECT'].includes(e.target.tagName)){
      e.preventDefault();openHelp();return;
    }
    if(!closeTarget && (e.metaKey || e.ctrlKey) && e.code==='Comma'){
      e.preventDefault();openSettings();return;
    }
    const openMenu=e.key==='Escape' && toolMenus.find(menu=>menu.open);
    if(openMenu){
      e.preventDefault();openMenu.open=false;openMenu.querySelector('summary').focus({preventScroll:true});return;
    }
    if(settings.open && e.key==='Escape'){
      e.preventDefault();settings.open=false;settings.querySelector('summary').focus();return;
    }
    if(closeTarget){
      if(e.key==='Escape'){e.preventDefault();answer(false);}
      if(e.key==='Tab'){e.preventDefault();(document.activeElement===$('stay')?$('discard'):$('stay')).focus();}
      return;
    }
    if(e.key==='Escape' && selectedIndex>=0 && !gesture){selectedIndex=-1;refresh();say(hint());return;}
    const cmd=e.metaKey||e.ctrlKey;
    if(cmd && (e.code==='KeyS' || e.code==='KeyO')) {
      e.preventDefault();action(e.code==='KeyS'?'save':'open');return;
    }
    if(e.target===entry || e.target.tagName==='SELECT' || e.target.tagName==='INPUT')return;
    if(tool==='edit' && selectedIndex>=0 && !draft && !gesture && !settings.open && !cmd && !e.altKey &&
       !toolMenus.some(menu=>menu.open)){
      if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();deleteSelected();return;}
      if(e.key==='Enter' && (e.target===canvas || e.target===document.body || e.target===window || handleLayer.contains(e.target instanceof Node ? e.target : null))){
        e.preventDefault();editSelectedWords();return;
      }
    }
    if(cmd && e.code==='KeyZ'){
      e.preventDefault();action(e.shiftKey?'redo':'undo');
    } else if(!cmd && !e.altKey) {
      const keyTool = {KeyV:'edit',KeyB:'brush',KeyT:'text',KeyA:'arrow'}[e.code];
      if (keyTool) choose(keyTool);
    }
  });
  toolUI();sync();
})();
