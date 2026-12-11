/** Private build-time world.mt readback. Never run with the mode from a different release. */
export function launchMode(encoded: string | undefined, world: string) {
  const value: unknown = JSON.parse(encoded || 'null');
  if (!value || typeof value !== 'object' || !('world' in value) || value.world !== world
      || !('creative_mode' in value) || typeof value.creative_mode !== 'boolean'
      || !('enable_damage' in value) || typeof value.enable_damage !== 'boolean') {
    throw new Error('Staged world mode does not match the installed release');
  }
  return { creative: value.creative_mode, damage: value.enable_damage };
}
