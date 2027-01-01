// --- round 2's jitter: power from 6 Hz to Nyquist ---------------------------------

export const FPS = 24;
export const NFFT = 512;
export const BAND_LO_HZ = 6;
export const BAND_HI_HZ = 12;

/** |X(k)|², k = 0…nfft/2, of xs zero-padded to nfft (a power of two): an iterative radix-2 FFT. */
function powerSpectrum(xs: readonly number[], nfft: number): number[] {
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  xs.forEach((v, i) => (re[i] = v));
  for (let i = 1, j = 0; i < nfft; i++) {
    let bit = nfft >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= nfft; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < nfft; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + half;
        const vr = re[b]! * wr - im[b]! * wi;
        const vi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - vr;
        im[b] = im[a]! - vi;
        re[a] = re[a]! + vr;
        im[a] = im[a]! + vi;
      }
    }
  }
  return Array.from({ length: (nfft >> 1) + 1 }, (_, k) => re[k]! ** 2 + im[k]! ** 2);
}

/** The series less its mean and its least-squares linear trend, times a symmetric Hann window. */
function detrendedHann(xs: readonly number[]): number[] {
  const n = xs.length;
  const mean = xs.reduce((s, v) => s + v, 0) / n;
  const tc = (n - 1) / 2;
  let sxy = 0;
  let sxx = 0;
  xs.forEach((v, i) => {
    sxy += (i - tc) * (v - mean);
    sxx += (i - tc) ** 2;
  });
  const slope = sxx > 0 ? sxy / sxx : 0;
  return xs.map((v, i) => (v - mean - slope * (i - tc)) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))));
}

/** Σ|X(f)|² over lo ≤ f ≤ hi Hz, of the detrended, Hann-windowed series zero-padded to NFFT at FPS. */
export function bandPower(xs: readonly number[], lo = BAND_LO_HZ, hi = BAND_HI_HZ): number {
  if (xs.length > NFFT) throw new Error(`smooth_eval.ts: ${xs.length} frames do not fit the ${NFFT}-point FFT the criterion fixes`);
  const p = powerSpectrum(detrendedHann(xs), NFFT);
  let s = 0;
  // f_k = k·FPS/NFFT; compared in integers so the 6 Hz edge (k = 128) is exact.
  p.forEach((v, k) => {
    if (k * FPS >= lo * NFFT && k * FPS <= hi * NFFT) s += v;
  });
  return s;
}

/**
 * The band power's correctness check, run before every measurement: the FFT
 * against a direct DFT; a pure 8 Hz sine's power in band, a 2 Hz sine's out of
 * it; a line has none (the trend is removed); white noise puts about half in
 * the band (6–12 Hz is half of 0–12 Hz). Each line is its figure and its bound.
 */
export function selfCheck(n: number): { lines: string[]; ok: boolean } {
  const lines: string[] = [];
  let ok = true;
  const check = (what: string, value: number, pass: boolean, bound: string) => {
    lines.push(`${pass ? 'ok  ' : 'FAIL'} ${what}: ${value.toExponential(3)} (${bound})`);
    if (!pass) ok = false;
  };
  const sine = (hz: number) => Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / FPS + 0.3));
  const total = (xs: number[]) => powerSpectrum(detrendedHann(xs), NFFT).reduce((s, v) => s + v, 0);
  // The FFT against the DFT, on a signal with every kind of content.
  const probe = Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1) + 0.01 * i);
  const fft = powerSpectrum(probe, NFFT);
  let worst = 0;
  for (let k = 0; k <= NFFT >> 1; k++) {
    let r = 0;
    let m = 0;
    probe.forEach((v, i) => {
      r += v * Math.cos((2 * Math.PI * k * i) / NFFT);
      m -= v * Math.sin((2 * Math.PI * k * i) / NFFT);
    });
    worst = Math.max(worst, Math.abs(fft[k]! - (r * r + m * m)) / Math.max(1, r * r + m * m));
  }
  check('FFT vs direct DFT, worst relative error over bins 0…256', worst, worst < 1e-9, '< 1e-9');
  const s8 = sine(8);
  check('8 Hz sine, share of its power in 6–12 Hz', bandPower(s8) / total(s8), bandPower(s8) / total(s8) > 0.999, '> 0.999');
  const s2 = sine(2);
  check('2 Hz sine, share of its power in 6–12 Hz', bandPower(s2) / total(s2), bandPower(s2) / total(s2) < 1e-6, '< 1e-6');
  const s5 = sine(5.5);
  check('5.5 Hz sine (just under the edge), share in 6–12 Hz', bandPower(s5) / total(s5), bandPower(s5) / total(s5) < 0.01, '< 0.01');
  const line = Array.from({ length: n }, (_, i) => 3 - 0.02 * i);
  check('a line (mean and trend only), band power', bandPower(line), bandPower(line) < 1e-20, '< 1e-20');
  let x = 11;
  const white = Array.from({ length: n }, () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return (x / 2 ** 32) * 2 - 1;
  });
  const share = bandPower(white) / total(white);
  check('uniform white noise, share of its power in 6–12 Hz', share, share > 0.4 && share < 0.6, 'in (0.4, 0.6)');
  return { lines, ok };
}
