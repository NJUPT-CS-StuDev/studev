/** Preview instrumentation only; URL flags never alter production lighting. */
export function lightCheckOptions(dev: boolean, params: URLSearchParams) {
  const moving = dev && params.get('light-check') === 'walk';
  const fixed = dev && !moving && params.has('shadow-check');
  const active = moving || fixed;
  return {
    active, fixed, moving,
    shadows: !active || params.get('shadow-check') !== 'off',
    contactAo: !active || params.get('ao-check') !== 'off',
  };
}
