(function () {
  'use strict';
  const E = window.AnaEngine, $ = id => document.getElementById(id);
  const packages = [], comparisons = [], jsonImports = [];
  let sequence = 0, active = null, imageUrl = null, lastResult = null, importing = false;
  const escape = window.escapeHtml;
  const num = v => v === null || v === undefined ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });
  const metricNames = { D20: 'D20', D50: 'D50', D80: 'D80', D95: 'D95', Xmax: 'Xmax', n: 'n', Sphericity: 'Sphericity' };
  function element(tag, text, className) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; }
  function option(select, value, text) { const o = element('option', text); o.value = value; select.append(o); }
  function error(message) { $('anaError').textContent = message; $('anaError').classList.remove('hidden'); }
  function download(name, text, type = 'application/json') { window.download(name, text, type); }
  function csv(rows) { return rows.map(row => row.map(value => '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"').join(',')).join('\n'); }
  function resetImage() { if (imageUrl) URL.revokeObjectURL(imageUrl); imageUrl = null; }
  function clear() {
    packages.length = comparisons.length = jsonImports.length = 0; active = null; lastResult = null; resetImage();
    $('anaWorkspace').classList.add('hidden'); $('comparisonCard').classList.add('hidden');
    document.body.classList.remove('manifest-active'); $('anaView').replaceChildren(); $('comparisonChart').replaceChildren();
  }
  function activate(dataset) {
    active = dataset; resetImage(); document.body.classList.add('manifest-active');
    $('results').classList.add('hidden'); $('anaWorkspace').classList.remove('hidden');
    $('anaDataset').replaceChildren(); for (const p of packages) option($('anaDataset'), p.id, p.sampleName + ' — ' + p.fileName);
    $('anaDataset').value = dataset.id;
    const m = dataset.manifest;
    $('anaMeta').textContent = `${dataset.sampleName} · manifest ${m.schema_version} · source files verified when hashes are supplied`;
    $('anaStats').replaceChildren();
    for (const [label, value] of [['Detected particles', dataset.particles.length], ['Valid diameters', dataset.particles.length - dataset.invalidDiameter], ['Reported PSD points', dataset.psd.length], ['Valid shape values', dataset.particles.length - dataset.invalidSphericity]]) {
      const card = element('div', undefined, 'stat'); card.append(element('b', num(value)), element('span', label)); $('anaStats').append(card);
    }
    $('anaWarnings').textContent = dataset.warnings.join(' ');
    $('anaDefinitions').replaceChildren();
    for (const line of [
      `Diameter: ${m.measurement_table.fields.Diameter && m.measurement_table.fields.Diameter.quantity || 'equivalent-sphere diameter'}; displayed in mm.`,
      `Reported PSD weighting: ${dataset.psdBasis}. It is separate from the particle-count distribution.`,
      'Sphericity is an exported plan-view shape value. Its exact exporter definition and uncertainty may remain unverified.',
      'Elongation uses the declared width/length interpretation only after accepting the plan-view assumption. Thickness, flatness and the complete ASTM D4791 Method A classification remain undetermined.',
      'Repeated particle measurements are retained as separate detections. They are not automatically treated as duplicate records.',
      'Metadata and formulas in the manifest are descriptive data. Only the supported built-in calculations run.'
    ]) $('anaDefinitions').append(element('p', line));
    const analyses = [['psd','Reported PSD',dataset.capabilities.psd],['diameter','Diameter distribution',dataset.capabilities.diameter],['sphericity','Sphericity distribution',dataset.capabilities.sphericity],['scatter','Sphericity versus diameter',dataset.capabilities.sphericity],['compare','Compare sphericity by size',dataset.capabilities.sphericity],['elongation','ASTM-referenced elongation',dataset.capabilities.elongation],['image','Original aggregate image',dataset.manifest.files.some(f => f.role === 'original_image' && dataset.files.has(f.path))]];
    $('anaAnalysis').replaceChildren(); for (const [value, label, allowed] of analyses) if (allowed) option($('anaAnalysis'), value, label);
    $('anaCutoff').value = ''; $('anaAssumption').checked = false;
    render();
  }
  async function importFiles(fileList) {
    if (importing) return;
    importing = true; $('importError').classList.add('hidden');
    $('fileMeta').textContent = 'Reading and verifying files…';
    let loaded = 0; const failures = [];
    try {
      const looseManifest = fileList.find(f => f.name.toLowerCase() === 'manifest.json');
      const jobs = looseManifest ? [{ loose: fileList, name: 'Extracted ANA package' }] : fileList.map(file => ({ file, name: file.name }));
      for (const job of jobs) {
        try {
          if (job.loose || /\.(ana|zip)$/i.test(job.name)) {
            let files;
            if (job.loose) {
              if (job.loose.reduce((sum,f) => sum + f.size,0) > 150 * 1024 * 1024) throw new Error('Extracted package exceeds 150 MB.');
              files = new Map();
              for (const file of job.loose) { E.safePath(file.name); if (files.has(file.name)) throw new Error('Duplicate selected filename.'); files.set(file.name,new Uint8Array(await file.arrayBuffer())); }
            } else files = await E.unzip(await job.file.arrayBuffer());
            const dataset = await E.load(files);
            dataset.id = 'package-' + (++sequence); dataset.fileName = job.name;
            packages.push(dataset); comparisons.push({ id: dataset.id, ...E.manifestMetrics(dataset) });
            activate(dataset); loaded++;
          } else if (/\.json$/i.test(job.name)) {
            if (job.file.size > 20 * 1024 * 1024) throw new Error('JSON file exceeds the 20 MB limit.');
            const text = await job.file.text(), value = JSON.parse(text);
            if (value.schema_version && value.measurement_table) throw new Error('Select manifest.json together with its CSV files, or upload the complete ANA/ZIP.');
            let metrics;
            try { metrics = E.jsonMetrics(value,job.name,$('comparisonUnit').value || null); }
            catch (err) {
              if (fileList.length === 1 && /No D20/.test(err.message)) { clear(); window.analyze(text,job.name,job.file.size); loaded++; continue; }
              throw err;
            }
            const id = 'json-' + (++sequence); jsonImports.push({ id, value, fileName:job.name });
            comparisons.push(...metrics.map((m,i) => ({...m,id:id+'-'+i,parent:id})));
            document.body.classList.add('manifest-active'); $('results').classList.add('hidden'); loaded++;
          } else throw new Error('Select the extracted manifest and its source files together, or use ANA, ZIP or JSON.');
        } catch (err) { failures.push(job.name + ': ' + err.message); }
      }
      renderComparisons();
      $('fileMeta').textContent = `${loaded} import${loaded === 1 ? '' : 's'} added; ${packages.length} package${packages.length === 1 ? '' : 's'}, ${comparisons.length} comparison record${comparisons.length === 1 ? '' : 's'} loaded`;
      if (failures.length) window.showError($('importError'),failures.join('\n'));
    } finally { importing = false; $('fileInput').value = ''; }
  }
  function cutoff() { return $('anaCutoff').value.trim() === '' ? null : Number($('anaCutoff').value); }
  function table(headers, rows, parent) {
    const wrapper = element('div',undefined,'ana-result-table'), t = element('table'), head = element('thead'), tr = element('tr');
    for (const h of headers) tr.append(element('th',h)); head.append(tr); t.append(head);
    const body = element('tbody');
    for (const row of rows) { const r=element('tr'); for (const v of row) r.append(element('td',v)); body.append(r); }
    t.append(body); wrapper.append(t); parent.append(wrapper); return t;
  }
  function figure(title, parent) { const f=element('figure'); f.append(element('figcaption',title)); parent.append(f); return f; }
  function svgPlot(parent, points, { title, xLabel, yLabel, logX=false, yMax=null, scatter=false, bars=false, minX=null, maxX=null } = {}) {
    const width=Math.max(280,Math.min(1000,parent.clientWidth || 680)),height=310,l=54,r=20,t=20,b=58;
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.classList.add('ana-chart'); svg.setAttribute('width',width); svg.setAttribute('height',height); svg.setAttribute('role','img'); svg.setAttribute('aria-label',title);
    function add(tag, attrs, text) { const e=document.createElementNS(svg.namespaceURI,tag); for (const [k,v] of Object.entries(attrs)) e.setAttribute(k,v); if(text!==undefined)e.textContent=text; svg.append(e); return e; }
    if (!points.length) { parent.append(element('p','No valid observations for this selection.')); return; }
    let low=minX ?? Math.min(...points.map(p=>bars?p.lower:p.x)),high=maxX ?? Math.max(...points.map(p=>bars?p.upper:p.x));
    if (logX && low<=0) throw new Error('Log diameter axes require positive values.');
    if(high===low){low=logX?low/1.1:low-.5;high=logX?high*1.1:high+.5;}
    const target=Math.max(1,...points.map(p=>p.y))*1.1/4;
    const power=10**Math.floor(Math.log10(target)),mantissa=target/power;
    const step=(mantissa<=1?1:mantissa<=2?2:mantissa<=5?5:10)*power;
    const ymax=yMax || step*4;
    const transform=v=>logX?Math.log10(v):v;
    const X=v=>l+(transform(v)-transform(low))/(transform(high)-transform(low))*(width-l-r),Y=v=>height-b-v/ymax*(height-t-b);
    for(let i=0;i<=4;i++){const v=ymax*i/4;add('line',{x1:l,y1:Y(v),x2:width-r,y2:Y(v),class:'ana-axis'});add('text',{x:l-8,y:Y(v)+5,'text-anchor':'end'},num(v));}
    for(let i=0;i<=4;i++){const v=logX?10**(transform(low)+(transform(high)-transform(low))*i/4):low+(high-low)*i/4;add('text',{x:X(v),y:height-b+23,'text-anchor':i===0?'start':i===4?'end':'middle'},num(Number(v.toPrecision(3))));}
    const detail=element('p','Hover or focus a mark for its value.','ana-chart-description');
    if(!bars&&!scatter) add('polyline',{points:points.map(p=>`${X(p.x)},${Y(p.y)}`).join(' '),class:'ana-line','pointer-events':'none'});
    for(const p of points){
      const label=p.label || `${num(p.x)}: ${num(p.y)}`;
      const mark=bars?add('rect',{x:X(p.lower)+1,y:Y(p.y),width:Math.max(1,X(p.upper)-X(p.lower)-2),height:height-b-Y(p.y),class:'ana-mark'}):add('circle',{cx:X(p.x),cy:Y(p.y),r:scatter?2.5:4,class:'ana-mark'});
      mark.setAttribute('tabindex','0');mark.setAttribute('role','img');mark.setAttribute('aria-label',label);
      const tip=document.createElementNS(svg.namespaceURI,'title');tip.textContent=label;mark.append(tip);
      mark.addEventListener('mouseenter',()=>detail.textContent=label);mark.addEventListener('focus',()=>detail.textContent=label);
    }
    add('text',{x:l,y:14},yLabel);add('text',{x:l+(width-l-r)/2,y:height-10,'text-anchor':'middle'},xLabel.replace('Diameter (mm)','Size (mm)'));
    parent.append(svg,detail);
  }
  function metricBars(parent, rows, unit, title) {
    const max=Math.max(0,...rows.map(r=>r.value));
    const list=element('div'); list.setAttribute('aria-label',title);
    for(const row of rows){const p=element('div');p.style.margin='14px 0';p.append(element('div',`${row.label}: ${num(row.value)}${unit==='mm'?' mm':unit==='percent'?'%':''}`));const track=element('div');track.style.cssText='height:14px;background:var(--card2);margin-top:5px;';const bar=element('div');bar.style.cssText=`height:100%;background:var(--accent);width:${max?Math.max(0,row.value/max*100):0}%;`;track.append(bar);p.append(track);list.append(p);}
    parent.append(list);
  }
  function render() {
    if(!active)return;
    resetImage(); $('anaError').classList.add('hidden'); $('anaView').replaceChildren(); lastResult=null;
    const analysis=$('anaAnalysis').value;
    document.querySelectorAll('[data-for]').forEach(el=>el.hidden=!el.dataset.for.split(' ').includes(analysis));
    if(analysis==='psd'&&$('anaDisplay').value==='class_retained')$('anaScale').parentElement.hidden=true;
    try {
      const population=E.select(active,analysis==='psd'?null:cutoff());
      const parent=$('anaView'), scales=$('anaScale').value==='both'?['linear','log']:[$('anaScale').value];
      const base={sample:active.sampleName,analysis,population:{total:population.total,eligible:population.eligible,excluded:population.excluded,invalidDiameter:population.invalidDiameter},minimumDiameterMm:analysis==='psd'?null:cutoff()};
      lastResult={...base,source:active.manifest.source_archive,manifestVersion:active.manifest.schema_version};
      if(analysis==='psd'){
        const mode=$('anaDisplay').value,rows=E.reportedPSD(active,mode);
        parent.append(element('p',`Vendor-reported PSD. Weighting: ${active.psdBasis}. No particle diameter exclusion applies.`, 'ana-statline'));
        if(mode==='class_retained'){
          metricBars(figure('Percentage retained within each reported size interval',parent),rows.map(r=>({label:r.label+' mm',value:r.y})),'percent','Class retained');
          parent.append(element('p','Includes underflow and overflow. Vendor boundary-equality convention is unspecified. Class widths are unequal; bars show percentages per class, not density.','small'));
        }else for(const scale of scales) svgPlot(figure(`${mode==='retained'?'Cumulative retained':'Cumulative passing'} — ${scale==='log'?'logarithmic':'linear'} diameter`,parent),rows.map(r=>({...r,label:`${num(r.x)} mm: ${num(r.y)}% ${mode}`})),{title:mode+' PSD, '+scale+' diameter',xLabel:'Diameter (mm) — '+scale,yLabel:'Percentage (%)',yMax:100,logX:scale==='log'});
        table(['Diameter / interval (mm)','Percentage'],rows.map(r=>[r.label||num(r.x),num(r.y)+'%']),parent);
        Object.assign(lastResult,{display:mode,weighting:active.psdBasis,formula:mode==='retained'?'100 * (1 - passing_fraction)':mode==='class_retained'?'100 * difference of adjacent passing fractions, including tails':'100 * passing_fraction',axisScales:scales,rows});
      }else if(analysis==='elongation'){
        parent.append(element('p','Image-based elongation referenced to ASTM D4791 Method A. Thickness, flatness and the full four-group classification are undetermined.','note'));
        if(!$('anaAssumption').checked)throw new Error('Accept the declared plan-view assumption before calculating estimated elongation.');
        const thresholds=$('anaRatios').value.split(/[,\s]+/).filter(Boolean).map(Number),result=E.elongation(active,cutoff(),thresholds);
        parent.append(element('p',`${result.denominator.toLocaleString()} valid shape records; ${result.excluded} below the diameter cutoff; ${result.invalidDiameter} invalid diameters; ${result.invalidSphericity} missing/invalid shape values after filtering.`, 'ana-statline'));
        table(['Ratio exceeded','Particle count','Percent of valid retained shapes'],result.rows.map(r=>[`${r.ratio}:1`,num(r.count),r.percent===null?'Unknown denominator':r.percent.toFixed(2)+'%']),parent);
        metricBars(figure('Estimated elongation threshold percentages',parent),result.rows.filter(r=>r.percent!==null).map(r=>({label:`L/W > ${r.ratio}`,value:r.percent})),'percent','Elongation percentages');
        parent.append(element('p','Estimated L/W = 1/Sphericity. Thresholds overlap; do not add the rows. The 1:1 threshold is sensitive to measurement precision.','small'));
        Object.assign(lastResult,{formula:'L/W = 1/Sphericity; count where Sphericity * ratio < 1',assumptions:['visible axes approximate longest and second-longest axes','sphericity is visible width/length'],denominator:result.denominator,rows:result.rows,completeASTMResult:false});
      }else if(analysis==='compare'){
        const groups=E.shapeGroups(active,cutoff(),Number($('anaSplit').value));
        table(['Size group','Count','Mean sphericity','Median','Q1','Q3'],groups.map(g=>[g.label,num(g.count),num(g.mean),num(g.median),num(g.q1),num(g.q3)]),parent);
        metricBars(figure('Mean plan-view sphericity by size group',parent),groups.filter(g=>g.mean!==null).map(g=>({label:`${g.label} (n=${g.count})`,value:g.mean})),'dimensionless','Mean sphericity');
        parent.append(element('p','Count-weighted summaries; zero observations produce an unknown mean, not a zero. Quartiles use the inverse empirical CDF.','small'));
        lastResult.groups=groups.map(({values,...g})=>g);
      }else if(analysis==='scatter'){
        const valid=population.particles.filter(p=>p.sphericity!==null);
        if(valid.length>15000)throw new Error('Scatter display supports up to 15,000 particles. Use a size filter or histogram for larger files.');
        for(const scale of scales)svgPlot(figure('Sphericity versus diameter — '+scale,parent),valid.map(p=>({x:p.diameterMm,y:p.sphericity,label:`Particle row ${p.id}: ${num(p.diameterMm)} mm; sphericity ${num(p.sphericity)}`})),{title:'Plan-view sphericity versus diameter',xLabel:'Diameter (mm) — '+scale,yLabel:'Sphericity',yMax:1,logX:scale==='log',scatter:true});
        lastResult.count=valid.length;lastResult.axisScales=scales;
      }else if(analysis==='image'){
        const file=active.manifest.files.find(f=>f.role==='original_image');if(!file||!active.files.has(file.path))throw new Error('Original image is not included.');
        const bytes=active.files.get(file.path);if(bytes[0]!==137||bytes[1]!==80||bytes[2]!==78||bytes[3]!==71)throw new Error('Original image must be a PNG in this version.');
        imageUrl=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));const img=element('img',undefined,'ana-image');img.src=imageUrl;img.alt='Original aggregate photograph for '+active.sampleName;parent.append(img);
        parent.append(element('p','Original image. Per-particle highlights require verified row-to-outline links, which this package does not provide.','small'));
      }else{
        const isShape=analysis==='sphericity',values=population.particles.map(p=>isShape?p.sphericity:p.diameterMm).filter(v=>v!==null),stats=E.statistics(values);
        const bins=E.histogram(values,Number($('anaBins').value),!isShape&&$('anaBinSpacing').value==='log');
        parent.append(element('p',`${num(stats.count)} valid observations; mean ${num(stats.mean)}${isShape?'':' mm'}; median ${num(stats.median)}${isShape?'':' mm'}. ${population.excluded} below the diameter filter.`, 'ana-statline'));
        const density=!isShape&&$('anaBinSpacing').value==='log';
        const points=bins.map((b,i)=>({ ...b,y:density?b.count/(values.length*(b.upper-b.lower)):b.count,label:`[${num(b.lower)}, ${num(b.upper)}${i===bins.length-1?']':')'}${isShape?'':' mm'}: ${b.count} particles` }));
        for(const scale of isShape?['linear']:scales)svgPlot(figure((isShape?'Sphericity':'Diameter')+' distribution'+(!isShape?' — '+scale:''),parent),points,{title:'Count-based '+analysis+' histogram',xLabel:isShape?'Sphericity (dimensionless)':'Diameter (mm) — '+scale,yLabel:density?'Density (1/mm)':'Particle count',bars:true,logX:!isShape&&scale==='log'});
        parent.append(element('p',density?'Unequal logarithmic bins use count density per mm so bar area is proportional to count.':'Histogram endpoints: lower edge included, upper excluded; final bin includes its upper edge.','small'));
        if(isShape)parent.append(element('p','Higher values indicate more equant visible outlines, not measured 3D sphericity.','small'));
        Object.assign(lastResult,{statistics:stats,bins,weighting:'particle_count',binSpacing:density?'log':'linear',axisScales:isShape?['linear']:scales});
      }
    }catch(err){error(err.message);lastResult=null;}
  }
  function renderComparisons(){
    $('comparisonCard').classList.toggle('hidden',!comparisons.length);
    const current=$('comparisonMetric').value;$('comparisonMetric').replaceChildren();for(const k of E.metricKeys)option($('comparisonMetric'),k,metricNames[k]);$('comparisonMetric').value=current||'D50';
    $('comparisonHead').replaceChildren();const h=element('tr');for(const title of ['Analysis',...E.metricKeys,''])h.append(element('th',title));$('comparisonHead').append(h);
    $('comparisonBody').replaceChildren();
    for(const item of comparisons){
      const row=element('tr');row.append(element('td',item.name));
      for(const key of E.metricKeys){const metric=item.metrics[key];row.append(element('td',metric.value===null?'—':num(metric.value)+(metric.unit==='mm'?' mm':metric.unit===null?' (units unknown)':'')));}
      const cell=element('td'),button=element('button','Remove','btn btn-secondary comparison-remove');button.type='button';button.setAttribute('aria-label','Remove comparison '+item.name);button.onclick=()=>{comparisons.splice(comparisons.indexOf(item),1);renderComparisons();};cell.append(button);row.append(cell);$('comparisonBody').append(row);
    }
    $('comparisonChart').replaceChildren();const key=$('comparisonMetric').value;
    const valid=comparisons.filter(c=>c.metrics[key].value!==null&&c.metrics[key].unit!==null);
    const unknown=comparisons.filter(c=>c.metrics[key].value!==null&&c.metrics[key].unit===null);
    if(unknown.length)$('comparisonChart').append(element('p',`${unknown.length} ${key} value(s) have unspecified units and are shown in the table only. Set the JSON units above if known.`, 'note'));
    if(valid.length){metricBars(figure(key+' comparison', $('comparisonChart')),valid.map(c=>({label:c.name,value:c.metrics[key].value})),valid[0].metrics[key].unit,key+' comparison');}
    else $('comparisonChart').append(element('p','No comparable values with known units for this metric.'));
  }
  $('anaDataset').onchange=()=>activate(packages.find(p=>p.id===$('anaDataset').value));
  for(const id of ['anaAnalysis','anaDisplay','anaScale','anaBins','anaBinSpacing','anaCutoff','anaSplit','anaRatios','anaAssumption'])$(id).addEventListener('change',render);
  for(const id of ['anaBins','anaCutoff','anaSplit','anaRatios'])$(id).addEventListener('input',render);
  $('anaUpdate').onclick=render;
  $('anaRecipe').onclick=()=>{
    const recipe=(active.manifest.analysis_recipes||[]).find(r=>r.id==='plan_view_elongation_9_5mm');
    if(!recipe){error('This manifest has no saved 9.5 mm elongation recipe. Enter a diameter cutoff directly.');return;}
    if(!recipe.filter||recipe.filter.field!=='Diameter'||recipe.filter.operator!=='>='||!['m','mm'].includes(recipe.filter.unit)){error('Saved filter uses an unsupported form.');return;}
    $('anaCutoff').value=recipe.filter.value*(recipe.filter.unit==='m'?1000:1);$('anaRatios').value=(recipe.thresholds||[1,2,3,4,5]).join(', ');render();
  };
  $('anaRunRequest').onclick=()=>{try{const r=E.request($('anaRequest').value);if(!Array.from($('anaAnalysis').options).some(o=>o.value===r.analysis))throw new Error('The manifest does not provide this analysis.');$('anaAnalysis').value=r.analysis;if(r.mode)$('anaDisplay').value=r.mode;if(r.scale)$('anaScale').value=r.scale;if(r.cutoffMm!==undefined)$('anaCutoff').value=r.cutoffMm;render();}catch(err){error(err.message);}};
  $('anaRequest').addEventListener('keydown',e=>{if(e.key==='Enter')$('anaRunRequest').click();});
  $('anaExport').onclick=()=>{if(lastResult)download('wipfrag-analysis-results.json',JSON.stringify(lastResult,null,2));else error('Select a valid calculation before exporting.');};
  $('comparisonMetric').onchange=renderComparisons;
  $('comparisonUnit').onchange=()=>{try{const updated=[];for(const entry of jsonImports){const removedIds=new Set(comparisons.filter(c=>c.parent===entry.id).map(c=>c.id));updated.push(...E.jsonMetrics(entry.value,entry.fileName,$('comparisonUnit').value||null).map((m,i)=>({...m,id:entry.id+'-'+i,parent:entry.id})).filter(c=>removedIds.has(c.id)));}for(let i=comparisons.length-1;i>=0;i--)if(comparisons[i].parent)comparisons.splice(i,1);comparisons.push(...updated);renderComparisons();}catch(err){window.showError($('importError'),err.message);}};
  $('comparisonExport').onclick=()=>download('wipfrag-analysis-comparison.csv',csv([['Analysis',...E.metricKeys.flatMap(k=>[k,k+' unit'])],...comparisons.map(c=>[c.name,...E.metricKeys.flatMap(k=>[c.metrics[k].value,c.metrics[k].unit])])]),'text/csv');
  const oldClear=$('clearBtn').onclick;$('clearBtn').onclick=()=>{clear();oldClear();};
  const oldAnalyze=window.analyze;window.analyze=function(...args){clear();return oldAnalyze(...args);};
  window.AnaApp={importFiles,clear,get active(){return active;},get comparisonCount(){return comparisons.length;}};
  async function loadSample(name,button){
    if(importing)return;
    const label=button.textContent;button.disabled=true;button.textContent='Loading ANA sample…';
    try{
      const response=await fetch('samples/'+name);
      if(!response.ok)throw new Error('Could not load the ANA sample ('+response.status+'). Please try again.');
      const bytes=await response.arrayBuffer();
      await importFiles([new File([bytes],name,{type:'application/zip'})]);
    }catch(err){window.showError($('importError'),err.message);}
    finally{button.disabled=false;button.textContent=label;}
  }
  $('fullAnaSampleBtn').onclick=()=>loadSample('aggregates-sample-3-full.ana',$('fullAnaSampleBtn'));
  $('particleAnaSampleBtn').onclick=()=>loadSample('aggregates-sample-3-particles.ana',$('particleAnaSampleBtn'));
  let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(active)render();},150);});
})();
