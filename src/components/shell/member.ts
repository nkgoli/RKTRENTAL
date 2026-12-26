'use client';

import { createContext, useContext } from 'react';
import type { Member } from '@/lib/auth/areas';

/** Who is looking. What isn't theirs is not offered to them; the server keeps it from them anyway. */
export const MemberContext = createContext<Member>({ role: 'MANAGER' });
export const useMember = (): Member => useContext(MemberContext);
