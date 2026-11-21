import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

const DEFAULTS = { name: 'Rock Fitness', address: '', phone: '', footer: 'Thank you for training with us.', logo: '' };

// Gym details from GET /settings (readable by any logged-in user). Defaults while loading or on failure.
export default function useGym() {
  const [gym, setGym] = useState(DEFAULTS);
  useEffect(() => {
    let live = true;
    api('/settings')
      .then((d) => {
        const s = d.settings || {};
        if (live) {
          setGym({
            name: s.gymName || DEFAULTS.name,
            address: s.gymAddress || '',
            phone: s.gymPhone || '',
            footer: s.receiptFooter ?? DEFAULTS.footer,
            logo: s.gymLogo || '',
          });
        }
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return gym;
}
