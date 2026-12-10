const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const E=require('../ana-engine.js');
const enc=new TextEncoder();
function fixture(){
 const m={schema_version:'0.2.0',analysis:{sample_name:'Test aggregate'},files:[],
 measurement_table:{file:'particles.csv',particle_count:5,header_locator:{first_field_exact:'Diameter'},fields:{Diameter:{quantity:'equivalent_sphere_diameter',unit:'m'},Sphericity:{working_interpretation:'projected_width / projected_length'}}},
 summary_table:{file:'summary.csv',numeric_psd_series:[{diameter_mm:5,source_column:'5 mm'},{diameter_mm:10,source_column:'10 mm'},{diameter_mm:20,source_column:'20 mm'}],psd_interpretation:{weighting:null},raw_row:{D20:'5',D50:'10',D80:'15',D95:'19',Xmax:'20',n:'3',Sphericity:'0.7'}}};
 return new Map([['manifest.json',enc.encode(JSON.stringify(m))],['particles.csv',enc.encode('Coverage,0.91\r\r\nDiameter,Sphericity,Latitude,Longitude,\r\r\n0.00949,0.4,-,-\r\r\n0.0095,0.5,-,-\r\r\n0.01,0.25,-,-\r\r\n0.02,1,-,-\r\r\n0.015,0.2,-,-')],['summary.csv',enc.encode('5 mm,10 mm,20 mm,D50\n0.1,0.3,1,10')]]);
}
test('manifest-directed parsing, unit conversion, and inclusive cutoff',async()=>{
 const d=await E.load(fixture());assert.equal(d.particles.length,5);assert.equal(d.particles[1].diameterMm,9.5);
 const result=E.elongation(d,9.5,[1,2,3,4,5]);assert.equal(result.denominator,4);assert.equal(result.excluded,1);
 assert.deepEqual(result.rows.map(r=>r.count),[3,2,2,1,0]); // equality is not exceeding
 assert.equal(result.rows[1].percent,50);
});
test('passing, retained and class-retained reconcile without omitting tails',async()=>{
 const d=await E.load(fixture()),p=E.reportedPSD(d,'passing'),r=E.reportedPSD(d,'retained'),bins=E.reportedPSD(d,'class_retained');
 p.forEach((v,i)=>assert.equal(v.y+r[i].y,100));assert.equal(bins.reduce((s,b)=>s+b.y,0),100);assert.equal(bins.length,4);assert.equal(r[1].y,70);
});
test('comparison metrics come from source CSV, not cached manifest values',async()=>{
 const f=fixture(),m=JSON.parse(new TextDecoder().decode(f.get('manifest.json')));m.summary_table.raw_row.D50='999';f.set('manifest.json',enc.encode(JSON.stringify(m)));
 const d=await E.load(f);assert.equal(E.manifestMetrics(d).metrics.D50.value,10);assert.equal(E.manifestMetrics(d).metrics.D95.value,null);
});
test('missing sphericity never becomes zero or an elongated particle',async()=>{
 const f=fixture();f.set('particles.csv',enc.encode('Diameter,Sphericity\n.01,-\n.01,0\n.01,0.5\n.01,1\n.01,garbage'));
 const d=await E.load(f),r=E.elongation(d,9.5,[1,2]);assert.equal(r.denominator,2);assert.equal(r.invalidSphericity,3);assert.deepEqual(r.rows.map(x=>x.count),[1,0]);
});
test('empty filtered populations return unknown percentages',async()=>{
 const d=await E.load(fixture());assert.equal(E.elongation(d,100,[2]).rows[0].percent,null);assert.equal(E.statistics([]).mean,null);
});
test('repeated equal detections remain separate; no duplicate removal',async()=>{
 const f=fixture();f.set('particles.csv',enc.encode('Diameter,Sphericity\n.01,.5\n.01,.5\n.01,.5\n.01,.5\n.01,.5'));
 const d=await E.load(f);assert.equal(E.elongation(d,9.5,[1]).rows[0].count,5);
});
test('reject unsafe paths, hash mismatches, unsupported versions and incorrect counts',async()=>{
 for(const name of ['../image.png','/absolute','https://evil.test/a','a\\b'])assert.throws(()=>E.safePath(name));
 const f=fixture(),m=JSON.parse(new TextDecoder().decode(f.get('manifest.json')));m.files=[{path:'particles.csv',sha256:'0'.repeat(64)}];f.set('manifest.json',enc.encode(JSON.stringify(m)));await assert.rejects(()=>E.load(f),/checksum/);
 m.files=[];m.schema_version='9.0.0';f.set('manifest.json',enc.encode(JSON.stringify(m)));await assert.rejects(()=>E.load(f),/versions/);
 m.schema_version='0.2.0';m.measurement_table.particle_count=7;f.set('manifest.json',enc.encode(JSON.stringify(m)));await assert.rejects(()=>E.load(f),/count/);
});
test('invalid reported PSD fails rather than silently reordering fractions',async()=>{
 const f=fixture();f.set('summary.csv',enc.encode('5 mm,10 mm,20 mm\n0.6,0.3,1'));await assert.rejects(()=>E.load(f),/nondecreasing/);
});
test('unequal log bins conserve all observations including maximum',()=>{
 const values=[1,1,2,3,10,100],bins=E.histogram(values,5,true);assert.equal(bins.reduce((s,b)=>s+b.count,0),values.length);assert.equal(bins.at(-1).count,1);assert.equal(bins.at(-1).upper,100);
});
test('JSON analysis comparison normalizes explicit size units and preserves unknowns',()=>{
 const rows=E.jsonMetrics([{sample_name:'A',D50:0.02,size_unit:'m',D80:0.03,n:2,Sphericity:.7},{sample_name:'B',D50_mm:15,D95_mm:25}], 'test.json');
 assert.equal(rows[0].metrics.D50.value,20);assert.equal(rows[0].metrics.D50.unit,'mm');assert.equal(rows[1].metrics.D50.value,15);assert.equal(rows[1].metrics.n.value,null);
 const unknown=E.jsonMetrics({D50:20,n:2},'units.json');assert.equal(unknown[0].metrics.D50.unit,null);
 assert.equal(E.jsonMetrics({D50:.02},'units.json','m')[0].metrics.D50.value,20);
 assert.equal(E.jsonMetrics({D50:16.6,diameter_unit:'mm'},'known-mm.json','m')[0].metrics.D50.value,16.6);
 assert.equal(E.jsonMetrics({D50:.02,diameter_unit:'m'},'known-m.json','mm')[0].metrics.D50.value,20);
 assert.equal(E.jsonMetrics({D50:{value:.015,unit:'m'},n:{value:3}},'nested.json')[0].metrics.D50.value,15);
 assert.equal(E.number(''),null);assert.equal(E.number('-'),null);
});
test('manifest capabilities can disable unsupported shape interpretations',async()=>{
 const f=fixture(),m=JSON.parse(new TextDecoder().decode(f.get('manifest.json')));delete m.measurement_table.fields.Sphericity.working_interpretation;f.set('manifest.json',enc.encode(JSON.stringify(m)));
 const d=await E.load(f);assert.equal(d.capabilities.elongation,false);assert.throws(()=>E.elongation(d,0,[2]),/interpretation/);
});
test('plain requests resolve to supported exact controls',()=>{
 assert.deepEqual(E.request('Plot PSD as percentage retained on both linear and logarithmic diameter scales'),{analysis:'psd',mode:'retained',scale:'both'});
 assert.equal(E.request('Compare particle sphericity').analysis,'compare');assert.equal(E.request('ASTM flat and elongated').analysis,'elongation');assert.throws(()=>E.request('make a payment'));
 assert.equal(E.request('Evaluate elongation excluding particles below 9.5 mm').cutoffMm,9.5);
});
test('manifest summary CSV preserves individual and merged analysis rows',async()=>{
 const f=fixture();f.set('summary.csv',enc.encode('Analysis Name,5 mm,10 mm,20 mm,D50\nImage A,.1,.5,1,10\nImage B,.2,.7,1,12\nMerged A and B,.15,.6,1,11'));
 const d=await E.load(f);assert.equal(d.analyses.length,3);assert.deepEqual(d.analyses.map(a=>a.role),['analysis','analysis','merged']);assert.equal(d.psd[1].passing,.6);assert.equal(E.manifestMetrics(d).metrics.D50.value,11);
});
test('multiple JSON analyses preserve curves and explicit merged roles',()=>{
 const a=E.jsonAnalyses(JSON.parse(fs.readFileSync(__dirname+'/multi-analysis-psd.json','utf8')),'curves.json');
 assert.equal(a.length,3);assert.equal(a[0].psd[1].passing,.5);assert.equal(a[2].role,'merged');assert.equal(a[2].psd[1].diameter,10);
 const retained=E.jsonAnalyses({name:'Retained',size_unit:'m',psd:[{size:.005,retained_fraction:.9},{size:.01,retained_fraction:.4}]},'r.json');assert.equal(retained[0].psd[1].diameter,10);assert.equal(retained[0].psd[1].passing,.6);
});
test('standalone wide WipFrag CSV supports all rows',()=>{
 const a=E.csvAnalyses('Analysis Name,5 mm,10 mm,20 mm,D50\nA,.1,.5,1,10\nB,.2,.7,1,12\nMerged A and B,.15,.6,1,11','merged.csv');
 assert.equal(a.length,3);assert.equal(a[2].role,'merged');assert.equal(a[1].metrics.D50.unit,'mm');
});
test('calculated merges use explicit weights without double-counting merged rows',()=>{
 const a=E.jsonAnalyses(JSON.parse(fs.readFileSync(__dirname+'/multi-analysis-psd.json','utf8')),'curves.json');
 assert.ok(Math.abs(E.mergePSD(a.slice(0,2),[1,1]).psd[1].passing-.6)<1e-12);
 assert.ok(Math.abs(E.mergePSD(a.slice(0,2),[3,1]).psd[1].passing-.55)<1e-12);
 assert.throws(()=>E.mergePSD(a,[1,1,1]),/double-counting/);
 assert.throws(()=>E.mergePSD(a.slice(0,2),[0,1]),/positive/);
 const b=structuredClone(a[1]);b.psd[0].diameter=4;assert.throws(()=>E.mergePSD([a[0],b],[1,1]),/matching/);
});
if(process.env.ANA_FIXTURE)test('real ANA integration: CRC, hashes, summary values and known elongation counts',async()=>{
 const data=fs.readFileSync(process.env.ANA_FIXTURE),files=await E.unzip(data),d=await E.load(files);
 assert.equal(d.particles.length,3145);assert.equal(d.psd.length,11);
 assert.deepEqual(E.elongation(d,9.5,[1,2,3,4,5]).rows.map(r=>r.count),[1059,32,2,1,1]);
 assert.equal(E.elongation(d,9.5,[2]).denominator,1060);
 assert.ok(Math.abs(E.reportedPSD(d,'retained').find(p=>p.x===10).y-86.6)<1e-9);
 assert.equal(E.manifestMetrics(d).metrics.D50.value,16.6);
 const changed=Buffer.from(data);changed[100]^=1;await assert.rejects(()=>E.unzip(changed));
});
