/** The Appearance setting, as the apps offer it. */
export enum Appearance {
  Automatic = 'automatic',
  Light = 'light',
  Dark = 'dark',
}

const KEY = 'appearance';

const isAppearance = (value: string | null): value is Appearance =>
  value === Appearance.Automatic || value === Appearance.Light || value === Appearance.Dark;

export const storedAppearance = (): Appearance => {
  const value = localStorage.getItem(KEY);
  return isAppearance(value) ? value : Appearance.Automatic;
};

/** Pins the page's colour scheme, or hands it back to the system for Automatic. */
export const applyAppearance = (appearance: Appearance): void => {
  localStorage.setItem(KEY, appearance);
  if (appearance === Appearance.Automatic) {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = appearance;
  }
};
