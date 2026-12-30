import sharp from 'sharp';
import type { SkewOptions, SkewResult, SkewDetails } from './types.js';

export function normalizeOptions(options?: SkewOptions): Required<SkewOptions> {
  // null counts as no options, as it always has.
  if (options != null && (typeof options !== 'object' || Array.isArray(options))) {
    throw new TypeError('options must be an object.');
  }

  const opts = {
    angleThreshold: options?.angleThreshold ?? 3.0,
    minConfidence: options?.minConfidence ?? 0.20,
    maxAngle: options?.maxAngle ?? 45,
    angleStep: options?.angleStep ?? 0.5,
    downsampleWidth: options?.downsampleWidth ?? 400
  };

  if (!Number.isFinite(opts.angleThreshold) || opts.angleThreshold < 0) {
    throw new RangeError('angleThreshold must be a finite number >= 0.');
  }
  if (!Number.isFinite(opts.minConfidence) || opts.minConfidence < 0 || opts.minConfidence > 1) {
    throw new RangeError('minConfidence must be between 0 and 1.');
  }
  if (!Number.isFinite(opts.maxAngle) || opts.maxAngle <= 0 || opts.maxAngle > 90) {
    throw new RangeError('maxAngle must be greater than 0 and at most 90.');
  }
  if (!Number.isFinite(opts.angleStep) || opts.angleStep <= 0 || opts.angleStep > opts.maxAngle) {
    throw new RangeError('angleStep must be greater than 0 and at most maxAngle.');
  }
  if (!Number.isInteger(opts.downsampleWidth) || opts.downsampleWidth < 16) {
    throw new RangeError('downsampleWidth must be an integer >= 16.');
  }

  return opts;
}

/** Angles are reported to two decimals, so a finer step would only repeat them. */
const MIN_ANGLE_STEP = 0.01;

/**
 * Lists the angles to try, in ascending order: 0, every multiple of the step on both
 * sides, and +/-maxAngle. Counting out from 0 keeps a straight document at 0 when
 * maxAngle is not a multiple of the step.
 */
function candidateAngles(maxAngle: number, angleStep: number): number[] {
  const step = Math.max(angleStep, MIN_ANGLE_STEP);
  const count = Math.floor(maxAngle / step + 1e-9);
  const angles = [-maxAngle];
  for (let i = -count; i <= count; i++) angles.push(i * step);
  angles.push(maxAngle);
  // Adding 0 turns -0 into 0.
  return [...new Set(angles.map((angle) => Math.round(angle * 100) / 100 + 0))];
}

/**
 * Computes horizontal projection profile variance at a specific rotation angle.
 * When text lines or document edges are aligned horizontally, the variance of row sums is maximized.
 *
 * Bins span the image diagonal so no edge pixels are dropped at any angle, and the
 * variance is taken over every bin. With a constant total edge energy this makes
 * the variance proportional to how concentrated the projection is, so perfectly
 * aligned rows score highest instead of collapsing to zero.
 */
function evaluateProjectionVariance(
  edgeMap: Uint8Array,
  width: number,
  height: number,
  angleDegrees: number
): number {
  const rad = (angleDegrees * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);

  const cx = width / 2;
  const cy = height / 2;

  const diagonal = Math.ceil(Math.hypot(width, height));
  const binCount = diagonal + 1;
  const offset = diagonal / 2;
  const projectedRows = new Float64Array(binCount);

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const val = edgeMap[rowOffset + x]!;
      if (val === 0) continue;

      const dx = x - cx;
      // Rotated Y coordinate, shifted into the diagonal-sized bin range
      const bin = Math.round(-dx * sin + dy * cos + offset);
      projectedRows[bin]! += val;
    }
  }

  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < binCount; i++) {
    const val = projectedRows[i]!;
    sum += val;
    sumSq += val * val;
  }

  const mean = sum / binCount;
  return (sumSq / binCount) - (mean * mean);
}

/**
 * Analyzes document and text skew using Radon / Horizontal Projection Profile variance.
 *
 * @param input - File path, Buffer, or Uint8Array representing an image.
 * @param options - Configurable parameters.
 * @returns Promise resolving to a SkewResult.
 */
export async function analyzeSkew(
  input: string | Buffer | Uint8Array,
  options?: SkewOptions
): Promise<SkewResult> {
  const opts = normalizeOptions(options);

  // Load image, grayscale, downsample
  const { data: rawGray, info } = await sharp(input)
    .resize({ width: opts.downsampleWidth, withoutEnlargement: true })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const totalPixels = width * height;

  if (totalPixels === 0) {
    throw new Error('Image contains no pixel data.');
  }

  // Fast Sobel horizontal edge filtering (horizontal edges are most sensitive to tilt)
  const edges = new Uint8Array(totalPixels);
  for (let y = 1; y < height - 1; y++) {
    const rPrev = (y - 1) * width;
    const rCurr = y * width;
    const rNext = (y + 1) * width;

    for (let x = 1; x < width - 1; x++) {
      // Sobel Y (horizontal gradients)
      const gy =
        -(rawGray[rPrev + x - 1]! + 2 * rawGray[rPrev + x]! + rawGray[rPrev + x + 1]!) +
        (rawGray[rNext + x - 1]! + 2 * rawGray[rNext + x]! + rawGray[rNext + x + 1]!);

      const mag = Math.abs(gy);
      // Threshold edges to binary structure
      edges[rCurr + x] = mag > 45 ? 255 : 0;
    }
  }

  // Angular sweep to find peak variance
  let bestAngle = 0;
  let maxVariance = -1;
  let minVariance = Infinity;

  for (const angle of candidateAngles(opts.maxAngle, opts.angleStep)) {
    const variance = evaluateProjectionVariance(edges, width, height, angle);

    // Neighbouring angles can project identically on small images; prefer the
    // angle closest to 0 so a straight document is not reported as tilted.
    const tolerance = Math.max(1e-9, Math.abs(maxVariance) * 1e-12);
    const isTie = Math.abs(variance - maxVariance) <= tolerance;
    if (
      (variance > maxVariance && !isTie) ||
      (isTie && Math.abs(angle) < Math.abs(bestAngle))
    ) {
      maxVariance = variance;
      bestAngle = angle;
    }
    if (variance < minVariance) {
      minVariance = variance;
    }
  }

  // Compute confidence based on contrast between peak variance and baseline variance
  const baseline = (minVariance === Infinity || minVariance < 0) ? 0 : minVariance;
  const peakContrast = maxVariance > baseline
    ? (maxVariance - baseline) / maxVariance
    : 0;

  const confidence = Number(Math.min(1.0, Math.max(0.0, peakContrast)).toFixed(3));

  // If confidence is too low (e.g. blank page or uniform texture), assume 0 skew
  const finalAngle = confidence >= opts.minConfidence ? bestAngle : 0;
  const absAngle = Math.abs(finalAngle);

  // Normalized score (0.0 = 0 deg, 1.0 = 45+ deg)
  const score = Number(Math.min(1.0, absAngle / 45).toFixed(4));
  const isSkewed = absAngle > opts.angleThreshold;

  // Corrective rotation is opposite of detected angle
  const correctiveRotation = finalAngle === 0 ? 0 : Number((-finalAngle).toFixed(2));

  let quality: 'straight' | 'slight-tilt' | 'moderate-skew' | 'severe-skew';
  if (absAngle < 1.0) {
    quality = 'straight';
  } else if (absAngle <= opts.angleThreshold) {
    quality = 'slight-tilt';
  } else if (absAngle <= 15.0) {
    quality = 'moderate-skew';
  } else {
    quality = 'severe-skew';
  }

  const details: SkewDetails = {
    angle: finalAngle,
    confidence,
    width,
    height
  };

  return {
    angle: finalAngle,
    score,
    isSkewed,
    confidence,
    correctiveRotation,
    quality,
    details
  };
}

/**
 * Returns only the detected skew angle in degrees.
 */
export async function getSkewAngle(
  input: string | Buffer | Uint8Array,
  options?: SkewOptions
): Promise<number> {
  const res = await analyzeSkew(input, options);
  return res.angle;
}

/**
 * Returns true if the image exceeds the skew threshold.
 */
export async function isSkewed(
  input: string | Buffer | Uint8Array,
  threshold?: number
): Promise<boolean> {
  const options: SkewOptions = {};
  if (threshold !== undefined) {
    options.angleThreshold = threshold;
  }
  const res = await analyzeSkew(input, options);
  return res.isSkewed;
}
