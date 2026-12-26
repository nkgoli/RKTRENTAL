import { Icon } from '@/components/shell/Icons';

/** A card or a bank, beside their names. */
export const PayIcon = ({ name }: { name: 'card' | 'ach' }) => (
  <Icon name={name === 'card' ? 'card' : 'bank'} size={24} weight={1.7} />
);
