'use strict';
const clamp = (v,lo,hi) => Math.min(hi,Math.max(lo,v));
const measure = document.createElement('canvas').getContext('2d');
const photos = new Map();
const fonts = {sans:'Arial, sans-serif',serif:'Georgia, serif',mono:'Menlo, monospace',casual:'"Comic Sans MS", "Marker Felt", sans-serif'};
const ink='#222634',blue='#4e5ae9';
const isText=o=>o && (o.kind==='text'||o.kind==='note');
function font(o){
 return (o.italic?'italic ':'')+(o.bold?'700 ':'400 ')+o.size+'px '+fonts[o.font];
}
function lines(o){
 let rows=o.text.split('\n');
 if(o.kind!=='note')return rows;
 measure.font=font(o);
 const result=[], max=o.w-2*padding(o);
 for(const row of rows){
  let s='';
  for(const word of row.match(/\s+|\S+/gu)||[]){
   if(s&&measure.measureText(s+word).width>max){
    result.push(s.trimEnd());s='';
    if(!word.trim())continue;
   }
   for(const c of word){
    if(s&&measure.measureText(s+c).width>max){result.push(s);s=''}
    s+=c;
   }
  }
  result.push(s);
 }
 return result.length?result:[''];
}
function padding(o){return o.kind==='note'?Math.min(18,o.w*.09):0}
function layout(o){
 measure.font=font(o);
 const rows=lines(o),h=rows.length*o.size*1.28;
 if(o.kind==='note'){o.h=Math.max(o.minH||o.w,h+2*padding(o))}
 else {o.w=Math.max(o.size*.4,...rows.map(r=>measure.measureText(r).width));o.h=h}
 return o;
}
function rect(x1,y1,x2,y2){return {x:Math.min(x1,x2),y:Math.min(y1,y2),w:Math.abs(x2-x1),h:Math.abs(y2-y1)}}
const penRects=new WeakMap(),penPaths=new WeakMap();
function bounds(o){
 if(o.kind==='line')return rect(o.x,o.y,o.x+o.w,o.y+o.h);
 if(o.kind==='pen'){
  const entry=penRects.get(o.points);
  if(entry?.size===o.points.length)return entry.box;
  let x=Infinity,y=Infinity,x2=-Infinity,y2=-Infinity;
  for(const p of o.points){x=Math.min(x,p[0]);x2=Math.max(x2,p[0]);y=Math.min(y,p[1]);y2=Math.max(y2,p[1])}
  const box={x,y,w:x2-x,h:y2-y};penRects.set(o.points,{size:o.points.length,box});return box;
 }
 return {x:o.x,y:o.y,w:o.w,h:o.h};
}
function pad(b,v){return {x:b.x-v,y:b.y-v,w:b.w+2*v,h:b.h+2*v}}
function box(items,stroke=false){
 let x=Infinity,y=Infinity,x2=-Infinity,y2=-Infinity;
 for(const o of items){
  const r=pad(bounds(o),stroke?(o.weight||0)/2:0);
  x=Math.min(x,r.x);y=Math.min(y,r.y);x2=Math.max(x2,r.x+r.w);y2=Math.max(y2,r.y+r.h);
 }
 return items.length?{x,y,w:x2-x,h:y2-y}:null;
}
function contains(r,x,y){return x>=r.x&&y>=r.y&&x<=r.x+r.w&&y<=r.y+r.h}
function intersects(a,b){return a.x<=b.x+b.w&&a.x+a.w>=b.x&&a.y<=b.y+b.h&&a.y+a.h>=b.y}
function offset(o,dx,dy){
 mapCuts(o,o,1,0,0,1,dx,dy);
 if(o.kind==='pen')o.points=o.points.map(([x,y])=>[x+dx,y+dy]);
 else {o.x+=dx;o.y+=dy}
 return o;
}
function shapePath(o){
 const p=new Path2D(),{x,y,w,h}=o;
 switch(o.shape){
 case 'round':p.roundRect(x,y,w,h,Math.min(18,w/4,h/4));break;
 case 'ellipse':p.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2);break;
 case 'triangle':p.moveTo(x+w/2,y);p.lineTo(x+w,y+h);p.lineTo(x,y+h);p.closePath();break;
 case 'diamond':p.moveTo(x+w/2,y);p.lineTo(x+w,y+h/2);p.lineTo(x+w/2,y+h);p.lineTo(x,y+h/2);p.closePath();break;
 default:p.rect(x,y,w,h);
 }
 return p;
}
function strokePath(o){
 const p=new Path2D();
 if(o.kind==='line'){
  const {x,y,w,h}=o;
  p.moveTo(x,y);p.lineTo(x+w,y+h);
  const arrow=(ax,ay,theta)=>{
   const r=Math.min(Math.hypot(w,h)*.42,9+o.weight*2);
   for(const diff of [-.48,.48]){
    p.moveTo(ax,ay);p.lineTo(ax-r*Math.cos(theta+diff),ay-r*Math.sin(theta+diff));
   }
  };
  if(o.end!=='line')arrow(x+w,y+h,Math.atan2(h,w));
  if(o.end==='double')arrow(x,y,Math.atan2(-h,-w));
 } else {
  const pts=o.points,entry=penPaths.get(pts);
  if(entry?.size===pts.length)return entry.path;
  penPaths.set(pts,{size:pts.length,path:p});
  p.moveTo(...pts[0]);
  if(pts.length===1)p.lineTo(pts[0][0]+.001,pts[0][1]);
  for(let i=1;i<pts.length-1;i++){
   const [x,y]=pts[i],[a,b]=pts[i+1];
   p.quadraticCurveTo(x,y,(x+a)/2,(y+b)/2);
  }
  p.lineTo(...pts[pts.length-1]);
 }
 return p;
}
function hit(o,p,tolerance,inside=false,ignoreCuts=false){
 if(!contains(pad(bounds(o),tolerance+(o.weight||0)*2+10),p.x,p.y))return false;
 if(!ignoreCuts&&isCut(o,p))return false;
 if(o.kind==='pen'||o.kind==='line'||o.kind==='shape'){
  const s=o.kind==='shape',path=s?shapePath(o):strokePath(o);
  measure.lineJoin=measure.lineCap='round';
  measure.lineWidth=o.weight+2*tolerance;
  return measure.isPointInStroke(path,p.x,p.y)||(s&&(inside||o.fill!=='none')&&measure.isPointInPath(path,p.x,p.y));
 }
 return contains(pad(bounds(o),tolerance/2),p.x,p.y);
}
// A cut is an immutable round path, with an optional transform from its
// original coordinates. Keep the same geometry for display, hit testing and PNG.
const cutPaths=new WeakMap();
function cutPath(cut){
 const pts=cut.points,cache=cutPaths.get(pts);
 if(cache?.n===pts.length)return cache.path;
 const path=new Path2D();
 if(pts.length===1)path.arc(pts[0][0],pts[0][1],cut.r,0,2*Math.PI);
 else path.moveTo(...pts[0]);
 for(let i=1;i<pts.length;i++)path.lineTo(...pts[i]);
 cutPaths.set(pts,{n:pts.length,path});
 return path;
}
function isCut(o,p){
 if(!o.cuts)return false;
 for(const cut of o.cuts){
  const [a,b,c,d,e,f]=cut.m||[1,0,0,1,0,0],det=a*d-b*c;
  if(!det)continue;
  const dx=p.x-e,dy=p.y-f;
  measure.lineJoin=measure.lineCap='round';measure.lineWidth=2*cut.r;
  const x=(dx*d-dy*c)/det,y=(dy*a-dx*b)/det;
  if(cut.points.length===1?measure.isPointInPath(cutPath(cut),x,y):measure.isPointInStroke(cutPath(cut),x,y))return true;
 }
 return false;
}
function mapCuts(o,source,A,B,C,D,E,F){
 if(!source.cuts)return;
 o.cuts=source.cuts.map(cut=>{
  const [a,b,c,d,e,f]=cut.m||[1,0,0,1,0,0];
  return {...cut,m:[A*a+C*b,B*a+D*b,A*c+C*d,B*c+D*d,A*e+C*f+E,B*e+D*f+F]};
 });
}
function fitCuts(o,t){
 if(!t.cuts)return;
 const a=t.w?o.w/t.w:1,d=t.h?o.h/t.h:1;
 mapCuts(o,t,a,0,0,d,o.x-t.x*a,o.y-t.y*d);
}
const scratch=document.createElement('canvas'),layer=scratch.getContext('2d');
function drawItem(c,o,editing=false){
 if(!o.cuts?.length){paint(c,o,editing);return}
 const v=c.getTransform(),b=bounds(o);
 const margin=28+Math.ceil(Math.max(v.a,v.d)*(15+(o.weight||0)*3));
 const left=Math.max(0,Math.floor(v.e+b.x*v.a)-margin),top=Math.max(0,Math.floor(v.f+b.y*v.d)-margin);
 const right=Math.min(c.canvas.width,Math.ceil(v.e+(b.x+b.w)*v.a)+margin);
 const bottom=Math.min(c.canvas.height,Math.ceil(v.f+(b.y+b.h)*v.d)+margin);
 if(left>=right||top>=bottom)return;
 // Paint only this object into a bounded transparent layer. Cutting this
 // layer reveals whatever is underneath, including the optional dot grid.
 const tile=1536;
 const required=n=>Math.min(tile,Math.ceil(n/128)*128);
 if(scratch.width<required(right-left))scratch.width=required(right-left);
 if(scratch.height<required(bottom-top))scratch.height=required(bottom-top);
 c.save();c.resetTransform();
 for(let y=top;y<bottom;y+=tile)for(let x=left;x<right;x+=tile){
  const w=Math.min(tile,right-x),h=Math.min(tile,bottom-y);
  layer.resetTransform();layer.clearRect(0,0,w,h);
  layer.setTransform(v.a,0,0,v.d,v.e-x,v.f-y);
  paint(layer,o,editing);
  layer.save();layer.globalCompositeOperation='destination-out';layer.lineCap=layer.lineJoin='round';
  for(const cut of o.cuts){
   layer.save();if(cut.m)layer.transform(...cut.m);
   layer.lineWidth=cut.r*2;
   if(cut.points.length===1)layer.fill(cutPath(cut));else layer.stroke(cutPath(cut));
   layer.restore();
  }
  layer.restore();c.drawImage(scratch,0,0,w,h,x,y,w,h);
 }
 c.restore();
}
function paint(c,o,editing=false){
 c.save();c.globalAlpha=o.alpha??1;c.strokeStyle=o.color||ink;
 c.lineWidth=o.weight||1;c.lineCap=c.lineJoin='round';
 if(o.kind==='pen'||o.kind==='line'){c.stroke(strokePath(o))}
 if(o.kind==='shape'){
  let path=shapePath(o);
  if(o.fill!=='none'){c.fillStyle=o.fill;c.fill(path)}
  c.stroke(path);
 }
 if(o.kind==='image'){
  const img=photos.get(o.key);
  if(img?.naturalWidth)c.drawImage(img,o.x,o.y,o.w,o.h);
  else {c.fillStyle='#e5e7ef';c.fillRect(o.x,o.y,o.w,o.h);c.fillStyle='#6e7382';c.font='14px Arial';c.fillText(img===null?'Не удалось открыть изображение':'Загрузка…',o.x+8,o.y+22)}
 }
 if(isText(o)){
  const n=o.kind==='note',px=padding(o);
  if(n){
   c.save();c.shadowColor='#3b2f1c22';c.shadowBlur=9;c.shadowOffsetY=4;
   c.fillStyle=o.fill;c.beginPath();c.roundRect(o.x,o.y,o.w,o.h,3);c.fill();c.restore();
   c.fillStyle='#00000007';c.fillRect(o.x,o.y+o.h-4,o.w,4);
  }
  if(!editing&&o.text){
   c.fillStyle=o.color;c.font=font(o);c.textBaseline='alphabetic';c.textAlign=o.align;
   const rows=lines(o),lh=o.size*1.28;
   const x=o.x+(o.align==='center'?o.w/2:o.align==='right'?o.w-px:px);
   const top=o.y+(n?(o.h-rows.length*lh)/2:0);
   const met=c.measureText('Hg');
   const base=(lh+(met.fontBoundingBoxAscent||o.size*.92)-(met.fontBoundingBoxDescent||o.size*.22))/2;
   rows.forEach((l,i)=>c.fillText(l,x,top+i*lh+base));
  }
 }
 c.restore();
}
function handles(items,b){
 if(items.length===1&&items[0].kind==='line'){
  let {x,y,w,h}=items[0];
  return [['a',x,y],['b',x+w,y+h]];
 }
 let {x,y,w,h}=b;
 const corners=[['nw',x,y],['ne',x+w,y],['se',x+w,y+h],['sw',x,y+h]];
 if(items.some(o=>o.kind==='text'))return corners;
 if(w>=46)corners.push(['n',x+w/2,y],['s',x+w/2,y+h]);
 if(h>=46)corners.push(['w',x,y+h/2],['e',x+w,y+h/2]);
 return corners;
}
function paintSelection(c,items,toScreen,z,editing){
 const b=box(items);if(!b)return;
 const s=toScreen(b),r={...s,w:b.w*z,h:b.h*z};
 const line=items.length===1&&items[0].kind==='line';
 c.save();c.strokeStyle=blue;c.lineWidth=1.35;
 if(line){
  let o=items[0],a=toScreen(o);
  if(!o.cuts?.length){c.beginPath();c.moveTo(a.x,a.y);c.lineTo(a.x+o.w*z,a.y+o.h*z);c.stroke()}
 }else{
  if(items.length>1)for(const item of items){let d=bounds(item),p=toScreen(d);c.strokeStyle='#4e5ae975';c.strokeRect(p.x,p.y,d.w*z,d.h*z)}
  c.strokeStyle=blue;
  const border=pad(r,editing?4:0);
  if(editing)c.setLineDash([4,3]);
  c.strokeRect(border.x,border.y,border.w,border.h);
 }
 c.restore();
 if(editing)return;
 c.save();c.lineWidth=1.55;c.strokeStyle=blue;c.fillStyle='white';
 for(const [key,x,y] of handles(items,b)){
  let p=toScreen({x,y});c.beginPath();
  if(line)c.arc(p.x,p.y,5,0,Math.PI*2);
  else c.roundRect(p.x-4.2,p.y-4.2,8.4,8.4,2);
  c.fill();c.stroke();
 }
 c.restore();
}
