import { createContext, useContext } from 'react';

// { session: { id, role }, api, signOut }
export const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);
