'use strict';
const $=q=>document.querySelector(q), $all=q=>document.querySelectorAll(q);
const canvas=$('#surface'),ctx=canvas.getContext('2d'), editor=$('#editor'),popup=$('#popup'),props=$('#props');
const bridge=window.webkit?.messageHandlers?.board;
const uid=()=>crypto.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
const clone=x=>JSON.parse(JSON.stringify(x));
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const gap='<div class="vline"></div>';
const defText={color:ink,font:'sans',bold:false,italic:false,align:'left',alpha:1};
const initial={
 pen:{color:ink,weight:3,alpha:1},shape:{color:ink,weight:2,fill:'none',shape:'rect',alpha:1},
 line:{color:ink,weight:2.5,end:'arrow',alpha:1},text:{...defText,size:26},
 note:{...defText,size:22,align:'center',fill:'#fff09a'}
};
const shapeNames={rect:'Прямоугольник',round:'Скруглённый прямоугольник',ellipse:'Овал',triangle:'Треугольник',diamond:'Ромб'};
const endNames={arrow:'Стрелка',line:'Линия',double:'Двойная стрелка'};
const families={sans:'Arial',serif:'Georgia',mono:'Menlo',casual:'От руки'};
const colors=[ink,'#70778c','#b2bac9','#e1e5ef','#ffffff','#f05252','#ff913b','#e9b00c','#29ae74','#159fba','#3a82ea',blue,'#9955dc','#e656a3','#935e48'];
const fills=['none','#ffffff','#e8ecf3','#c1c9d7',ink,'#ffd3d4','#ffdbb6','#fff09a','#b9efcd','#b4eef6','#c0dfff','#d3d4ff','#e3c8ff','#ffcde9','#e1ccbb'];
const noteColors=['#fff09a','#ffd4a0','#ffbbbd','#ffc9e8','#e3c6ff','#cad3ff','#b9defc','#acf1ed','#c5f1af','#ffffff'];
const tabs=[['select','select','Выделение|V'],['hand','hand','Перемещение|H'],null,['pen','pen','Ручка|P'],['eraser','eraser','Ластик|E'],null,['text','text','Текст|T'],['note','note','Стикер|N'],['shape','shapes','Фигуры|R'],['line','arrow','Линии и стрелки|L'],['image','image','Вставить картинку|I']];
const toolKeys={KeyV:'select',KeyH:'hand',KeyP:'pen',KeyE:'eraser',KeyT:'text',KeyN:'note',KeyR:'shape',KeyL:'line',KeyI:'image'};
const fresh=name=>({id:uid(),name,items:[],view:{x:0,y:0,z:1}});
let state,board,defaults,tool='select',sel=new Set(),edit=null,drag=null,space=false,blocked=false;
let width=0,height=0,dpr=1,raf=0,saveTimer,dirty=false,lastWrite=Promise.resolve(true),messageTimer,tipTimer,menu='',menuAnchor;
let beforeStyle=null,visibleStatus='',lastPoint=null,copyData=null,seq=0,dirtyStart=0;
const journals=new Map();
function journal(){if(!journals.has(board.id))journals.set(board.id,{past:[],future:[]});return journals.get(board.id)}
const selected=()=>board.items.filter(o=>sel.has(o.id));
function send(op,data={}){
 if(bridge)return bridge.postMessage({op,...data});
 const key='myboard-local-'+(data.key||'state');
 try{
  if(op==='load'||op==='read')return Promise.resolve(localStorage.getItem(key));
  if(op==='save'||op==='write')localStorage.setItem(key,data.value);
  return Promise.resolve(true);
 }catch(e){return Promise.reject(e)}
}
function notify(s,ms=2700){
 clearTimeout(messageTimer);const el=$('#message');el.textContent=s;el.hidden=false;
 messageTimer=setTimeout(()=>el.hidden=true,ms);
}
function status(s){
 if(s===visibleStatus)return; visibleStatus=s;
 const btn=$('#saved');btn.className=s;btn.innerHTML=icon(s==='busy'?'pending':s==='error'?'error':'saved',18);
 btn.dataset.tip=({busy:'Сохраняю…',error:'Ошибка сохранения. Повторить',ok:'Сохранено на этом Mac'})[s];
}
function changed(){
 if(!state)return;
 if(!dirty)dirtyStart=Date.now();
 dirty=true;status('busy');clearTimeout(saveTimer);
 saveTimer=setTimeout(flush,Date.now()-dirtyStart>1000?0:220);
}
function flush(){
 clearTimeout(saveTimer);
 if(!dirty||!state)return lastWrite;
 dirty=false;
 const rev=++seq;
 const value=JSON.stringify(state,(k,v)=>k==='items'&&edit&&edit.obj.kind==='text'&&!edit.obj.text? v.filter(o=>o.id!==edit.obj.id):v);
 lastWrite=send('save',{value}).then(()=>{if(seq===rev&&!dirty)status('ok');return true},e=>{
  if(seq===rev){status('error');dirty=true;notify('Не удалось сохранить доски. Проверьте свободное место и нажмите на значок ошибки.',6500)}
  console.error(e);return false;
 });
 return lastWrite;
}
window.finishBoard=async()=>{
 if(!state)return true;
 if(drag)up(null);
 if(document.activeElement?.id==='fontsize')document.activeElement.blur();
 finishEdit();finishStyle();return await flush();
};
function historyUI(){
 const j=journal();$('[data-action=undo]').disabled=!j.past.length&&!edit;
 $('[data-action=redo]').disabled=!j.future.length||!!edit;
}
// Completed strokes keep immutable point arrays, shared with undo snapshots.
function snapshot(){return board.items.map(o=>({...o}))}
function record(previous){
 const j=journal();
 if(!previous)return;
 if(previous.length===board.items.length&&previous.every((o,i)=>{
  const b=board.items[i];return Object.keys(o).every(k=>o[k]===b[k])&&Object.keys(o).length===Object.keys(b).length;
 }))return;
 j.past.push(previous);if(j.past.length>80)j.past.shift();
 j.future=[];changed();historyUI();
}
function mutate(fn){const before=snapshot();fn();record(before);refresh()}
function undo(forward=false){
 finishStyle();finishEdit();
 const j=journal(),from=forward?j.future:j.past,to=forward?j.past:j.future;
 if(!from.length)return;
 to.push(board.items);board.items=from.pop();sel.clear();changed();refresh();loadImages();
}
function makeBtn(action,ico,tip='',cl='',html='',size=20){
 return '<button data-action="'+action+'" class="'+cl+'" aria-label="'+esc(tip.split('|')[0])+'" '+(tip?'data-tip="'+esc(tip)+'"':'')+'>'+(ico?icon(ico,size):'')+html+'</button>';
}
function setup(){
 $('.logo').innerHTML='<svg viewBox="0 0 32 32" width="30" height="30"><rect width="32" height="32" rx="9" fill="#4e5ae9"/><rect x="5.8" y="8.8" width="17" height="17" rx="3.6" fill="#b3baff" transform="rotate(-12 14 17)"/><rect x="10.5" y="6.5" width="16.6" height="17" rx="3.5" fill="white" transform="rotate(8 19 15)"/><path d="m13.7 17.6 2.9-5.4 2.4 5.4 3.7-6" stroke="#4e5ae9" stroke-width="2.2" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>';
 $('[data-icon=down]').innerHTML=icon('down',15);
 $('[data-icon=more]').innerHTML=icon('more',19);
 $('#history').innerHTML=makeBtn('undo','undo','Отменить|⌘ Z')+makeBtn('redo','redo','Повторить|⇧ ⌘ Z');
 $('#options').innerHTML=makeBtn('export','export','Экспорт доски','','Экспорт',18)+gap+makeBtn('settings','settings','Настройки');
 $('#tools').innerHTML=tabs.map(t=>t?makeBtn('tool:'+t[0],t[1],t[2],['shape','line'].includes(t[0])?'more':'','',23):'<hr>').join('');
 $('#zoom').innerHTML=makeBtn('out','minus','Уменьшить|⌘ −')+makeBtn('reset',null,'Масштаб 100%|⌘ 0','','100%')+makeBtn('in','plus','Увеличить|⌘ +')+gap+makeBtn('fit','fit','Показать всю доску|1');
 $('#help').innerHTML=makeBtn('help','help','Как пользоваться|?');
 $('#welcome').innerHTML='<svg class="doodle" viewBox="0 0 144 72" width="144" height="72" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M5 51C22 30 26 64 43 46S35 23 35 39C36 63 103 52 112 21" stroke="#8a91ea" stroke-width="2.4" stroke-dasharray="4 6"/><rect x="62" y="9" width="51" height="45" rx="6" fill="#dfe2ff" stroke="#858cf3" stroke-width="2" transform="rotate(-12 87 31)"/><path d="M77 29h23m-23 8h16" stroke="#929aff" stroke-width="3" transform="rotate(-12 87 31)"/><path d="m94 33 32 18-14 3-6 14Z" fill="#5965ea" stroke="#fafbfc" stroke-width="3.2"/></svg><h2>С чего начнём?</h2><p>Выберите инструмент слева или начните здесь</p><div class="starters">'+makeBtn('tool:pen','pen','Ручка|P','','Рисовать',17)+makeBtn('tool:text','text','Текст|T','','Текст',17)+makeBtn('tool:note','note','Стикер|N','','Стикер',17)+'</div>';
}
async function start(){
 setup();
 try {
  const raw=await send('load');
  const b=fresh('Первая доска');
  const loaded=raw?JSON.parse(raw):{version:1,boards:[b],active:b.id,dots:true,zoomWheel:true,defaults:clone(initial)};
  if(loaded.version!==1||!loaded.boards?.length)throw Error('Неизвестный формат');
  state=loaded;defaults=state.defaults;
  state.eraser??={mode:'whole',size:24};
  board=state.boards.find(b=>b.id===state.active)||state.boards[0];
  resize();refresh();status('ok');if(!raw)changed();
  loadImages();
  window.boardReady=true;
 }catch(e){state=null;blocked=true;notify('Не удалось прочитать доски. Файлы на Mac оставлены без изменений.',999999);console.error(e)}
}
function refresh(){
 $('#name').textContent=board.name;
 for(const b of $all('#tools button'))b.classList.toggle('on',b.dataset.action==='tool:'+tool);
 $('[data-action="tool:line"]').innerHTML=icon(defaults.line.end,22);
 historyUI();properties();redraw();cursor();
}
function choose(t,anchor){
 finishStyle();finishEdit();closePopup();
 if(t==='image'){pickFiles();return}
 tool=t;sel.clear();refresh();
 if(anchor&&(t==='shape'||t==='line'))choices(t,anchor);
}
function view(){return board.view}
function screen(p){const v=view();return {x:(p.x-v.x)*v.z+width/2,y:(p.y-v.y)*v.z+height/2}}
function world(p){const v=view();return {x:v.x+(p.x-width/2)/v.z,y:v.y+(p.y-height/2)/v.z}}
function resize(){
 if(!board)return;
 width=innerWidth;height=innerHeight;dpr=Math.min(devicePixelRatio||1,3);
 canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
 closePopup();positionProps();redraw();
}
function redraw(){if(!raf)raf=requestAnimationFrame(render)}
function render(){
 raf=0;if(!board)return;
 const c=ctx,v=view(),z=v.z,origin=screen({x:0,y:0});
 c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,width,height);
 if(state.dots){
  let step=z*22;
  while(step<13)step*=2;
  while(step>34)step/=2;
  c.fillStyle='#d6d9e3';c.beginPath();
  const rad=clamp(step/25,.68,1.1);
  for(let x=origin.x%step;x<width;x+=step)for(let y=origin.y%step;y<height;y+=step){c.moveTo(x+rad,y);c.arc(x,y,rad,0,2*Math.PI)}
  c.fill();
 }
 c.save();c.translate(origin.x,origin.y);c.scale(z,z);
 const visible=pad({...world({x:0,y:0}),w:width/z,h:height/z},150);
 for(const o of board.items)if(intersects(visible,bounds(o)))drawItem(c,o,edit?.obj===o);
 if(drag?.draft)drawItem(c,drag.draft);
 c.restore();
 if(sel.size)paintSelection(c,selected(),screen,z,!!edit);
 if(drag?.type==='marquee'&&drag.r){
  const p=screen(drag.r);c.fillStyle='#4e5ae915';c.strokeStyle=blue;c.lineWidth=1;
  c.fillRect(p.x,p.y,drag.r.w*z,drag.r.h*z);c.strokeRect(p.x,p.y,drag.r.w*z,drag.r.h*z);
 }
 if(edit)editorPosition();
 $('#welcome').hidden=!!(board.items.length||tool!=='select'||drag||edit||state.started);
 $('[data-action=reset]').textContent=Math.round(z*100)+'%';
}
function zoom(z,p={x:width/2,y:height/2}){
 const v=view(),a=world(p);v.z=clamp(z,.04,16);
 const b=world(p);v.x+=a.x-b.x;v.y+=a.y-b.y;redraw();changed();
}
function fit(){
 const r=box(board.items,true),v=view();
 if(!r){Object.assign(v,{x:0,y:0,z:1})}
 else{
  v.z=clamp(Math.min((width-238)/Math.max(1,r.w),(height-260)/Math.max(1,r.h),2),.04,16);
  v.x=r.x+r.w/2-25/v.z;v.y=r.y+r.h/2-12/v.z;
 }
 redraw();changed();
}
const rubber=$('#rubber');
function rubberPosition(p=lastPoint){
 const visible=!!(p&&board&&tool==='eraser'&&state.eraser.mode==='trace'&&!space&&drag?.type!=='pan'&&(canvas.matches(':hover')||drag?.type==='eraser'));
 rubber.hidden=!visible;
 if(visible){
  rubber.style.left=p.x+'px';rubber.style.top=p.y+'px';
  rubber.style.width=rubber.style.height=state.eraser.size+'px';
 }
}
canvas.addEventListener('pointerleave',()=>rubber.hidden=true);
canvas.addEventListener('pointerenter',e=>rubberPosition(point(e)));
function cursor(s){
 rubberPosition();
 canvas.style.cursor=s||((space||tool==='hand')?'grab':tool==='select'?'default':tool==='text'?'text':tool==='eraser'?(state.eraser.mode==='trace'?'none':'cell'):'crosshair');
}
function swatch(color,square=false){
 return '<span class="swatch '+(color==='none'?'empty':'')+(square?' square':'')+'" style="background-color:'+(color==='none'?'white':color)+'"></span>';
}
const targets=()=>sel.size?selected():defaults[tool]?[defaults[tool]]:[];
let reposition=null;
function panelRect(){
 const left=$('#tools').getBoundingClientRect().right+8;
 const top=$('header').getBoundingClientRect().bottom+8;
 const w=props.offsetWidth,h=props.offsetHeight;
 return {left,top,dx:Math.max(0,width-w-left-9),dy:Math.max(0,height-h-top-9),w,h};
}
function positionProps(){
 if(!state||props.hidden)return;
 if(!state.panel){
  props.style.left=props.style.top=props.style.transform='';
  return;
 }
 const {left,top,dx,dy,w,h}=panelRect(),footer=$('footer').getBoundingClientRect();
 const x=left+clamp(state.panel.x,0,1)*dx;
 let y=top+clamp(state.panel.y,0,1)*dy;
 if(x+w>footer.left-6&&y+h>footer.top-6)y=footer.top-6-h;
 props.style.transform='none';props.style.left=Math.round(x)+'px';props.style.top=Math.round(y)+'px';
}
function setProps(content){
 props.hidden=false;
 props.innerHTML='<span class="grip" data-tip="Перетащите панель. Двойной клик вернёт её наверх" role="img" aria-label="Переместить панель"></span>'+content;
 positionProps();
}
function stopPanel(cancel=false){
 if(!reposition)return;
 const dragPanel=reposition;reposition=null;
 if(props.hasPointerCapture(dragPanel.id))props.releasePointerCapture(dragPanel.id);
 props.classList.remove('moving');
 if(cancel){state.panel=dragPanel.initial;positionProps()}
 else if(dragPanel.moved)changed();
 if(edit)editor.focus({preventScroll:true});
}
props.addEventListener('pointerdown',e=>{
 if(e.button!==0||drag||reposition||e.target.closest('button,input,label'))return;
 e.preventDefault();hideTip();closePopup();
 const r=props.getBoundingClientRect();
 reposition={id:e.pointerId,dx:e.clientX-r.left,dy:e.clientY-r.top,start:point(e),initial:state.panel};
 props.setPointerCapture(e.pointerId);props.classList.add('moving');
});
props.addEventListener('pointermove',e=>{
 const d=reposition;if(!d||e.pointerId!==d.id)return;
 if(!d.moved&&Math.hypot(e.clientX-d.start.x,e.clientY-d.start.y)<2)return;
 d.moved=true;
 const {left,top,dx,dy}=panelRect();
 state.panel={x:clamp((e.clientX-d.dx-left)/(dx||1),0,1),y:clamp((e.clientY-d.dy-top)/(dy||1),0,1)};
 positionProps();
});
props.addEventListener('pointerup',()=>stopPanel());
props.addEventListener('pointercancel',()=>stopPanel(true));
props.addEventListener('lostpointercapture',()=>stopPanel());
props.addEventListener('dblclick',e=>{
 if(!e.target.closest('button,input,label')){delete state.panel;positionProps();changed();hideTip()}
});
props.addEventListener('input',e=>{
 if(e.target.id!=='rubberSize')return;
 state.eraser.size=Number(e.target.value);
 $('#props output').textContent=state.eraser.size;rubberPosition();changed();
});
props.addEventListener('change',e=>{if(e.target.id==='rubberSize')canvas.focus({preventScroll:true})});
function eraserPanel(){
 const {mode,size}=state.eraser,trace=mode==='trace';
 let s=makeBtn('eraser:whole','entire','Стирать штрих или фигуру целиком','mode'+(trace?'':' on'),'Целиком',18)+
 makeBtn('eraser:trace','partial','Стирать только под курсором','mode'+(trace?' on':''),'По следу',18);
 if(trace)s+=gap+'<label class="diameter">Размер<input id="rubberSize" aria-label="Диаметр ластика" type="range" min="4" max="96" value="'+size+'"><output>'+size+'</output></label>';
 setProps(s);
 for(const b of props.querySelectorAll('.mode'))b.setAttribute('aria-pressed',String(b.classList.contains('on')));
}
function properties(){
 if(tool==='eraser'&&!sel.size){eraserPanel();return}
 const list=targets(),o=list[0];
 props.hidden=!o;if(!o)return;
 const kind=o.kind||tool;
 let s='',same=list.every(t=>(t.kind||tool)===kind);
 if(same){
  if(kind==='shape'||kind==='note')s+=makeBtn('color:fill',null,kind==='shape'?'Заливка':'Цвет стикера','',swatch(o.fill,true));
  if(o.color)s+=makeBtn('color:color',null,kind==='shape'?'Цвет контура':isText({kind})?'Цвет текста':'Цвет','',swatch(o.color));
  if(o.weight)s+=makeBtn('range:weight',null,'Толщина линии','','<span class="sample" style="background:'+o.color+';height:'+Math.min(o.weight,16)+'px"></span>'+o.weight);
  if(kind==='shape')s+=makeBtn('fig:shape',o.shape,'Форма');
  if(kind==='line')s+=makeBtn('fig:line',o.end,'Вид линии');
  if(kind==='text'||kind==='note'){
   s+=gap+makeBtn('family',null,'Шрифт','family',families[o.font]+icon('down',13))+
    makeBtn('size:-1','minus','Уменьшить шрифт','small','',15)+'<input id="fontsize" type="number" aria-label="Размер текста" min="6" max="512" value="'+Math.round(o.size)+'">'+
    makeBtn('size:1','plus','Увеличить шрифт','small','',15)+gap+makeBtn('toggle:bold','bold','Жирный|⌘ B',o.bold?'on':'')+
    makeBtn('toggle:italic','italic','Курсив|⌘ I',o.italic?'on':'')+makeBtn('align',o.align,'Выравнивание');
  }
  s+=gap+makeBtn('range:alpha','opacity','Прозрачность','',Math.round(o.alpha*100)+'%',17);
 }else s='<span style="padding:0 9px">Выбрано '+list.length+'</span>';
 if(sel.size){
  if(!edit)s+=gap+makeBtn('layers','layers','Расположение')+makeBtn('duplicate','duplicate','Дублировать|⌘ D');
  s+=makeBtn('delete','delete','Удалить|⌫','danger');
 }
 setProps(s);
}
function finishStyle(){
 if(beforeStyle){record(beforeStyle);beforeStyle=null}
}
function applyStyle(key,val,live=false){
 if(sel.size&&!edit&&!beforeStyle)beforeStyle=snapshot();
 for(const o of targets()){
  const old=o.cuts&&isText(o)?{...o}:null;
  o[key]=val;
  if(isText(o))layout(o);
  if(old)fitCuts(o,old);
  if(edit&&defaults[o.kind])defaults[o.kind][key]=val;
 }
 if(!live){finishStyle();properties()}
 redraw();changed();if(edit)editorPosition();
}
function closePopup(){
 finishStyle();menu='';menuAnchor=null;popup.hidden=true;
}
function showPopup(type,btn,html,side=false){
 closePopup();hideTip();menu=type;menuAnchor=btn;
 popup.innerHTML=html;popup.hidden=false;
 const b=btn.getBoundingClientRect(),w=popup.offsetWidth,h=popup.offsetHeight;
 let x=side?b.right+10:b.left+(b.width-w)/2,y=side?b.top-8:b.bottom+10;
 if(y+h>height-12)y=side?height-12-h:b.top-h-10;
 popup.style.left=clamp(x,12,width-w-12)+'px';popup.style.top=clamp(y,12,height-h-12)+'px';
}
function entry(action,ico,title,checked=false,cl=''){
 return '<button data-action="'+action+'" class="'+cl+(checked?' on':'')+'">'+(ico?icon(ico,18):'')+'<span class="truncate">'+esc(title)+'</span>'+(checked?'<span class="check">'+icon('check',16)+'</span>':'')+'</button>';
}
function listPopup(action,btn,html,label=''){
 showPopup(action,btn,'<div class="list">'+(label?'<h4>'+label+'</h4>':'')+html+'</div>');
}
function choices(kind,btn){
 const shape=kind==='shape',names=shape?shapeNames:endNames,k=shape?'shape':'end',current=targets()[0][k];
 showPopup('fig:'+kind,btn,'<div class="tiles">'+Object.entries(names).map(([key,t])=>makeBtn('set:'+k+':'+key,key,t,key===current?'on':'','',23)).join('')+'</div>',btn.closest('nav'));
}
function colorPanel(k,btn){
 const o=targets()[0],fill=k==='fill',note=(o.kind||tool)==='note',arr=fill?(note?noteColors:fills):colors;
 const c=o[k];
 let html='<h4>'+btn.dataset.tip+'</h4><div class="palette">';
 for(const color of arr)html+=makeBtn('set:'+k+':'+color,null,color==='none'?'Без заливки':'',color===c?'on':'',swatch(color));
 html+='</div><hr><label class="custom"><input id="custom" type="color" data-key="'+k+'" value="'+(c==='none'?'#ffffff':c)+'">Свой цвет</label>';
 showPopup('color:'+k,btn,html);
}
function rangePanel(k,btn){
 const w=k==='weight',v=targets()[0][k],value=w?v:Math.round(v*100);
 const choices=w?[1,2,3,5,8,12]:[10,25,50,75,100];
 showPopup('range:'+k,btn,'<h4>'+(w?'Толщина линии':'Непрозрачность')+'</h4><div class="slider"><input type="range" min="'+(w?1:5)+'" max="'+(w?40:100)+'" value="'+value+'" data-key="'+k+'"><output>'+value+(w?'':'%')+'</output></div><div class="choices">'+choices.map(x=>makeBtn('set:'+k+':'+(w?x:x/100),null,'',value===x?'on':'',String(x))).join('')+'</div>');
}
popup.addEventListener('input',e=>{
 const el=e.target,k=el.dataset.key;if(!k)return;
 const v=el.type==='color'?el.value:+el.value/(k==='alpha'?100:1);applyStyle(k,v,true);
 if(el.type==='range')$('#popup output').textContent=el.value+(k==='alpha'?'%':'');
 properties();
});
popup.addEventListener('change',finishStyle);
props.addEventListener('change',e=>{if(e.target.id==='fontsize')applyStyle('size',clamp(+e.target.value||24,6,512))});
function editorPosition(){
 if(!edit)return;
 const o=edit.obj,p=screen(o),n=o.kind==='note',px=padding(o),h=lines(o).length*o.size*1.28;
 Object.assign(editor.style,{font:font(o),textAlign:o.align,color:o.color,lineHeight:(o.size*1.28)+'px',
  width:(o.w-px*2+1.5)+'px',height:(h+3)+'px',left:(p.x+px*view().z)+'px',top:(p.y+(n?(o.h-h)/2:0)*view().z)+'px',
  transform:'scale('+view().z+')',opacity:o.alpha});
 editor.scrollTop=0;editor.scrollLeft=0;
}
function editItem(o,previous=null){
 if(edit)finishEdit();
 closePopup();tool='select';sel=new Set([o.id]);edit={obj:o,before:previous||snapshot()};
 editor.className=o.kind;editor.value=o.text;editor.hidden=false;
 editor.wrap=o.kind==='note'?'soft':'off';editor.placeholder='';
 editorPosition();editor.focus({preventScroll:true});editor.setSelectionRange(o.text.length,o.text.length);
 refresh();
}
function finishEdit(cancel=false){
 if(!edit)return;
 const {obj,before}=edit;edit=null;editor.hidden=true;editor.blur();
 if(cancel){board.items=before;sel.clear();changed()}
 else {
  if(!obj.text.trim()&&obj.kind==='text'){board.items=board.items.filter(o=>o!==obj);sel.clear()}
  record(before);
 }
 refresh();
}
editor.addEventListener('input',()=>{
 if(!edit)return;
 edit.obj.text=editor.value;layout(edit.obj);editorPosition();
 // Keep the typing position onscreen for long lines and multiline notes.
 const o=edit.obj, caret=editor.selectionStart, typed=o.text.slice(0,caret);
 const rows=lines({...o,text:typed}), full=lines(o);
 measure.font=font(o);
 const row=rows[rows.length-1];
 const room=o.w-2*padding(o)-measure.measureText(full[rows.length-1]||'').width;
 const x=o.x+padding(o)+(o.align==='right'?room:o.align==='center'?room/2:0)+measure.measureText(row).width;
 const y=o.y+(o.h-full.length*o.size*1.28)/2+(rows.length-.5)*o.size*1.28;
 const pt=screen({x,y}),v=view();
 const dx=pt.x-clamp(pt.x,97,width-48),dy=pt.y-clamp(pt.y,153,height-82);
 if(dx||dy){v.x+=dx/v.z;v.y+=dy/v.z;editorPosition()}
 redraw();changed();
});
function addText(t,p,str=''){
 const before=snapshot(),n=t==='note',size=defaults[t].size;
 const obj={kind:t,id:uid(),...defaults[t],x:p.x,y:p.y,text:str};
 if(n)Object.assign(obj,{x:p.x-105,y:p.y-105,w:210,minH:210});
 else obj.y-=size*.64;
 board.items.push(layout(obj));state.started=true;
 editItem(obj,before);
 if(n)changed();
}
function remove(){
 if(edit){const prev=edit.before;board.items=board.items.filter(o=>o!==edit.obj);edit=null;editor.hidden=true;sel.clear();record(prev);changed();refresh();return}
 if(!sel.size)return;
 mutate(()=>{board.items=board.items.filter(o=>!sel.has(o.id));sel.clear()});
}
function duplicate(items=selected(),p=null){
 if(!items.length)return;
 const r=box(items),dx=p?p.x-r.x-r.w/2:24/view().z,dy=p?p.y-r.y-r.h/2:24/view().z;
 mutate(()=>{
  sel.clear();tool='select';
  for(const item of items){const next=offset(clone(item),dx,dy);next.id=uid();board.items.push(next);sel.add(next.id)}
 });
 loadImages();
}
function arrange(toFront){
 const set=selected(),others=board.items.filter(o=>!sel.has(o.id));
 mutate(()=>board.items=toFront?[...others,...set]:[...set,...others]);
}
function showDialog(title,content,submit,then,destructive=false){
 closePopup();finishEdit();
 const dialog=$('#dialog');dialog.className='panel'+(!then?' wide':'');
 dialog.innerHTML='<h2>'+esc(title)+'</h2>'+content+'<div class="actions">'+(then?makeBtn('cancel',null,'Отмена','','Отмена'):'')+makeBtn('confirm',null,submit,destructive?'destructive':'primary',submit)+'</div>';
 $('#shade').hidden=false;
 const field=$('#dialog input');if(field){field.focus();field.select()}else $('#dialog button').focus();
 $('[data-action=confirm]').onclick=()=>{
  if(field&&!field.value.trim()){field.focus();return}
  dismiss();if(then)then(field?.value.trim());
 };
}
function dismiss(){$('#shade').hidden=true;canvas.focus({preventScroll:true})}
function nameDialog(mode){
 const newOne=mode==='new',copy=mode==='copyBoard',name=newOne?'Доска '+(state.boards.length+1):board.name+(copy?' — копия':'');
 showDialog(newOne?'Новая доска':copy?'Копия доски':'Название доски','<input aria-label="Название доски" type="text" maxlength="80" value="'+esc(name)+'">',newOne||copy?'Создать':'Сохранить',v=>{
  if(newOne||copy){let b=copy?{...clone(board),id:uid(),name:v}:fresh(v);state.boards.unshift(b);switchBoard(b.id)}
  else {board.name=v;changed();refresh()}
 });
}
function switchBoard(id){
 finishEdit();closePopup();board=state.boards.find(b=>b.id===id);
 state.active=id;sel.clear();tool='select';refresh();changed();loadImages();
}
function deleteBoard(){
 showDialog('Удалить доску?','<p>Доска «'+esc(board.name)+'» и всё её содержимое будут удалены с этого Mac. Отменить действие нельзя.</p>','Удалить',()=>{
  state.boards=state.boards.filter(b=>b!==board);journals.delete(board.id);
  if(!state.boards.length)state.boards.push(fresh('Новая доска'));switchBoard(state.boards[0].id);
 },true);
}
function help(){
 const keys=[['Двигать панель настроек','Потянуть за шесть точек'],['Вернуть панель наверх','Двойной клик по точкам'],['Ластик по участкам','E → По следу'],['Двигать доску','Зажать правую или среднюю кнопку'],['Другой способ','Пробел + перетаскивание'],['Масштаб',state.zoomWheel?'Колёсико':'⌘ + колёсико'],['Вся доска / масштаб 100%','1  /  ⌘ 0'],['Выделить несколько','Рамкой или ⇧ + клик'],['Редактировать текст','Двойной клик'],['Завершить ввод','Клик вне текста или ⌘ ↵'],['Ручка / ластик / текст','P  /  E  /  T'],['Фигура / стрелка / стикер','R  /  L  /  N'],['Отменить / повторить','⌘ Z  /  ⇧ ⌘ Z'],['Вставить картинку или текст','⌘ V'],['Дублировать / удалить','⌘ D  /  ⌫'],['Вернуться к выделению','Esc']];
 showDialog('Как работать с доской',keys.map(a=>'<div class="keys"><span>'+a[0]+'</span><kbd>'+a[1]+'</kbd></div>').join(''),'Понятно');
}
const point=e=>({x:e.clientX,y:e.clientY});
function findItem(p,solid=false){
 const t=5/view().z;
 let outline=null;
 for(let i=board.items.length-1;i>=0;i--){
  const o=board.items[i];
  if(hit(o,p,t,solid))return o.kind==='image'&&outline?outline:o;
  if(!outline&&o.kind==='shape'&&o.fill==='none'&&hit(o,p,t,true))outline=o;
 }
 return outline;
}
function handleAt(s){
 if(!sel.size||edit)return;
 const list=selected();if(!list.length)return;
 return handles(list,box(list)).find(([key,x,y])=>{let a=screen({x,y});return Math.abs(a.x-s.x)<=8&&Math.abs(a.y-s.y)<=8})?.[0];
}
function constrained(a,p){
 const dist=Math.hypot(p.x-a.x,p.y-a.y),angle=Math.round(Math.atan2(p.y-a.y,p.x-a.x)*4/Math.PI)*Math.PI/4;
 return {x:a.x+dist*Math.cos(angle),y:a.y+dist*Math.sin(angle)};
}
function resizeObjects(d,p,shift){
 let k=d.handle,r=d.box;
 if(k==='a'||k==='b'){
  let o=selected()[0],orig=d.objects[0],a={x:orig.x,y:orig.y},b={x:orig.x+orig.w,y:orig.y+orig.h};
  if(k==='a')a=shift?constrained(b,p):p;else b=shift?constrained(a,p):p;
  Object.assign(o,{x:a.x,y:a.y,w:b.x-a.x,h:b.y-a.y});
  if(orig.cuts){
   const length=orig.w*orig.w+orig.h*orig.h;
   const u=length?(o.w*orig.w+o.h*orig.h)/length:1,v=length?(o.h*orig.w-o.w*orig.h)/length:0;
   mapCuts(o,orig,u,v,-v,u,o.x-u*orig.x+v*orig.y,o.y-v*orig.x-u*orig.y);
  }
  return;
 }
 const min=5/view().z;
 let w=k.includes('w')?r.x+r.w-p.x:k.includes('e')?p.x-r.x:r.w;
 let h=k.includes('n')?r.y+r.h-p.y:k.includes('s')?p.y-r.y:r.h;
 let sx=r.w?Math.max(min,w)/r.w:1,sy=r.h?Math.max(min,h)/r.h:1;
 const locked=d.objects.some(o=>o.kind==='text')||k.length===2&&(shift||d.objects.some(o=>o.kind==='image'));
 if(locked)sx=sy=Math.abs(sx-1)>Math.abs(sy-1)?sx:sy;
 const x=r.x+(k.includes('w')?r.w*(1-sx):0),y=r.y+(k.includes('n')?r.h*(1-sy):0);
 const X=a=>x+(a-r.x)*sx,Y=a=>y+(a-r.y)*sy;
 selected().forEach((o,i)=>{
  const t=d.objects[i];
  if(o.kind==='pen'){
   o.points=t.points.map(([a,b])=>[X(a),Y(b)]);mapCuts(o,t,sx,0,0,sy,x-sx*r.x,y-sy*r.y);
  }
  else {
   Object.assign(o,{x:X(t.x),y:Y(t.y),w:t.w*sx,h:t.h*sy});
   if(o.kind==='note'){o.w=Math.max(o.w,64);o.minH=Math.max(46,o.h);layout(o)}
   if(o.kind==='text'){o.size=clamp(t.size*sx,6,512);layout(o)}
   fitCuts(o,t);
  }
 });
}
function traceErase(d,p){
 const cut=d.cut,pts=cut.points,prev=pts[pts.length-1]||[p.x,p.y];
 const dx=p.x-prev[0],dy=p.y-prev[1],distance=Math.hypot(dx,dy);
 if(pts.length&&distance*view().z<.35)return;
 pts.push([p.x,p.y]);
 const region=pad(rect(prev[0],prev[1],p.x,p.y),cut.r);
 const steps=Math.max(1,Math.ceil(distance/(cut.r*.4)));
 for(const o of board.items){
  if(d.touched.has(o.id)||!intersects(region,pad(bounds(o),12+(o.weight||0)*3)))continue;
  for(let i=0;i<=steps;i++){
   const q={x:prev[0]+dx*i/steps,y:prev[1]+dy*i/steps};
   const found=['text','image','note'].includes(o.kind)
     ? contains(pad(bounds(o),cut.r+1/view().z),q.x,q.y)
     : hit(o,q,cut.r*1.02,false,true);
   if(!found)continue;
   o.cuts=[...(o.cuts||[]),cut];d.touched.add(o.id);break;
  }
 }
}
function erase(p,previous){
 const removeIds=new Set();
 const n=previous?clamp(Math.ceil(Math.hypot(p.x-previous.x,p.y-previous.y)*view().z/5),1,120):1;
 for(let i=1;i<=n;i++){
  const a=previous?{x:previous.x+(p.x-previous.x)*i/n,y:previous.y+(p.y-previous.y)*i/n}:p;
  for(const o of board.items)if(['line','pen','shape'].includes(o.kind)&&hit(o,a,7/view().z))removeIds.add(o.id);
 }
 if(removeIds.size)board.items=board.items.filter(o=>!removeIds.has(o.id));
}
function down(e){
 if(!board||drag||reposition||blocked||!$('#shade').hidden)return;
 const s=point(e),p=world(s);lastPoint=s;rubberPosition(s);
 hideTip();closePopup();
 e.preventDefault();
 const pan=e.button===1||e.button===2||space||tool==='hand'||(e.ctrlKey&&e.button===0);
 if(!pan&&edit){finishEdit();sel.clear();refresh();return}
 if(!pan)canvas.focus({preventScroll:true});
 let d={s,p,prev:p,ptr:e.pointerId,moved:false};
 if(pan){d.type='pan';d.v={...view()};cursor('grabbing')}
 else if(tool==='select'){
  const h=handleAt(s);
  if(h){d.type='resize';d.handle=h;d.before=snapshot();d.objects=selected().map(o=>({...o}));d.box=box(d.objects)}
  else{
   const o=findItem(p);
   if(o){
    if(e.shiftKey&&sel.has(o.id)){sel.delete(o.id);refresh();return}
    if(!e.shiftKey&&!sel.has(o.id))sel.clear();
    sel.add(o.id);
    d.type='move';d.before=snapshot();d.objects=selected().map(o=>({...o}));cursor('move');
   }else{
    if(!e.shiftKey)sel.clear();
    d.type='marquee';d.old=new Set(sel);
   }
   properties();
  }
 } else if(tool==='note'||tool==='text'){addText(tool,p);return}
 else if(tool==='eraser'){
  d.type='eraser';d.before=snapshot();
  if(state.eraser.mode==='trace'){
   d.cut={r:state.eraser.size/(2*view().z),points:[]};d.touched=new Set();traceErase(d,p);
  }else erase(p);
 }
 else{
  d.type='draw';d.draft={kind:tool,id:uid(),...defaults[tool]};
  if(tool==='pen')d.draft.points=[[p.x,p.y]];
  else Object.assign(d.draft,{x:p.x,y:p.y,w:0,h:0});
 }
 drag=d;
 try{canvas.setPointerCapture(e.pointerId)}catch{}
 redraw();
}
function move(e){
 if(!board||blocked)return;
 const s=point(e);lastPoint=s;rubberPosition(s);
 let p=world(s),d=drag;
 if(!d){
  if(tool==='select'&&!space){
   const k=handleAt(s);cursor(k?(k==='a'||k==='b'?'crosshair':k+'-resize'):findItem(p)?'move':'default');
  }
  return;
 }
 if(e.pointerId!==d.ptr)return;
 const dx=s.x-d.s.x,dy=s.y-d.s.y;
 if(!d.moved&&Math.hypot(dx,dy)<(d.draft?.kind==='pen'||d.cut ? .45 : 3))return;
 d.moved=true;
 switch(d.type){
 case 'pan':view().x=d.v.x-dx/d.v.z;view().y=d.v.y-dy/d.v.z;break;
 case 'move':
  // Only an actual drag changes the stacking order. Preserve relative order
  // inside the selection and include the move and order in one undo entry.
  if(!d.raised){
   const group=selected();board.items=board.items.filter(o=>!sel.has(o.id)).concat(group);d.raised=true;
  }
  selected().forEach((o,i)=>Object.assign(o,offset({...d.objects[i]},p.x-d.p.x,p.y-d.p.y)));break;
 case 'resize':resizeObjects(d,p,e.shiftKey);break;
 case 'marquee':
  d.r=rect(d.p.x,d.p.y,p.x,p.y);sel=new Set(d.old);
  for(const o of board.items)if(intersects(d.r,bounds(o)))sel.add(o.id);
  break;
 case 'eraser':
  if(d.cut){
   for(const sample of e.getCoalescedEvents?.()||[])traceErase(d,world(point(sample)));
   traceErase(d,p);
  }else erase(p,d.prev);
  break;
 case 'draw':{
  let o=d.draft;
  if(o.kind==='pen'){
   const points=e.getCoalescedEvents?.()||[];
   for(const sample of points.length?points:[e]){
    const q=world(point(sample)),l=o.points[o.points.length-1];
    if(Math.hypot(q.x-l[0],q.y-l[1])*view().z>.7)o.points.push([q.x,q.y]);
   }
  } else if(o.kind==='line'){
   if(e.shiftKey)p=constrained(d.p,p);
   o.w=p.x-d.p.x;o.h=p.y-d.p.y;
  } else{
   if(e.shiftKey){const len=Math.max(Math.abs(dx),Math.abs(dy))/view().z;p={x:d.p.x+(dx<0?-len:len),y:d.p.y+(dy<0?-len:len)}}
   Object.assign(o,rect(d.p.x,d.p.y,p.x,p.y));
  }
  break;
 }
 }
 d.prev=p;redraw();
}
function up(e,cancel=false){
 if(!drag||e&&drag.ptr!==e.pointerId)return;
 if(e&&!cancel)move(e);
 const d=drag;drag=null;
 if(canvas.hasPointerCapture(d.ptr))canvas.releasePointerCapture(d.ptr);
 if(cancel){
  if(d.before)board.items=d.before;if(d.v)Object.assign(view(),d.v);
 }else if(d.type==='draw'){
  const o=d.draft;
  if(!d.moved){
   if(o.kind==='shape')Object.assign(o,{x:o.x-85,y:o.y-55,w:170,h:110});
   else if(o.kind==='line')Object.assign(o,{w:150,h:0});
  }
  if(o.kind==='shape'){o.w=Math.max(o.w,3);o.h=Math.max(o.h,3)}
  const before=snapshot();board.items.push(o);state.started=true;
  if(o.kind!=='pen'){sel=new Set([o.id]);tool='select'}
  record(before);
 }else if(d.type==='pan'){if(d.moved)changed()}
 else if(d.before)record(d.before);
 refresh();
}
canvas.addEventListener('pointerdown',down);
canvas.addEventListener('pointermove',move);
canvas.addEventListener('pointerup',e=>up(e));
canvas.addEventListener('pointercancel',e=>up(e,true));
canvas.addEventListener('lostpointercapture',e=>up(e,true));
canvas.addEventListener('dblclick',e=>{
 if(tool!=='select'||edit||e.button!==0)return;
 const o=findItem(world(point(e)));if(isText(o))editItem(o);
});
document.addEventListener('contextmenu',e=>e.preventDefault());
window.addEventListener('blur',()=>{stopPanel();rubber.hidden=true;if(drag)up(null);space=false;hideTip();if(board){cursor();flush()}});
window.addEventListener('resize',resize);
window.addEventListener('error',e=>{
 if(window.boardReady&&e.error)notify('Не удалось выполнить действие. Попробуйте ещё раз.');
});
document.addEventListener('wheel',e=>{
 if(!board||!$('#shade').hidden||popup.contains(e.target)||e.target.tagName==='INPUT')return;
 e.preventDefault();if(drag)return;
 hideTip();closePopup();
 const dy=e.deltaY*(e.deltaMode===1?17:1);
 if(state.zoomWheel||e.metaKey||e.ctrlKey){zoom(view().z*Math.exp(-clamp(dy*(e.ctrlKey ? .01 : .0019),-.48,.48)),point(e))}
 else {view().x+=(e.shiftKey?dy:e.deltaX)/view().z;view().y+=(e.shiftKey?0:dy)/view().z;changed();redraw()}
},{passive:false});
let pinch=1;
document.addEventListener('gesturestart',e=>{e.preventDefault();pinch=view().z});
document.addEventListener('gesturechange',e=>{e.preventDefault();zoom(pinch*e.scale,point(e))});
const validImage=s=>typeof s==='string'&&/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
function readFile(f){
 return new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(f)});
}
async function decodeImage(src){
 if(!validImage(src))throw Error('Формат');
 const img=new Image();img.src=src;await img.decode();return img;
}
const pending=new Map();
async function loadImage(key){
 if(photos.get(key))return photos.get(key);
 if(pending.has(key))return pending.get(key);
 const req=send('read',{key}).then(decodeImage).then(img=>{photos.set(key,img);return img}).catch(e=>{photos.set(key,null);console.error(e)}).finally(()=>{pending.delete(key);redraw()});
 pending.set(key,req);return req;
}
function loadImages(list=board.items){return Promise.all(list.filter(o=>o.kind==='image').map(o=>loadImage(o.key)))}
function pickFiles(){finishEdit();$('#files').click()}
async function addImage(src,p){
 const id=board.id;
 try{
  let img=await decodeImage(src);
  const max=Math.max(img.naturalWidth,img.naturalHeight);
  if(max>4096){
   const tmp=document.createElement('canvas');tmp.width=Math.max(1,Math.round(img.naturalWidth*4096/max));tmp.height=Math.max(1,Math.round(img.naturalHeight*4096/max));
   tmp.getContext('2d').drawImage(img,0,0,tmp.width,tmp.height);
   src=tmp.toDataURL(src.startsWith('data:image/jpeg')?'image/jpeg':'image/png',.94);img=await decodeImage(src);
  }
  const key=uid();await send('write',{key,value:src});photos.set(key,img);
  if(board.id!==id)return;
  closePopup();finishEdit();
  const v=view(),factor=Math.min(1,width*.62/(img.naturalWidth*v.z),height*.6/(img.naturalHeight*v.z));
  const w=img.naturalWidth*factor,h=img.naturalHeight*factor,at=p||v;
  const o={id:uid(),kind:'image',key,x:at.x-w/2,y:at.y-h/2,w,h,alpha:1};
  mutate(()=>{board.items.push(o);tool='select';sel=new Set([o.id]);state.started=true});
 }catch(e){console.error(e);notify('Не удалось добавить картинку. Попробуйте файл PNG или JPEG.')}
}
async function addFiles(files,p){
 let i=0;for(const f of files){
  if(f.type.startsWith('image/')){await addImage(await readFile(f),{x:p.x+i*24,y:p.y+i*24});i++}
 }
 if(!i)notify('Выберите картинку PNG, JPEG, GIF или WebP');
}
$('#files').onchange=e=>{addFiles(Array.from(e.target.files),{...view()});e.target.value=''};
document.addEventListener('dragover',e=>{e.preventDefault()});
document.addEventListener('drop',e=>{e.preventDefault();if($('#shade').hidden&&e.dataTransfer.files.length)addFiles(e.dataTransfer.files,world(point(e)))});
function pasteAt(){
 const p=lastPoint;
 return p&&p.x>105&&p.x<width-85&&p.y>148&&p.y<height-85?world(p):{x:view().x,y:view().y};
}
function copySelection(cut=false){
 if(!sel.size)return;
 copyData={token:uid(),items:clone(selected())};
 const text=selected().filter(isText).map(o=>o.text).join('\n');
 if(bridge)send('copy',{token:copyData.token,text});
 if(cut)remove();
}
window.receivePaste=data=>{
 if(!data||!board||!$('#shade').hidden)return;
 const at=pasteAt();
 if(data.token&&data.token===copyData?.token){finishEdit();duplicate(copyData.items,at)}
 else if(data.src)addImage(data.src,at);
 else if(data.text){
  finishEdit();addText('text',at,data.text);finishEdit();
 }
};
document.addEventListener('paste',e=>{
 if(e.target.matches('input,textarea'))return;
 e.preventDefault();const f=e.clipboardData.files[0];
 if(f)addFiles([f],pasteAt());else window.receivePaste({text:e.clipboardData.getData('text/plain')});
});
async function download(name,value,png=false){
 if(bridge){
  if(await send('export',{name,value,png}))notify('Файл сохранён');
 }else{
  const a=document.createElement('a');a.download=name;
  a.href=png?'data:image/png;base64,'+value:URL.createObjectURL(new Blob([value],{type:'application/json'}));
  a.click();if(!png)setTimeout(()=>URL.revokeObjectURL(a.href),2000);
 }
}
async function exportBoard(mode){
 finishEdit();const b=clone(board),name=b.name.replace(/[/:]/g,'-');
 const list=mode==='selection'?clone(selected()):b.items;
 try{
  if(mode==='backup'){
   const assets={};
   for(const o of list)if(o.kind==='image'&&!assets[o.key]){
    const s=await send('read',{key:o.key});if(!validImage(s))throw Error('Картинка недоступна');assets[o.key]=s;
   }
   await download(name+'.json',JSON.stringify({format:'my-board-1',board:b,assets}));return;
  }
  if(!list.length){notify('Сначала добавьте что-нибудь на доску');return}
  if((await loadImages(list)).some(img=>!img))throw Error('Картинка недоступна');
  const r=pad(box(list,true),Math.max(32,...list.map(o=>(o.weight||0)*2.5)));
  const z=Math.min(2,8192/Math.max(r.w,r.h),Math.sqrt(15000000/(r.w*r.h)));
  const out=document.createElement('canvas');out.width=Math.ceil(r.w*z);out.height=Math.ceil(r.h*z);
  const c=out.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,out.width,out.height);c.scale(z,z);c.translate(-r.x,-r.y);
  list.forEach(o=>drawItem(c,o));
  const raw=out.toDataURL('image/png').split(',')[1];if(!raw)throw Error('PNG');
  await download(name+'.png',raw,true);out.width=out.height=1;
 }catch(e){console.error(e);notify('Не удалось сохранить файл. Проверьте доступность картинок и место на диске.')}
}
function checkedItem(o){
 const check=v=>{if(!v)throw Error('Некорректный объект')},num=x=>Number.isFinite(x)&&Math.abs(x)<1e12;
 check(['text','note','shape','image','line','pen'].includes(o.kind));
 const q={kind:o.kind,id:uid(),alpha:clamp(Number(o.alpha)||1,.05,1)};
 if(o.kind==='pen'){
  check(Array.isArray(o.points)&&o.points.length&&o.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(num)));
  q.points=o.points;
 }else{
  check([o.x,o.y,o.w,o.h].every(num));check(o.kind==='line'||o.w>0&&o.h>0);
  Object.assign(q,{x:o.x,y:o.y,w:o.w,h:o.h});
 }
 if(o.cuts){
  check(Array.isArray(o.cuts));
  q.cuts=o.cuts.map(c=>{
   check(num(c.r)&&c.r>0&&Array.isArray(c.points)&&c.points.length&&c.points.every(pt=>Array.isArray(pt)&&pt.length===2&&pt.every(num)));
   if(c.m)check(Array.isArray(c.m)&&c.m.length===6&&c.m.every(num));
   return {r:c.r,points:c.points,...(c.m?{m:c.m}:{})};
  });
 }
 const color=x=>/^#[0-9a-fA-F]{6}$/.test(x);
 if(o.kind==='image'){check(/^[a-zA-Z0-9-]{1,64}$/.test(o.key));q.key=o.key;return q}
 check(color(o.color));q.color=o.color;
 if(isText(o)){
  check(typeof o.text==='string'&&Object.hasOwn(fonts,o.font)&&['left','center','right'].includes(o.align)&&num(o.size));
  Object.assign(q,{font:o.font,size:clamp(o.size,6,512),text:o.text,bold:!!o.bold,italic:!!o.italic,align:o.align});
  if(o.kind==='note'){check(color(o.fill));q.fill=o.fill;q.minH=num(o.minH)?o.minH:o.h}
  return layout(q);
 }
 check(num(o.weight));q.weight=clamp(o.weight,1,40);
 if(o.kind==='shape'){check(Object.hasOwn(shapeNames,o.shape)&&(o.fill==='none'||color(o.fill)));q.fill=o.fill;q.shape=o.shape}
 if(o.kind==='line'){check(Object.hasOwn(endNames,o.end));q.end=o.end}
 return q;
}
$('#restore').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f)return;
 try {
  const data=JSON.parse(await f.text());
  if(data.format!=='my-board-1'||typeof data.board.name!=='string')throw Error('Формат');
  const b=fresh(data.board.name.slice(0,80)||'Доска');b.items=data.board.items.map(checkedItem);
  const keys=new Map();
  for(const o of b.items)if(o.kind==='image'){
   if(!keys.has(o.key)){
    const key=uid(),src=data.assets[o.key];const img=await decodeImage(src);
    await send('write',{key,value:src});photos.set(key,img);keys.set(o.key,key);
   }
   o.key=keys.get(o.key);
  }
  state.boards.unshift(b);switchBoard(b.id);fit();notify('Копия открыта как новая доска');
 }catch(err){console.error(err);notify('Не удалось открыть копию доски. Выберите JSON из «Моя доска».')}
};
function action(act,btn){
 if(!board||blocked||drag||!act)return;
 if(!$('#shade').hidden){if(act==='cancel')dismiss();return}
 hideTip();
 if(menu===act&&menuAnchor===btn){closePopup();return}
 closePopup();
 const [a,k,v]=act.split(':');
 if(a==='toggle'&&!['text','note'].includes(targets()[0]?.kind||tool))return;
 if(['boards','more','new','rename','copyBoard','deleteBoard','export','settings','help','restore','layers','duplicate','copy','cut','all','fit'].includes(a))finishEdit();
 switch(a){
 case 'tool':choose(k,btn);break;
 case 'eraser':state.eraser.mode=k;changed();refresh();break;
 case 'resetPanel':delete state.panel;positionProps();changed();break;
 case 'undo':undo();break;
 case 'redo':undo(true);break;
 case 'in':zoom(view().z*1.25);break;
 case 'out':zoom(view().z/1.25);break;
 case 'reset':zoom(1);break;
 case 'fit':fit();break;
 case 'delete':remove();break;
 case 'duplicate':duplicate();break;
 case 'copy':copySelection();break;
 case 'cut':copySelection(true);break;
 case 'all':tool='select';sel=new Set(board.items.map(o=>o.id));refresh();break;
 case 'save':changed();flush().then(ok=>{if(ok)notify('Все доски сохранены на этом Mac')});break;
 case 'boards':
  showPopup(a,btn,'<div class="list boards"><h4>Мои доски</h4><div class="scroller">'+state.boards.map(b=>entry('switch:'+b.id,'board',b.name,b.id===board.id)).join('')+'</div><hr>'+entry('new','plus','Новая доска',false,'add')+entry('restore','open','Открыть копию из файла')+'</div>');break;
 case 'switch':switchBoard(k);break;
 case 'more':listPopup(a,btn,entry('rename','pen','Переименовать')+entry('copyBoard','duplicate','Создать копию')+'<hr>'+entry('deleteBoard','delete','Удалить доску',false,'danger'));break;
 case 'new':case 'rename':case 'copyBoard':nameDialog(a);break;
 case 'deleteBoard':deleteBoard();break;
 case 'export':
  listPopup(a,btn,entry('file:png','image','Вся доска в PNG')+(sel.size?entry('file:selection','fit','Выделенное в PNG'):'')+'<hr>'+entry('file:backup','file','Копия для редактирования')+entry('restore','open','Открыть копию из файла'),'Экспорт');break;
 case 'file':exportBoard(k);break;
 case 'restore':$('#restore').click();break;
 case 'settings':listPopup(a,btn,entry('pref:dots',null,'Точки на фоне',state.dots)+entry('pref:zoomWheel',null,'Масштаб колёсиком',state.zoomWheel)+(state.panel?entry('resetPanel','top','Вернуть панель наверх'):'')+'<hr>'+entry('help','help','Как пользоваться'),'Настройки');break;
 case 'pref':state[k]=!state[k];changed();redraw();if(k==='zoomWheel')notify(state.zoomWheel?'Колёсико меняет масштаб':'Масштаб меняется с помощью ⌘ + колёсико');break;
 case 'help':help();break;
 case 'layers':listPopup(a,btn,entry('front','top','На передний план')+entry('back','bottom','На задний план'));break;
 case 'front':case 'back':arrange(a==='front');break;
 case 'fig':choices(k,btn);break;
 case 'color':colorPanel(k,btn);break;
 case 'range':rangePanel(k,btn);break;
 case 'toggle':if(targets().length)applyStyle(k,!targets()[0][k]);break;
 case 'size':applyStyle('size',clamp(Math.round(targets()[0].size)+(+k),6,512));break;
 case 'family':listPopup(a,btn,Object.entries(families).map(([key,title])=>entry('set:font:'+key,null,title,targets()[0].font===key)).join(''),'Шрифт');break;
 case 'align':listPopup(a,btn,['left','center','right'].map((val,i)=>entry('set:align:'+val,val,['По левому краю','По центру','По правому краю'][i],targets()[0].align===val)).join(''));break;
 case 'set':applyStyle(k,['weight','alpha'].includes(k)?+v:v);refresh();break;
 }
 if(edit&&a!=='save')editor.focus({preventScroll:true});
}
document.addEventListener('pointerdown',e=>{
 const btn=e.target.closest('button');
 if(btn&&e.button===0&&document.activeElement?.id!=='fontsize')e.preventDefault();
 if(!popup.hidden&&!popup.contains(e.target)&&btn!==menuAnchor)closePopup();
 if(e.target===$('#shade'))dismiss();
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(b&&!b.disabled)action(b.dataset.action,b);
});
function hideTip(){clearTimeout(tipTimer);$('#tip').hidden=true}
document.addEventListener('pointerover',e=>{
 const btn=e.target.closest('[data-tip]');hideTip();
 if(!btn?.dataset.tip||btn.disabled||drag)return;
 tipTimer=setTimeout(()=>{
  if(!btn.isConnected||!btn.matches(':hover'))return;
  const [label,key]=btn.dataset.tip.split('|'),el=$('#tip'),b=btn.getBoundingClientRect();
  el.innerHTML=esc(label)+(key?'<span>'+esc(key)+'</span>':'');el.hidden=false;
  const side=btn.closest('nav');
  el.style.left=clamp(side?b.right+15:b.left+(b.width-el.offsetWidth)/2,7,width-el.offsetWidth-7)+'px';
  el.style.top=(side?b.top+(b.height-el.offsetHeight)/2:b.bottom+50>height?b.top-el.offsetHeight-12:b.bottom+12)+'px';
 },460);
});
document.addEventListener('pointerout',hideTip);
window.nativeAction=act=>action(act);
window.hasTextFocus=()=>!!document.activeElement?.matches('input,textarea');
document.addEventListener('keydown',e=>{
 if(!board||e.isComposing)return;
 if(reposition){if(e.code==='Escape')stopPanel(true);return}
 const cmd=e.metaKey||e.ctrlKey,key=e.code;
 if(!$('#shade').hidden){
  if(key==='Escape')dismiss();
  if(key==='Enter'&&e.target.tagName!=='BUTTON'){e.preventDefault();$('[data-action=confirm]').click()}
  return;
 }
 if(e.target.tagName==='INPUT'){
  if(key==='Enter'||key==='Escape'){
   e.preventDefault();e.target.blur();if(edit)editor.focus();else canvas.focus();closePopup();
  }return;
 }
 if(key==='Escape'){
  e.preventDefault();if(drag)up(null,true);else if(menu)closePopup();else if(edit)finishEdit();else choose('select');return;
 }
 if((cmd&&key==='KeyB'||cmd&&key==='KeyI')&&['text','note'].includes(targets()[0]?.kind||tool)){
  e.preventDefault();action(key==='KeyB'?'toggle:bold':'toggle:italic');return;
 }
 if(edit){
  if(cmd&&key==='Enter'){e.preventDefault();finishEdit();canvas.focus()}
  if(cmd&&key==='KeyS'){e.preventDefault();action('save')}
  return;
 }
 if(drag)return;
 if(cmd){
  const act={KeyZ:e.shiftKey?'redo':'undo',KeyY:'redo',KeyS:'save',KeyD:'duplicate',KeyA:'all',KeyN:'new',KeyC:'copy',KeyX:'cut',Equal:'in',Minus:'out',Digit0:'reset'}[key];
  if(act){e.preventDefault();action(act)}
  else if(!bridge&&key==='KeyV'&&copyData){e.preventDefault();duplicate(copyData.items,pasteAt())}
  return;
 }
 if(key==='Space'){e.preventDefault();space=true;cursor();return}
 if(toolKeys[key]){e.preventDefault();choose(toolKeys[key]);return}
 const act={Backspace:'delete',Delete:'delete',Digit1:'fit',Slash:'help',Equal:'in',Minus:'out'}[key];
 if(act){e.preventDefault();action(act)}
 if(key==='Enter'&&sel.size===1&&isText(selected()[0])){e.preventDefault();editItem(selected()[0])}
 if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key)&&sel.size){
  e.preventDefault();const d=e.shiftKey?10:1;
  mutate(()=>selected().forEach(o=>offset(o,key==='ArrowLeft'?-d:key==='ArrowRight'?d:0,key==='ArrowUp'?-d:key==='ArrowDown'?d:0)));
 }
});
window.addEventListener('keyup',e=>{if(e.code==='Space'){space=false;cursor()}});
start();
window.nativePan=(phase,x,y)=>{
 const e={clientX:x,clientY:y,button:2,pointerId:32760,preventDefault(){}};
 if(phase==='down')down(e);else if(phase==='move')move(e);else up(e);
};
