'use strict';
const main = document.querySelector('main');
const notice = document.querySelector('#notice');
const roleNames = {client:'Клиент',manager:'Менеджер',tech:'Технолог',admin:'Администратор'};
const stages = {new:'Новый',quoted:'Расчёт готов',review:'Проверка технологом',revision:'На доработке',production:'В производстве',confirmed:'Подтверждён',ready:'Готов к выдаче',delivery:'Передан в доставку',complete:'Выполнен',cancelled:'Отменён'};
let products = [], user = null, renderId = 0, noticeTimer;
let demoAccess=true;
let cart;
try { cart = JSON.parse(localStorage.getItem('mebelero-cart')) || []; } catch { cart = []; }
cart = cart.filter(line => !['w1','w2','w3','d1','d2'].includes(line.variant));
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money = value => Number(value).toLocaleString('ru-RU') + ' ₽';
const orderNumber = id => 'М-' + String(id).padStart(3,'0');
const navigate = path => {location.hash=path;};
const formData = form => Object.fromEntries(new FormData(form));
const btn = (label,href,secondary=false) => '<a class="button'+(secondary?' secondary':'')+'" href="#'+href+'">'+label+'</a>';
const submit = label => '<button class="button" type="submit">'+label+'</button>';
const actions = content => '<div class="actions">'+content+'</div>';
const status = code => '<span class="pill">'+esc(stages[code] || code)+'</span>';
let choiceRows=[];
const choiceLabels={name:'Изделие',category:'Категория',face:'Фасад',color:'Цвет фасада',finish:'Материал / отделка',description:'Описание изделия',position:'Позиция расчёта',part:'Деталь',dimensions:'Размеры детали',comment:'Комментарий',reason:'Причина изменения',document:'Тип документа'};
const choiceValues=key=>choiceRows.filter(r=>r.kind===key).map(r=>r.value);
function choiceControl(key,name,value='',required=false,label=choiceLabels[key],available=choiceValues(key)){
  const values=[...new Set([...available,...(value?[value]:[])])];
  return '<select aria-label="'+esc(label)+'" name="'+esc(name)+'" '+(required?'required':'')+'><option value="">Выберите вариант</option>'+options(values,value)+'</select>';
}
const requestButton=key=>!['admin','manager','tech'].includes(user?.role)?'':'<button class="quiet request-choice" type="button" data-request-choice="'+key+'">Предложить вариант</button>';
function choiceField(label,key,name,value,required,available){
  return '<div class="field"><label class="field">'+label+choiceControl(key,name,value,required,label,available)+'</label>'+requestButton(key)+'</div>';
}
const field = (label,name,value='',type='text',attributes='') => type==='text' && (['face','finish','color','category','title'].includes(name)||label==='Название'||label==='Название документа')?choiceField(label,label==='Название документа'?'document':name==='title'?'name':name,name,value,attributes.includes('required')):'<label class="field">'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attributes+'></label>';
const area = (label,name,value='',rows=4,attributes='') => ['description','note'].includes(name)?choiceField(label,name==='description'?'description':'comment',name,value,attributes.includes('required')):'<label class="field">'+label+'<textarea name="'+name+'" rows="'+rows+'" '+attributes+'>'+esc(value)+'</textarea></label>';
const options = (values,selected) => values.map(value => '<option'+(value===selected?' selected':'')+' value="'+esc(value)+'">'+esc(value)+'</option>').join('');
const select = (label,name,values,selected) => ['face','color','finish'].includes(name)?choiceField(label,name,name,selected,true,values): '<label class="field">'+label+'<select name="'+name+'">'+options(values,selected)+'</select></label>';
const panel = (title,content) => '<section class="panel"><h2>'+title+'</h2>'+content+'</section>';
const productPage = id => '/product/'+id;
const title = (name,crumb='') => (crumb?'<a class="breadcrumbs" href="#'+crumb[0]+'">'+crumb[1]+'</a>':'')+'<h1 class="page-title">'+name+'</h1>';
function page(content) { main.innerHTML='<div class="shell page">'+content+'</div>'; }
main.addEventListener('click',e=>{
  const button=e.target.closest('[data-request-choice]');if(!button)return;
  const key=button.dataset.requestChoice, dialog=document.createElement('dialog');
  dialog.innerHTML='<form class="fields"><h2>Новый вариант</h2><p>'+esc(choiceLabels[key])+'</p><small>После одобрения вариант появится в общем списке. Указывайте только название, без личных данных.</small>'+field('Предлагаемое значение','proposed','','text','required maxlength="'+(key==='description'?600:key==='name'?100:80)+'"')+'<div class="actions">'+submit('Отправить администратору')+'<button type="button" class="quiet">Закрыть</button></div></form>';
  document.body.append(dialog);dialog.addEventListener('close',()=>{dialog.remove();button.focus();});
  dialog.querySelector('button.quiet').onclick=()=>dialog.close();
  handle(dialog.querySelector('form'),async form=>{
    await api('/choice-requests',{kind:key,value:form.elements.proposed.value});dialog.close();toast('Заявка направлена администратору');
  });dialog.showModal();
});
function toast(message) { notice.textContent=message;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>notice.textContent='',4500); }
function saveCart() { localStorage.setItem('mebelero-cart',JSON.stringify(cart)); document.querySelector('#cart-count').textContent=cart.length?'('+cart.reduce((total,line)=>total+line.qty,0)+')':''; }
function photo(p, lazy=true) {
  return '<img src="'+esc(p.image)+'" alt="'+esc(p.name)+'" '+(lazy?'loading="lazy"':'')+'>';
}
async function api(path,body) {
  const response=await fetch('/api'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error || 'Не удалось выполнить запрос');
  return result;
}
function handle(form, work) {
  if(!form)return;
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const controls=[...form.querySelectorAll('button[type=submit]')];
    controls.forEach(el=>el.disabled=true);
    try { await work(form); } catch(error) { toast(error.message); }
    finally { controls.forEach(el=>el.disabled=false); }
  });
}
function card(p) {
  const visual=p.image?photo(p):'<canvas class="card-sketch" width="420" height="310" data-sketch="'+esc(p.id)+'" aria-label="Эскиз шкафа"></canvas>';
  return '<article class="card"><a href="#'+productPage(p.id)+'">'+visual+'<div class="card-copy"><small>'+esc(p.category)+'</small><h3>'+esc(p.name)+'</h3><div class="card-meta"><strong>от '+money(p.price)+'</strong><span>'+ (p.variants.some(v=>Number(v.stock)>0)?'В наличии':'Под заказ')+'</span></div></div></a></article>';
}
function drawCards() {
  main.querySelectorAll('[data-sketch]').forEach(canvas=>{
    const p=products.find(product=>product.id===canvas.dataset.sketch);
    if(p?.variants[0] && p.doors)drawWardrobe(canvas,p.variants[0],draftModel(p,p.variants[0]),false);
  });
}
function home() {
  main.innerHTML='<section class="hero"><div class="hero-copy"><span class="eyebrow">Кухни · Шкафы · Гардеробные</span><h1>Корпусная мебель из каталога и на заказ</h1><p>Выберите готовую модель или подберите размеры, фасады и наполнение под свою комнату.</p>'+actions(btn('Смотреть каталог','/catalog')+btn('Рассчитать проект','/custom',true))+'</div><img class="hero-media" src="/media/showroom.jpg" alt="Интерьер шоурума меблеро с ореховыми фасадами и тёплой подсветкой" fetchpriority="high"></section><section class="shell section"><div class="section-heading"><div><span class="eyebrow">Каталог</span><h2>Готовые модели</h2></div><a href="#/catalog">Все товары</a></div><div class="cards">'+products.map(card).join('')+'</div></section><section class="shell project"><img src="/media/materials.jpg" loading="lazy" alt="Образцы дерева, камня и фасадов в шоуруме"><div><h2>Подберите материалы и размеры</h2><p>Выберите фасад, цвет и габариты. Если вашей комплектации нет в наличии, менеджер подготовит расчёт.</p>'+actions(btn('Мебель на заказ','/custom'))+'</div></section><section class="shell section"><div class="section-heading"><div><span class="eyebrow">Галерея</span><h2>Пример проекта кухни</h2></div></div><div class="project"><img src="/media/project.jpg?v=light-kitchen" loading="lazy" alt="Светлая кухня с подсвеченной стеклянной витриной и круглым обеденным столом"><div><h3>Светлые фасады и стеклянная витрина</h3><p>Рифлёные фасады, стеклянная витрина с подсветкой и тёмная столешница.</p>'+actions(btn('Обсудить проект','/custom',true))+'</div></div></section>';
}
const sectionName=category=>['Шкафы-купе','Двухдверные','Трёхдверные','Распашные шкафы'].includes(category)?'Шкафы':category;
const sectionUrl=name=>'/catalog?'+new URLSearchParams({section:name});
function catalog(section){
  const sections=[...new Set(['Шкафы','Кухни','Гардеробные','Гостиные','Детские','Столы',...choiceValues('category').map(sectionName),...products.map(p=>sectionName(p.category))])];
  if(!section){
    page(title('Каталог мебели')+'<div class="category-grid">'+sections.map(name=>{
      const count=products.filter(p=>sectionName(p.category)===name).length;
      return '<a class="panel category-card" href="#'+esc(sectionUrl(name))+'"><h2>'+esc(name)+'</h2><small>'+(count?'Моделей: '+count:'Пока нет товаров')+'</small></a>';
    }).join('')+'</div>');return;
  }
  const group=products.filter(p=>sectionName(p.category)===section);
  const heading=title(esc(section),['/catalog','Все категории']);
  if(!group.length){page(heading+panel('Пока нет товаров','<p>Посмотрите другие категории каталога.</p>'+btn('Все категории','/catalog',true)));return;}
  const variantFilter=(label,name,key)=>{
    const values=[...new Set(group.flatMap(p=>p.variants.map(v=>v[key])).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
    return values.length>1?'<label class="field">'+label+'<select name="'+name+'"><option value="">Любой вариант</option>'+options(values,'')+'</select></label>':'';
  };
  page(heading+'<form id="filters" class="panel fields catalog-filters">'+field('Поиск','search','','search')+select('Тип изделия','category',['Все категории',...new Set(group.map(p=>p.category))],'Все категории')+select('Наличие','availability',['Все варианты','В наличии'],'Все варианты')+field('Ширина до, мм','maxWidth','','number','min="100" max="6000" placeholder="Любая"')+field('Базовая цена до, ₽','budget','','number','min="0" placeholder="Любая"')+variantFilter('Цвет фасада','variantColor','color')+variantFilter('Отделка корпуса','variantFinish','finish')+'<button class="quiet" type="reset">Сбросить фильтры</button></form><p class="muted result-count" id="result-count" aria-live="polite"></p><div class="cards catalog-cards" id="results"></div>');
  const filter=document.querySelector('#filters');
  const search=()=>{
    const {search,category,availability,maxWidth,budget,variantColor,variantFinish}=formData(filter);
    const limit=maxWidth?Number(maxWidth):Infinity;
    const visible=group.filter(p=>{
      if(!p.name.toLowerCase().includes(search.trim().toLowerCase()) || (category!=='Все категории' && p.category!==category))return false;
      if(budget!=='' && Number(p.price)>Number(budget))return false;
      if(variantColor || variantFinish || availability==='В наличии'){
        return p.variants.some(v=>(!variantColor||v.color===variantColor)&&(!variantFinish||v.finish===variantFinish)&&Number(v.w)<=limit&&(availability!=='В наличии'||Number(v.stock)>0));
      }
      return (wardrobeModels[p.id]?.width[0]??Math.min(...p.variants.map(v=>Number(v.w))))<=limit;
    });
    document.querySelector('#result-count').textContent='Найдено моделей: '+visible.length;
    document.querySelector('#results').innerHTML=visible.map(card).join('') || '<p class="empty">По этим фильтрам ничего не найдено.</p>';
    drawCards();
  };
  filter.addEventListener('reset',()=>requestAnimationFrame(search));
  filter.addEventListener('input',search);filter.addEventListener('submit',e=>e.preventDefault());search();
}
const wardrobeModels = {
  'nemi-2-4': { doors: 2, design:'curved-flutes', width: [1000,1800], height: [1900,2500], depth: [450,700], slug: 'nemi-2-4', article: '886653' },
  'nemi-3-5': { doors: 3, design:'nested-arches', width: [1500,2700], height: [1900,2500], depth: [450,700], slug: 'nemi-3-5', article: '808944' },
  'borden-3-3': { doors: 3, design:'framed-panels', width: [1400,2700], height: [1900,2700], depth: [400,700], slug: 'borden-3-3-premium', independent: true }
};
const finishColors = {
  'Софт Мокко':'#9a7d6c','Софт Светлый':'#e4d8cc','Софт Графит':'#635e58',
  'Лайн Белый':'#f4f0e9','Дуб Сонома':'#ad8b64','Мокко':'#846c5e',
  'Перламутр':'#ded3c6','Графит':'#57534e','Белый':'#f4f0e9'
};
const layouts = ['Базовое','Полки и штанга','Больше полок','Две зоны для одежды'];
const draftDesigns = [['plain','Гладкий фасад'],['curved-flutes','Вертикальная фрезеровка'],['nested-arches','Арочная фрезеровка'],['framed-panels','Рамочный фасад']];
function draftModel(p, dimensions=p) {
  return {doors:Number(p.doors),sections:Number(p.sections),design:p.design,defaultLayout:layouts[Number(p.layout)]||layouts[0],
    width:[Number(dimensions.w),Number(dimensions.w)],height:[Number(dimensions.h),Number(dimensions.h)],depth:[Number(dimensions.d),Number(dimensions.d)],independent:Number(p.doors)>1};
}
const extras = ['Дополнительная полка','Блок из двух ящиков','Светильник с датчиком','Пантограф','Сетчатая полка'];
function dimensionChoices(min,max,step,selected) {
  const values=Array.from({length:Math.floor((max-min)/step)+1},(_,i)=>String(min+i*step));
  return [...new Set([...values,selected])].sort((a,b)=>Number(a)-Number(b));
}
function drawFacade(ctx, {x,y,w,h,color,index,design,profile,mirror}) {
  const fill=ctx.createLinearGradient(x,y,x+w,y);
  fill.addColorStop(0,'#0004');fill.addColorStop(.045,'#0000');
  fill.addColorStop(.78,'#fff1');fill.addColorStop(1,'#0002');
  ctx.fillStyle=color;ctx.fillRect(x,y,w,h);
  if(design==='framed-panels'){
    const palette=mirror?['#e0e6e5','#d1dcdb','#b0bdc0','#e7eae8']:
      color===finishColors['Софт Светлый']?['#eeeae0','#d9d2c5','#bea88d','#b6a397']:[color,color,color,color];
    palette.forEach((tone,part)=>{
      ctx.fillStyle=tone;ctx.fillRect(x,y+h*part/4,w,h/4);
      if(part===2&&!mirror){
        ctx.strokeStyle='#58443219';ctx.lineWidth=.55;
        for(let grain=3;grain<w-2;grain+=3){
          ctx.beginPath();ctx.moveTo(x+grain,y+h*.50);ctx.lineTo(x+grain+.6,y+h*.75);ctx.stroke();
        }
      }
    });
  }
  ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);
  if(design==='curved-flutes'){
    const lineCount=Math.max(13,Math.floor(w/3.7));
    for(let i=0;i<lineCount;i++){
      const t=(i+.8)/(lineCount+.6), inner=index===0?t:1-t;
      const notch=inner<.56?.17*Math.sqrt(1-(inner/.56)**2):0;
      const px=x+w*(.04+t*.92);
      const paths=notch?[[.025,.52-notch],[.52+notch,.975]]:[[.025,.975]];
      for(const [start,end] of paths){
        ctx.strokeStyle='#4c392e77';ctx.lineWidth=.65;ctx.beginPath();ctx.moveTo(px,y+h*start);ctx.lineTo(px,y+h*end);ctx.stroke();
        ctx.strokeStyle='#fff6';ctx.beginPath();ctx.moveTo(px+1,y+h*start);ctx.lineTo(px+1,y+h*end);ctx.stroke();
      }
    }
  }
  if(design==='nested-arches'){
    const rows=[[.17,.78,.035],[.51,.78,.17],[.17,.51,.30],[.34,.51,.44],[.51,.60,.57]];
    const center=[[.19,.78,.93],[.19,.52,.67],[.52,.78,.79],[.35,.52,.51],[.52,.62,.36]];
    ctx.strokeStyle='#4c392e88';ctx.lineWidth=.85;
    for(const [left,right,end] of index===1?center:rows){
      const a=x+w*(index===2?1-right:left),b=x+w*(index===2?1-left:right);
      const radius=(b-a)/2,middle=(a+b)/2,tip=y+h*end;
      const inverted=index===1,edge=inverted?y:y+h;
      const spring=tip+(inverted?-radius:radius);
      ctx.beginPath();ctx.moveTo(a,edge);ctx.lineTo(a,spring);
      ctx.quadraticCurveTo(a,tip,middle,tip);ctx.quadraticCurveTo(b,tip,b,spring);
      ctx.lineTo(b,edge);ctx.stroke();
    }
  }
  if(design==='framed-panels'){
    ctx.strokeStyle=profile;ctx.lineWidth=3;ctx.strokeRect(x+1.5,y+1.5,w-3,h-3);
    for(let bar=1;bar<4;bar++){
      ctx.beginPath();ctx.moveTo(x,y+h*bar/4);ctx.lineTo(x+w,y+h*bar/4);ctx.stroke();
    }
  }else{
    const handleX=index===0&&design==='nested-arches'||index===2||index===1&&design==='curved-flutes'?x+w-5:x+2;
    ctx.fillStyle='#0004';ctx.fillRect(handleX+2,y+h*.478,5,h*.092);
    ctx.fillStyle=profile;ctx.fillRect(handleX,y+h*.47,4,h*.09);
  }
}
function drawWardrobe(canvas, config, model, inside) {
  const ctx=canvas.getContext('2d'), width=canvas.width, height=canvas.height;
  ctx.clearRect(0,0,width,height);
  const ratio=Math.min((width-90)/Number(config.w),(height-68)/Number(config.h));
  const w=Number(config.w)*ratio, h=Number(config.h)*ratio, d=Math.min(39,Number(config.d)*ratio*.24);
  const x=(width-w-d)/2, y=(height-h+d)/2;
  ctx.fillStyle='#dfd3c5'; ctx.beginPath();ctx.ellipse(width/2,y+h+8,w*.65,12,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle=finishColors[config.finish] || '#927a67';
  ctx.strokeStyle='#725d50';ctx.lineWidth=1.5;
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+d,y-d);ctx.lineTo(x+w+d,y-d);ctx.lineTo(x+w+d,y+h-d);ctx.lineTo(x+w,y+h);ctx.lineTo(x+w,y);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.fillStyle='rgba(0,0,0,.12)';
  ctx.beginPath();ctx.moveTo(x+w,y);ctx.lineTo(x+w+d,y-d);ctx.lineTo(x+w+d,y+h-d);ctx.lineTo(x+w,y+h);ctx.closePath();ctx.fill();
  const inset=Math.max(3,18*ratio), plinth=80*ratio;
  const doorX=x+inset,doorY=y+inset,doorH=h-inset-plinth;
  ctx.fillStyle='#342b26';ctx.fillRect(doorX,doorY,w-inset*2,doorH);
  ctx.fillStyle=finishColors[config.finish] || '#927a67';ctx.fillRect(x,y+h-plinth,w,plinth);
  const sections=inside?(model.sections||model.doors):model.doors;
  const unit=(w-inset*2)/sections;
  for(let i=0;i<sections;i++){
    const left=doorX+i*unit;
    if(inside){
      ctx.fillStyle='#f0e6d9';ctx.fillRect(left+1,doorY,unit-2,doorH);ctx.strokeRect(left+1,doorY,unit-2,doorH);
      const mixedSingle=config.layout===layouts[1] && sections===1;
      const shelves=config.layout===layouts[2] || (config.layout===layouts[1] && i===0 && !mixedSingle) || config.layout===layouts[0] || (config.layout===layouts[3] && i>=2);
      const count=shelves?4:1;
      ctx.strokeStyle='#8c7667';
      for(let j=1;j<=count;j++){
        const shelfY=doorY+(shelves?doorH/(count+1)*j:doorH*.20);
        ctx.beginPath();ctx.moveTo(left+5,shelfY);ctx.lineTo(left+unit-5,shelfY);ctx.stroke();
      }
      if(!shelves){ctx.fillStyle='#85756c';ctx.fillRect(left+8,doorY+doorH*.27,unit-16,3);}
      if(mixedSingle){
        ctx.beginPath();ctx.moveTo(left+5,doorY+doorH*.72);ctx.lineTo(left+unit-5,doorY+doorH*.72);ctx.stroke();
      }
      ctx.strokeStyle='#725d50';
    }else{
      const profile=config.profile==='Шампань'?'#ab895f':config.profile==='Серебро'?'#b8b2aa':'#39302b';
      drawFacade(ctx,{x:left+1,y:doorY+2,w:unit-2,h:doorH-4,index:i,design:model.design,profile,
        color:finishColors[config['door'+(i+1)] || config.color] || '#c9b5a5',mirror:config.face==='Зеркальная вставка'});
    }
  }
  ctx.fillStyle='#53443a';ctx.font='14px Segoe UI, sans-serif';ctx.textAlign='center';
  ctx.fillText(config.w+' × '+config.h+' × '+config.d+' мм', width/2,height-14);
}
function cupboard(p,model) {
  const base=p.variants[0], defaultLayout=model.defaultLayout||layouts[0];
  const range=(label,key,limits,step)=>model.slug?select(label,key,dimensionChoices(limits[0],limits[1],step,base[key]),base[key]):field(label,key,base[key],'number','required min="'+({w:300,h:400,d:250}[key])+'" max="'+({w:6000,h:4000,d:1500}[key])+'"');
  const shades=[...new Set([...choiceValues('color'),...p.variants.map(v=>v.color)])];
  const bodies=[...new Set([...choiceValues('finish'),...p.variants.map(v=>v.finish)])];
  const faces=[...new Set([base.face,...p.variants.map(v=>v.face),...choiceValues('face')])];
  const doorFields=model.independent?Array.from({length:model.doors},(_,i)=>select('Дверь '+(i+1),'door'+(i+1),['Как общий цвет',...shades],'Как общий цвет')).join(''):'';
  const source=model.slug?'https://www.shkaf-kupe.ru/product/shkaf-kupe-'+model.slug+'/':'';
  const photoCaption=source?'Фото модели · <a href="'+source+'" target="_blank" rel="noopener">фабрика «Вереск»</a>':'Фото изделия';
  const photoButton=p.image?'<button class="button secondary" type="button" data-view="photo" aria-pressed="true">Фото</button>':'';
  const swatches=shades.map(color=>'<button type="button" class="shade" aria-label="'+esc(color)+'" title="'+esc(color)+'" data-color="'+esc(color)+'"></button>').join('');
  const size='<div class="fields three">'+range('Ширина, мм','w',model.width,100)+range('Высота, мм','h',model.height,100)+range('Глубина, мм','d',model.depth,50)+'</div>';
  const group=(heading,content)=>'<fieldset class="config-group"><legend>'+heading+'</legend><div class="fields">'+content+'</div></fieldset>';
  const config=group('Размеры',size)+group('Корпус и фасады','<div class="fields two">'+select('Тип фасада','face',faces,base.face)+select('Цвет корпуса','finish',bodies,base.finish)+'</div>'+select('Общий цвет фасадов','color',shades,base.color)+'<div class="swatches">'+swatches+'</div>'+(doorFields?'<div class="fields three">'+doorFields+'</div>':''))+group('Наполнение',select('Схема','layout',layouts,defaultLayout)+'<p id="filling-hint" class="muted"></p>')+group('Фурнитура и дополнения','<div class="fields two">'+select(model.independent?'Цвет профиля':'Цвет ручек','profile',model.independent?['Стандартный','Графит','Серебро','Шампань']:['Стандартный','Графит','Серебро'],'Стандартный')+select('Вырез под плинтус','plinth',['Без выреза','60 × 30 мм','80 × 25 мм','80 × 30 мм'],'Без выреза')+'</div><div class="config-extras">'+extras.map(extra=>'<label><input type="checkbox" name="extra" value="'+extra+'"> '+extra+'</label>').join('')+'</div>');
  page('<a class="breadcrumbs" href="#/catalog">Каталог</a><div class="product-grid wardrobe-grid"><div class="product-visuals"><div class="product-views" aria-label="Виды шкафа">'+photoButton+'<button class="button secondary" type="button" data-view="front" aria-pressed="false">Эскиз фасада</button><button class="button secondary" type="button" data-view="inside" aria-pressed="false">Внутри</button></div><div class="product-visual">'+(p.image?photo(p,false):'')+'<canvas width="630" height="495" hidden aria-label="Схема шкафа"></canvas></div><small id="visual-caption"></small>'+(p.model?'<a href="'+esc(p.model)+'">Скачать 3D-модель (GLB)</a>':'')+'</div><div class="detail"><span class="eyebrow">'+esc(p.category)+(model.article?' · '+model.article:'')+'</span><h1 class="page-title">'+esc(p.name)+'</h1><p>'+esc(p.description)+'</p><form id="configure" class="fields">'+config+'<div class="config-summary"><div id="variant" class="stack" aria-live="polite"></div>'+actions('<button class="button" type="submit">В корзину</button><button type="button" class="button secondary" id="custom-selection">Отправить на расчёт</button>')+''+(model.slug?'<small>Демонстрационные цена и остаток.</small>':'')+'</div></form></div></div>');
  const f=main.querySelector('#configure'), canvas=main.querySelector('canvas'), image=main.querySelector('.product-visual img');
  let view=p.image?'photo':'front';
  const state=()=>{
    const data=formData(f);
    const additions=new FormData(f).getAll('extra');
    for(let i=1;i<=model.doors;i++) if(!data['door'+i] || data['door'+i]==='Как общий цвет')data['door'+i]=data.color;
    const standard=data.layout===defaultLayout&&data.profile==='Стандартный'&&data.plinth==='Без выреза'&&!additions.length&&Array.from({length:model.doors},(_,i)=>data['door'+(i+1)]===data.color).every(Boolean);
    const variant=standard?p.variants.find(v=>['face','color','finish','w','h','d'].every(key=>v[key]===data[key])):null;
    return {data,additions,variant};
  };
  const update=()=>{
    const {data,variant,additions}=state(), inStock=Number(variant?.stock)>0;
    if(image)image.hidden=view!=='photo';canvas.hidden=view==='photo';
    if(view!=='photo')drawWardrobe(canvas,data,model,view==='inside');
    main.querySelector('#visual-caption').innerHTML=view==='photo'?photoCaption:'Схематичное изображение выбранной комплектации';
    main.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.view===view));
    main.querySelector('#variant').innerHTML='<span class="price">'+(variant?money(p.price):'Цена по расчёту')+'</span><span class="'+(inStock?'stock':'out')+'">'+(inStock?'В наличии · '+variant.stock+' шт.':variant?'Нет в наличии':'Индивидуальная комплектация')+'</span>';
    const summary=[data.w+' × '+data.h+' × '+data.d+' мм',data.face,data.color,'Корпус '+data.finish,data.layout,data.profile,data.plinth,...additions];
    if(model.independent)summary.push('Двери: '+Array.from({length:model.doors},(_,i)=>data['door'+(i+1)]).join(', '));
    main.querySelector('#variant').innerHTML+='<small>'+esc(summary.join(' · '))+'</small>'+(!variant?'<small>Менеджер рассчитает цену этой комплектации и пришлёт предложение в кабинет.</small>':'');
    main.querySelector('#filling-hint').textContent=Number(data.d)<600&&data.layout!==layouts[0]&&data.layout!==layouts[2]?'При глубине менее 600 мм используется выдвижной кронштейн.':'Схему можно посмотреть во вкладке «Внутри».';
    f.querySelector('button[type=submit]').disabled=!inStock;
    f.querySelectorAll('[data-color]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.color===data.color));
  };
  main.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;update();});
  f.querySelectorAll('[data-color]').forEach(b=>{
    b.style.backgroundColor=finishColors[b.dataset.color]||'#c9b5a5';
    b.onclick=()=>{f.elements.color.value=b.dataset.color;view='front';update();};
  });
  f.addEventListener('change',event=>{view=event.target.name==='layout'?'inside':view==='photo'?'front':view;update();});
  f.querySelector('#custom-selection').onclick=()=>{
    if(!f.reportValidity())return;
    const {data,additions}=state();
    const doors=model.independent?Array.from({length:model.doors},(_,i)=>'Дверь '+(i+1)+': '+data['door'+(i+1)]).join('; '):data.color;
    const note=[data.w+' × '+data.h+' × '+data.d+' мм (Ш × В × Г)','Корпус: '+data.finish,'Тип фасада: '+data.face,'Цвет фасадов: '+doors,'Наполнение: '+data.layout,(model.independent?'Профиль: ':'Ручки: ')+data.profile,'Плинтус: '+data.plinth,'Дополнения: '+(additions.join(', ')||'нет')].join('\n');
    navigate('/custom?'+new URLSearchParams({title:p.name,note}));
  };
  f.addEventListener('submit',event=>{event.preventDefault();const {variant}=state();if(variant&&Number(variant.stock)>0)addToCart(variant);});
  update();
}
function addToCart(variant) {
  const line=cart.find(l=>l.variant===variant.id);
  if(line && line.qty>=Math.min(99,Number(variant.stock))){toast('В корзине уже весь доступный остаток');return;}
  if(line)line.qty++;else cart.push({variant:variant.id,qty:1});
  saveCart();toast('Добавлено в корзину');
}
function product(p) {
  if(!p){page(title('Товар не найден')+btn('Каталог','/catalog'));return;}
  if (wardrobeModels[p.id]) {cupboard(p,wardrobeModels[p.id]);return;}
  if(p.doors){cupboard(p,draftModel(p,p.variants[0]));return;}
  const v=p.variants[0];
  const choices=(key,defaults)=>[...new Set(defaults.concat(p.variants.map(variant=>variant[key])))];
  const faces=choices('face',choiceValues('face'));
  const colors=choices('color',choiceValues('color'));
  const finishes=choices('finish',choiceValues('finish'));
  const dims='<div class="fields three">'+field('Ширина, мм','w',v.w,'number','min="100" max="6000" required')+field('Высота, мм','h',v.h,'number','min="100" max="4000" required')+field('Глубина, мм','d',v.d,'number','min="100" max="3000" required')+'</div>';
  page('<a class="breadcrumbs" href="#/catalog">Каталог</a><div class="product-grid">'+photo(p,false)+'<div class="detail"><h1 class="page-title">'+esc(p.name)+'</h1><p>'+esc(p.description)+'</p>' + '<form id="configure" class="fields">'+select('Фасад','face',faces,v.face)+select('Цвет','color',colors,v.color)+'<div class="swatches">'+colors.filter(color=>['Кашемир','Графит','Белый','Дуб'].includes(color)).map(color=>'<button type="button" title="'+esc(color)+'" aria-label="'+esc(color)+'" data-color="'+esc(color)+'"></button>').join('')+'</div>'+select('Отделка корпуса','finish',finishes,v.finish)+dims+'<div id="variant" class="stack" aria-live="polite"></div>'+actions('<button class="button" type="submit">В корзину</button><button type="button" class="button secondary" id="custom-selection">Рассчитать по моим размерам</button>')+'</form></div></div>');
  const f=document.querySelector('#configure');
  const find=()=>{const data=formData(f);return p.variants.find(v=>['face','color','finish','w','h','d'].every(key=>v[key]===data[key]));};
  const update=()=>{
    const match=find(), inStock=match&&Number(match.stock)>0;
    document.querySelector('#variant').innerHTML='<span class="price">'+(match?money(p.price):'Цена по расчёту')+'</span><span class="'+(inStock?'stock':'out')+'">'+(inStock?'В наличии · '+match.stock+' шт.':match?'Нет в наличии':'Индивидуальная комплектация')+'</span>';
    f.querySelector('button[type=submit]').disabled=!inStock;
    const d=formData(f);
    document.querySelector('#variant').innerHTML+='<small>'+esc([d.w+' × '+d.h+' × '+d.d+' мм',d.face,d.color,d.finish].join(' · '))+'</small>'+(!match?'<small>Менеджер рассчитает цену и пришлёт предложение в кабинет.</small>':'');
    f.querySelectorAll('[data-color]').forEach(button=>button.setAttribute('aria-pressed',button.dataset.color===f.elements.color.value));
  };
  f.addEventListener('input',update);
  f.querySelectorAll('[data-color]').forEach(button=>button.onclick=()=>{f.elements.color.value=button.dataset.color;update();});
  f.querySelector('#custom-selection').onclick=()=>{
    if(!f.reportValidity())return;
    const d=formData(f);
    const note=d.w+' × '+d.h+' × '+d.d+' мм (Ш × В × Г). Фасад: '+d.face+'. Цвет: '+d.color+'. '+'Корпус: '+d.finish+'.';
    navigate('/custom?'+new URLSearchParams({title:p.name,note}));
  };
  f.addEventListener('submit',event=>{
    event.preventDefault();
    const match=find();
    if(!match || !Number(match.stock))return;
    addToCart(match);
  });
  update();
}
function signInPrompt(path) {
  return '<p>Войдите или зарегистрируйтесь, чтобы сохранить заказ в личном кабинете.</p>'+actions(btn('Войти в кабинет','/account?'+new URLSearchParams({next:path})));
}
function purchaseTerms(){
  return panel('Уход за мебелью','<p>Протирайте корпус мягкой слегка влажной салфеткой и сразу вытирайте насухо. Берегите кромки и стыки от воды и пара. Для фасадов используйте средства, подходящие для их покрытия. Горячую посуду ставьте на подставки.</p>')+
    panel('Сроки и гарантия','<p>Демонстрационные условия магазина. Готовая мебель — передача за 2–5 рабочих дней после подтверждения наличия. Изготовление на заказ — 20–40 рабочих дней после согласования спецификации. Пример гарантийного срока на изделие — 24 месяца со дня передачи. Менеджер укажет согласованные сроки в документах заказа.</p>')+
    panel('Доставка, подъём и сборка','<p>Пример тарифов для локальной версии. Доставка по городу — 1 500 ₽ за заказ. За городом — дополнительно 40 ₽ за километр от границы города в одну сторону. Подъём в подходящем грузовом лифте — 500 ₽ за заказ, по лестнице — 250 ₽ за этаж за заказ выше первого. Сборка — 10% стоимости собираемой мебели, минимум 1 500 ₽. Оплата наличными. Итоговую сумму менеджер согласует до подтверждения заказа.</p>')+
    panel('Возврат и обращение по гарантии','<p>Для дистанционной покупки в России от готового товара надлежащего качества можно отказаться до передачи и в течение 7 дней после неё при сохранении товарного вида и потребительских свойств. Если при доставке покупателю письменно не предоставили порядок и сроки возврата, срок составляет 3 месяца. Для товара надлежащего качества, который по своим индивидуальным свойствам подходит исключительно этому покупателю, действует исключение. При недостатке изделия обратитесь к продавцу, укажите номер заказа и опишите дефект. Права покупателя при недостатках распространяются и на индивидуальный заказ.</p><a href="https://www.04.rospotrebnadzor.ru/index.php/consumer-information/faq/20755-06082026.html" target="_blank" rel="noopener">Разъяснение Роспотребнадзора</a>');
}
function payment() {return '<p><strong>Оплата наличными.</strong> Стоимость доставки уточнит менеджер. <a href="#/terms">Доставка, сборка и условия покупки</a></p>';}
async function upload(id,file,publish,name=file.name){
  if(file.size>7500000)throw new Error('Файл слишком большой. Лимит 7,5 МБ.');
  const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
  await api('/orders/'+id+'/docs',{name,mime:file.type || (file.name.endsWith('.glb')?'model/gltf-binary':''),base64:data,publish:publish?'1':'0'});
}
function custom(params) {
  if(user&&user.role!=='client'){page(title('Мебель на заказ')+panel('Вы вошли как сотрудник','<p>Заявки покупателей доступны в рабочем кабинете.</p>'+actions(btn('Открыть заказы','/account'))));return;}
  const pathname='/custom?'+params;
  if(!user){
    const links=actions(btn('Войти','/account?'+new URLSearchParams({next:pathname}))+btn('Создать аккаунт','/account?'+new URLSearchParams({next:pathname,register:'1'}),true));
    const accountPanel=panel('Разместить заказ','<p>Войдите или создайте аккаунт, чтобы отправить комплектацию на расчёт и следить за заказом.</p>'+links);
    page(title('Мебель на заказ')+'<div class="narrow">'+panel('Заявка на контакт','<p>Оставьте контакты, и менеджер свяжется с вами.</p><form id="callback" class="fields">'+field('Телефон','phone','','tel','required maxlength="30" autocomplete="tel"')+field('Email','email','','email','required maxlength="160" autocomplete="email"')+area('Комментарий (по желанию)','comment','',3,'maxlength="2000"')+'<div>'+submit('Попросить связаться')+'</div></form>')+accountPanel+'</div>');
    const token=crypto.randomUUID();
    handle(main.querySelector('#callback'),async form=>{await api('/contact-requests',{...formData(form),token});if(form.isConnected)page(title('Заявка отправлена')+'<div class="narrow"><p role="status">Менеджер получил ваши контакты и свяжется с вами.</p>'+accountPanel+'</div>');});
    return;
  }
  page(title('Мебель на заказ')+'<div class="narrow">'+panel('Заявка на расчёт','<p>Выберите изделие. Если размеры пока неизвестны, выберите «Требуется замер».</p><form id="request" class="fields form-actions">'+field('Изделие','title',params.get('title')||'','text','required maxlength="150" placeholder="Например, шкаф в прихожую"')+(!params.get('note')||['w','h','d'].some(k=>params.has(k))?'<div class="fields three">'+[['w','Ширина'],['h','Высота'],['d','Глубина']].map(([k,label])=>field(label+', мм',k,params.get(k)||'','number','min="1" max="20000"')).join('')+'</div>':'')+area('Пожелания и комплектация','note',params.get('note')||'',5,'maxlength="4000"')+field('Телефон или email','contact',user.email,'text','required maxlength="180"')+field('Фото или эскиз','file','','file','accept=".pdf,.jpg,.jpeg,.png"')+payment()+actions(submit('Отправить заявку'))+'</form>')+'</div>');
  handle(document.querySelector('#request'),async form=>{
    const d=formData(form);
    const sizes=[['w','Ширина'],['h','Высота'],['d','Глубина']].filter(([k])=>d[k]).map(([k,label])=>label+' '+d[k]+' мм');
    const {id}=await api('/orders',{title:d.title,contact:d.contact,note:[...sizes,d.note].filter(Boolean).join(' · '),kind:'custom'});
    if(d.file.size && id) {
      try{await upload(id,d.file,false);}catch(error){toast('Заявка сохранена. '+error.message);navigate('/order/'+id);return;}
    }
    toast('Заявка отправлена');navigate('/order/'+id);
  });
}
function basket() {
  const lines=cart.flatMap(line=>{
    const p=products.find(product=>product.variants.some(v=>v.id===line.variant));
    const v=p?.variants.find(variant=>variant.id===line.variant);
    return p?[{...line,p,v}]:[];
  });
  if(!lines.length){page(title('Корзина')+'<p>Корзина пока пуста.</p>'+actions(btn('Перейти в каталог','/catalog')));return;}
  const list=lines.map(({p,v,qty})=>'<li class="wide-row"><div><a href="#'+productPage(p.id)+'">'+esc(p.name)+'</a><br><small>'+esc(v.face+' · '+v.color+' · '+v.w+' × '+v.h+' × '+v.d+' мм')+'</small></div><div><strong>'+money(p.price*qty)+'</strong> <div class="qty"><button aria-label="Уменьшить количество" data-step="-1" data-id="'+esc(v.id)+'" '+(qty<=1?'disabled':'')+'>−</button> '+qty+' шт. <button aria-label="Увеличить количество" data-step="1" data-id="'+esc(v.id)+'" '+(qty>=Math.min(99,Number(v.stock))?'disabled':'')+'>+</button> <button class="quiet" data-remove="'+esc(v.id)+'">Удалить</button></div>'+(qty>Number(v.stock)?'<small>Доступно '+Number(v.stock)+' шт. Измените количество.</small>':'')+'</div></li>').join('');
  const total=lines.reduce((sum,line)=>sum+line.p.price*line.qty,0);
  page(title('Корзина')+'<div class="narrow">'+panel('Ваши товары','<ul class="list">'+list+'</ul><p class="price">Итого '+money(total)+'</p>')+panel('Оформление','<p>Менеджер проверит наличие и зарезервирует товар при подтверждении заказа.</p>'+(user?.role==='client'?'<form id="checkout" class="fields">'+field('Телефон или email','contact',user.email,'text','required maxlength="180"')+area('Комментарий','note','',3,'maxlength="4000"')+payment()+'<div>'+submit('Оформить заказ')+'</div></form>':signInPrompt('/cart')))+'</div>');
  main.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{cart=cart.filter(l=>l.variant!==b.dataset.remove);saveCart();basket();});
  main.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>{
    const line=cart.find(l=>l.variant===b.dataset.id);
    line.qty+=Number(b.dataset.step);saveCart();basket();
  });
  const checkout=main.querySelector('#checkout');
  if(checkout && lines.some(l=>l.qty>Number(l.v.stock)))checkout.querySelector('[type=submit]').disabled=true;
  handle(document.querySelector('#checkout'),async form=>{
    const d=formData(form);
    const {id}=await api('/orders',{kind:'ready',contact:d.contact,note:d.note,items:lines.map(({variant,qty})=>({variant,qty}))});
    cart=[];saveCart();toast('Заказ оформлен');navigate('/order/'+id);
  });
}
function login(params,register=false) {
  page(title(register?'Создать кабинет':'Личный кабинет')+'<div class="narrow">'+panel(register?'Регистрация':'Вход','<form id="auth" class="fields">'+(register?field('Имя','name','','text','required autocomplete="name"'):'')+field('Email','email','','email','required autocomplete="email"')+field('Пароль','password','','password','required '+(register?'minlength="8" autocomplete="new-password"':'autocomplete="current-password"'))+'<div>'+submit(register?'Зарегистрироваться':'Войти')+' <button type="button" id="auth-switch" class="quiet">'+(register?'Уже есть аккаунт':'Зарегистрироваться')+'</button></div></form>')+(demoAccess?panel('Демонстрационный доступ','<p>Проверьте сайт под любой из четырёх ролей.</p><div class="actions">'+Object.entries(roleNames).map(([key,label])=>'<button class="button secondary" type="button" data-demo="'+key+'">'+label+'</button>').join('')+'</div>'):'')+'</div>');
  const signed=async()=>{
    user=await api('/me');
    const next=params.get('next');
    if(next?.startsWith('/') && !next.startsWith('//') && user.role==='client')navigate(next);else route();
  };
  handle(document.querySelector('#auth'),async form=>{await api(register?'/register':'/login',formData(form));await signed();});
  document.querySelector('#auth-switch').onclick=()=>login(params,!register);
  main.querySelectorAll('[data-demo]').forEach(button=>button.onclick=async()=>{
    button.disabled=true;
    try{await api('/login',{email:button.dataset.demo+'@mebelero.test',password:'mebelero-demo'});await signed();}
    catch(error){toast(error.message);button.disabled=false;}
  });
}
function clientProfile(anchor,data){
  const p=data.profile;
  const numbers=data.orders.map(o=>'<a href="#/order/'+o.id+'">'+orderNumber(o.id)+'</a>').join(' · ')||'Заказов пока нет';
  const history=data.history.map(h=>'<li><small>'+esc(h.created)+' UTC · '+esc(h.actor)+'</small><p>'+esc(h.field)+': '+esc(h.before||'пусто')+' → '+esc(h.after||'пусто')+'</p></li>').join('')||'<li>Изменений пока нет.</li>';
  anchor.insertAdjacentHTML('afterend',panel('Мои данные','<p>Номера заказов · '+numbers+'</p><details><summary>Редактировать профиль</summary><form id="client-profile" class="fields">'+field('Имя','name',p.name,'text','required maxlength="120"')+field('Email для входа','email',p.email,'email','required maxlength="160"')+field('Телефон','phone',p.phone,'tel','maxlength="30"')+field('Адрес','address',p.address,'text','maxlength="400" autocomplete="street-address"')+field('Текущий пароль для смены email','password','','password','autocomplete="current-password"')+'<div>'+submit('Сохранить изменения')+'</div></form></details><details><summary>История личных данных</summary><ul class="list">'+history+'</ul></details>'));
  handle(main.querySelector('#client-profile'),async form=>{await api('/profile',formData(form));user=await api('/me');toast('Личные данные сохранены');await route();});
}
async function analytics(params,ticket){
  const d=await api('/admin/analytics');if(ticket!==renderId)return;
  const overdueOnly=params.get('overdue')==='1';
  const table=(labels,rows)=>'<div class="table-wrap"><table><thead><tr>'+labels.map(l=>'<th>'+l+'</th>').join('')+'</tr></thead><tbody>'+rows.map(cells=>'<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  const worker=r=>esc(r.name)+'<br><small>'+esc(r.email)+'</small>';
  const duration=s=>{const min=Math.floor(Number(s)/60),h=Math.floor(min/60);return h>=24?Math.floor(h/24)+' д. '+h%24+' ч.':h?h+' ч. '+min%60+' мин.':min+' мин.';};
  const overdue=r=>r.status==='new'&&Number(r.seconds)>86400;
  const metric=params.get('metric'),uid=params.get('uid');
  const metricKeys={manager:'manager_id',managerActive:'manager_id',techActive:'tech_id',produced:'producer_id'};
  const selected=Object.hasOwn(metricKeys,metric)?(metric.startsWith('manager')?d.managers:d.techs).find(person=>person.id===uid):null;
  const records=d.orders.filter(r=>(!overdueOnly||overdue(r))&&(!selected||(r[metricKeys[metric]]===uid&&(!metric.endsWith('Active')||!['complete','cancelled'].includes(r.status))))).sort((a,b)=>Number(b.seconds)-Number(a.seconds));
  const countLink=(r,key,n)=>'<a href="#/analytics?metric='+key+'&amp;uid='+r.id+'">'+n+'</a>';
  const metricTitle={manager:'Все назначенные заказы',managerActive:'Назначенные заказы в работе',techActive:'Назначенные заказы в работе',produced:'Переданы в производство'};
  const groups=Object.entries(stages).map(([k,label])=>[esc(label),String(d.orders.filter(o=>o.status===k).length)]);
  const byManager=table(['Менеджер','Всего назначено','В работе'],d.managers.map(r=>[worker(r),countLink(r,'manager',r.total),countLink(r,'managerActive',r.active)]));
  const byTech=table(['Технолог','Сейчас в работе','Лично передал в производство'],d.techs.map(r=>[worker(r),countLink(r,'techActive',r.active),countLink(r,'produced',r.produced)]));
  const rows=records.map(r=>['<a href="#/order/'+r.id+'">'+orderNumber(r.id)+' · '+esc(r.title)+'</a>',esc(stages[r.status]),esc(r.manager||'—'),esc(r.tech||'—'),esc(r.since)+' UTC',(overdue(r)?'<strong>Больше суток</strong><br>':'')+duration(r.seconds)]);
  page(title('Аналитика заказов',['/office','Общая панель'])+actions(btn('Все заказы · '+d.orders.length,'/analytics',overdueOnly)+btn('Новые старше суток · '+d.orders.filter(overdue).length,'/analytics?overdue=1',!overdueOnly))+
    panel(selected?esc(selected.name)+' · '+metricTitle[metric]:overdueOnly?'Новые без обработки больше суток':'Время в текущем статусе',rows.length?table(['Заказ','Статус','Менеджер','Технолог','Начало этапа','Прошло'],rows):'<p>Таких заказов пока нет.</p>')+
    panel('Нагрузка менеджеров',byManager)+panel('Работа технологов',byTech+(Number(d.unknown)?'<p>Прошли производство, но автор передачи не сохранился: '+d.unknown+'</p>':''))+panel('Количество по статусам',table(['Статус','Заказов'],groups)));
}
async function office(params,ticket){
  const pageNo=Math.max(1,Number(params.get('page'))||1);
  if(params.get('tab')==='orders'){
    const stage=params.get('status')||'',url='/office?tab=orders&status='+encodeURIComponent(stage);
    const result=await api('/office/orders?'+new URLSearchParams({status:stage,page:pageNo}));if(ticket!==renderId)return;
    const list=result.rows.map(o=>'<li class="wide-row">'+(o.can_open==='1'?'<a href="#/order/'+o.id+'">'+orderNumber(o.id)+' · '+esc(o.title)+'</a>':'<span>'+orderNumber(o.id)+' · '+esc(o.title)+'</span>')+status(o.status)+'</li>').join('');
    page(title(stage?'Заказы · '+esc(stages[stage]||stage):'Все заказы',['/office','К сводке'])+panel('Заказов: '+Number(result.total),'<ul class="list">'+(list||'<li>Заказов на этом этапе пока нет.</li>')+'</ul>'+actions((pageNo>1?btn('Назад',url+'&page='+(pageNo-1),true):'')+(pageNo*50<Number(result.total)?btn('Далее',url+'&page='+(pageNo+1),true):''))));return;
  }
  const data=await api('/office?page='+pageNo);if(ticket!==renderId)return;
  const section=params.get('tab')||'summary';
  const tabs=actions([['summary','Сводка'],['clients','База клиентов'],['audit','Журнал изменений']].map(([id,label])=>btn(label,'/office?tab='+id,section!==id)).join(''));
  const counts=Object.fromEntries(data.counts.map(row=>[row.status,Number(row.n)]));
  let body='';
  if(section==='clients'){
    body=panel('База клиентов','<div class="table-wrap"><table><thead><tr>'+['Клиент','Email','Телефон','Адрес','Номера заказов'].map(t=>'<th>'+t+'</th>').join('')+'</tr></thead><tbody>'+data.clients.map(c=>'<tr><td>'+esc(c.name)+'</td><td>'+esc(c.email)+'</td><td>'+esc(c.phone||'—')+'</td><td>'+esc(c.address||'—')+'</td><td>'+String(c.orders||'').split(',').filter(Boolean).map(orderNumber).join(', ')+'</td></tr>').join('')+'</tbody></table></div>');
  }else if(section==='audit'){
    body=panel('Журнал изменений по всем заказам','<ol class="list">'+(data.logs.map(l=>'<li><small>'+esc(l.created)+' UTC</small><p>Автор · '+esc(l.actor||'ранее не сохранялся')+'<br>IP · '+esc(l.ip||(l.actor==='Система'?'системное событие':'ранее не записан'))+'</p><p><strong>'+orderNumber(l.order_id)+' · '+esc(l.title)+'</strong></p><p>'+esc(l.detail)+(l.status?' · '+esc(stages[l.status]||l.status):'')+'</p></li>').join('')||'<li>Записей пока нет</li>')+'</ol>'+actions((pageNo>1?btn('Новее','/office?tab=audit&page='+(pageNo-1),true):'')+(pageNo*50<Number(data.total)?btn('Старше','/office?tab=audit&page='+(pageNo+1),true):'')));
  }else{
    const total=Object.values(counts).reduce((a,b)=>a+b,0);
    body=panel('Заказы по статусам','<p><a href="#/office?tab=orders">Всего заказов · '+total+'</a></p><div class="category-grid">'+Object.entries(stages).map(([key,label])=>'<a class="panel category-card" href="#/office?tab=orders&amp;status='+key+'"><small>'+esc(label)+'</small><h2>'+(counts[key]||0)+'</h2></a>').join('')+'</div>');
  }
  page(title('Общая панель',['/account','Рабочий кабинет'])+tabs+(user.role==='admin'?actions(btn('Аналитика заказов','/analytics')):'')+body);
}
let inboxSequence=0;
const storeTitle=document.title;
async function refreshMentions(){
  const seq=++inboxSequence,banner=document.querySelector('#mention-alert');
  const late=document.querySelector('#overdue-alert');
  if(user?.role!=='admin'){late.hidden=true;late.textContent='';}
  if(!user||user.role==='client'){banner.hidden=true;banner.textContent='';document.title=storeTitle;return;}
  const owner=user.id;
  try{
    const [items,outstanding]=await Promise.all([api('/notifications'),user.role==='admin'?api('/admin/overdue'):Promise.resolve([])]);
    if(seq!==inboxSequence||user?.id!==owner)return;
    late.hidden=!outstanding.length;
    if(outstanding.length){const msg='Новые заказы ждут больше 24 часов · '+outstanding.length+'. Посмотреть';if(late.textContent!==msg){const link=document.createElement('a');link.href='#/analytics?overdue=1';link.textContent=msg;late.replaceChildren(link);}}
    banner.hidden=!items.length;
    document.title=items.length?'('+items.length+') Вас упомянули · '+storeTitle:storeTitle;
    const label='Вас упомянули в комментариях · '+items.length+'. Открыть уведомления';
    if(items.length&&banner.textContent!==label){const link=document.createElement('a');link.href='#/notifications';link.textContent=label;banner.replaceChildren(link);}
    if(location.hash==='#/notifications'&&main.querySelector('#inbox-items'))renderInbox(items);
  }catch{}
}
function renderInbox(items){
  const list=main.querySelector('#inbox-items');
  const html=items.map(n=>'<li><strong>'+esc(n.name)+' упоминает вас</strong> · <small>'+esc(n.created)+' UTC</small><p>'+(n.can_open==='1'?btn('К комментарию · '+orderNumber(n.order_id),'/order/'+n.order_id+'?comment='+n.id,true):'Для просмотра заказа требуется назначение администратором.')+'</p><button class="quiet" data-ack="'+n.id+'">Отметить уведомление прочитанным</button></li>').join('')||'<li>Непрочитанных упоминаний нет.</li>';
  if(list.dataset.content===html)return;
  list.dataset.content=html;list.innerHTML=html;
  list.querySelectorAll('[data-ack]').forEach(b=>b.onclick=async()=>{try{await api('/notifications',{comment:b.dataset.ack});await refreshMentions();}catch(e){toast(e.message);}});
}
setInterval(()=>{if(!document.hidden)refreshMentions();},10000);
window.addEventListener('focus',refreshMentions);
async function account(params,ticket) {
  if(!user){login(params,params.get('register')==='1');return;}
  let mode=user.role==='client'?'list':sessionStorage.getItem('orders-view')||'board', pageNo=1, requestNo=0, timer;
  const personal=user.role==='client'?await api('/profile'):null;
  if(ticket!==renderId)return;
  const staff=user.role!=='client';
  const choices=staff?await api('/order-filters'):null;
  if(ticket!==renderId)return;
  const dropdown=(label,key,pairs)=>'<label class="field">'+label+'<select name="'+key+'"><option value="">Все</option>'+pairs.map(([k,v])=>'<option value="'+esc(k)+'">'+esc(v)+'</option>').join('')+'</select></label>';
  const staffSelect=role=>choices.people.filter(p=>p.role===role).map(p=>[p.id,p.name+' · '+p.email]);
  const kinds={ready:'Из каталога',custom:'На заказ',contact:'Заявка на контакт'};
  const filters=staff?'<form id="order-filters" class="order-filters"><div class="fields two">'+field('Номер или название','q','','search','maxlength="100"')+dropdown('Этап','status',Object.entries(stages))+dropdown('Тип заказа','kind',Object.entries(kinds))+dropdown('Оплата','paid',[[1,'Оплачен'],[0,'Без отметки об оплате']])+dropdown('Менеджер','manager',staffSelect('manager'))+dropdown('Технолог','tech',staffSelect('tech'))+field('Создан с (UTC)','from','','date')+field('Создан по (UTC)','to','','date')+dropdown('Внутренняя метка','tag',choices.tags.map(t=>[t.normalized,t.label]))+'</div><div class="actions"><button type="reset" class="button secondary">Сбросить фильтры</button><button type="button" class="button" id="export-orders">Скачать CSV</button></div></form>':'';
  page(title(staff?'Рабочий кабинет':'Личный кабинет')+'<div class="panel wide-row"><div><strong>'+esc(user.name)+'</strong><p class="muted">'+esc(user.email)+' · '+roleNames[user.role]+'</p></div><div>'+(staff?btn('Уведомления','/notifications',true)+' ':'')+(staff?btn('Описание процессов и инструкции','/guide',true)+' ':'')+(['admin','manager'].includes(user.role)?btn('Общая панель','/office')+' ':'')+(user.role==='admin'?btn('Аналитика заказов','/analytics')+' '+btn('Управление','/admin',true)+' '+btn('Черновики изделий','/drafts',true):user.role==='tech'?btn('Мои изделия','/drafts',true)+' '+btn('Создать изделие','/drafts/new'):'')+' <button id="sign-out" class="quiet">Выйти</button></div></div>'+panel(staff?'Заказы':'Мои заказы',(staff?'<div class="actions board-switch"><button class="button secondary" data-mode="board">Все заказы</button><button class="button secondary" data-mode="list">Поиск заказов</button></div>':'')+filters+'<div id="orders-list" aria-live="polite"></div>'));
  const switcher=main.querySelector('.board-switch');
  if(['manager','tech'].includes(user.role))switcher.querySelector('[data-mode=board]').insertAdjacentHTML('afterend','<button class="button secondary" data-mode="mine">Мои заказы</button>');
  else if(mode==='mine')mode=staff?'board':'list';
  if(user.role==='manager')switcher.insertAdjacentHTML('beforeend','<button class="button secondary" data-mode="tasks">Требуют моего действия</button>');
  else if(mode==='tasks')mode=staff?'board':'list';
  const results=main.querySelector('#orders-list');
  const profile=main.querySelector('#sign-out').closest('.panel');
  if(personal)clientProfile(profile,personal);else profile.insertAdjacentHTML('afterend','<details class="panel"><summary>Мой телефон</summary><form id="my-phone" class="fields">'+field('Контактный телефон','phone',user.phone,'tel','maxlength="30" autocomplete="tel"')+'<div>'+submit('Сохранить телефон')+'</div></form></details>');
  handle(main.querySelector('#my-phone'),async form=>{const phone=form.elements.phone.value.trim();await api('/me/phone',{phone});user.phone=phone;toast('Телефон сохранён');});
  const card=o=>'<a class="board-card" href="#/order/'+o.id+'"><small>'+orderNumber(o.id)+' · '+(o.kind==='contact'?'Обращение гостя':o.kind==='ready'?'Из каталога':'На заказ')+'</small><strong>'+esc(o.title)+'</strong>'+(mode==='tasks'?'<strong>'+esc(o.kind==='contact'?'Связаться':o.kind==='ready'?'Подтвердить наличие':o.status==='revision'?'Исправить расчёт':'Подготовить расчёт')+'</strong>':'')+(Number(o.unread)>0?'<span class="unread-pill">Непрочитанные комментарии · '+Number(o.unread)+'</span>':'')+(staff?(o.kind==='contact'?['manager']:['client','manager','tech']).map(k=>'<small>'+roleNames[k]+' · '+esc(o[k+'_name']||'Не назначен')+'</small>').join('')+(o.tags?'<span class="order-tags">'+o.tags.split(String.fromCharCode(31)).map(t=>'<small class="pill">'+esc(t)+'</small>').join('')+'</span>':''):'')+(Number(o.amount)>0?'<span>'+money(o.amount)+'</span>':'')+'</a>';
  const form=main.querySelector('#order-filters');
  function searchQuery(){
    const query=new URLSearchParams({view:'search'});
    for(const [key,value] of new FormData(form))if(value.trim())query.set(key,value.trim());
    return query;
  }
  if(form){
    form.onsubmit=e=>e.preventDefault();
    const changed=()=>{clearTimeout(timer);requestNo++;pageNo=1;timer=setTimeout(refresh,180);};
    form.oninput=changed;
    form.onreset=changed;
    const download=form.querySelector('#export-orders');
    download.onclick=async()=>{
      download.disabled=true;
      try{
        const rows=await api('/orders?'+searchQuery());
        const withAmount=user.role!=='tech';
        const headers=['Номер','Название','Этап','Тип','Создан (UTC)','Клиент','Менеджер','Технолог','Метки','Оплата',...(withAmount?['Сумма, ₽']:[])];
        const cells=rows.map(o=>[orderNumber(o.id),o.title,stages[o.status],kinds[o.kind],o.created,o.client_name,o.manager_name,o.tech_name,(o.tags||'').split(String.fromCharCode(31)).join(', '),Number(o.paid)?'Оплачен':'Без отметки',...(withAmount?[o.amount]:[])]);
        const escapeCell=v=>{let value=String(v??'');if(/^\s*[=+@-]|^[\t\r\n]/.test(value))value="'"+value;return '"'+value.replaceAll('"','""')+'"';};
        const blob=new Blob(['\uFEFF',[headers,...cells].map(r=>r.map(escapeCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
        const url=URL.createObjectURL(blob), link=document.createElement('a');
        link.href=url;link.download='Заказы-'+new Date().toISOString().slice(0,10)+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
      }catch(e){toast(e.message);}finally{download.disabled=false;}
    };
  }
  const refresh=async()=>{
    const seq=++requestNo;
    if(form)form.hidden=mode!=='list';
    const query=staff?(mode==='list'?searchQuery():new URLSearchParams({view:mode})):new URLSearchParams();
    if(mode!=='board')query.set('page',pageNo);
    if(mode==='tasks')query.set('tasks','1');
    main.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
    try{
      const data=await api('/orders?'+query);
      if(seq!==requestNo || renderId!==ticket)return;
      if(mode==='board'){
        results.innerHTML='<p class="muted">Выполненные и отменённые заказы видны здесь месяц после закрытия. Позже их можно найти в поиске заказов.</p><div class="kanban">'+Object.entries(stages).map(([k,label])=>{
          const group=data.filter(o=>o.status===k);
          return '<section class="kanban-column"><h3>'+label+' <span>'+group.length+'</span></h3>'+(group.map(card).join('')||'<small class="muted">Нет заказов</small>')+'</section>';
        }).join('')+'</div>';
      }else{
        const pages=Math.max(1,Math.ceil(Number(data.total)/25));
        results.innerHTML=(staff?'<p>Найдено заказов · '+Number(data.total)+'</p>':'')+'<ul class="list">'+(data.rows.map(o=>'<li class="wide-row">'+card(o)+status(o.status)+'</li>').join('')||'<li>Заказы не найдены.</li>')+'</ul>'+(pages>1?'<div class="actions"><button data-page="-1" '+(pageNo===1?'disabled':'')+'>Назад</button> '+pageNo+' из '+pages+' <button data-page="1" '+(pageNo===pages?'disabled':'')+'>Далее</button></div>':'');
        results.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{pageNo+=Number(b.dataset.page);refresh();});
      }
    }catch(e){if(seq===requestNo)results.textContent=e.message;}
  };
  main.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;sessionStorage.setItem('orders-view',mode);pageNo=1;refresh();});
  await refresh();
  if(ticket!==renderId)return;
  if(staff){
    const poll=setInterval(()=>{if(ticket!==renderId){clearInterval(poll);return;}if(!document.hidden&&!results.contains(document.activeElement))refresh();},10000);
  }
  document.querySelector('#sign-out').onclick=async()=>{try{await api('/logout',{});user=null;route();}catch(error){toast(error.message);}};
}
function quoteTable(quote) {
  return '<div class="table-wrap"><table><thead><tr><th>Позиция</th><th>Кол-во</th><th>Сумма</th></tr></thead><tbody>'+quote.split('\n').filter(line=>line.trim()).map(line=>{
    const [name,qty,price]=line.split('|');
    return '<tr><td>'+esc(name)+'</td><td>'+esc(qty)+'</td><td>'+money(qty*price)+'</td></tr>';
  }).join('')+'</tbody></table></div>';
}
function lineEditor(kind,value) {
  const quote=kind==='quote', sep=quote?'|':'\t';
  const labels=quote?['Позиция','Количество, шт.','Цена, ₽']:['Деталь','Размеры, мм','Количество','Материал / отделка','Примечание к детали (в PDF)'];
  const rows=(value||'').split('\n').filter(Boolean);
  const row=line=>'<tr>'+labels.map((label,i)=>{
    const num=quote&&i>0,val=line.split(sep)[i]??(num&&i===1?'1':'');
    const key=quote?'position':['part','dimensions',null,'finish','comment'][i];
    if(!quote && i===2 && val && !/^\d+$/.test(val))return '<td><select aria-label="Количество">'+options([...new Set([val,...Array.from({length:99},(_,n)=>String(n+1))])],val)+'</select></td>';
    if(!num && key)return '<td>'+choiceControl(key,'cell',val,i===0,label)+requestButton(key)+'</td>';
    return '<td><input aria-label="'+label+'" value="'+esc(val)+'" '+(num?'type="number" step="1" min="'+(i===1?1:0)+'" max="'+(i===1?999:1000000)+'"':'type="number" min="1" step="1"')+' '+(quote||i===0?'required':'')+'></td>';
  }).join('')+(quote?'<td data-sum></td>':'')+'<td><button type="button" class="quiet" data-delete>Удалить</button></td></tr>';
  const html='<div class="table-wrap"><table class="line-editor"><thead><tr>'+labels.map(s=>'<th>'+s+'</th>').join('')+(quote?'<th>Сумма</th>':'')+'<th></th></tr></thead><tbody>'+(rows.length?rows:['']).map(row).join('')+'</tbody></table></div><div class="wide-row"><button class="quiet" type="button" data-add>Добавить строку</button><strong data-total></strong></div>';
  return {html,bind(form){
    if(!form)return;
    const body=form.querySelector('tbody');
    const totals=()=>{let total=0;for(const tr of body.rows){
      const inputs=tr.querySelectorAll('input,select');
      if(quote){const sum=Number(inputs[1].value)*Number(inputs[2].value);tr.querySelector('[data-sum]').textContent=money(sum);total+=sum;}
      tr.querySelector('[data-delete]').disabled=body.rows.length===1;
    }if(quote)form.querySelector('[data-total]').textContent='Итого '+money(total);};
    form.querySelector('[data-add]').onclick=()=>{body.insertAdjacentHTML('beforeend',row(''));totals();body.lastElementChild.querySelector('input,select').focus();};
    body.onclick=e=>{if(e.target.matches('[data-delete]')){e.target.closest('tr').remove();totals();}};
    form.oninput=totals;totals();
  },read:form=>[...form.querySelectorAll('tbody tr')].map(tr=>[...tr.querySelectorAll('input,select')].map(el=>{
    if(el.value.includes(sep))throw Error('Уберите разделитель из значения поля');return el.value.trim();
  }).join(sep)).join('\n')};
}
function showOrderTeam(host,o){
  const roles=o.kind==='contact'?['manager']:['client','manager','tech'];
  const people=roles.map(role=>{
    const slot=role==='client'?'owner':role;
    const person=o.participants.find(p=>p.id===o[slot]);
    if(!person)return '<article><h3>'+roleNames[role]+'</h3><p>Не назначен</p></article>';
    const contact=String(o.contact||'').trim();
    const orderPhone=role==='client' && /^\+?[0-9 ()-]{6,30}$/.test(contact) && contact.replace(/\D/g,'').length>=7?contact:'';
    const phoneLink=p=>'<a href="tel:'+esc(p.replace(/[^+0-9]/g,''))+'">'+esc(p)+'</a>';
    const edit=user.role==='admin'?'<details><summary>Изменить телефон профиля</summary><form class="fields" data-person="'+slot+'" data-uid="'+esc(person.id)+'">'+field('Телефон','phone',person.phone||'','tel','maxlength="30"')+submit('Сохранить')+'</form></details>':'';
    return '<article><small>'+roleNames[role]+'</small><h3>'+esc(person.name)+'</h3><a href="mailto:'+esc(encodeURIComponent(person.email))+'">'+esc(person.email)+'</a><div>Телефон · '+(person.phone?phoneLink(person.phone):orderPhone?phoneLink(orderPhone)+' (из заказа)':'не указан')+'</div>'+(person.phone && orderPhone && orderPhone!==person.phone?'<div>В заказе · '+phoneLink(orderPhone)+'</div>':'')+edit+'</article>';
  }).join('');
  const unread=o.comments.filter(c=>c.unread==='1');
  host.innerHTML=panel('Участники заказа','<div class="participants">'+people+'</div>')+panel('Метки','<p class="muted">Внутренняя информация команды. Клиенту не видна.</p><div class="order-tags">'+o.tags.map(t=>'<span class="pill">'+esc(t.label)+' <button type="button" class="quiet" data-remove-tag="'+esc(t.label)+'" aria-label="Удалить метку '+esc(t.label)+'">×</button></span>').join('')+'</div><form data-tags class="fields">'+field('Новая метка','label','','text','required maxlength="80"')+'<div>'+submit('Добавить метку')+'</div></form>')+panel('Комментарии команды','<p class="muted">Внутренняя переписка команды. Для упоминания введите @ и имя или email.</p>'+(unread.length?'<button type="button" class="button secondary" data-read>Отметить комментарии прочитанными · '+unread.length+'</button>':'')+'<form data-comment class="fields">'+area('Комментарий','body','',3,'required maxlength="4000"')+'<div>'+submit('Оставить комментарий')+'</div></form><ul class="list">'+(o.comments.map(c=>'<li tabindex="-1" id="comment-'+c.id+'">'+(c.unread==='1'?'<span class="unread-pill">Новое</span> ':'')+'<strong>'+esc(c.name)+'</strong> · '+esc(roleNames[c.role])+' <small>'+esc(c.created)+' UTC</small><p class="pre">'+esc(c.body)+'</p></li>').join('')||'<li>Комментариев пока нет.</li>')+'</ul>');
  const base='/orders/'+o.id;
  const reload=async()=>{const fresh=await api(base);if(host.isConnected)showOrderTeam(host,fresh);};
  host.querySelectorAll('[data-person]').forEach(form=>handle(form,async()=>{await api(base+'/phone',{slot:form.dataset.person,uid:form.dataset.uid,phone:form.elements.phone.value});if(form.dataset.uid===user.id)user.phone=form.elements.phone.value;await reload();}));
  handle(host.querySelector('[data-tags]'),async form=>{await api(base+'/tags',{action:'add',label:form.elements.label.value});await reload();});
  host.querySelectorAll('[data-remove-tag]').forEach(b=>b.onclick=async()=>{try{await api(base+'/tags',{action:'remove',label:b.dataset.removeTag});await reload();}catch(e){toast(e.message);}});
  const form=host.querySelector('[data-comment]'),input=form.elements.body, suggestions=document.createElement('div');
  suggestions.className='mention-choices';suggestions.hidden=true;input.closest('label').after(suggestions);
  const picker=document.createElement('button');
  picker.type='button';picker.className='button secondary';picker.textContent='@ Упомянуть сотрудника';
  input.closest('label').before(picker);
  suggestions.id='mention-suggestions';picker.setAttribute('aria-controls',suggestions.id);
  input.placeholder='Введите @ и начните набирать имя, фамилию или email';
  const suggest=()=>{
    const prefix=input.value.slice(0,input.selectionStart);
    const match=/(?:^|\s)@((?:(?!\s@)[^\n]){0,100})$/.exec(prefix);
    const query=match?.[1].toLocaleLowerCase().trim()||'';
    const hits=match?o.mentionable.filter(p=>(p.name+' '+p.email).toLocaleLowerCase().includes(query)).slice(0,10):[];
    suggestions.hidden=!match;
    suggestions.innerHTML=hits.map((p,i)=>'<button class="button secondary" type="button" data-pick="'+i+'">'+esc(p.name)+' · '+esc(p.email)+'</button>').join('')||'<small>Совпадений нет. Проверьте имя или email.</small>';
    const end=input.selectionStart;
    suggestions.querySelectorAll('button').forEach(b=>b.onclick=()=>{const who=hits[Number(b.dataset.pick)];input.setRangeText('@'+who.email+' ',end-match[1].length-1,end,'end');suggestions.hidden=true;input.focus();});
  };
  picker.onclick=()=>{
    const before=input.value.slice(0,input.selectionStart);
    if(!/(?:^|\s)@$/.test(before))input.setRangeText((before&&!/\s$/.test(before)?' ':'')+'@',input.selectionStart,input.selectionEnd,'end');
    input.focus();suggest();
  };
  input.oninput=suggest;input.onkeydown=e=>{if(e.key==='Escape')suggestions.hidden=true;if(e.key==='ArrowDown'&&!suggestions.hidden){e.preventDefault();suggestions.querySelector('button')?.focus();}};
  host.querySelector('[data-read]')?.addEventListener('click',async e=>{try{await api(base+'/read-comments',{through:o.comments[0].id});e.target.remove();host.querySelectorAll('.unread-pill').forEach(p=>p.remove());await refreshMentions();}catch(err){toast(err.message);}});
  const focusId=new URLSearchParams(location.hash.split('?')[1]).get('comment');
  if(focusId && /^\d+$/.test(focusId)){const target=host.querySelector('#comment-'+focusId);target?.focus();}
  const token=crypto.randomUUID();
  handle(host.querySelector('[data-comment]'),async form=>{await api(base+'/comments',{body:form.elements.body.value,token});await reload();});
}
function compareSpecs(before,after){
  const rows=text=>text.split('\n').filter(Boolean).map(line=>line.split('\t'));
  const oldRows=rows(before),newRows=rows(after),remaining=[],changes=[];
  // Match unchanged duplicates first so a reordered line does not appear edited.
  for(const row of newRows){
    const i=oldRows.findIndex(old=>old.join('\t')===row.join('\t'));
    if(i<0)remaining.push(row);else oldRows.splice(i,1);
  }
  const fields=['Деталь','Размеры, мм','Количество','Материал / отделка','Примечание'];
  const describe=row=>row.filter(Boolean).join(' · ');
  for(const row of remaining){
    const i=oldRows.findIndex(old=>old[0]===row[0]);
    if(i<0){changes.push('Добавлено: '+describe(row));continue;}
    const old=oldRows.splice(i,1)[0];
    fields.forEach((label,n)=>{if((old[n]||'')!==(row[n]||''))changes.push(row[0]+' · '+label+': '+(old[n]||'пусто')+' → '+(row[n]||'пусто'));});
  }
  oldRows.forEach(row=>changes.push('Удалено: '+describe(row)));
  return changes;
}
function bindSpecReview(o,editor){
  const form=main.querySelector('#spec');
  if(form){
    const send=main.querySelector('[data-action=production]');
    const report=form.querySelector('[data-issues]');
    const inputs=tr=>tr.querySelectorAll('input,select');
    const checkButton=form.querySelector('[data-check]');
    let changeNo=0;
    const display=issues=>{
      report.replaceChildren();
      form.querySelectorAll('.cell-issue').forEach(el=>el.remove());
      form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
      if(!issues.length){report.textContent='Обязательные поля заполнены.';return;}
      for(const issue of issues){
        const tr=form.querySelector('tbody').rows[issue.row];if(!tr)continue;
        const cell=inputs(tr)[issue.column];cell.setAttribute('aria-invalid','true');
        const hint=document.createElement('small');hint.className='cell-issue';hint.textContent=issue.message;cell.after(hint);
        const jump=document.createElement('button');jump.type='button';jump.className='quiet';
        jump.textContent='Строка '+(issue.row+1)+' · '+(inputs(tr)[0].value||'Деталь')+' — '+issue.message;
        jump.onclick=()=>cell.focus();report.append(jump);
      }
    };
    const dirty=()=>{changeNo++;display([]);report.textContent='Проверьте и сохраните изменения перед передачей в производство.';if(send)send.disabled=true;};
    form.addEventListener('input',dirty);
    form.addEventListener('click',e=>{if(e.target.closest('[data-add],[data-delete]'))dirty();});
    checkButton.onclick=async()=>{const seq=changeNo;try{const issues=await api('/orders/'+o.id+'/spec-check',{spec:editor.read(form)});if(seq===changeNo)display(issues);}catch(e){toast(e.message);}};
    display(o.spec_issues||[]);if(send&&o.spec_issues?.length)send.disabled=true;
  }
  const box=main.querySelector('#spec-compare');
  if(box){
    const versions=o.spec_versions;
    const render=()=>{
      const find=name=>versions.find(v=>v.id===box.querySelector('[name='+name+']').value).value;
      const diff=compareSpecs(find('before'),find('after'));
      box.querySelector('ul').innerHTML=diff.length?diff.map(d=>'<li>'+esc(d)+'</li>').join(''):'<li>Состав и параметры совпадают.</li>';
    };
    box.onchange=render;render();
  }
}
async function order(id,ticket) {
  if(!user){login(new URLSearchParams({next:'/order/'+id}));return;}
  const o=await api('/orders/'+id);
  if(ticket!==renderId)return;
  const manager=['manager','admin'].includes(user.role), tech=user.role==='tech', client=user.role==='client';
  const reachable=new Set(['new',o.status]);
  for(const rule of o.workflow)if(rule.kind===o.kind)for(const key of [...rule.from,rule.target])reachable.add(key);
  for(const rule of o.workflow)if(rule.from.some(key=>reachable.has(key)))reachable.add(rule.target);
  const scheme='<details class="guide-topic stage-map"><summary>'+status(o.status)+' Схема статусов и роли</summary><div><ol class="list">'+Object.entries(stages).filter(([key])=>reachable.has(key)).map(([key,label])=>{
    const rules=o.workflow.filter(r=>r.from.includes(key));
    return '<li><strong>'+esc(label)+'</strong>'+(key===o.status?' · текущий этап':'')+(rules.length?'<ul>'+rules.map(r=>'<li>'+esc(roleNames[r.role])+' · '+esc(r.label)+' → '+esc(stages[r.target])+'</li>').join('')+'</ul>':'<p>Конечный этап</p>')+'</li>';
  }).join('')+'</ol></div></details>';
  if(o.kind==='contact'){
    const g=o.guest;
    const buttons=o.actions.map(r=>'<button type="button" class="button secondary" data-lead-action="'+r.action+'">'+esc(r.label)+'</button>').join('');
    page(title(orderNumber(id)+' · Заявка на контакт',['/account','Все заказы'])+panel('Обращение гостя',scheme+'<p>Телефон · <a href="tel:'+esc(g.phone.replace(/[^+0-9]/g,''))+'">'+esc(g.phone)+'</a></p><p>Email · <a href="mailto:'+esc(g.email)+'">'+esc(g.email)+'</a></p><p class="pre">Комментарий посетителя · '+esc(o.note||'не указан')+'</p>'+(o.actions.some(r=>r.action==='cancel')?choiceField('Причина отмены','reason','reason','',true):'')+actions(buttons))+'<div id="team-work"></div>');
    showOrderTeam(main.querySelector('#team-work'),o);
    main.querySelectorAll('[data-lead-action]').forEach(b=>b.onclick=async()=>{
      const action=b.dataset.leadAction,reason=main.querySelector('[name=reason]');
      if(action==='cancel'&&!reason.reportValidity())return;
      try{b.disabled=true;await api('/orders/'+id,{action,version:o.version,reason:reason?.value});await route();}catch(e){toast(e.message);b.disabled=false;}
    });return;
  }
  const custom=o.kind==='custom', s=o.status;
  const available=[];
  const add=(label,action)=>available.push('<button type="button" class="button secondary" data-action="'+action+'">'+label+'</button>');
  o.actions.filter(rule=>rule.action!=='quote').forEach(rule=>add(esc(rule.label)+(rule.from.length===1 && rule.from[0]===rule.target?'':' → '+esc(stages[rule.target])),rule.action));
  if(o.actions.some(r=>r.action==='quote'))available.unshift('<button type="button" class="button secondary" id="jump-quote">Перейти к расчёту → Расчёт готов</button>');
  if(tech && s==='review' && !o.actions.some(r=>r.action==='production'))available.push('<button type="button" class="button secondary" id="jump-spec">Заполнить спецификацию для производства</button>');
  if(manager&&s!=='cancelled'&&o.paid==='0')add('Отметить оплату наличными','paid');

  const own=client?o.documents.filter(d=>d.uploader===user.id):[];
  const files=o.documents.filter(d=>!own.includes(d));
  const documents=files.filter(d=>!d.mime.startsWith('image/'));
  const pictures=files.filter(d=>d.mime.startsWith('image/'));
  const docHref=d=>'/api/orders/'+id+'/docs/'+d.id;
  const publish=d=>!client?'<button type="button" class="quiet" data-doc="'+d.id+'" data-published="'+(d.published==='1'?0:1)+'">'+(d.published==='1'?'Скрыть от клиента':'Опубликовать')+'</button>':'';
  const quoteForm=lineEditor('quote',o.quote), specForm=lineEditor('spec',o.spec);
  const changes=o.actions.some(rule=>rule.action==='quote')?'<form id="quote" class="fields">'+quoteForm.html+'<div>'+submit('Опубликовать расчёт')+'</div></form>':'';
  const spec=(manager||tech)&&custom?panel('Спецификация',['new','revision','quoted','review'].includes(s)?'<form id="spec" class="fields">'+specForm.html+'<div class="fields" data-issues aria-live="polite"></div><div><button type="button" class="button secondary" data-check>Проверить поля</button> '+submit('Сохранить спецификацию')+'</div></form>':'<p class="pre">'+esc(o.spec)+'</p>'):'';
  const uploadForm=!client || custom?'<form id="upload" class="fields form-actions">'+field('Добавить PDF, изображение или GLB','file','','file','required accept=".pdf,.png,.jpg,.jpeg,.glb"')+field('Название документа','name','','text','maxlength="120"')+(!client?'<label><input name="publish" type="checkbox" checked> Показать клиенту</label>':'')+'<div>'+submit('Загрузить')+'</div></form>':'';
  const assigned=o.staff?panel('Ответственные','<form id="assign" class="fields"><div class="fields two">'+['manager','tech'].map(role=>'<label class="field">'+roleNames[role]+'<select name="'+role+'">'+o.staff.filter(u=>u.role===role).map(u=>'<option value="'+u.id+'"'+(u.id===o[role]?' selected':'')+'>'+esc(u.name)+'</option>').join('')+'</select></label>').join('')+'</div><div>'+submit('Назначить')+'</div></form>'):'';
  page(title(orderNumber(id)+' · '+esc(o.title),['/account','К списку заказов'])+
    '<section class="panel">'+scheme+'<div class="wide-row">'+(o.amount>0?'<strong class="price">'+money(o.amount)+'</strong>':'')+'</div><p>Наличные · '+(o.paid==='1'?'Оплачено':'Ожидает оплаты')+'</p><p class="muted">'+esc(o.contact)+'</p><p class="pre">'+esc(o.note)+'</p>'+(o.actions.some(rule=>['revision','cancel'].includes(rule.action))?choiceField('Причина отмены или доработки','reason','reason','',true):'')+actions(available.join(''))+'</section>'+
    (o.participants?'<div id="team-work"></div>':'')+(o.lines.length?panel('Товары','<ul class="list">'+o.lines.map(l=>'<li>'+esc(l.name)+' · '+l.qty+' шт.<br><small>'+esc(l.config)+'</small></li>').join('')+'</ul>'):'')+
    (changes||o.quote?panel('Расчёт стоимости',(o.quote?quoteTable(o.quote):'')+changes):'')+spec+assigned+
    (pictures.length?panel('Визуализации','<div class="order-media">'+pictures.map(d=>'<div><a href="'+docHref(d)+'"><img src="'+docHref(d)+'" alt="'+esc(d.name)+'"></a>'+publish(d)+'</div>').join('')+'</div>'):'')+
    (own.length?panel('Ваши вложения','<ul class="list">'+own.map(d=>'<li><a href="'+docHref(d)+'" target="_blank" rel="noopener">'+esc(d.name)+'</a></li>').join('')+'</ul>'):'')+
    panel('Документы и 3D-модель','<ul class="list">'+(documents.map(d=>'<li class="wide-row"><a href="'+docHref(d)+'" target="_blank" rel="noopener">'+esc(d.name)+'</a>'+(d.sample==='1'?'<small>Демонстрационный образец · 25 000 ₽</small>':'')+publish(d)+'</li>').join('')||'<li>Файлы пока не добавлены.</li>')+'</ul>'+uploadForm)+
    panel('История заказа','<ul class="list">'+o.events.map(event=>'<li>'+status(event.status)+' '+esc(event.note)+' <small>'+esc(event.created)+'</small></li>').join('')+'</ul>')+
    (o.spec_versions?.length>1?panel('Сравнение спецификаций','<div id="spec-compare"><div class="fields two">'+select('Исходная версия','before',o.spec_versions.map(v=>v.id),o.spec_versions[1].id)+select('Сравнить с версией','after',o.spec_versions.map(v=>v.id),o.spec_versions[0].id)+'</div><ul class="list" aria-live="polite"></ul></div>'):'')+
    (o.revisions?.length?panel('Версии документов','<ul class="list">'+o.revisions.map(r=>'<li><a href="/api/orders/'+id+'/pdf/'+r.id+'" target="_blank" rel="noopener">'+(r.kind==='quote'?'Расчёт · '+money(r.amount):'Спецификация')+' · PDF</a> <small>Версия '+r.id+' · '+esc(r.created)+' · '+(o.revisions.find(v=>v.kind===r.kind).id===r.id?'Актуальная':'Архивная')+'</small></li>').join('')+'</ul>'):''));
  if(o.participants)showOrderTeam(main.querySelector('#team-work'),o);
  for(const [button,form] of [['#jump-quote','#quote'],['#jump-spec','#spec']]){
    const trigger=main.querySelector(button);if(trigger)trigger.onclick=()=>{const target=main.querySelector(form);target.scrollIntoView({block:'center'});target.querySelector('input,select,textarea,button')?.focus({preventScroll:true});};
  }
  const change=async(action,data={})=>{await api('/orders/'+id,{action,version:o.version,...data});toast('Заказ обновлён');await route();};
  quoteForm.bind(main.querySelector('#quote'));specForm.bind(main.querySelector('#spec'));bindSpecReview(o,specForm);
  handle(main.querySelector('#quote'),form=>change('quote',{quote:quoteForm.read(form)}));
  handle(main.querySelector('#spec'),form=>change('spec',{spec:specForm.read(form)}));
  handle(main.querySelector('#assign'),form=>change('assign',formData(form)));
  handle(main.querySelector('#upload'),async form=>{const d=formData(form);await upload(id,d.file,!!d.publish,d.name||d.file.name);toast('Файл загружен');await route();});
  main.querySelectorAll('[data-action]').forEach(button=>button.onclick=async()=>{
    const action=button.dataset.action, data={};
    if(['cancel','revision'].includes(action)){const reason=main.querySelector('[name=reason]');if(!reason.reportValidity())return;data.reason=reason.value;}
    button.disabled=true;
    try{await change(action,data);}catch(error){toast(error.message);button.disabled=false;}
  });
  main.querySelectorAll('[data-doc]').forEach(button=>button.onclick=async()=>{
    try{await api('/orders/'+id+'/docs/'+button.dataset.doc,{published:button.dataset.published});await route();}catch(error){toast(error.message);}
  });
}
async function encodeDraftAsset(payload, kind, file) {
  if(!file?.size)return;
  const limit=kind==='photo'?3000000:4500000;
  if(file.size>limit)throw new Error(kind==='photo'?'Фото должно быть не больше 3 МБ':'GLB должен быть не больше 4,5 МБ');
  payload[kind]=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
  payload[kind+'_mime']=kind==='model'?'model/gltf-binary':file.type;
}
async function drafts(id,ticket) {
  const technician=user?.role==='tech';
  if(!id){
    const entries=await api('/drafts');
    if(ticket!==renderId)return;
    const list=entries.map(d=>'<li class="wide-row"><a href="#/drafts/'+esc(d.id)+'">'+esc(d.name)+'</a><span class="muted">'+esc(d.author_name)+'</span><span class="pill">'+(d.product?'Опубликовано':'Черновик')+'</span></li>').join('');
    page(title(technician?'Мои изделия':'Черновики изделий',['/account','Рабочий кабинет'])+panel('Изделия','<ul class="list">'+(list||'<li>Черновиков пока нет.</li>')+'</ul>'+(technician?actions(btn('Создать изделие','/drafts/new')):'')));
    return;
  }
  const isNew=id==='new';
  if(isNew&&!technician){page(title('Создание доступно технологу'));return;}
  const d=isNew?{name:'',category:'Шкафы-купе',description:'',w:'1200',h:'2100',d:'600',doors:'2',sections:'2',design:'plain',layout:'1',finish:'Мокко',color:'Софт Светлый'}:await api('/drafts/'+encodeURIComponent(id));
  if(ticket!==renderId)return;
  const editing=technician&&!d.product;
  const media=(d.has_photo==='1'?'<img class="draft-photo" loading="lazy" src="/api/draft-media/'+esc(id)+'/photo" alt="Фото изделия">':'')+
    (d.has_model==='1'?'<a href="/api/draft-media/'+esc(id)+'/model">Скачать прикреплённую 3D-модель (GLB)</a>':'');
  const summary='<p>'+esc(d.category)+' · '+esc(d.w)+' × '+esc(d.h)+' × '+esc(d.d)+' мм</p><p>'+esc(d.description)+'</p><p>'+esc(draftDesigns.find(item=>item[0]===d.design)?.[1])+' · Дверей: '+esc(d.doors)+' · Секций: '+esc(d.sections)+'</p>';
  const layoutOptions=layouts.map((label,i)=>'<option value="'+i+'"'+(String(i)===d.layout?' selected':'')+'>'+label+'</option>').join('');
  const designOptions=draftDesigns.map(([value,label])=>'<option value="'+value+'"'+(value===d.design?' selected':'')+'>'+label+'</option>').join('');
  const form=editing?'<form id="draft-form" class="fields">'+field('Название','name',d.name,'text','required maxlength="100"')+field('Категория','category',d.category,'text','required maxlength="80"')+area('Описание','description',d.description,3,'required maxlength="600"')+
    '<div class="fields three">'+field('Ширина, мм','w',d.w,'number','required min="300" max="6000"')+field('Высота, мм','h',d.h,'number','required min="400" max="4000"')+field('Глубина, мм','d',d.d,'number','required min="250" max="1500"')+'</div><div class="fields two">'+field('Число дверей','doors',d.doors,'number','required min="1" max="6"')+field('Число секций','sections',d.sections,'number','required min="1" max="6"')+'</div>'+
    '<div class="fields two"><label class="field">Тип фасада<select name="design">'+designOptions+'</select></label><label class="field">Наполнение<select name="layout">'+layoutOptions+'</select></label></div>'+
    '<div class="fields two">'+choiceField('Цвет фасадов','color','color',d.color,true)+choiceField('Цвет корпуса','finish','finish',d.finish,true)+'</div>'+
    field('Фото JPEG или PNG · до 3 МБ','photo','','file','accept="image/jpeg,image/png"')+field('3D-модель GLB · до 4,5 МБ','model','','file','accept=".glb"')+'<div>'+submit('Сохранить черновик')+'</div></form>':
    summary+(d.product?actions(btn('Открыть товар','/product/'+d.product)):!technician?'<form id="draft-publish" class="fields form-actions">'+field('Цена, ₽','price','','number','required min="1" max="10000000"')+field('Остаток, шт.','stock','0','number','required min="0" max="9999"')+'<div>'+submit('Опубликовать')+'</div></form>':'');
  page(title(isNew?'Новое изделие':esc(d.name),['/drafts',technician?'Мои изделия':'Черновики изделий'])+
    '<div class="product-grid wardrobe-grid"><div class="product-visuals">'+panel('Предпросмотр','<div class="product-views"><button class="button secondary" type="button" id="draft-facade" aria-pressed="true">Фасад</button><button class="button secondary" type="button" id="draft-inside" aria-pressed="false">Внутри</button></div><div class="product-visual"><canvas width="630" height="495" aria-label="Автоматический эскиз изделия"></canvas></div>')+(media?panel('Прикреплённые файлы',media):'')+'</div>'+
    panel(editing?'Параметры изделия':d.product?'Опубликованное изделие':'Публикация в каталоге',form)+'</div>');
  const editForm=main.querySelector('#draft-form');
  let inside=false;
  const render=()=>{
    const input=editForm?formData(editForm):d;
    const bounded={...input};
    for(const [key,min,max] of [['w',300,6000],['h',400,4000],['d',250,1500],['doors',1,6],['sections',1,6]])
      bounded[key]=Math.min(max,Math.max(min,Math.floor(Number(input[key])||min)));
    const model=draftModel(bounded);
    drawWardrobe(main.querySelector('canvas'),{...bounded,layout:model.defaultLayout,profile:'Стандартный'},model,inside);
    main.querySelector('#draft-facade').setAttribute('aria-pressed',!inside);
    main.querySelector('#draft-inside').setAttribute('aria-pressed',inside);
  };
  main.querySelector('#draft-facade').onclick=()=>{inside=false;render();};
  main.querySelector('#draft-inside').onclick=()=>{inside=true;render();};
  editForm?.addEventListener('input',render);render();
  handle(editForm,async form=>{
    const data=formData(form), photoFile=data.photo, modelFile=data.model;
    delete data.photo;delete data.model;
    if(!isNew)data.version=d.version;
    await encodeDraftAsset(data,'photo',photoFile);
    await encodeDraftAsset(data,'model',modelFile);
    const result=await api(isNew?'/drafts':'/drafts/'+id,data);
    toast('Черновик сохранён');
    if(isNew)navigate('/drafts/'+result.id);else await route();
  });
  handle(main.querySelector('#draft-publish'),async form=>{
    await api('/drafts/'+id+'/publish',{...formData(form),version:d.version});
    products=await api('/products');
    toast('Изделие опубликовано');await route();
  });
}
async function admin(ticket) {
  const info=await api('/admin');
  if(ticket!==renderId)return;
  const variantFields='<div class="fields three">'+field('Фасад','face','Гладкий','text','required')+field('Цвет','color','Кашемир','text','required')+field('Отделка','finish','Дуб','text','required')+'</div><div class="fields three">'+field('Ширина, мм','w','800','number','min="100" max="6000" required')+field('Высота, мм','h','2000','number','min="100" max="4000" required')+field('Глубина, мм','d','550','number','min="100" max="3000" required')+'</div>'+field('Доступно, шт.','stock','0','number','min="0" max="9999" required');
  const productFields=p=>'<div class="fields three">'+field('Название','name',p.name,'text','required')+field('Категория','category',p.category,'text','required')+field('Цена, ₽','price',p.price,'number','min="1" required')+'</div>'+area('Описание','description',p.description,2,'required');
  const newProduct='<details><summary>Добавить товар</summary><form class="fields form-actions" data-action="new-product">'+productFields({})+'<label class="field">Демонстрационное фото<select name="image"><option value="nemi-2-4.jpg">Неми-2-4</option><option value="nemi-3-5.jpg">Неми-3-5</option><option value="borden-3-3.jpg">Борден-3-3</option><option value="project.jpg">Кухня</option></select></label>'+variantFields+'<div>'+submit('Добавить товар')+'</div></form></details>';
  const newVariant='<details><summary>Добавить комплектацию</summary><form class="fields form-actions" data-action="variant"><label class="field">Товар<select name="id">'+info.products.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('')+'</select></label>'+variantFields+'<div>'+submit('Добавить комплектацию')+'</div></form></details>';
  page(title('Управление',['/account','Рабочий кабинет'])+actions(btn('Аналитика заказов','/analytics'))+
    panel('Каталог',info.products.map(p=>'<form class="panel fields" data-action="product"><input type="hidden" name="id" value="'+esc(p.id)+'">'+productFields(p)+'<label><input type="checkbox" name="active" '+(p.active==='1'?'checked':'')+'> Показывать в каталоге</label><div>'+submit('Сохранить товар')+'</div></form>').join('')+newProduct)+
    panel('Остатки',info.variants.map(v=>'<form class="panel fields" data-action="stock"><input type="hidden" name="id" value="'+esc(v.id)+'"><p>'+esc(info.products.find(p=>p.id===v.product)?.name)+' · '+esc(v.face+' · '+v.color+' · '+v.finish)+' · '+v.w+' × '+v.h+' × '+v.d+' мм</p>'+field('Доступно, шт.','stock',v.stock,'number','min="0" max="9999" required')+'<div>'+submit('Обновить остаток')+'</div></form>').join('')+newVariant)+
    panel('Сотрудники','<ul class="list">'+info.users.map(u=>'<li>'+esc(u.name)+' · '+roleNames[u.role]+' · '+esc(u.email)+'</li>').join('')+'</ul><form class="fields form-actions" data-action="staff">'+field('Имя','name','','text','required')+field('Email','email','','email','required')+field('Пароль','password','','password','required minlength="8"')+'<label class="field">Роль<select name="role">'+['manager','tech','admin'].map(r=>'<option value="'+r+'">'+roleNames[r]+'</option>').join('')+'</select></label><div>'+submit('Добавить сотрудника')+'</div></form>'));
  const applications=await api('/admin/choices');if(ticket!==renderId)return;
  main.querySelector('.page').insertAdjacentHTML('beforeend',panel('Заявки на новые варианты',applications.map(r=>'<article class="wide-row"><div><small>'+esc(choiceLabels[r.kind])+' · '+esc(r.author||'Посетитель')+'</small><p>'+esc(r.value)+'</p></div>'+(r.status==='pending'?'<div class="actions"><button class="button" data-decision="approved" data-id="'+r.id+'">Одобрить</button><button class="button secondary" data-decision="rejected" data-id="'+r.id+'">Отклонить</button></div>':'<small>'+(r.status==='approved'?'Одобрено':'Отклонено')+'</small>')+'</article>').join('')||'<p>Заявок пока нет.</p>'));
  main.querySelectorAll('[data-decision]').forEach(button=>button.onclick=async()=>{try{button.disabled=true;await api('/admin/choices',{id:button.dataset.id,status:button.dataset.decision});await route();}catch(e){toast(e.message);button.disabled=false;}});
  const panels=[...main.querySelectorAll('.page > section.panel')];
  const tabs=document.createElement('nav');tabs.className='actions board-switch';tabs.setAttribute('aria-label','Разделы управления');
  tabs.innerHTML=['Каталог','Остатки','Сотрудники','Заявки на варианты'].map((s,i)=>'<button class="button secondary" data-tab="'+i+'">'+s+'</button>').join('')+btn('Черновики','/drafts',true);
  panels[0].before(tabs);
  const openTab=i=>{panels.forEach((p,n)=>p.hidden=n!==i);tabs.querySelectorAll('button').forEach((b,n)=>b.setAttribute('aria-pressed',n===i));sessionStorage.setItem('admin-tab',i);};
  tabs.querySelectorAll('button').forEach(b=>b.onclick=()=>openTab(Number(b.dataset.tab)));
  openTab(Number(sessionStorage.getItem('admin-tab'))||0);
  main.querySelectorAll('form[data-action]').forEach(f=>handle(f,async form=>{
    const d=formData(form);
    d.action=form.dataset.action;
    if(d.action==='product')d.active=d.active?'1':'0';
    await api('/admin',d);products=await api('/products');toast('Изменения сохранены');
    if(['staff','new-product','variant'].includes(d.action))await route();
  }));
}
async function route(){
  const staffGuide=['manager','tech','admin'].includes(user?.role);
  const template=document.getElementById('staff-guide-link');
  const footerLink=template.parentElement.querySelector('a[href="#/guide"]');
  if(staffGuide && !footerLink)template.after(template.content.cloneNode(true));
  if(!staffGuide && footerLink)footerLink.remove();
  refreshMentions();
  const ticket=++renderId;
  const [path,query='']=(location.hash.slice(1)||'/').split('?');
  const params=new URLSearchParams(query);
  try{
    const freshChoices=await api('/choices');if(ticket!==renderId)return;choiceRows=freshChoices;
    if(path==='/'){home();drawCards();}
    else if(path==='/catalog'){const latest=await api('/products');if(ticket===renderId){products=latest;catalog(params.get('section'));}}
    else if(path.startsWith('/product/')){const latest=await api('/products');if(ticket===renderId){products=latest;const selected=products.find(p=>p.id===path.split('/')[2]);product(selected);if(selected){const crumb=main.querySelector('.breadcrumbs');if(crumb){crumb.href='#'+sectionUrl(sectionName(selected.category));crumb.textContent=sectionName(selected.category);}main.querySelector('.page').insertAdjacentHTML('beforeend','<details class="panel terms-summary"><summary>Уход, сроки, гарантия и доставка</summary>'+purchaseTerms()+'</details>');}}}
    else if(path==='/terms')page(title('Условия покупки и уход')+purchaseTerms());
    else if(path==='/custom')custom(params);
    else if(path==='/cart'){const latest=await api('/products');if(ticket===renderId){products=latest;basket();}}
    else if(path==='/account')await account(params,ticket);
    else if(path.startsWith('/order/'))await order(path.split('/')[2],ticket);
    else if(path==='/notifications'){
      const items=await api('/notifications');if(ticket!==renderId)return;
      page(title('Уведомления',['/account','Рабочий кабинет'])+panel('Упоминания в комментариях','<ul class="list" id="inbox-items"></ul>'));renderInbox(items);
    }
    else if(path==='/guide'){
      if(!staffGuide){location.replace(user?'#/account':'#/');return;}
      const info=await api('/guide');if(ticket!==renderId)return;
      const matrix='<div class="table-wrap"><table><thead><tr><th>Кто</th><th>Заказ</th><th>Текущий этап</th><th>Действие</th><th>Новый этап</th></tr></thead><tbody>'+info.flows.map(f=>'<tr><td>'+esc(roleNames[f.role])+'</td><td>'+({any:'Любой',custom:'Индивидуальный',ready:'Из каталога',contact:'Заявка на контакт'}[f.kind])+'</td><td>'+f.from.map(k=>esc(stages[k])).join(', ')+'</td><td>'+esc(f.label)+'</td><td>'+esc(stages[f.target])+'</td></tr>').join('')+'</tbody></table></div>';
      const group=(heading,items)=>items.length?'<section class="guide-group"><h2>'+heading+'</h2>'+items.map(t=>'<details class="guide-topic"><summary>'+esc(t.title)+'</summary><div>'+t.lines.map(line=>'<p>'+esc(line)+'</p>').join('')+'</div></details>').join('')+'</section>':'';
      page('<div class="guide-page">'+title('Описание процессов и инструкции',user?['/account','Кабинет']:['/','Главная'])+group('Общие инструкции',info.sections.filter(t=>t.common))+group(user?'Для вас · '+esc(roleNames[user.role]):'',info.sections.filter(t=>!t.common))+(info.flows.length?'<details class="guide-topic"><summary>Мои переходы заказа</summary>'+matrix+'</details>':'')+'</div>');
      const first=main.querySelector('.guide-topic');if(first)first.open=true;
    }
    else if(path==='/analytics')await analytics(params,ticket);
    else if(path==='/office')await office(params,ticket);
    else if(path==='/admin')await admin(ticket);
    else if(path==='/drafts' || path.startsWith('/drafts/')){if(!user)login(new URLSearchParams());else await drafts(path.split('/')[2],ticket);}
    else page(title('Страница не найдена')+btn('На главную','/'));
  }catch(error){if(ticket===renderId)page(title('Не удалось открыть страницу')+'<p>'+esc(error.message)+'</p>'+actions(btn('На главную','/')));}
}
window.addEventListener('hashchange',()=>{window.scrollTo(0,0);route();});
saveCart();
Promise.all([api('/products'),api('/me'),api('/settings')]).then(([catalogData,accountData,settings])=>{demoAccess=settings.demo;products=catalogData;user=accountData;route();}).catch(error=>page(title('Сайт недоступен')+'<p>'+esc(error.message)+'</p>'));
