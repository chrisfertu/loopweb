// What the sand figure (sand.js) is listening to.
//
// A tiny module with no simulation in it, so the player can say what is
// playing without loading the field. The figure reads it every frame.
//
//   sound    the player's sound, as in content/sounds.js: { type, frequency }.
//            Built-in sounds are drawn from what they are (a beat in hertz, a
//            colour of noise); a custom file is drawn from its spectrum.
//   level    0..1: how hard the plate is driven (lower while no session runs).
//   spectrum for a custom file: a function that fills and returns the
//            sound's spectrum, { bins: Uint8Array, hzPerBin }, or null.
//   bells    how many bells have rung; each one scatters the sand.

export const sandInput = {
  sound: { type: 'silence' },
  level: 0.6,
  spectrum: null,
  bells: 0,
};

export function setSandSound(sound, level, spectrum = null) {
  sandInput.sound = sound || { type: 'silence' };
  sandInput.level = level;
  sandInput.spectrum = spectrum;
}

export function ringSand() {
  sandInput.bells += 1;
}
