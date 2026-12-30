# Changelog

## 1.2.0

- Stricter check: `options` that is not an object, such as `analyzeSkew(image, 5)`, now rejects with a `TypeError`. Before, it was ignored and the defaults were used. `null` still means no options.
- Fixed: a straight document was reported as tilted when `maxAngle` was not a multiple of `angleStep`, for example by 1° with `angleStep: 2`. The search now always tries 0 and both ends of the range. Results with the default options do not change.
- Fixed: an extremely small `angleStep` such as `1e-17` looped forever. Angles are rounded to 0.01°, so a smaller step now counts as `0.01`.
- Fixed: `angle` could be `-0` for some steps.
- README: a photo without text or lines can report an angle with fair confidence. It said such photos always report `0`. It also explains transparent backgrounds, EXIF orientation and very tall images.
- Set the package homepage to https://skew-score.vijaymisal.tech.

## 1.1.5

- Update sharp to 0.35.6.
- README uses the default badge style.
- LICENSE names Vijay Misal as the copyright holder.

## 1.1.4

- Set the npm `author` field to Vijay Misal (https://github.com/vjymisal0).

## 1.1.1

- Fixed TypeScript types for CommonJS consumers: `require` now resolves `dist/index.d.cts` instead of the ESM declarations ("masquerading as ESM" under `node16`/`nodenext`).
- Exposed `./package.json` in the exports map.

## 1.1.0

### Fixed

- Perfectly aligned documents reported `confidence: 0` and could be reported as tilted by ±0.5°. The projection profile now uses diagonal-sized bins and takes the variance over all bins, so detection is exact across the full ±45° range and straightened images come back to 0°.
- `angleStep: 0` or a negative step caused an infinite loop. All options are now validated and invalid values throw a `RangeError`.
- `isSkewed` was `true` at exactly `angleThreshold` while `quality` said `'slight-tilt'`. It is now `true` only when the angle exceeds the threshold, as documented.
- Documented `minConfidence` default corrected to `0.2`.

### Changed

- Upgraded Sharp to 0.35.5.
- Raised the minimum supported Node.js version to 20.9 (Node 18 is end-of-life).
- Upgraded dev tooling (Vitest 5, TypeScript 5.9, tsup 8.5) and resolved all audit advisories.
- Expanded the test suite from 3 to 37 tests and rewrote the README with a full API reference.
- Added CI (Node 22 and 24, plus a Node 20 smoke test of the packed package) and a tag-driven release workflow with npm provenance.

## 1.0.0

- Initial release.
