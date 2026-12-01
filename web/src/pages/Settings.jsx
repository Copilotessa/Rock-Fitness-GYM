import { useState } from 'react';
import PageHeader from '../components/PageHeader.jsx';
import SettingsGym from './SettingsGym.jsx';
import SettingsRules from './SettingsRules.jsx';
import SettingsUsers from './SettingsUsers.jsx';
import SettingsDevice from './SettingsDevice.jsx';

const TABS = ['Gym', 'Rules', 'Users', 'Device'];

export default function Settings() {
  const [tab, setTab] = useState('Gym');
  return (
    <>
      <PageHeader title="Settings" sub="Gym details, rules and staff accounts" />
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      {tab === 'Gym' && <SettingsGym />}
      {tab === 'Rules' && <SettingsRules />}
      {tab === 'Users' && <SettingsUsers />}
      {tab === 'Device' && <SettingsDevice />}
    </>
  );
}
