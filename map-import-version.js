/* Keep the user's resource choice separate from the last map's displayed version. */
(function(root){
 'use strict';
 const suggest=filename=>/\.yrm$/i.test(filename||'')?'yr':/\.mpr$/i.test(filename||'')?'ra2':null;
 // Section names and theater IDs are ASCII in both stock and legacy map encodings.
 async function readTheater(file){
  let inMap=false,tail='';
  const chunkSize=65536;
  for(let offset=0;offset<file.size;offset+=chunkSize){
   const end=Math.min(file.size,offset+chunkSize);
   const lines=(tail+await file.slice(offset,end).text()).split(/[\r\n]/);
   tail=end<file.size?lines.pop():'';
   for(const line of lines){
    const text=line.split(';',1)[0].trim();
    if(text.startsWith('[')&&text.endsWith(']'))inMap=text.slice(1,-1).trim().toUpperCase()==='MAP';
    else if(inMap){
     const value=/^theater\s*=\s*(.+)$/i.exec(text);
     if(value)return value[1].trim().toUpperCase();
    }
   }
  }
  return '';
 }
 function create(select,onChoose){
  let choice='auto',showing=false;
  select.addEventListener('change',()=>{if(!showing){choice=select.value;onChoose?.(choice);}});
  function show(value){showing=true;try{select.value=value;select.dispatchEvent(new Event('change'));}finally{showing=false;}}
  return {get choice(){return choice;},suggest,show,use(value){choice=value;show(value);}};
 }
 const api={suggest,readTheater,create};root.CrateMapImportVersion=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
