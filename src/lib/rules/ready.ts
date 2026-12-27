/** Rules to start from, in the words of the house rules in the app's own lease. */
export type ReadyRule = { name: string; title: string; text: string };

export const READY: readonly ReadyRule[] = [
  {
    name: 'Quiet hours',
    title: 'Quiet hours',
    text: 'Keep noise down from 10 PM to 7 AM.',
  },
  {
    name: 'Trash',
    title: 'Trash and recycling',
    text: 'Bag trash, use the marked bins and close the lids. Leave nothing beside the bins. Ask Landlord before leaving large items.',
  },
  {
    name: 'Parking',
    title: 'Parking',
    text: 'Park only in assigned spaces. Do not block driveways, walkways or fire lanes.',
  },
  {
    name: 'Laundry',
    title: 'Shared laundry',
    text: 'Use the laundry room from 8 AM to 9 PM, clean the lint filter and remove clothes promptly.',
  },
  {
    name: 'Grills',
    title: 'Grills and open flames',
    text: 'Do not use grills, fire pits or other outdoor flames on a balcony or within 10 feet of a building.',
  },
];
