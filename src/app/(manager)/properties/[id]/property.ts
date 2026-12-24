import { cache } from 'react';
import { propertiesDb } from '@/lib/properties/data';

/** The property these pages are about, loaded once for the header and the page below it. */
export const loadProperty = cache((organizationId: string, id: string) =>
  propertiesDb(organizationId).getProperty(id),
);
