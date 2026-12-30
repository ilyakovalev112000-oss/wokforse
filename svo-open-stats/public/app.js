(function(){
 const mapNode=document.getElementById('mapview');
 if(!window.L){mapNode.innerHTML='<div style="padding:30px;color:#dce8df">Не удалось загрузить карту. Проверьте подключение к интернету.</div>';return;}
 const start=[48.8,31.2],startZoom=5;
 const map=L.map(mapNode,{scrollWheelZoom:false,zoomControl:false,minZoom:3,maxZoom:12}).setView(start,startZoom);
 const streets=L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:19});
 const dark=L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',{attribution:'© OpenStreetMap © CARTO',subdomains:'abcd',maxZoom:19});
 streets.addTo(map);
 L.control.zoom({position:'topright'}).addTo(map);
 L.control.layers({'Стандартная карта':streets,'Тёмная карта':dark},{},{position:'topright',collapsed:true}).addTo(map);
 L.control.scale({imperial:false,position:'bottomright'}).addTo(map);
 const Home=L.Control.extend({options:{position:'topright'},onAdd:function(){const b=L.DomUtil.create('button','map-home');b.type='button';b.title='Вернуть исходный обзор';b.setAttribute('aria-label',b.title);b.innerHTML='⌂';b.onclick=()=>map.setView(start,startZoom);L.DomEvent.disableClickPropagation(b);return b;}});
 map.addControl(new Home());
 map.fitBounds([[44,21],[53.5,40.5]],{padding:[16,16]});
 setTimeout(()=>map.invalidateSize(),150);
 const search=document.getElementById('sourceSearch'),type=document.getElementById('sourceType'),grid=document.getElementById('sourceGrid'),count=document.getElementById('sourceCount'),empty=document.getElementById('noSources');
 function filterSources(){const q=(search.value||'').trim().toLocaleLowerCase('ru');let visible=0;grid.querySelectorAll('a').forEach(card=>{const matchText=card.textContent.toLocaleLowerCase('ru').includes(q);const matchType=type.value==='all'||card.dataset.type===type.value;const show=matchText&&matchType;card.hidden=!show;if(show)visible++;});count.textContent=visible+' '+(visible===1?'источник':visible>1&&visible<5?'источника':'источников');empty.hidden=visible!==0;}
 search.addEventListener('input',filterSources);type.addEventListener('change',filterSources);
})();