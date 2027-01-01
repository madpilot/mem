import { useDependencies } from '../dependencies.js';
import { ActivityLog } from './settings/ActivityLog.js';
import { AppearanceSettings } from './settings/AppearanceSettings.js';
import { ConnectedApps } from './settings/ConnectedApps.js';
import { FocusProfiles } from './settings/FocusProfiles.js';
import { Passkeys } from './settings/Passkeys.js';
import { SavedLocations } from './settings/SavedLocations.js';
import listStyles from './ListView.module.css';
import styles from './settings/Settings.module.css';

export const SettingsView = () => {
  const { api, signIn } = useDependencies();
  const logOut = async () => {
    await api.signOut();
    signIn();
  };

  return (
    <>
      <header className={listStyles.header}>
        <h1 className={listStyles.title}>Settings</h1>
      </header>
      <AppearanceSettings />
      <FocusProfiles />
      <SavedLocations />
      <Passkeys />
      <ConnectedApps />
      <ActivityLog />
      <button type="button" className={styles.logOut} onClick={() => void logOut()}>
        Log Out
      </button>
    </>
  );
};
