import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { lawMe } from '../services/docTemplateService';

// One check per signed-in email per visit.
const cache = new Map<string, Promise<boolean>>();

/**
 * True when the signed-in account is on the server's staff list
 * (TEMPLATE_ADMIN_EMAILS). The server decides; anyone else gets false, so the
 * Admin links stay hidden.
 */
export function useIsStaff(): boolean {
  const { user, isAuthenticated } = useAuth();
  const email = isAuthenticated ? user?.email?.toLowerCase() || '' : '';
  const [staff, setStaff] = useState(false);
  useEffect(() => {
    if (!email) {
      setStaff(false);
      return;
    }
    let on = true;
    if (!cache.has(email)) cache.set(email, lawMe().then(() => true).catch(() => false));
    cache.get(email)!.then((v) => on && setStaff(v));
    return () => {
      on = false;
    };
  }, [email]);
  return staff;
}
