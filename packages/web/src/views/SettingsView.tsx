import { ActivityLog } from './settings/ActivityLog.js';
import { ConnectedApps } from './settings/ConnectedApps.js';
import { FocusProfiles } from './settings/FocusProfiles.js';
import { Passkeys } from './settings/Passkeys.js';
import styles from './ListView.module.css';

export const SettingsView = () => (
  <>
    <h1 className={styles.title}>Settings</h1>
    <FocusProfiles />
    <Passkeys />
    <ConnectedApps />
    <ActivityLog />
  </>
);
