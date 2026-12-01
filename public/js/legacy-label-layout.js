// Positions and dimensions are millimetres, as stored by the original POS.
export function formatLegacyWeight(value) {
  const n=Number(value||0),format=v=>String(Number(v.toFixed(4)));
  if(!n)return '0';
  return n>=100?format(n/100)+' Chỉ':n>=10?format(n/10)+' Phân':format(n)+' Ly';
}
export function labelGeometry(preset) {
  const positive=k=>{const n=Number(preset[k]);if(!Number.isFinite(n)||n<=0||n>500)throw new Error('Kích thước tem không hợp lệ');return n;};
  const width=positive('width'),height=positive('height'),paperWidth=positive('paper_width'),paperHeight=positive('paper_height');
  const positions=typeof preset.size_position==='string'?JSON.parse(preset.size_position):preset.size_position;
  return {width,height,paperWidth,paperHeight,factor:(width/height)/(Number(preset.is_continuous)?2:4)/10*(paperHeight/10),positions,option2:preset.description==='option-2'};
}
export function renderLegacyLabel(product,preset,shop,barcode,doc=document) {
  const g=labelGeometry(preset),f=g.factor,alt=g.option2;
  const label=doc.createElement('div');label.className='legacy-label'+(alt?' legacy-label-option2':'');Object.assign(label.style,{width:g.width+'mm',height:g.height+'mm',fontFamily:shop.font||'Arial, sans-serif',fontSize:(alt?16:18)*f*.265+'mm'});
  const values={name:product.name,weight:'KLT: '+formatLegacyWeight(product.weight),seed:'H: '+formatLegacyWeight(product.seed_weight),percent:'HLV: '+(product.golden_age||''),sign:'KH: '+(product.description||'*'),gold:'KLV: '+formatLegacyWeight(Number(product.weight||0)-Number(product.seed_weight||0)),origin:'Xuất xứ: '+(alt?(product.origin||'Việt Nam'):'Việt Nam'),wage:alt?'C: '+Number(product.making_fee||0).toLocaleString('vi-VN'):(product.wage_label||'Giá công')+': '+Number(product.making_fee||0).toLocaleString('en-US')+' ₫',company:shop.name,address:alt?'':shop.address,producer:'NSX: '+(product.producer||shop.name)+(alt?'\n':' | ĐC: ')+(product.producer_address||shop.address),base:alt?(product.basic||'(Tccs)'):'TCCS: '+(product.basic||'')};
  for(const [key,pos]of Object.entries(g.positions)){
    if(!Number(pos.show)||product.hidden?.includes(key))continue;
    const numbers=[pos.x,pos.y,pos.z?.x,pos.z?.y].map(Number);if(numbers.some(n=>!Number.isFinite(n)||Math.abs(n)>500))throw new Error('Vị trí tem không hợp lệ');
    const el=doc.createElement('div');el.className='legacy-field legacy-'+key;Object.assign(el.style,{width:numbers[0]+'mm',left:numbers[2]+'mm',top:numbers[3]+'mm'});
    if(alt)el.style.height=numbers[1]+'mm';
    if(key==='line'){el.style.borderTop=numbers[1]+'mm solid';}
    else if(key==='barcode'){
      if(alt)el.style.height=numbers[1]+'mm';const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
      const formats={C128:'CODE128',C128A:'CODE128A',C128B:'CODE128B',C128C:'CODE128C',C39:'CODE39',EAN13:'EAN13',EAN8:'EAN8',UPCA:'UPC',I25:'ITF'};
      const format=formats[product.barcode_type]||product.barcode_type||'CODE128';
      barcode(svg,String(product.barcode||''),{format,width:1,height:16,displayValue:false,margin:0});
      svg.style.cssText=alt?'max-width:80%;height:100%;float:left;margin-left:.53mm':'max-width:100%;display:block;margin:0 auto';el.append(svg);
      if(alt){el.style.display='flex';el.style.alignItems='center';}
      const caption=doc.createElement('div');caption.textContent=product.barcode||'';caption.style.cssText=alt?`max-width:15%;flex-shrink:0;margin-left:1.06mm;font-size:${20*f*.265}mm`:'text-align:center;font-size:.7em;line-height:1';el.append(caption);
    }else{
      const span=doc.createElement(key==='address'?'p':'span');span.textContent=values[key]??'';span.style.fontSize=(alt?15.5:17)*f*.265+'mm';
      if(key==='gold'){span.style.fontSize=(alt?18:20)*f*.265+'mm';span.style.fontWeight=alt?'600':'750';}
      if(key==='origin'){span.style.fontSize=13*f*.265+'mm';if(!alt)span.style.fontWeight='750';}
      if(key==='company'){span.style.fontSize=(alt?15:14)*f*.265+'mm';span.style.lineHeight=4.5*f+'mm';}
      if(key==='producer'){span.style.fontSize=14*f*.265+'mm';span.style.whiteSpace=alt?'pre-line':'nowrap';span.style.overflow='visible';if(!alt)span.style.lineHeight=3.18*f+'mm';}
      if(key==='address'){span.style.fontSize=3.5*f+'mm';span.style.lineHeight=4.5*f+'mm';}
      if(key==='base'){span.style.fontSize=(alt?14:13)*f*.265+'mm';if(alt)span.style.marginLeft='.53mm';}
      if(['company','base','name'].includes(key)&&!alt)el.style.textAlign='center';
      el.append(span);
    }label.append(el);
  }return label;
}
