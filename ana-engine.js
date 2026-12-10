/* Manifest-defined ANA analysis. File metadata is data, never executable code. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AnaEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_FILE = 60 * 1024 * 1024, MAX_EXPANDED = 150 * 1024 * 1024;
  const decoder = new TextDecoder();
  function fail(message) { throw new Error(message); }
  function safePath(path) {
    if (typeof path !== 'string' || !path || /(^[\\/]|[\\:]|\0)/.test(path) || path.split('/').some(p => p === '..' || p === '.')) fail('Unsafe archive file path.');
    return path;
  }
  const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  async function unzip(buffer) {
    const bytes = new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length > MAX_FILE || bytes.length < 22) fail('Archive is empty or exceeds the 60 MB upload limit.');
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === bytes.length) { end = i; break; }
    }
    if (end < 0) fail('This file is not a readable ZIP-format ANA archive.');
    if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) fail('Multi-disk archives are not supported.');
    const count = view.getUint16(end + 10, true), directorySize = view.getUint32(end + 12, true);
    let pos = view.getUint32(end + 16, true), total = 0;
    if (count > 100 || pos + directorySize > end) fail('Archive directory exceeds supported limits.');
    const files = new Map();
    for (let i = 0; i < count; i++) {
      if (pos + 46 > end || view.getUint32(pos, true) !== 0x02014b50) fail('Invalid archive directory.');
      const flags = view.getUint16(pos + 8, true), method = view.getUint16(pos + 10, true);
      const crc = view.getUint32(pos + 16, true), compressed = view.getUint32(pos + 20, true), size = view.getUint32(pos + 24, true);
      const nameLength = view.getUint16(pos + 28, true), extra = view.getUint16(pos + 30, true), comment = view.getUint16(pos + 32, true);
      const offset = view.getUint32(pos + 42, true), next = pos + 46 + nameLength + extra + comment;
      if (next > end) fail('Truncated archive directory.');
      const name = safePath(decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength)));
      pos = next;
      if (flags & 1) fail('Encrypted archives are not supported.');
      if (files.has(name)) fail('Duplicate archive member: ' + name);
      total += size;
      if (total > MAX_EXPANDED || size === 0xffffffff || compressed === 0xffffffff) fail('Archive expansion exceeds the 150 MB limit or uses ZIP64.');
      if (offset + 30 > end || view.getUint32(offset, true) !== 0x04034b50) fail('Invalid local archive entry.');
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      if (start + compressed > end) fail('Truncated compressed file.');
      let content = bytes.slice(start, start + compressed);
      if (method === 8) {
        let stream;
        try { stream = new DecompressionStream('deflate-raw'); }
        catch { fail('This browser cannot open compressed ANA files. Use a current Chrome, Edge, Firefox or Safari, or extract the ZIP and select its files together.'); }
        const reader = new Blob([content]).stream().pipeThrough(stream).getReader(), chunks = [];
        let expanded = 0;
        try {
          while (true) {
            const chunk = await reader.read(); if (chunk.done) break;
            expanded += chunk.value.length;
            if (expanded > size || expanded > MAX_EXPANDED) { await reader.cancel(); fail('Compressed member exceeds its declared size.'); }
            chunks.push(chunk.value);
          }
        } finally { reader.releaseLock(); }
        content = new Uint8Array(expanded); let at = 0;
        for (const chunk of chunks) { content.set(chunk, at); at += chunk.length; }
      } else if (method !== 0) fail('Unsupported ZIP compression method: ' + method);
      if (content.length !== size || crc32(content) !== crc) fail('Archive integrity check failed: ' + name);
      files.set(name, content);
    }
    return files;
  }
  function parseCsv(text) {
    const rows = []; let row = [], field = '', quoted = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else if (quoted || !field.trim()) quoted = !quoted;
        else fail('Unexpected quote in CSV.');
      } else if (c === ',' && !quoted) { row.push(field.trim()); field = ''; }
      else if ((c === '\n' || c === '\r') && !quoted) {
        row.push(field.trim()); if (row.some(v => v !== '')) rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (quoted) fail('CSV contains an unterminated quoted field.');
    row.push(field.trim()); if (row.some(v => v !== '')) rows.push(row);
    return rows;
  }
  function number(value) { return typeof value === 'number' ? (Number.isFinite(value) ? value : null) : typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null; }
  const textFile = (files, path) => { const b = files.get(safePath(path)); if (!b) fail('Required file is missing: ' + path); return decoder.decode(b); };
  async function load(files) {
    const manifestBytes = files.get('manifest.json');
    if (!manifestBytes) fail('This package needs manifest.json. Add the manifest to the ANA/ZIP, or select the extracted manifest and CSV files together.');
    if (manifestBytes.length > 2 * 1024 * 1024) fail('Manifest exceeds the 2 MB limit.');
    const m = JSON.parse(decoder.decode(manifestBytes));
    if (!m || !/^0\.[12]\.\d+$/.test(m.schema_version || '')) fail('Supported manifest versions are 0.1.x and 0.2.x.');
    const warnings = [];
    for (const f of m.files || []) {
      safePath(f.path);
      if (files.has(f.path) && f.sha256) {
        if (!globalThis.crypto || !crypto.subtle) fail('File hash verification requires HTTPS or localhost.');
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', files.get(f.path))), b => b.toString(16).padStart(2, '0')).join('');
        if (digest !== f.sha256.toLowerCase()) fail('File does not match the manifest checksum: ' + f.path);
      }
    }
    const table = m.measurement_table;
    if (!table || !table.fields) fail('Manifest needs a measurement_table with field definitions.');
    const entries = Object.entries(table.fields);
    const diameter = entries.find(([, def]) => def.quantity === 'equivalent_sphere_diameter') || entries.find(([key]) => key === 'Diameter');
    const sph = entries.find(([, def]) => def.working_interpretation || def.quantity === 'projected_width_to_length_ratio') || entries.find(([key]) => key === 'Sphericity');
    if (!diameter || !['m', 'mm'].includes(diameter[1].unit)) fail('Diameter needs an explicit supported unit (m or mm) in the manifest.');
    const csv = parseCsv(textFile(files, table.file));
    const first = table.header_locator && table.header_locator.first_field_exact;
    const headIndex = first ? csv.findIndex(row => row[0] === first) : 0;
    if (headIndex < 0) fail('Particle CSV header does not match the manifest.');
    const header = csv[headIndex], di = header.indexOf(diameter[0]), si = sph ? header.indexOf(sph[0]) : -1;
    if (di < 0) fail('Declared diameter column is absent.');
    const rows = csv.slice(headIndex + 1);
    let invalidDiameter = 0, invalidSphericity = 0;
    const particles = rows.map((row, i) => {
      const rawD = number(row[di]), s = si >= 0 ? number(row[si]) : null;
      const validD = rawD !== null && rawD > 0, validS = s !== null && s > 0 && s <= 1;
      if (!validD) invalidDiameter++; if (!validS) invalidSphericity++;
      return { id: i + 1, diameterMm: validD ? rawD * (diameter[1].unit === 'm' ? 1000 : 1) : null, sphericity: validS ? s : null };
    });
    if (table.particle_count != null && table.particle_count !== rows.length) fail('Particle count does not match the manifest.');
    if (invalidDiameter || invalidSphericity) warnings.push(`${invalidDiameter} invalid diameter values; ${invalidSphericity} invalid or missing sphericity values. Each analysis reports its valid denominator.`);
    let psd = [], summaryRecord = null;
    if (m.summary_table && Array.isArray(m.summary_table.numeric_psd_series)) {
      const summaryRows = parseCsv(textFile(files, m.summary_table.file));
      if (summaryRows.length !== 2) fail('This version supports one vendor summary record per package.');
      summaryRecord = Object.fromEntries(summaryRows[0].map((key,i)=>[key,summaryRows[1][i]]).filter(([key])=>key));
      psd = m.summary_table.numeric_psd_series.map(point => {
        const i = summaryRows[0].indexOf(point.source_column), passing = i >= 0 ? number(summaryRows[1][i]) : null;
        if (!(point.diameter_mm > 0) || passing === null || passing < 0 || passing > 1) fail('Invalid reported PSD field in manifest or source summary.');
        return { diameter: point.diameter_mm, passing };
      }).sort((a, b) => a.diameter - b.diameter);
      if (psd.some((p, i) => i && (p.diameter <= psd[i - 1].diameter || p.passing < psd[i - 1].passing))) fail('Reported PSD must have unique increasing sizes and nondecreasing passing fractions.');
    }
    const declaredShape = sph && (sph[1].working_interpretation === 'projected_width / projected_length' || sph[1].formula === 'projected_width / projected_length');
    const declaredCapabilities = m.analysis_capabilities;
    function permitted(name) { return !declaredCapabilities || (declaredCapabilities[name] && !['unavailable', 'requires_additional_samples'].includes(declaredCapabilities[name].status)); }
    return { manifest: m, files, particles, psd, summaryRecord, warnings, invalidDiameter, invalidSphericity,
      shapeInterpretation: !!declaredShape,
      capabilities: { psd: psd.length > 1 && permitted('reported_psd'), diameter: permitted('particle_diameter_distribution'),
        sphericity: !!sph && permitted('sphericity'), elongation: !!declaredShape && permitted('elongation') },
      sampleName: m.analysis && m.analysis.sample_name || 'Unnamed sample',
      psdBasis: m.summary_table && m.summary_table.psd_interpretation && m.summary_table.psd_interpretation.weighting || 'unspecified' };
  }
  function select(dataset, cutoff = null) {
    if (cutoff !== null && (!Number.isFinite(cutoff) || cutoff < 0)) fail('Minimum diameter must be a finite, nonnegative number.');
    const valid = dataset.particles.filter(p => p.diameterMm !== null);
    const particles = valid.filter(p => cutoff === null || p.diameterMm >= cutoff);
    return { particles, total: dataset.particles.length, invalidDiameter: dataset.invalidDiameter, excluded: valid.length - particles.length, eligible: particles.length };
  }
  function percentile(sorted, fraction) { return sorted.length ? sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] : null; }
  function statistics(values) {
    if (!values.length) return { count: 0, min: null, q1: null, median: null, mean: null, q3: null, max: null };
    const a = values.slice().sort((x, y) => x - y);
    return { count: a.length, min: a[0], q1: percentile(a, .25), median: percentile(a, .5), mean: a.reduce((x, y) => x + y, 0) / a.length, q3: percentile(a, .75), max: a[a.length - 1] };
  }
  function reportedPSD(dataset, mode) {
    if (!dataset.capabilities.psd) fail('Reported PSD is not available in this manifest.');
    if (!['passing', 'retained', 'class_retained'].includes(mode)) fail('Unsupported PSD display.');
    if (mode !== 'class_retained') return dataset.psd.map(p => ({ x: p.diameter, y: 100 * (mode === 'passing' ? p.passing : 1 - p.passing) }));
    let previous = 0, lower = null;
    const result = dataset.psd.map(p => { const row = { lower, upper: p.diameter, label: lower === null ? `< ${p.diameter}` : `${lower}–${p.diameter}`, y: 100 * (p.passing - previous) }; previous = p.passing; lower = p.diameter; return row; });
    result.push({ lower, upper: null, label: `≥ ${lower}`, y: 100 * (1 - previous) });
    return result;
  }
  function elongation(dataset, cutoff, thresholds) {
    if (!dataset.capabilities.elongation) fail('Manifest does not declare a supported width/length interpretation for elongation.');
    if (!thresholds.length || thresholds.length > 20 || thresholds.some(r => !Number.isFinite(r) || r < 1)) fail('Enter 1–20 ratio thresholds, each at least 1.');
    const population = select(dataset, cutoff), valid = population.particles.filter(p => p.sphericity !== null);
    return { ...population, denominator: valid.length, invalidSphericity: population.particles.length - valid.length,
      rows: thresholds.map(r => { const count = valid.filter(p => p.sphericity * r < 1).length; return { ratio: r, count, percent: valid.length ? 100 * count / valid.length : null }; }) };
  }
  function histogram(values, binCount = 20, logBins = false) {
    if (!values.length) return [];
    if (!Number.isInteger(binCount) || binCount < 2 || binCount > 100) fail('Bin count must be between 2 and 100.');
    let min = Math.min(...values), max = Math.max(...values);
    if (logBins && min <= 0) fail('Logarithmic bins need positive values.');
    if (max === min) { min = logBins ? min / 1.05 : min - Math.max(.01, Math.abs(min) * .01); max = logBins ? max * 1.05 : max + Math.max(.01, Math.abs(max) * .01); }
    const low = logBins ? Math.log(min) : min, high = logBins ? Math.log(max) : max;
    const edges = Array.from({ length: binCount + 1 }, (_, i) => logBins ? Math.exp(low + (high - low) * i / binCount) : low + (high - low) * i / binCount);
    edges[0] = min; edges[binCount] = max;
    const rows = Array.from({ length: binCount }, (_, i) => ({ lower: edges[i], upper: edges[i + 1], count: 0 }));
    for (const value of values) { const t = logBins ? Math.log(value) : value; const i = Math.min(binCount - 1, Math.max(0, Math.floor((t - low) / (high - low) * binCount))); rows[i].count++; }
    return rows;
  }
  function shapeGroups(dataset, cutoff, split) {
    if (!Number.isFinite(split) || split < 0) fail('Comparison boundary must be a nonnegative diameter.');
    const population = select(dataset, cutoff), groups = [[], []];
    for (const p of population.particles) if (p.sphericity !== null) groups[p.diameterMm < split ? 0 : 1].push(p.sphericity);
    return groups.map((values, i) => ({ label: `${i ? '≥' : '<'} ${split} mm`, ...statistics(values), values }));
  }
  function request(text) {
    const q = text.toLowerCase();
    if (/flat|astm|elongat/.test(q)) {
      const result = { analysis: 'elongation', shapeAssumptionRequired: true };
      const cutoff = /(?:exclud\w*|disregard|ignore|remove)\s+(?:particles?\s+)?(?:with\s+diameter\s+)?(?:below|under|less than|<)\s*(\d+(?:\.\d+)?)\s*(mm|millimetres|millimeters|m)\b/.exec(q);
      if(cutoff) result.cutoffMm=Number(cutoff[1])*(cutoff[2]==='m'?1000:1);
      return result;
    }
    if (/spher|shape/.test(q)) return { analysis: /compar|group/.test(q) ? 'compare' : /against|versus|scatter|\bvs\b/.test(q) ? 'scatter' : 'sphericity' };
    if (/image|photo/.test(q)) return { analysis: 'image' };
    if (/diameter|histogram/.test(q) && !/psd|retain|passing/.test(q)) return { analysis: 'diameter' };
    if (/psd|retain|passing|distribution/.test(q)) return { analysis: 'psd', mode: /class|interval/.test(q) ? 'class_retained' : /retain/.test(q) ? 'retained' : 'passing', scale: /both/.test(q) ? 'both' : /log/.test(q) ? 'log' : 'linear' };
    fail('Choose an analysis below, or ask for PSD, diameter, sphericity, comparison, elongation or the original image.');
  }
  const metricKeys = ['D20','D50','D80','D95','Xmax','n','Sphericity'];
  function metricRecord(values, units, name, source) {
    const metrics = {};
    for (const key of metricKeys) {
      const item = values[key];
      metrics[key] = item == null ? { value: null, unit: units[key] || null } : { value: item, unit: units[key] || null };
    }
    return { name, metrics, source };
  }
  function manifestMetrics(dataset) {
    const raw = dataset.summaryRecord || {}, values = {}, units = {};
    for (const key of metricKeys) {
      values[key] = number(raw[key]);
      units[key] = ['n','Sphericity'].includes(key) ? 'dimensionless' : 'mm';
    }
    return metricRecord(values, units, dataset.sampleName, 'vendor_summary');
  }
  function jsonMetrics(data, fileName, unitOverride = null) {
    if (unitOverride !== null && !['m','mm'].includes(unitOverride)) fail('JSON size units must be m or mm.');
    let records = Array.isArray(data) ? data : ['analyses','results','records','data'].map(k => data && data[k]).find(Array.isArray) || [data];
    if (records.length > 1000) fail('Metric comparison supports up to 1,000 summary records, not particle-level arrays.');
    return records.map((record, index) => {
      if (!record || typeof record !== 'object') fail('JSON summaries must be objects.');
      const values = {}, units = {}, paths = {};
      const baseUnit = record.diameter_unit || record.size_unit || (typeof record.units === 'string' ? record.units : null) || unitOverride;
      function walk(object, prefix, depth) {
        if (!object || depth > 5 || Array.isArray(object)) return;
        for (const [rawKey, rawValue] of Object.entries(object)) {
          if (rawValue && typeof rawValue === 'object') {
            const key = metricKeys.find(k => k.toLowerCase() === rawKey.toLowerCase()) || (rawKey.toLowerCase() === 'sph' ? 'Sphericity' : null);
            if (key && Object.hasOwn(rawValue,'value') && number(rawValue.value) !== null) {
              if (Object.hasOwn(values,key)) fail('Ambiguous duplicate metric ' + key + ' in ' + fileName);
              const unit = rawValue.unit || rawValue.units || baseUnit;
              values[key]=number(rawValue.value); paths[key]=prefix+rawKey+'.value';
              units[key]=['n','Sphericity'].includes(key)?'dimensionless':['m','mm'].includes(unit)?unit:null;
              if(units[key]==='m'){values[key]*=1000;units[key]='mm';}
            } else walk(rawValue, prefix + rawKey + '.', depth + 1);
            continue;
          }
          const clean = rawKey.toLowerCase().replace(/[^a-z0-9]/g,'');
          const unitSuffix = /mm$/.test(clean) ? 'mm' : /(?:d20|d50|d80|d95|xmax)m$/.test(clean) ? 'm' : null;
          const stripped = unitSuffix ? clean.slice(0,-unitSuffix.length) : clean;
          const key = metricKeys.find(k => k.toLowerCase() === stripped) || (stripped === 'sph' ? 'Sphericity' : null);
          if (!key || number(rawValue) === null) continue;
          if (Object.hasOwn(values,key)) fail('Ambiguous duplicate metric ' + key + ' in ' + fileName + '; use one summary record per analysis.');
          values[key] = number(rawValue); paths[key] = prefix + rawKey;
          units[key] = ['n','Sphericity'].includes(key) ? 'dimensionless' : unitSuffix || (['m','mm'].includes(baseUnit) ? baseUnit : null);
          if (units[key] === 'm') { values[key] *= 1000; units[key] = 'mm'; }
        }
      }
      walk(record,'',0);
      if (!Object.keys(values).length) fail('No D20, D50, D80, D95, Xmax, n or Sphericity metrics found in ' + fileName + '.');
      const name = record.sample_name || record.analysis_name || record.name || record.blast_id || record.AnalysisName || fileName + (records.length > 1 ? ' #' + (index+1) : '');
      return { ...metricRecord(values,units,String(name),'JSON summary: '+fileName), fieldPaths:paths };
    });
  }
  return { unzip, load, parseCsv, safePath, number, select, statistics, reportedPSD, elongation, histogram, shapeGroups, request, crc32, metricKeys, manifestMetrics, jsonMetrics };
});
