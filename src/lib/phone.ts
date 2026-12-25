/** Calls a number, however it was written down. */
export const callTo = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
