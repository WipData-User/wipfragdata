# WipFragdata

Browser-local, manifest-driven WipFrag ANA analysis and cross-analysis comparison.
The existing generic JSON viewer remains available for non-summary JSON inputs.

## Import

- Open an `.ana` or `.zip` containing `manifest.json` and its referenced files.
- Alternatively, select the extracted `manifest.json`, CSVs and image together.
- Add multiple JSON summary files, or JSON arrays with one summary per analysis.
- Each import adds to the current session; **Clear** resets the session.
- A WipFrag summary CSV can contain multiple individual image rows and a merged
  result. Every row is retained as a separate analysis; merged rows are never
  discarded or averaged into the individual rows.

Manifest versions `0.1.x` and `0.2.x` are supported. Version 0.2 enables the
vendor summary PSD and comparison metrics. File roles, table locations,
field names, units, header location, supported capabilities, shape assumptions
and saved recipes come from the manifest. Missing unsupported definitions
produce errors or unavailable controls rather than executed formulas.

All new analysis functions run locally without an API key. The retained legacy
AI panel is only used for generic JSON; no provider calls occur in ANA analysis.
The two provided Sample 3 exports are bundled as public samples with location metadata removed. No API keys are bundled.

## Views

The two built-in ANA sample buttons load the user's actual Sample 3 exports:
the full PSD-and-particle package and the original particle-only export.
They represent the same physical sample, not different materials. Public copies
omit location and PNG metadata while preserving all particle measurements and
original image pixels. Their member checksums are regenerated accordingly.
The original supplied ANA files remain unchanged.

- Reported PSD: cumulative passing, cumulative retained, and class retained.
- Linear, logarithmic, or simultaneous linear/log diameter charts.
- Count-based diameter and sphericity histograms; equal-width or log-spaced
  diameter bins. Unequal bins show normalized count density per mm.
- Sphericity versus diameter scatter and sphericity comparison across a
  diameter boundary, with counts, means, medians and quartiles.
- ASTM-referenced **estimated elongation**, configurable thresholds and
  minimum diameter. Explicit plan-view acceptance is required. The manifest's
  saved 9.5 mm recipe is opt-in; it is not a global filter.
- Original image, when included; no unsupported particle-to-image mapping.
- Export calculated results with source, filters, denominator and assumptions.

The request box recognizes supported terms and selects controls; it is a local
request shortcut, not a general-purpose AI. Exact choices remain visible in
the controls. It does not silently invent custom filters from arbitrary text.

## Compare multiple analyses

The **All analyses — compare PSD curves** panel overlays every selected source
curve with a distinct color and legend checkbox. Choose passing, cumulative
retained, or both, on linear/log Size (mm) axes. Source-provided merged rows
are identified by `is_merged: true`, `role: "merged"`, or an analysis name
containing the word merge/merged. Unmarked rows remain individual analyses;
the last row is never automatically assumed to be a merge.

For manifest CSVs, `summary_table.analysis_name_column` and
`summary_table.analysis_role_column` optionally map custom name/role columns.
Otherwise common WipFrag analysis-name fields are recognized. One shared set
of manifest size-column mappings is read for every CSV row. The merged row,
when identified, supplies the package's default reported PSD, while all rows
remain available for overlay and metric comparison. Particle-level shape
results still apply to the package's particle table, not automatically to each
individual image's summary row.

JSON curves can use `size_distribution`, `psd`, `distribution`, or `curve`
arrays, with `size_mm` and `percent_passing` (or explicit fraction/retained
fields). Plain `passing`/`retained` fields require `psd_value_unit` set to
`fraction` or `percent`. Bare `size`/`diameter` fields require m/mm units.
Wide WipFrag CSV/JSON size headings such as `10 mm` use the export's stored
passing fractions. Summary metrics alone cannot reconstruct a full PSD.

**Merge selected individual analyses** calculates an explicitly chosen equal-
weight mean or custom-relative-weight mean. The user confirms compatible PSD
bases first. Existing source merged rows are excluded, preventing double-
counting. Size boundaries must match; no silent interpolation is used.
The calculated curve is labeled and dashed; it is not claimed to be a physical
mass-based merge without appropriate input weights and validation. Compared
curves and the calculated merge can be downloaded as a long-form CSV.

Comparison accepts D20, D50, D80, D95, Xmax, n, and Sphericity (or SPH), with
case/punctuation variants. Choose one metric for the comparison chart; the table
contains all metrics. Missing values remain unknown.

Supported JSON examples:

```json
{"sample_name":"Sample A","diameter_unit":"mm","D20":11.3,"D50":16.6,"D80":21.3,"D95":26.6,"Xmax":28.5,"n":3.9,"Sphericity":0.76}
```

```json
{"sample_name":"Sample B","D50":{"value":0.015,"unit":"m"},"D80_mm":20,"n":3.6,"SPH":0.71}
```

Arrays and `analyses`, `results`, `records`, or `data` arrays are supported.
Explicit size units convert to mm. Unspecified size units appear in the table
but are excluded from size comparison charts until the user chooses units.
The unit selection applies only where a source does not declare its own units.
Duplicate conflicting metric definitions are rejected rather than guessed.
Cross-sample comparisons still require equivalent measurement definitions,
sampling and weighting; Xmax is kept separate from observed particle maximum.

## Measurement limits

Reported vendor PSD is kept separate from recomputed count distributions.
Retained is `100 × (1 − passing_fraction)`; class retained differences include
underflow and overflow. The supplied manifest does not establish vendor PSD
weighting or its threshold-equality convention, so those remain unspecified.
No log-scale pseudocounts, silent PSD interpolation or mass-weighting guesses
are introduced. No 9.5 mm filter is applied to the reported PSD.

Elongation is `1 / Sphericity` only for a declared width/length interpretation
and accepted plan-view assumption. Thresholds use strict `>` and overlap.
Thickness is unavailable: **flatness and the complete ASTM D4791 Method A
classification cannot be determined**. Unknown results never become zero.
No conformity or pass/fail result is produced without applicable criteria.

## Local preview and checks

Serve this directory over HTTP, for example `python -m http.server 8765`.
Open `http://localhost:8765`. HTTPS or localhost is required for Web Crypto
checksum verification. Modern browsers need `DecompressionStream('deflate-raw')`
for compressed archives; extracted-file selection is the fallback.

Run calculation and parser checks with Node 24 or newer:

```text
node --test tests/ana-engine.test.cjs
```

Optionally set `ANA_FIXTURE` to a local manifest-enabled sample ANA to run
the private fixture integration check (no fixture is committed).

The archive reader supports stored/deflated ZIP entries, verifies CRC32 and
manifest SHA-256 hashes, rejects unsafe paths, duplicate members and encryption,
and enforces 60 MB upload / 150 MB expanded limits. The app never evaluates
formulas, HTML or instructions from uploaded manifests.

## Deployment

This remains a buildless GitHub Pages site. Deploy `index.html`, `ana.css`,
`ana-engine.js`, `ana-ui.js`, and the `samples/` directory together from the repository root. No build,
package installation, server or external chart CDN is required.
