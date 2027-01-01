import { useState } from 'react';
import { Appearance, applyAppearance, storedAppearance } from '../../appearance.js';
import { Section } from '../../components/Section.js';
import styles from './Settings.module.css';

const CHOICES = [
  { value: Appearance.Automatic, label: 'Automatic' },
  { value: Appearance.Light, label: 'Light' },
  { value: Appearance.Dark, label: 'Dark' },
];

/** Light, dark or the system's choice, kept in this browser as the apps keep it per device. */
export const AppearanceSettings = () => {
  const [appearance, setAppearance] = useState(storedAppearance);
  return (
    <Section title="Appearance">
      <div className={styles.segmented} role="radiogroup" aria-label="Theme">
        {CHOICES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={appearance === value}
            className={appearance === value ? styles.segmentOn : styles.segment}
            onClick={() => {
              applyAppearance(value);
              setAppearance(value);
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </Section>
  );
};
